import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { AsyncDatabase, createDatabase } from '@/lib/database';
import { PERSONALITY_MODES } from './personalities';
import type {
  CreateTaskInput,
  PersonalityMode,
  SchedulerDayPlan,
  SchedulerSettings,
  SchedulerSnapshot,
  SchedulerTask,
  UpdateTaskInput,
} from './types';

const DEFAULT_USER_ID = 'default-user';
const DEFAULT_SUBJECT_NAME = 'Soumya';
const DEFAULT_TIMEZONE = 'Asia/Kolkata';

type TaskRow = {
  id: string;
  user_id: string;
  title: string;
  details: string;
  task_date: string;
  start_time: string;
  end_time: string | null;
  end_at: string | null;
  scheduled_at: string;
  personality_id: SchedulerTask['personalityId'];
  status: SchedulerTask['status'];
  priority: SchedulerTask['priority'];
  reminder_minutes: number;
  reminder_channel: SchedulerTask['reminderChannel'];
  reminder_sent_at: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  source_kind?: SchedulerTask['sourceKind'];
  goal_id?: string | null;
  key_result_id?: string | null;
  energy?: SchedulerTask['energy'];
  estimated_minutes?: number | null;
};

type PersonalityRow = {
  id: PersonalityMode['id'];
  name: string;
  short_name: string;
  purpose: string;
  identity_statement: string;
  behavior_rules: string;
  sort_order: number;
};

type SettingsRow = {
  user_id: string;
  subject_name: string;
  reminder_email: string;
  timezone: string;
  email_enabled: number;
  browser_enabled: number;
  checkin_enabled: number;
  checkin_interval_hours: number;
  checkin_start_time: string;
  checkin_end_time: string;
  checkin_last_sent_at: string | null;
  created_at: string;
  updated_at: string;
};

type DayPlanRow = {
  user_id: string;
  plan_date: string;
  locked_at: string | null;
  hourly_last_sent_at: string | null;
  updated_at: string;
};

let databasePromise: Promise<AsyncDatabase> | null = null;

async function ensureColumn(db: AsyncDatabase, table: string, column: string, definition: string): Promise<void> {
  const columns = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
  if (!columns.some((item) => item.name === column)) {
    await db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

function databasePath(): string {
  const configured = process.env.SCHEDULER_DB_PATH;
  if (!configured) return path.join(process.cwd(), 'data', 'vira-scheduler.sqlite');
  if (!path.isAbsolute(configured)) {
    throw new Error('SCHEDULER_DB_PATH must be an absolute path.');
  }
  return configured;
}

async function initialize(db: AsyncDatabase): Promise<void> {
  if (process.env.TURSO_DATABASE_URL) {
    try {
      await Promise.all([
        db.prepare('SELECT checkin_start_time FROM scheduler_settings WHERE user_id=? LIMIT 1').get(DEFAULT_USER_ID),
        db.prepare('SELECT end_at FROM scheduler_tasks LIMIT 1').get(),
        db.prepare('SELECT source_kind FROM scheduler_tasks LIMIT 1').get(),
        db.prepare('SELECT 1 FROM scheduler_day_plans LIMIT 1').get(),
      ]);
      return;
    } catch {
      // Missing schema/column — fall through to full DDL initialization
    }
  }
  if (!process.env.TURSO_DATABASE_URL) await db.pragma('journal_mode = WAL');
  await db.pragma('foreign_keys = ON');
  await db.exec(`
    CREATE TABLE IF NOT EXISTS personality_modes (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      short_name TEXT NOT NULL,
      purpose TEXT NOT NULL,
      identity_statement TEXT NOT NULL,
      behavior_rules TEXT NOT NULL,
      sort_order INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scheduler_settings (
      user_id TEXT PRIMARY KEY,
      subject_name TEXT NOT NULL,
      reminder_email TEXT NOT NULL DEFAULT '',
      timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
      email_enabled INTEGER NOT NULL DEFAULT 1 CHECK (email_enabled IN (0, 1)),
      browser_enabled INTEGER NOT NULL DEFAULT 1 CHECK (browser_enabled IN (0, 1)),
      checkin_enabled INTEGER NOT NULL DEFAULT 1 CHECK (checkin_enabled IN (0, 1)),
      checkin_interval_hours INTEGER NOT NULL DEFAULT 2 CHECK (checkin_interval_hours BETWEEN 1 AND 12),
      checkin_start_time TEXT NOT NULL DEFAULT '08:00',
      checkin_end_time TEXT NOT NULL DEFAULT '22:00',
      checkin_last_sent_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scheduler_tasks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      task_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT,
      end_at TEXT,
      scheduled_at TEXT NOT NULL,
      personality_id TEXT NOT NULL REFERENCES personality_modes(id),
      status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'completed', 'skipped')),
      priority INTEGER NOT NULL DEFAULT 2 CHECK (priority IN (1, 2, 3)),
      reminder_minutes INTEGER NOT NULL DEFAULT 15 CHECK (reminder_minutes BETWEEN 0 AND 1440),
      reminder_channel TEXT NOT NULL DEFAULT 'both' CHECK (reminder_channel IN ('in_app', 'email', 'both')),
      reminder_sent_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT,
      source_kind TEXT NOT NULL DEFAULT 'manual' CHECK (source_kind IN ('manual', 'auto_goal')),
      goal_id TEXT,
      key_result_id TEXT,
      energy TEXT CHECK (energy IN ('low', 'medium', 'high')),
      estimated_minutes INTEGER
    );

    CREATE INDEX IF NOT EXISTS idx_scheduler_tasks_user_date
      ON scheduler_tasks(user_id, task_date, start_time);
    CREATE INDEX IF NOT EXISTS idx_scheduler_tasks_reminder
      ON scheduler_tasks(status, reminder_sent_at, scheduled_at);

    CREATE TABLE IF NOT EXISTS scheduler_day_plans (
      user_id TEXT NOT NULL,
      plan_date TEXT NOT NULL,
      locked_at TEXT,
      hourly_last_sent_at TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, plan_date)
    );
  `);

  // Incremental migration for databases created before recurring check-ins existed.
  await ensureColumn(db, 'scheduler_settings', 'checkin_enabled', 'INTEGER NOT NULL DEFAULT 1');
  await ensureColumn(db, 'scheduler_settings', 'checkin_interval_hours', 'INTEGER NOT NULL DEFAULT 2');
  await ensureColumn(db, 'scheduler_settings', 'checkin_start_time', "TEXT NOT NULL DEFAULT '08:00'");
  await ensureColumn(db, 'scheduler_settings', 'checkin_end_time', "TEXT NOT NULL DEFAULT '22:00'");
  await ensureColumn(db, 'scheduler_settings', 'checkin_last_sent_at', 'TEXT');
  await ensureColumn(db, 'scheduler_tasks', 'end_at', 'TEXT');
  await ensureColumn(db, 'scheduler_tasks', 'source_kind', "TEXT NOT NULL DEFAULT 'manual'");
  await ensureColumn(db, 'scheduler_tasks', 'goal_id', 'TEXT');
  await ensureColumn(db, 'scheduler_tasks', 'key_result_id', 'TEXT');
  await ensureColumn(db, 'scheduler_tasks', 'energy', 'TEXT');
  await ensureColumn(db, 'scheduler_tasks', 'estimated_minutes', 'INTEGER');

  const seedModes = db.transaction(async (transaction) => {
    const statement = transaction.prepare(`
      INSERT INTO personality_modes (
        id, name, short_name, purpose, identity_statement, behavior_rules, sort_order
      ) VALUES (
        @id, @name, @shortName, @purpose, @identityStatement, @behaviorRules, @sortOrder
      )
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        short_name = excluded.short_name,
        purpose = excluded.purpose,
        identity_statement = excluded.identity_statement,
        behavior_rules = excluded.behavior_rules,
        sort_order = excluded.sort_order
    `);
    for (const mode of PERSONALITY_MODES) {
      await statement.run({ ...mode, behaviorRules: JSON.stringify(mode.behaviorRules) });
    }
  });
  await seedModes();

  const now = new Date().toISOString();
  await db.prepare(`
    INSERT OR IGNORE INTO scheduler_settings (
      user_id, subject_name, reminder_email, timezone, email_enabled, browser_enabled, created_at, updated_at
    ) VALUES (?, ?, '', ?, 1, 1, ?, ?)
  `).run(DEFAULT_USER_ID, DEFAULT_SUBJECT_NAME, DEFAULT_TIMEZONE, now, now);
}

export function getSchedulerDb(): Promise<AsyncDatabase> {
  if (!databasePromise) {
    databasePromise = (async () => {
      const filePath = databasePath();
      if (!process.env.TURSO_DATABASE_URL) fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const database = createDatabase(filePath);
      await initialize(database);
      return database;
    })();
  }
  return databasePromise;
}

function mapTask(row: TaskRow): SchedulerTask {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    details: row.details,
    taskDate: row.task_date,
    startTime: row.start_time,
    endTime: row.end_time,
    endAt: row.end_at,
    scheduledAt: row.scheduled_at,
    personalityId: row.personality_id,
    status: row.status,
    priority: row.priority,
    reminderMinutes: row.reminder_minutes,
    reminderChannel: row.reminder_channel,
    reminderSentAt: row.reminder_sent_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
    sourceKind: row.source_kind ?? 'manual',
    goalId: row.goal_id ?? null,
    keyResultId: row.key_result_id ?? null,
    energy: row.energy ?? null,
    estimatedMinutes: row.estimated_minutes ?? null,
  };
}

function mapPersonality(row: PersonalityRow): PersonalityMode {
  return {
    id: row.id,
    name: row.name,
    shortName: row.short_name,
    purpose: row.purpose,
    identityStatement: row.identity_statement,
    behaviorRules: JSON.parse(row.behavior_rules) as string[],
    sortOrder: row.sort_order,
  };
}

function mapSettings(row: SettingsRow): SchedulerSettings {
  return {
    userId: row.user_id,
    subjectName: row.subject_name,
    reminderEmail: row.reminder_email,
    timezone: row.timezone,
    emailEnabled: row.email_enabled === 1,
    browserEnabled: row.browser_enabled === 1,
    checkInEnabled: row.checkin_enabled === 1,
    checkInIntervalHours: row.checkin_interval_hours,
    checkInStartTime: row.checkin_start_time,
    checkInEndTime: row.checkin_end_time,
    checkInLastSentAt: row.checkin_last_sent_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function getPersonalities(): Promise<PersonalityMode[]> {
  const rows = await (await getSchedulerDb())
    .prepare('SELECT * FROM personality_modes ORDER BY sort_order ASC')
    .all<PersonalityRow>();
  return rows.map(mapPersonality);
}

export async function getSchedulerSettings(userId = DEFAULT_USER_ID): Promise<SchedulerSettings> {
  const row = await (await getSchedulerDb())
    .prepare('SELECT * FROM scheduler_settings WHERE user_id = ?')
    .get<SettingsRow>(userId);
  if (!row) throw new Error(`Scheduler settings were not found for ${userId}.`);
  return mapSettings(row);
}

export async function updateSchedulerSettings(
  input: Partial<Pick<SchedulerSettings,
    | 'subjectName'
    | 'reminderEmail'
    | 'timezone'
    | 'emailEnabled'
    | 'browserEnabled'
    | 'checkInEnabled'
    | 'checkInIntervalHours'
    | 'checkInStartTime'
    | 'checkInEndTime'
    | 'checkInLastSentAt'
  >>,
  userId = DEFAULT_USER_ID
): Promise<SchedulerSettings> {
  const allowed: Record<string, string> = {
    subjectName: 'subject_name',
    reminderEmail: 'reminder_email',
    timezone: 'timezone',
    emailEnabled: 'email_enabled',
    browserEnabled: 'browser_enabled',
    checkInEnabled: 'checkin_enabled',
    checkInIntervalHours: 'checkin_interval_hours',
    checkInStartTime: 'checkin_start_time',
    checkInEndTime: 'checkin_end_time',
    checkInLastSentAt: 'checkin_last_sent_at',
  };
  const entries = Object.entries(input).filter(([key]) => key in allowed);
  if (entries.length === 0) return getSchedulerSettings(userId);

  const assignments: string[] = [];
  const values: unknown[] = [];
  for (const [key, value] of entries) {
    assignments.push(`${allowed[key]} = ?`);
    values.push(typeof value === 'boolean' ? (value ? 1 : 0) : value);
  }
  assignments.push('updated_at = ?');
  values.push(new Date().toISOString(), userId);

  await (await getSchedulerDb())
    .prepare(`UPDATE scheduler_settings SET ${assignments.join(', ')} WHERE user_id = ?`)
    .run(...values);
  return getSchedulerSettings(userId);
}

export async function getTasksForDate(date: string, userId = DEFAULT_USER_ID): Promise<SchedulerTask[]> {
  const rows = await (await getSchedulerDb())
    .prepare(`
      SELECT * FROM scheduler_tasks
      WHERE user_id = ? AND task_date = ?
      ORDER BY scheduled_at ASC, priority ASC, created_at ASC
    `)
    .all<TaskRow>(userId, date);
  return rows.map(mapTask);
}

export async function getAllSchedulerTasks(userId = DEFAULT_USER_ID): Promise<SchedulerTask[]> {
  const rows = await (await getSchedulerDb())
    .prepare(`
      SELECT * FROM scheduler_tasks
      WHERE user_id = ?
      ORDER BY task_date DESC, scheduled_at ASC, priority ASC, created_at ASC
    `)
    .all<TaskRow>(userId);
  return rows.map(mapTask);
}

export async function getDayPlan(planDate: string, userId = DEFAULT_USER_ID): Promise<SchedulerDayPlan> {
  const row = await (await getSchedulerDb())
    .prepare('SELECT * FROM scheduler_day_plans WHERE user_id = ? AND plan_date = ?')
    .get<DayPlanRow>(userId, planDate);
  return {
    userId,
    planDate,
    locked: Boolean(row?.locked_at),
    lockedAt: row?.locked_at ?? null,
    hourlyLastSentAt: row?.hourly_last_sent_at ?? null,
    updatedAt: row?.updated_at ?? new Date().toISOString(),
  };
}

export async function setDayPlanLocked(planDate: string, locked: boolean, userId = DEFAULT_USER_ID): Promise<SchedulerDayPlan> {
  const now = new Date().toISOString();
  await (await getSchedulerDb()).prepare(`
    INSERT INTO scheduler_day_plans (user_id, plan_date, locked_at, hourly_last_sent_at, updated_at)
    VALUES (?, ?, ?, NULL, ?)
    ON CONFLICT(user_id, plan_date) DO UPDATE SET
      locked_at = excluded.locked_at,
      hourly_last_sent_at = NULL,
      updated_at = excluded.updated_at
  `).run(userId, planDate, locked ? now : null, now);
  return getDayPlan(planDate, userId);
}

export async function markDayPlanHourlySent(planDate: string, sentAt = new Date().toISOString(), userId = DEFAULT_USER_ID): Promise<void> {
  await (await getSchedulerDb()).prepare(`
    UPDATE scheduler_day_plans
    SET hourly_last_sent_at = ?, updated_at = ?
    WHERE user_id = ? AND plan_date = ? AND locked_at IS NOT NULL
  `).run(sentAt, sentAt, userId, planDate);
}

export async function getTask(id: string, userId = DEFAULT_USER_ID): Promise<SchedulerTask | null> {
  const row = await (await getSchedulerDb())
    .prepare('SELECT * FROM scheduler_tasks WHERE id = ? AND user_id = ?')
    .get<TaskRow>(id, userId);
  return row ? mapTask(row) : null;
}

export async function createTask(input: CreateTaskInput, userId = DEFAULT_USER_ID): Promise<SchedulerTask> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await (await getSchedulerDb())
    .prepare(`
      INSERT INTO scheduler_tasks (
        id, user_id, title, details, task_date, start_time, end_time, end_at, scheduled_at,
        personality_id, status, priority, reminder_minutes, reminder_channel,
        reminder_sent_at, created_at, updated_at, completed_at, source_kind, goal_id, key_result_id, energy, estimated_minutes
      ) VALUES (
        @id, @userId, @title, @details, @taskDate, @startTime, @endTime, @endAt, @scheduledAt,
        @personalityId, 'planned', @priority, @reminderMinutes, @reminderChannel,
        NULL, @createdAt, @updatedAt, NULL, @sourceKind, @goalId, @keyResultId, @energy, @estimatedMinutes
      )
    `)
    .run({
      id,
      userId,
      title: input.title,
      details: input.details ?? '',
      taskDate: input.taskDate,
      startTime: input.startTime,
      endTime: input.endTime ?? null,
      endAt: input.endAt ?? null,
      scheduledAt: input.scheduledAt,
      personalityId: input.personalityId,
      priority: input.priority ?? 2,
      reminderMinutes: input.reminderMinutes ?? 15,
      reminderChannel: input.reminderChannel ?? 'both',
      sourceKind: input.sourceKind ?? 'manual',
      goalId: input.goalId ?? null,
      keyResultId: input.keyResultId ?? null,
      energy: input.energy ?? null,
      estimatedMinutes: input.estimatedMinutes ?? null,
      createdAt: now,
      updatedAt: now,
    });
  return await getTask(id, userId) as SchedulerTask;
}

export async function updateTask(id: string, input: UpdateTaskInput, userId = DEFAULT_USER_ID): Promise<SchedulerTask | null> {
  if (!await getTask(id, userId)) return null;

  const allowed: Record<string, string> = {
    title: 'title',
    details: 'details',
    taskDate: 'task_date',
    startTime: 'start_time',
    endTime: 'end_time',
    endAt: 'end_at',
    scheduledAt: 'scheduled_at',
    personalityId: 'personality_id',
    status: 'status',
    priority: 'priority',
    reminderMinutes: 'reminder_minutes',
    reminderChannel: 'reminder_channel',
    sourceKind: 'source_kind',
    goalId: 'goal_id',
    keyResultId: 'key_result_id',
    energy: 'energy',
    estimatedMinutes: 'estimated_minutes',
  };
  const assignments: string[] = [];
  const values: unknown[] = [];
  for (const [key, value] of Object.entries(input)) {
    if (!(key in allowed)) continue;
    assignments.push(`${allowed[key]} = ?`);
    values.push(value);
  }

  if (input.status === 'completed') {
    assignments.push('completed_at = ?');
    values.push(new Date().toISOString());
  } else if (input.status === 'planned' || input.status === 'skipped') {
    assignments.push('completed_at = NULL');
  }

  const reminderFields = ['title', 'taskDate', 'startTime', 'endTime', 'endAt', 'scheduledAt', 'personalityId', 'reminderMinutes', 'reminderChannel'];
  if (reminderFields.some((field) => field in input) || input.status === 'planned') {
    assignments.push('reminder_sent_at = NULL');
  }
  assignments.push('updated_at = ?');
  values.push(new Date().toISOString(), id, userId);

  await (await getSchedulerDb())
    .prepare(`UPDATE scheduler_tasks SET ${assignments.join(', ')} WHERE id = ? AND user_id = ?`)
    .run(...values);
  return getTask(id, userId);
}

export async function deleteTask(id: string, userId = DEFAULT_USER_ID): Promise<boolean> {
  const result = await (await getSchedulerDb())
    .prepare('DELETE FROM scheduler_tasks WHERE id = ? AND user_id = ?')
    .run(id, userId);
  return result.changes > 0;
}

export async function deleteTasksForDateBySource(
  taskDate: string,
  sourceKind: SchedulerTask['sourceKind'],
  userId = DEFAULT_USER_ID,
): Promise<number> {
  const result = await (await getSchedulerDb())
    .prepare('DELETE FROM scheduler_tasks WHERE user_id = ? AND task_date = ? AND source_kind = ?')
    .run(userId, taskDate, sourceKind);
  return result.changes;
}

export async function getPendingReminderTasks(now = new Date(), userId = DEFAULT_USER_ID): Promise<SchedulerTask[]> {
  const graceMs = 120 * 60_000;
  const lower = new Date(now.getTime() - graceMs).toISOString();
  const upper = new Date(now.getTime() + 24 * 60 * 60_000).toISOString();
  const rows = await (await getSchedulerDb())
    .prepare(`
      SELECT * FROM scheduler_tasks
      WHERE user_id = ?
        AND status = 'planned'
        AND reminder_sent_at IS NULL
        AND reminder_channel IN ('email', 'both')
        AND scheduled_at BETWEEN ? AND ?
      ORDER BY scheduled_at ASC
    `)
    .all<TaskRow>(userId, lower, upper);

  return rows.map(mapTask).filter((task) => {
    const scheduled = new Date(task.scheduledAt).getTime();
    const trigger = scheduled - task.reminderMinutes * 60_000;
    return now.getTime() >= trigger && now.getTime() <= scheduled + graceMs;
  });
}

export async function markReminderSent(id: string, sentAt = new Date().toISOString(), userId = DEFAULT_USER_ID): Promise<void> {
  await (await getSchedulerDb())
    .prepare('UPDATE scheduler_tasks SET reminder_sent_at = ?, updated_at = ? WHERE id = ? AND user_id = ?')
    .run(sentAt, sentAt, id, userId);
}

async function ensureDispatchClaimTable(db: AsyncDatabase): Promise<void> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS scheduler_dispatch_claims (
      claim_key TEXT PRIMARY KEY,
      claimed_at TEXT NOT NULL
    )
  `);
}

/** Atomically claims a dispatch slot. Returns false when another tick already owns it. */
export async function claimDispatchSlot(key: string, claimedAt = new Date().toISOString()): Promise<boolean> {
  const db = await getSchedulerDb();
  await ensureDispatchClaimTable(db);
  const result = await db.prepare(
    'INSERT OR IGNORE INTO scheduler_dispatch_claims (claim_key, claimed_at) VALUES (?, ?)'
  ).run(key, claimedAt);
  return result.changes > 0;
}

/** Releases a claim so a failed send can be retried on the next tick. */
export async function releaseDispatchSlot(key: string): Promise<void> {
  const db = await getSchedulerDb();
  await ensureDispatchClaimTable(db);
  await db.prepare('DELETE FROM scheduler_dispatch_claims WHERE claim_key = ?').run(key);
}

export async function markCheckInSent(sentAt = new Date().toISOString(), userId = DEFAULT_USER_ID): Promise<void> {
  await updateSchedulerSettings({ checkInLastSentAt: sentAt }, userId);
}

export async function getSchedulerSnapshot(date: string, userId = DEFAULT_USER_ID): Promise<SchedulerSnapshot> {
  const [tasks, personalities, settings, dayPlan] = await Promise.all([
    getTasksForDate(date, userId),
    getPersonalities(),
    getSchedulerSettings(userId),
    getDayPlan(date, userId),
  ]);
  return {
    date,
    tasks,
    personalities,
    settings,
    dayPlan,
    serverTime: new Date().toISOString(),
  };
}
