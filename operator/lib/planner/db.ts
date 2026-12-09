import crypto from 'crypto';
import { createTask, deleteTasksForDateBySource, getSchedulerDb, getTasksForDate, setDayPlanLocked } from '@/lib/scheduler/db';
import { SYSTEM_DESIGN_SEED, USER_DAILY_CLOCK, YC_DOMAIN_RADAR } from './curriculum';
import { computeLifePulse } from './pulse';
import type {
  BrainVerdictStatus,
  GoalStatus,
  JobApplication,
  JobApplicationStatus,
  KeyResultMetricType,
  KeyResultStatus,
  PlannerGoal,
  PlannerKeyResult,
  SecondBrainReport,
  SprintOutcome,
  StartupIdea,
  SystemDesignStatus,
  SystemDesignTopic,
  WarRoomDay,
  WarRoomMetrics,
  WarRoomSnapshot,
} from './types';

export function istTodayKey(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function addDaysIst(dateKey: string, delta: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

async function ensureColumn(table: string, column: string, def: string): Promise<void> {
  const db = await getSchedulerDb();
  const cols = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
  if (!cols.some((c) => c.name === column)) {
    await db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
  }
}

let initialized: Promise<void> | null = null;

async function ensureInitialized(): Promise<void> {
  if (initialized) return initialized;
  initialized = initializationPromise();
  return initialized;
}

async function initializationPromise(): Promise<void> {
  const db = await getSchedulerDb();
  if (process.env.TURSO_DATABASE_URL) {
    try {
      await Promise.all([
        db.prepare('SELECT block1_proof FROM war_room_days LIMIT 1').get(),
        db.prepare('SELECT 1 FROM system_design_topics LIMIT 1').get(),
        db.prepare('SELECT 1 FROM war_room_brain_logs LIMIT 1').get(),
        db.prepare('SELECT 1 FROM planner_goals LIMIT 1').get(),
      ]);
      return;
    } catch {
      // Schema or column missing — fall through to full DDL
    }
  }
  await db.exec(`
    CREATE TABLE IF NOT EXISTS war_room_days (
      date TEXT PRIMARY KEY,
      target_minutes INTEGER NOT NULL DEFAULT 150,
      logged_minutes INTEGER NOT NULL DEFAULT 0,
      block1_title TEXT NOT NULL,
      block1_minutes INTEGER NOT NULL DEFAULT 60,
      block1_done INTEGER NOT NULL DEFAULT 0,
      block2_title TEXT NOT NULL,
      block2_minutes INTEGER NOT NULL DEFAULT 60,
      block2_done INTEGER NOT NULL DEFAULT 0,
      block3_title TEXT NOT NULL,
      block3_minutes INTEGER NOT NULL DEFAULT 30,
      block3_done INTEGER NOT NULL DEFAULT 0,
      outcome TEXT NOT NULL DEFAULT 'pending',
      shipped_note TEXT NOT NULL DEFAULT '',
      tomorrow_lock TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_design_topics (
      id TEXT PRIMARY KEY,
      sort_order INTEGER NOT NULL,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      stack_mapping TEXT NOT NULL,
      tradeoffs TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'not_started',
      notes TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS job_applications (
      id TEXT PRIMARY KEY,
      company TEXT NOT NULL,
      role TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'LinkedIn',
      stack TEXT NOT NULL DEFAULT '.NET / Python / System Design',
      compensation TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'target',
      applied_date TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS startup_ideas (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      domain TEXT NOT NULL,
      pain_point TEXT NOT NULL DEFAULT '',
      outcome_model TEXT NOT NULL DEFAULT '',
      ai_verdict TEXT NOT NULL DEFAULT '',
      moat_score INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'exploring',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS war_room_brain_logs (
      date TEXT PRIMARY KEY,
      truth_score INTEGER NOT NULL DEFAULT 0,
      verdict_status TEXT NOT NULL DEFAULT 'drifting',
      morning_verdict TEXT NOT NULL DEFAULT '',
      bluff_flags_json TEXT NOT NULL DEFAULT '[]',
      carryover_left_json TEXT NOT NULL DEFAULT '[]',
      non_negotiables_json TEXT NOT NULL DEFAULT '[]',
      pattern_alert TEXT NOT NULL DEFAULT '',
      generated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS planner_goals (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      why TEXT NOT NULL DEFAULT '',
      deadline TEXT NOT NULL,
      priority INTEGER NOT NULL DEFAULT 2,
      success_metric TEXT NOT NULL DEFAULT '',
      target_value REAL NOT NULL DEFAULT 100,
      current_value REAL NOT NULL DEFAULT 0,
      confidence REAL NOT NULL DEFAULT 0.6,
      status TEXT NOT NULL DEFAULT 'active',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS planner_key_results (
      id TEXT PRIMARY KEY,
      goal_id TEXT NOT NULL REFERENCES planner_goals(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      metric_type TEXT NOT NULL DEFAULT 'count',
      unit TEXT NOT NULL DEFAULT '',
      baseline REAL NOT NULL DEFAULT 0,
      target REAL NOT NULL DEFAULT 1,
      current REAL NOT NULL DEFAULT 0,
      estimated_minutes INTEGER NOT NULL DEFAULT 60,
      energy TEXT NOT NULL DEFAULT 'medium',
      task_template TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      sort_order INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );
  `);

  await ensureColumn('war_room_days', 'block1_proof', "TEXT NOT NULL DEFAULT ''");
  await ensureColumn('war_room_days', 'block2_proof', "TEXT NOT NULL DEFAULT ''");
  await ensureColumn('war_room_days', 'block3_proof', "TEXT NOT NULL DEFAULT ''");

  const now = new Date().toISOString();
  for (const item of SYSTEM_DESIGN_SEED) {
    await db
      .prepare(`
        INSERT OR IGNORE INTO system_design_topics (
          id, sort_order, title, category, stack_mapping, tradeoffs, status, notes, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'not_started', '', ?)
      `)
      .run(
        item.id,
        item.sortOrder,
        item.title,
        item.category,
        item.stackMapping,
        item.tradeoffs,
        now,
      );
  }
}

type DayRow = {
  date: string;
  target_minutes: number;
  logged_minutes: number;
  block1_title: string;
  block1_minutes: number;
  block1_done: number;
  block1_proof?: string;
  block2_title: string;
  block2_minutes: number;
  block2_done: number;
  block2_proof?: string;
  block3_title: string;
  block3_minutes: number;
  block3_done: number;
  block3_proof?: string;
  outcome: SprintOutcome;
  shipped_note: string;
  tomorrow_lock: string;
  updated_at: string;
};

type BrainLogRow = {
  date: string;
  truth_score: number;
  verdict_status: BrainVerdictStatus;
  morning_verdict: string;
  bluff_flags_json: string;
  carryover_left_json: string;
  non_negotiables_json: string;
  pattern_alert: string;
  generated_at: string;
};

type TopicRow = {
  id: string;
  sort_order: number;
  title: string;
  category: string;
  stack_mapping: string;
  tradeoffs: string;
  status: SystemDesignStatus;
  notes: string;
  updated_at: string;
};

type JobRow = {
  id: string;
  company: string;
  role: string;
  source: string;
  stack: string;
  compensation: string;
  url: string;
  status: JobApplicationStatus;
  applied_date: string;
  notes: string;
  updated_at: string;
};

type IdeaRow = {
  id: string;
  title: string;
  domain: string;
  pain_point: string;
  outcome_model: string;
  ai_verdict: string;
  moat_score: number;
  status: StartupIdea['status'];
  created_at: string;
};

type GoalRow = {
  id: string;
  title: string;
  why: string;
  deadline: string;
  priority: 1 | 2 | 3;
  success_metric: string;
  target_value: number;
  current_value: number;
  confidence: number;
  status: GoalStatus;
  updated_at: string;
};

type KeyResultRow = {
  id: string;
  goal_id: string;
  title: string;
  metric_type: KeyResultMetricType;
  unit: string;
  baseline: number;
  target: number;
  current: number;
  estimated_minutes: number;
  energy: PlannerKeyResult['energy'];
  task_template: string;
  status: KeyResultStatus;
  sort_order: number;
  updated_at: string;
};

function mapDay(row: DayRow): WarRoomDay {
  return {
    date: row.date,
    targetMinutes: Number(row.target_minutes ?? 150),
    loggedMinutes: Number(row.logged_minutes ?? 0),
    block1Title: row.block1_title,
    block1Minutes: Number(row.block1_minutes ?? 60),
    block1Done: Boolean(row.block1_done),
    block1Proof: row.block1_proof ?? '',
    block2Title: row.block2_title,
    block2Minutes: Number(row.block2_minutes ?? 60),
    block2Done: Boolean(row.block2_done),
    block2Proof: row.block2_proof ?? '',
    block3Title: row.block3_title,
    block3Minutes: Number(row.block3_minutes ?? 30),
    block3Done: Boolean(row.block3_done),
    block3Proof: row.block3_proof ?? '',
    outcome: row.outcome,
    shippedNote: row.shipped_note,
    tomorrowLock: row.tomorrow_lock,
    updatedAt: row.updated_at,
  };
}

function mapBrainLog(row: BrainLogRow): SecondBrainReport {
  const parseList = (raw: string): string[] => {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  };
  return {
    date: row.date,
    truthScore: Number(row.truth_score ?? 0),
    verdictStatus: row.verdict_status,
    morningVerdict: row.morning_verdict,
    bluffFlags: parseList(row.bluff_flags_json),
    carryoverLeft: parseList(row.carryover_left_json),
    todaysNonNegotiables: parseList(row.non_negotiables_json),
    patternAlert: row.pattern_alert,
    generatedAt: row.generated_at,
  };
}

function mapTopic(row: TopicRow): SystemDesignTopic {
  return {
    id: row.id,
    sortOrder: Number(row.sort_order),
    title: row.title,
    category: row.category,
    stackMapping: row.stack_mapping,
    tradeoffs: row.tradeoffs,
    status: row.status,
    notes: row.notes,
    updatedAt: row.updated_at,
  };
}

function mapJob(row: JobRow): JobApplication {
  return {
    id: row.id,
    company: row.company,
    role: row.role,
    source: row.source,
    stack: row.stack,
    compensation: row.compensation,
    url: row.url,
    status: row.status,
    appliedDate: row.applied_date,
    notes: row.notes,
    updatedAt: row.updated_at,
  };
}

function mapIdea(row: IdeaRow): StartupIdea {
  return {
    id: row.id,
    title: row.title,
    domain: row.domain,
    painPoint: row.pain_point,
    outcomeModel: row.outcome_model,
    aiVerdict: row.ai_verdict,
    moatScore: Number(row.moat_score ?? 0),
    status: row.status,
    createdAt: row.created_at,
  };
}

function mapKeyResult(row: KeyResultRow): PlannerKeyResult {
  return {
    id: row.id,
    goalId: row.goal_id,
    title: row.title,
    metricType: row.metric_type,
    unit: row.unit,
    baseline: Number(row.baseline ?? 0),
    target: Number(row.target ?? 0),
    current: Number(row.current ?? 0),
    estimatedMinutes: Math.max(15, Number(row.estimated_minutes ?? 60)),
    energy: row.energy ?? 'medium',
    taskTemplate: row.task_template ?? '',
    status: row.status,
    sortOrder: Number(row.sort_order ?? 1),
    updatedAt: row.updated_at,
  };
}

function mapGoal(row: GoalRow, keyResults: PlannerKeyResult[]): PlannerGoal {
  return {
    id: row.id,
    title: row.title,
    why: row.why,
    deadline: row.deadline,
    priority: row.priority,
    successMetric: row.success_metric,
    targetValue: Number(row.target_value ?? 100),
    currentValue: Number(row.current_value ?? 0),
    confidence: Number(row.confidence ?? 0.6),
    status: row.status,
    keyResults,
    updatedAt: row.updated_at,
  };
}

export async function listPlannerGoals(): Promise<PlannerGoal[]> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const [goals, keyResults] = await Promise.all([
    db.prepare('SELECT * FROM planner_goals ORDER BY status ASC, priority ASC, deadline ASC, updated_at DESC').all<GoalRow>(),
    db.prepare('SELECT * FROM planner_key_results ORDER BY goal_id ASC, sort_order ASC, updated_at DESC').all<KeyResultRow>(),
  ]);
  const byGoal = new Map<string, PlannerKeyResult[]>();
  for (const row of keyResults) {
    const list = byGoal.get(row.goal_id) ?? [];
    list.push(mapKeyResult(row));
    byGoal.set(row.goal_id, list);
  }
  return goals.map((goal) => mapGoal(goal, byGoal.get(goal.id) ?? []));
}

export async function createPlannerGoal(input: {
  title: string;
  why?: string;
  deadline: string;
  priority?: 1 | 2 | 3;
  successMetric?: string;
  targetValue?: number;
  currentValue?: number;
  confidence?: number;
}): Promise<PlannerGoal> {
  await ensureInitialized();
  const active = (await listPlannerGoals()).filter((goal) => goal.status === 'active');
  if (active.length >= 3) throw new Error('Keep only 3 active goals at once. Pause or complete one first.');
  const db = await getSchedulerDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.prepare(`
    INSERT INTO planner_goals (
      id, title, why, deadline, priority, success_metric, target_value, current_value, confidence, status, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)
  `).run(
    id,
    input.title.trim(),
    input.why?.trim() ?? '',
    input.deadline,
    input.priority ?? 2,
    input.successMetric?.trim() ?? '',
    Number.isFinite(input.targetValue) ? input.targetValue : 100,
    Number.isFinite(input.currentValue) ? input.currentValue : 0,
    Math.max(0.05, Math.min(1, input.confidence ?? 0.6)),
    now,
  );
  const created = (await listPlannerGoals()).find((goal) => goal.id === id);
  if (!created) throw new Error('Failed to create goal.');
  return created;
}

export async function updatePlannerGoal(id: string, patch: Partial<{
  title: string;
  why: string;
  deadline: string;
  priority: 1 | 2 | 3;
  successMetric: string;
  targetValue: number;
  currentValue: number;
  confidence: number;
  status: GoalStatus;
}>): Promise<PlannerGoal> {
  await ensureInitialized();
  const existing = (await listPlannerGoals()).find((goal) => goal.id === id);
  if (!existing) throw new Error('Goal not found.');
  if (patch.status === 'active' && existing.status !== 'active') {
    const activeOthers = (await listPlannerGoals()).filter((goal) => goal.status === 'active' && goal.id !== id);
    if (activeOthers.length >= 3) throw new Error('Only 3 goals can stay active. Pause one first.');
  }
  const db = await getSchedulerDb();
  const updates: string[] = [];
  const values: unknown[] = [];
  const map: Record<string, string> = {
    title: 'title',
    why: 'why',
    deadline: 'deadline',
    priority: 'priority',
    successMetric: 'success_metric',
    targetValue: 'target_value',
    currentValue: 'current_value',
    confidence: 'confidence',
    status: 'status',
  };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || !(key in map)) continue;
    updates.push(`${map[key]} = ?`);
    if (key === 'confidence') {
      values.push(Math.max(0.05, Math.min(1, Number(value))));
      continue;
    }
    values.push(typeof value === 'string' ? value.trim() : value);
  }
  updates.push('updated_at = ?');
  values.push(new Date().toISOString(), id);
  await db.prepare(`UPDATE planner_goals SET ${updates.join(', ')} WHERE id = ?`).run(...values);
  const updated = (await listPlannerGoals()).find((goal) => goal.id === id);
  if (!updated) throw new Error('Goal not found after update.');
  return updated;
}

export async function deletePlannerGoal(id: string): Promise<void> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  await db.prepare('DELETE FROM planner_key_results WHERE goal_id = ?').run(id);
  await db.prepare('DELETE FROM planner_goals WHERE id = ?').run(id);
}

export async function createPlannerKeyResult(input: {
  goalId: string;
  title: string;
  metricType?: KeyResultMetricType;
  unit?: string;
  baseline?: number;
  target?: number;
  current?: number;
  estimatedMinutes?: number;
  energy?: PlannerKeyResult['energy'];
  taskTemplate?: string;
}): Promise<PlannerKeyResult> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const parent = (await listPlannerGoals()).find((goal) => goal.id === input.goalId);
  if (!parent) throw new Error('Goal not found.');
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const nextOrder = (parent.keyResults.at(-1)?.sortOrder ?? 0) + 1;
  await db.prepare(`
    INSERT INTO planner_key_results (
      id, goal_id, title, metric_type, unit, baseline, target, current, estimated_minutes, energy, task_template, status, sort_order, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
  `).run(
    id,
    input.goalId,
    input.title.trim(),
    input.metricType ?? 'count',
    input.unit?.trim() ?? '',
    Number.isFinite(input.baseline) ? input.baseline : 0,
    Number.isFinite(input.target) ? input.target : 1,
    Number.isFinite(input.current) ? input.current : 0,
    Math.max(15, Math.min(180, Math.round(input.estimatedMinutes ?? 60))),
    input.energy ?? 'medium',
    input.taskTemplate?.trim() || input.title.trim(),
    nextOrder,
    now,
  );
  const goal = (await listPlannerGoals()).find((item) => item.id === input.goalId);
  const created = goal?.keyResults.find((item) => item.id === id);
  if (!created) throw new Error('Failed to create key result.');
  return created;
}

export async function updatePlannerKeyResult(id: string, patch: Partial<{
  title: string;
  metricType: KeyResultMetricType;
  unit: string;
  baseline: number;
  target: number;
  current: number;
  estimatedMinutes: number;
  energy: PlannerKeyResult['energy'];
  taskTemplate: string;
  status: KeyResultStatus;
}>): Promise<PlannerKeyResult> {
  await ensureInitialized();
  const goals = await listPlannerGoals();
  const existing = goals.flatMap((goal) => goal.keyResults).find((item) => item.id === id);
  if (!existing) throw new Error('Key result not found.');
  const db = await getSchedulerDb();
  const updates: string[] = [];
  const values: unknown[] = [];
  const map: Record<string, string> = {
    title: 'title',
    metricType: 'metric_type',
    unit: 'unit',
    baseline: 'baseline',
    target: 'target',
    current: 'current',
    estimatedMinutes: 'estimated_minutes',
    energy: 'energy',
    taskTemplate: 'task_template',
    status: 'status',
  };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || !(key in map)) continue;
    updates.push(`${map[key]} = ?`);
    if (key === 'estimatedMinutes') {
      values.push(Math.max(15, Math.min(180, Math.round(Number(value)))));
      continue;
    }
    values.push(typeof value === 'string' ? value.trim() : value);
  }
  updates.push('updated_at = ?');
  values.push(new Date().toISOString(), id);
  await db.prepare(`UPDATE planner_key_results SET ${updates.join(', ')} WHERE id = ?`).run(...values);
  const updated = (await listPlannerGoals()).flatMap((goal) => goal.keyResults).find((item) => item.id === id);
  if (!updated) throw new Error('Key result not found after update.');
  return updated;
}

export async function deletePlannerKeyResult(id: string): Promise<void> {
  await ensureInitialized();
  await (await getSchedulerDb()).prepare('DELETE FROM planner_key_results WHERE id = ?').run(id);
}

function scoreKeyResult(goal: PlannerGoal, kr: PlannerKeyResult, today: string): number {
  if (goal.status !== 'active' || kr.status !== 'active') return -Infinity;
  const progressRatio = kr.target === kr.baseline ? 1 : (kr.current - kr.baseline) / (kr.target - kr.baseline);
  const remainingRatio = 1 - Math.max(0, Math.min(1, progressRatio));
  const deadlineDays = Math.max(0, Math.ceil((new Date(`${goal.deadline}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) / 86400000));
  const urgency = deadlineDays <= 0 ? 3 : deadlineDays <= 7 ? 2 : deadlineDays <= 21 ? 1 : 0;
  const goalWeight = goal.priority === 1 ? 3 : goal.priority === 2 ? 2 : 1;
  const energyPenalty = kr.energy === 'high' ? 0.15 : kr.energy === 'low' ? 0.05 : 0;
  return goalWeight * 10 + urgency * 6 + remainingRatio * 8 + goal.confidence * 3 - energyPenalty;
}

export async function autoSchedulePlannerGoals(date = istTodayKey()): Promise<{ tasksCreated: number }> {
  await ensureInitialized();
  const goals = await listPlannerGoals();
  const activeGoals = goals.filter((goal) => goal.status === 'active').slice(0, 3);
  if (activeGoals.length === 0) throw new Error('Create at least one active goal first.');

  const candidates = activeGoals
    .flatMap((goal) => goal.keyResults.map((kr) => ({ goal, kr, score: scoreKeyResult(goal, kr, date) })))
    .filter((item) => Number.isFinite(item.score))
    .sort((a, b) => b.score - a.score);
  if (candidates.length === 0) throw new Error('Add at least one active key result to an active goal first.');

  // First promise: every active goal gets one slot. Then fill any spare slots by score.
  const chosen: typeof candidates = [];
  const coveredGoalIds = new Set<string>();
  for (const item of candidates) {
    if (chosen.length >= 3) break;
    if (coveredGoalIds.has(item.goal.id)) continue;
    chosen.push(item);
    coveredGoalIds.add(item.goal.id);
  }
  if (chosen.length < 3) {
    const chosenKrIds = new Set(chosen.map((item) => item.kr.id));
    for (const item of candidates) {
      if (chosen.length >= 3) break;
      if (chosenKrIds.has(item.kr.id)) continue;
      chosen.push(item);
      chosenKrIds.add(item.kr.id);
    }
  }
  const slots = [
    { startTime: '21:45', minutes: 60 },
    { startTime: '22:45', minutes: 60 },
    { startTime: '23:45', minutes: 30 },
  ];

  await deleteTasksForDateBySource(date, 'auto_goal');
  for (let i = 0; i < chosen.length; i += 1) {
    const item = chosen[i];
    const slot = slots[i];
    const duration = Math.min(slot.minutes, Math.max(15, item.kr.estimatedMinutes || slot.minutes));
    const scheduledAt = new Date(`${date}T${slot.startTime}:00+05:30`);
    const end = new Date(scheduledAt.getTime() + duration * 60_000);
    const [slotHour, slotMinute] = slot.startTime.split(':').map(Number);
    const endMinutes = slotHour * 60 + slotMinute + duration;
    const endTime = `${String(Math.floor(endMinutes / 60) % 24).padStart(2, '0')}:${String(endMinutes % 60).padStart(2, '0')}`;
    const taskTitle = item.kr.taskTemplate?.trim() || `${item.goal.title}: ${item.kr.title}`;
    const details = `Goal: ${item.goal.title}\nKR: ${item.kr.title}\nWhy: ${item.goal.why || item.goal.successMetric || 'Moves the active quarter goal forward.'}`;
    await createTask({
      title: taskTitle.slice(0, 140),
      details,
      taskDate: date,
      startTime: slot.startTime,
      endTime,
      endAt: end.toISOString(),
      scheduledAt: scheduledAt.toISOString(),
      personalityId: 'builder',
      priority: item.goal.priority,
      reminderMinutes: 10,
      reminderChannel: 'both',
      sourceKind: 'auto_goal',
      goalId: item.goal.id,
      keyResultId: item.kr.id,
      energy: item.kr.energy,
      estimatedMinutes: duration,
    });
  }
  await setDayPlanLocked(date, true);
  return { tasksCreated: chosen.length };
}

/**
 * Idempotent daily wrapper for the cron tick: schedules goal tasks once per day,
 * never deletes or recreates tasks that already exist for that date.
 */
export async function ensurePlannerGoalsScheduled(
  date = istTodayKey(),
): Promise<{ tasksCreated: number; alreadyScheduled: boolean; reason?: string }> {
  await ensureInitialized();
  const goals = await listPlannerGoals();
  const activeGoals = goals.filter((goal) => goal.status === 'active');
  if (activeGoals.length === 0) {
    return { tasksCreated: 0, alreadyScheduled: false, reason: 'No active goals.' };
  }
  const hasActiveKeyResult = activeGoals.some((goal) =>
    goal.keyResults.some((kr) => kr.status === 'active'),
  );
  if (!hasActiveKeyResult) {
    return { tasksCreated: 0, alreadyScheduled: false, reason: 'No active key results.' };
  }
  const existing = (await getTasksForDate(date)).filter((task) => task.sourceKind === 'auto_goal');
  if (existing.length > 0) {
    return { tasksCreated: 0, alreadyScheduled: true };
  }
  const result = await autoSchedulePlannerGoals(date);
  return { tasksCreated: result.tasksCreated, alreadyScheduled: false };
}

export async function listSystemDesignTopics(): Promise<SystemDesignTopic[]> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const rows = await db
    .prepare('SELECT * FROM system_design_topics ORDER BY sort_order ASC')
    .all<TopicRow>();
  return rows.map(mapTopic);
}

export async function getOrCreateWarRoomDay(date = istTodayKey()): Promise<WarRoomDay> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const existing = await db
    .prepare('SELECT * FROM war_room_days WHERE date = ?')
    .get<DayRow>(date);
  if (existing) return mapDay(existing);

  const topics = await listSystemDesignTopics();
  const nextTopic = topics.find((t) => t.status !== 'interview_ready') ?? topics[0];
  const yesterday = await db
    .prepare('SELECT * FROM war_room_days WHERE date = ?')
    .get<DayRow>(addDaysIst(date, -1));

  const block1Title = nextTopic
    ? `System Design: ${nextTopic.title}`
    : 'System Design Architecture Drill';
  const block2Title = yesterday?.tomorrow_lock?.trim()
    ? yesterday.tomorrow_lock.trim()
    : 'Build / Code: .NET & Python Concurrency + Interview Proof';
  const block3Title = '5 Targeted Job Applies / Referral DMs + 1 YC Signal Note';
  const now = new Date().toISOString();

  await db
    .prepare(`
      INSERT INTO war_room_days (
        date, target_minutes, logged_minutes,
        block1_title, block1_minutes, block1_done,
        block2_title, block2_minutes, block2_done,
        block3_title, block3_minutes, block3_done,
        outcome, shipped_note, tomorrow_lock, updated_at
      ) VALUES (?, 150, 0, ?, 60, 0, ?, 60, 0, ?, 30, 0, 'pending', '', '', ?)
    `)
    .run(date, block1Title, block2Title, block3Title, now);

  const created = await db.prepare('SELECT * FROM war_room_days WHERE date = ?').get<DayRow>(date);
  if (!created) throw new Error('Failed to create War Room day.');
  return mapDay(created);
}

export async function updateWarRoomDay(
  date: string,
  patch: Partial<Omit<WarRoomDay, 'date' | 'updatedAt'>>,
): Promise<WarRoomDay> {
  const current = await getOrCreateWarRoomDay(date);
  const db = await getSchedulerDb();
  const now = new Date().toISOString();

  const b1Done = patch.block1Done ?? current.block1Done;
  const b2Done = patch.block2Done ?? current.block2Done;
  const b3Done = patch.block3Done ?? current.block3Done;
  const b1Min = patch.block1Minutes ?? current.block1Minutes;
  const b2Min = patch.block2Minutes ?? current.block2Minutes;
  const b3Min = patch.block3Minutes ?? current.block3Minutes;

  const computedMinutes =
    patch.loggedMinutes !== undefined
      ? Math.max(0, Number(patch.loggedMinutes) || 0)
      : Math.max(
          current.loggedMinutes,
          (b1Done ? b1Min : 0) + (b2Done ? b2Min : 0) + (b3Done ? b3Min : 0),
        );

  let nextOutcome = patch.outcome ?? current.outcome;
  if (patch.outcome === undefined && b1Done && b2Done && b3Done && current.outcome === 'pending') {
    nextOutcome = 'shipped';
  }

  await db
    .prepare(`
      UPDATE war_room_days SET
        target_minutes = ?,
        logged_minutes = ?,
        block1_title = ?, block1_minutes = ?, block1_done = ?, block1_proof = ?,
        block2_title = ?, block2_minutes = ?, block2_done = ?, block2_proof = ?,
        block3_title = ?, block3_minutes = ?, block3_done = ?, block3_proof = ?,
        outcome = ?,
        shipped_note = ?,
        tomorrow_lock = ?,
        updated_at = ?
      WHERE date = ?
    `)
    .run(
      patch.targetMinutes ?? current.targetMinutes,
      computedMinutes,
      patch.block1Title !== undefined ? patch.block1Title.trim() : current.block1Title,
      b1Min,
      b1Done ? 1 : 0,
      patch.block1Proof !== undefined ? patch.block1Proof.trim() : current.block1Proof,
      patch.block2Title !== undefined ? patch.block2Title.trim() : current.block2Title,
      b2Min,
      b2Done ? 1 : 0,
      patch.block2Proof !== undefined ? patch.block2Proof.trim() : current.block2Proof,
      patch.block3Title !== undefined ? patch.block3Title.trim() : current.block3Title,
      b3Min,
      b3Done ? 1 : 0,
      patch.block3Proof !== undefined ? patch.block3Proof.trim() : current.block3Proof,
      nextOutcome,
      patch.shippedNote !== undefined ? patch.shippedNote.trim() : current.shippedNote,
      patch.tomorrowLock !== undefined ? patch.tomorrowLock.trim() : current.tomorrowLock,
      now,
      date,
    );

  return getOrCreateWarRoomDay(date);
}

export async function saveSecondBrainReport(report: SecondBrainReport): Promise<void> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  await db
    .prepare(`
      INSERT OR REPLACE INTO war_room_brain_logs (
        date, truth_score, verdict_status, morning_verdict,
        bluff_flags_json, carryover_left_json, non_negotiables_json,
        pattern_alert, generated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      report.date,
      report.truthScore,
      report.verdictStatus,
      report.morningVerdict,
      JSON.stringify(report.bluffFlags),
      JSON.stringify(report.carryoverLeft),
      JSON.stringify(report.todaysNonNegotiables),
      report.patternAlert,
      report.generatedAt,
    );
}

export async function getLatestSecondBrainReport(date?: string): Promise<SecondBrainReport | null> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  if (date) {
    const exact = await db
      .prepare('SELECT * FROM war_room_brain_logs WHERE date = ?')
      .get<BrainLogRow>(date);
    if (exact) return mapBrainLog(exact);
  }
  const latest = await db
    .prepare('SELECT * FROM war_room_brain_logs ORDER BY date DESC LIMIT 1')
    .get<BrainLogRow>();
  return latest ? mapBrainLog(latest) : null;
}

export async function listRecentBrainReports(limit = 5): Promise<SecondBrainReport[]> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const rows = await db
    .prepare('SELECT * FROM war_room_brain_logs ORDER BY date DESC LIMIT ?')
    .all<BrainLogRow>(limit);
  return rows.map(mapBrainLog);
}

export async function updateSystemDesignTopic(
  id: string,
  patch: { status?: SystemDesignStatus; notes?: string },
): Promise<SystemDesignTopic> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const existing = await db.prepare('SELECT * FROM system_design_topics WHERE id = ?').get<TopicRow>(id);
  if (!existing) throw new Error('System Design topic not found.');
  const now = new Date().toISOString();
  await db
    .prepare('UPDATE system_design_topics SET status = ?, notes = ?, updated_at = ? WHERE id = ?')
    .run(
      patch.status ?? existing.status,
      patch.notes !== undefined ? patch.notes : existing.notes,
      now,
      id,
    );
  const updated = await db.prepare('SELECT * FROM system_design_topics WHERE id = ?').get<TopicRow>(id);
  if (!updated) throw new Error('Topic missing after update.');
  return mapTopic(updated);
}

export async function listJobApplications(): Promise<JobApplication[]> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const rows = await db
    .prepare('SELECT * FROM job_applications ORDER BY updated_at DESC')
    .all<JobRow>();
  return rows.map(mapJob);
}

export async function createJobApplication(input: {
  company: string;
  role: string;
  source?: string;
  stack?: string;
  compensation?: string;
  url?: string;
  status?: JobApplicationStatus;
  appliedDate?: string;
  notes?: string;
}): Promise<JobApplication> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const status = input.status ?? 'applied';
  const appliedDate =
    input.appliedDate && /^\d{4}-\d{2}-\d{2}$/.test(input.appliedDate)
      ? input.appliedDate
      : status === 'target'
        ? ''
        : istTodayKey();

  await db
    .prepare(`
      INSERT INTO job_applications (
        id, company, role, source, stack, compensation, url, status, applied_date, notes, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      id,
      String(input.company ?? '').trim() || 'Target Company',
      String(input.role ?? '').trim() || 'Backend / Systems Engineer',
      String(input.source ?? 'LinkedIn').trim(),
      String(input.stack ?? 'C# / .NET / Python').trim(),
      String(input.compensation ?? '').trim(),
      String(input.url ?? '').trim(),
      status,
      appliedDate,
      String(input.notes ?? '').trim(),
      now,
    );

  const row = await db.prepare('SELECT * FROM job_applications WHERE id = ?').get<JobRow>(id);
  if (!row) throw new Error('Failed to create job application.');
  return mapJob(row);
}

export async function updateJobApplicationStatus(
  id: string,
  status: JobApplicationStatus,
  notes?: string,
): Promise<void> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const existing = await db.prepare('SELECT * FROM job_applications WHERE id = ?').get<JobRow>(id);
  if (!existing) throw new Error('Application not found.');
  const appliedDate =
    !existing.applied_date && status !== 'target' ? istTodayKey() : existing.applied_date;
  await db
    .prepare('UPDATE job_applications SET status = ?, applied_date = ?, notes = ?, updated_at = ? WHERE id = ?')
    .run(status, appliedDate, notes !== undefined ? notes : existing.notes, new Date().toISOString(), id);
}

export async function deleteJobApplication(id: string): Promise<void> {
  await ensureInitialized();
  await (await getSchedulerDb()).prepare('DELETE FROM job_applications WHERE id = ?').run(id);
}

export async function listStartupIdeas(): Promise<StartupIdea[]> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const rows = await db
    .prepare('SELECT * FROM startup_ideas ORDER BY created_at DESC')
    .all<IdeaRow>();
  return rows.map(mapIdea);
}

export async function createStartupIdea(input: {
  title: string;
  domain: string;
  painPoint: string;
  outcomeModel: string;
  aiVerdict: string;
  moatScore: number;
  status?: StartupIdea['status'];
}): Promise<StartupIdea> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db
    .prepare(`
      INSERT INTO startup_ideas (
        id, title, domain, pain_point, outcome_model, ai_verdict, moat_score, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      id,
      input.title.trim(),
      input.domain.trim(),
      input.painPoint.trim(),
      input.outcomeModel.trim(),
      input.aiVerdict.trim(),
      Math.min(10, Math.max(0, Math.round(input.moatScore || 0))),
      input.status ?? 'exploring',
      now,
    );
  const row = await db.prepare('SELECT * FROM startup_ideas WHERE id = ?').get<IdeaRow>(id);
  if (!row) throw new Error('Failed to save startup idea.');
  return mapIdea(row);
}

export async function deleteStartupIdea(id: string): Promise<void> {
  await ensureInitialized();
  await (await getSchedulerDb()).prepare('DELETE FROM startup_ideas WHERE id = ?').run(id);
}

export async function getWarRoomSnapshot(targetDate = istTodayKey()): Promise<WarRoomSnapshot> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const day = await getOrCreateWarRoomDay(targetDate);
  const [tasks, goals, recentRows, topics, jobs, ideas] = await Promise.all([
    getTasksForDate(targetDate),
    listPlannerGoals(),
    db.prepare('SELECT * FROM war_room_days ORDER BY date DESC LIMIT 14').all<DayRow>(),
    listSystemDesignTopics(),
    listJobApplications(),
    listStartupIdeas(),
  ]);

  const recentDays = recentRows.map(mapDay);

  // Compute doomscroll-free streak backwards from today/yesterday
  let streak = 0;
  const byDate = new Map(recentDays.map((d) => [d.date, d]));
  let cursor = targetDate;
  for (let i = 0; i < 30; i += 1) {
    const rec = byDate.get(cursor);
    if (!rec) {
      if (i === 0) {
        cursor = addDaysIst(cursor, -1);
        continue;
      }
      break;
    }
    if (rec.outcome === 'shipped' || rec.outcome === 'partial') {
      streak += 1;
      cursor = addDaysIst(cursor, -1);
    } else if (i === 0 && rec.outcome === 'pending') {
      cursor = addDaysIst(cursor, -1);
    } else {
      break;
    }
  }

  const weekAgo = addDaysIst(targetDate, -6);
  const weeklyFocusMinutes = recentDays
    .filter((d) => d.date >= weekAgo && d.date <= targetDate)
    .reduce((sum, d) => sum + d.loggedMinutes, 0);

  const systemDesignReadyCount = topics.filter(
    (t) => t.status === 'practiced' || t.status === 'interview_ready',
  ).length;

  const activeJobApplicationsCount = jobs.filter(
    (j) => j.status !== 'rejected',
  ).length;

  const appliedThisWeekCount = jobs.filter(
    (j) => j.appliedDate >= weekAgo && j.appliedDate <= targetDate,
  ).length;

  const metrics: WarRoomMetrics = {
    doomscrollFreeStreak: streak,
    weeklyFocusMinutes,
    weeklyTargetMinutes: 7 * 150, // 2.5h/day * 7 = 1050 mins
    systemDesignReadyCount,
    systemDesignTotalCount: topics.length,
    activeJobApplicationsCount,
    appliedThisWeekCount,
  };

  const [lifePulse, brainReport] = await Promise.all([
    computeLifePulse({
      today: targetDate,
      day,
      recentDays,
      topics,
      jobs,
    }),
    getLatestSecondBrainReport(targetDate),
  ]);

  return {
    today: targetDate,
    day,
    clockBlocks: USER_DAILY_CLOCK,
    tasks,
    goals,
    recentDays,
    systemDesignTopics: topics,
    jobApplications: jobs,
    startupIdeas: ideas,
    ycDomains: YC_DOMAIN_RADAR,
    metrics,
    lifePulse,
    brainReport,
    aiConfigured: Boolean(process.env.OPENAI_API_KEY),
  };
}

export async function buildWarRoomAiContext(): Promise<string> {
  const snap = await getWarRoomSnapshot();
  return JSON.stringify({
    today: snap.today,
    dailyCommitmentMinutes: snap.day.targetMinutes,
    todaySprint: {
      loggedMinutes: snap.day.loggedMinutes,
      outcome: snap.day.outcome,
      block1: { title: snap.day.block1Title, done: snap.day.block1Done, proof: snap.day.block1Proof },
      block2: { title: snap.day.block2Title, done: snap.day.block2Done, proof: snap.day.block2Proof },
      block3: { title: snap.day.block3Title, done: snap.day.block3Done, proof: snap.day.block3Proof },
      tomorrowLock: snap.day.tomorrowLock,
    },
    lifePulse: snap.lifePulse,
    latestBrainReport: snap.brainReport,
    metrics: snap.metrics,
    nextSystemDesignTopics: snap.systemDesignTopics
      .filter((t) => t.status !== 'interview_ready')
      .slice(0, 4)
      .map((t) => ({ id: t.id, title: t.title, status: t.status })),
    activeJobs: snap.jobApplications.slice(0, 10).map((j) => ({
      company: j.company,
      role: j.role,
      status: j.status,
      source: j.source,
    })),
    startupIdeas: snap.startupIdeas.slice(0, 5).map((i) => ({
      title: i.title,
      domain: i.domain,
      moatScore: i.moatScore,
      status: i.status,
    })),
  });
}
