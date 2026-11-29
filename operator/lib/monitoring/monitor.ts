import crypto from 'crypto';
import { Resend } from 'resend';
import { callOpenAI } from '@/lib/ai/openai';
import { getCareerRoadmap, type CareerLogEntry } from '@/lib/careerRoadmap';
import { getFinanceData } from '@/lib/financeData';
import { sendWithConnectedGmail } from '@/lib/google/gmail';
import { getGymOsSnapshot } from '@/lib/gym/db';
import { getGymReminderSettings } from '@/lib/gym/reminderStore';
import { getTechRadar } from '@/lib/radar/techRadar';
import { getSchedulerDb, getSchedulerSettings, getTasksForDate } from '@/lib/scheduler/db';

export type AlertSeverity = 'info' | 'warning' | 'priority';
export type AlertKind = 'budget' | 'career' | 'briefing' | 'system';

export interface MonitoringAlert {
  id: string;
  kind: AlertKind;
  severity: AlertSeverity;
  title: string;
  body: string;
  dedupeKey: string;
  emailSent: boolean;
  dismissed: boolean;
  createdAt: string;
}

export interface CareerStreakSummary {
  currentStreak: number;
  loggedToday: boolean;
  totalLogs: number;
}

export interface MonitoringSnapshot {
  lastTickAt: string | null;
  tickCount: number;
  subsystems: Record<string, unknown>;
  careerStreak: CareerStreakSummary;
  alerts: MonitoringAlert[];
}

type AlertRow = {
  id: string;
  kind: AlertKind;
  severity: AlertSeverity;
  title: string;
  body: string;
  dedupe_key: string;
  email_sent: number;
  dismissed: number;
  created_at: string;
};

type HeartbeatRow = {
  id: string;
  last_tick_at: string | null;
  tick_count: number;
  status_json: string | null;
};

let initialized: Promise<void> | null = null;

async function ensureMonitoringTables(): Promise<void> {
  if (initialized) return initialized;
  initialized = (async () => {
    const db = await getSchedulerDb();
    await db.exec(`
      CREATE TABLE IF NOT EXISTS monitoring_heartbeats (
        id TEXT PRIMARY KEY,
        last_tick_at TEXT,
        tick_count INTEGER NOT NULL DEFAULT 0,
        status_json TEXT
      );

      CREATE TABLE IF NOT EXISTS monitoring_alerts (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        severity TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        dedupe_key TEXT NOT NULL UNIQUE,
        email_sent INTEGER NOT NULL DEFAULT 0,
        dismissed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_monitoring_alerts_active
        ON monitoring_alerts(dismissed, created_at DESC);
    `);
  })();
  return initialized;
}

function istParts(now: Date): { dateKey: string; minutes: number; monthKey: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  const year = get('year');
  const month = get('month');
  const day = get('day');
  return {
    dateKey: `${year}-${month}-${day}`,
    monthKey: `${year}-${month}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
  };
}

function addDays(dateKey: string, delta: number): string {
  const dt = new Date(`${dateKey}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

export function computeCareerStreak(logs: CareerLogEntry[], now = new Date()): CareerStreakSummary {
  const { dateKey: today } = istParts(now);
  const uniqueDays = new Set(logs.map((l) => l.logDate).filter(Boolean));
  const loggedToday = uniqueDays.has(today);

  let cursor = loggedToday ? today : addDays(today, -1);
  let streak = 0;
  while (uniqueDays.has(cursor)) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }

  return {
    currentStreak: streak,
    loggedToday,
    totalLogs: logs.length,
  };
}

async function resolveRecipientEmail(): Promise<string> {
  const settings = await getSchedulerSettings().catch(() => null);
  const email = settings?.reminderEmail?.trim();
  if (email) return email;
  const gymSettings = await getGymReminderSettings().catch(() => null);
  return gymSettings?.recipientEmail?.trim() || 'soumyasubhrajit@gmail.com';
}

async function sendProactiveEmail(subject: string, title: string, body: string): Promise<boolean> {
  try {
    const to = await resolveRecipientEmail();
    if (!to) return false;

    const escapedBody = body
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replace(/\n/g, '<br/>');

    const html = `<div style="background:#0c0f0a;color:#edf0dc;padding:28px;font-family:Inter,Arial,sans-serif;border:1px solid #2a3022;border-radius:12px;">
      <div style="font-size:11px;letter-spacing:0.14em;text-transform:uppercase;color:#a3c639;margin-bottom:8px;">VIRA 24/7 MONITOR</div>
      <h2 style="margin:0 0 14px;color:#ffffff;font-size:18px;">${title.replaceAll('<', '&lt;')}</h2>
      <div style="line-height:1.65;color:#d6dcc4;font-size:14px;">${escapedBody}</div>
    </div>`;

    const gmail = await sendWithConnectedGmail({ to, subject, text: `${title}\n\n${body}`, html });
    if (gmail.sent) return true;

    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) return false;
    const resend = new Resend(apiKey);
    const from = process.env.REMINDER_FROM_EMAIL || 'VIRA Monitor <onboarding@resend.dev>';
    const res = await resend.emails.send({ from, to: [to], subject, html, text: `${title}\n\n${body}` });
    return !res.error;
  } catch (err) {
    console.error('[monitoring] email failed:', err);
    return false;
  }
}

async function createAlertIfNew(input: {
  kind: AlertKind;
  severity: AlertSeverity;
  title: string;
  body: string;
  dedupeKey: string;
  sendEmail?: boolean;
  emailSubject?: string;
}): Promise<boolean> {
  await ensureMonitoringTables();
  const db = await getSchedulerDb();
  const id = crypto.randomUUID();
  const nowIso = new Date().toISOString();

  const inserted = await db.run(
    `INSERT OR IGNORE INTO monitoring_alerts (id, kind, severity, title, body, dedupe_key, email_sent, dismissed, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?)`,
    id,
    input.kind,
    input.severity,
    input.title,
    input.body,
    input.dedupeKey,
    nowIso,
  );

  if (inserted.changes === 0) return false;

  if (input.sendEmail) {
    const sent = await sendProactiveEmail(
      input.emailSubject || `VIRA Alert // ${input.title}`,
      input.title,
      input.body,
    );
    if (sent) {
      await db.run('UPDATE monitoring_alerts SET email_sent = 1 WHERE id = ?', id);
    }
  }
  return true;
}

function formatINR(value: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(value);
}

export async function runMonitoringTick(now = new Date()): Promise<{
  alertsCreated: number;
  briefingGenerated: boolean;
  radarRefreshed: boolean;
  careerStreak: number;
}> {
  await ensureMonitoringTables();
  const { dateKey: today, monthKey, minutes } = istParts(now);
  let alertsCreated = 0;
  let briefingGenerated = false;
  let radarRefreshed = false;

  const [finance, roadmap, gym, tasks] = await Promise.all([
    getFinanceData('default-user').catch(() => null),
    getCareerRoadmap().catch(() => null),
    getGymOsSnapshot(today).catch(() => null),
    getTasksForDate(today).catch(() => []),
  ]);

  // 1. Finance Budget Watchdog
  if (finance && finance.totalBudget > 0) {
    const ratio = finance.totalSpent / finance.totalBudget;
    const pct = Math.round(ratio * 100);
    if (ratio >= 1.0) {
      const created = await createAlertIfNew({
        kind: 'budget',
        severity: 'priority',
        title: `Monthly budget exceeded (${pct}%)`,
        body: `You've spent ${formatINR(finance.totalSpent)} against your ${formatINR(finance.totalBudget)} budget for ${finance.month}. Review discretionary outflow on /finance.`,
        dedupeKey: `budget:${monthKey}:100`,
        sendEmail: true,
        emailSubject: `VIRA Finance Alert // Monthly Budget Exceeded (${pct}%)`,
      });
      if (created) alertsCreated += 1;
    } else if (ratio >= 0.8) {
      const created = await createAlertIfNew({
        kind: 'budget',
        severity: 'warning',
        title: `Budget threshold reached (${pct}%)`,
        body: `You've used ${formatINR(finance.totalSpent)} of ${formatINR(finance.totalBudget)} (${pct}%) for ${finance.month}.`,
        dedupeKey: `budget:${monthKey}:80`,
        sendEmail: true,
        emailSubject: `VIRA Finance Watch // ${pct}% of Monthly Budget Used`,
      });
      if (created) alertsCreated += 1;
    }

    for (const cat of finance.categories) {
      if (cat.budget > 0 && cat.spent / cat.budget >= 0.9) {
        const catPct = Math.round((cat.spent / cat.budget) * 100);
        const created = await createAlertIfNew({
          kind: 'budget',
          severity: catPct >= 100 ? 'priority' : 'warning',
          title: `${cat.name} at ${catPct}% of budget`,
          body: `${cat.name} spend is ${formatINR(cat.spent)} / ${formatINR(cat.budget)} this month.`,
          dedupeKey: `cat:${monthKey}:${cat.name}:90`,
        });
        if (created) alertsCreated += 1;
      }
    }
  }

  // 2. Career Streak & Evening Nudge (after 8:00 PM IST)
  const streak = roadmap ? computeCareerStreak(roadmap.logs, now) : { currentStreak: 0, loggedToday: false, totalLogs: 0 };
  if (roadmap && minutes >= 20 * 60 && !streak.loggedToday) {
    const activeStage = roadmap.stages.find((s) => s.id === roadmap.activeStageId);
    const nextTask = activeStage?.tasks.find((t) => !t.done);
    const created = await createAlertIfNew({
      kind: 'career',
      severity: streak.currentStreak > 0 ? 'warning' : 'info',
      title: streak.currentStreak > 0
        ? `Protect your ${streak.currentStreak}-day Career streak`
        : 'Log today’s Career proof',
      body: nextTask
        ? `No proof logged yet today. Next up in ${activeStage?.title}: "${nextTask.title}".`
        : 'Log at least one small coding/learning proof on /career before midnight.',
      dedupeKey: `career:nudge:${today}`,
      sendEmail: streak.currentStreak > 0,
      emailSubject: `VIRA Career // Keep your ${streak.currentStreak}-day streak alive`,
    });
    if (created) alertsCreated += 1;
  }

  // 3. Daily Morning AI Executive Briefing (07:00 - 11:00 IST)
  if (minutes >= 7 * 60 && minutes <= 11 * 60 && process.env.OPENAI_API_KEY) {
    const db = await getSchedulerDb();
    const existing = await db.get<{ id: string }>(
      'SELECT id FROM monitoring_alerts WHERE dedupe_key = ?',
      `briefing:${today}`,
    );
    if (!existing) {
      try {
        const todayGym = gym?.week.find((w) => w.date === today);
        const plannedTasks = tasks.filter((t) => t.status === 'planned').slice(0, 5);
        const activeStage = roadmap?.stages.find((s) => s.id === roadmap.activeStageId);

        const briefText = await callOpenAI({
          tier: 'smart',
          temperature: 0.3,
          maxTokens: 320,
          system:
            'You are VIRA, a sharp personal OS executive assistant. Write a concise, motivating 4-bullet morning briefing (Gym, Tasks, Career, Finance) in plain text using the exact numbers provided. No fluff.',
          user: JSON.stringify({
            date: today,
            gymWorkout: todayGym ? `${todayGym.template.name} (${todayGym.weekday})` : 'Rest/Unscheduled',
            plannedTasks: plannedTasks.map((t) => `${t.startTime} ${t.title}`),
            career: roadmap
              ? {
                  goal: roadmap.goalTitle,
                  progressPct: roadmap.overallProgressPct,
                  activeStage: activeStage?.title,
                  streakDays: streak.currentStreak,
                }
              : null,
            finance: finance
              ? {
                  spent: finance.totalSpent,
                  budget: finance.totalBudget,
                  liquidBalance: finance.liquidBalance,
                }
              : null,
          }),
        });

        const created = await createAlertIfNew({
          kind: 'briefing',
          severity: 'info',
          title: `Morning Briefing · ${today}`,
          body: briefText,
          dedupeKey: `briefing:${today}`,
          sendEmail: true,
          emailSubject: `VIRA Morning Briefing // ${today}`,
        });
        if (created) {
          alertsCreated += 1;
          briefingGenerated = true;
        }
      } catch (err) {
        console.error('[monitoring] briefing failed:', err);
      }
    }
  }

  // 4. Tech Radar Daily Pre-warm
  try {
    const db = await getSchedulerDb();
    const radarMarker = await db.get<{ fetched_date: string }>(
      'SELECT fetched_date FROM tech_radar_items ORDER BY fetched_date DESC LIMIT 1',
    ).catch(() => undefined);
    if (!radarMarker || radarMarker.fetched_date !== today) {
      await getTechRadar(true);
      radarRefreshed = true;
    }
  } catch {
    // non-fatal if radar table doesn't exist yet or upstream is slow
  }

  // 5. Record 24/7 Heartbeat
  const db = await getSchedulerDb();
  const statusPayload = JSON.stringify({
    today,
    financeOk: Boolean(finance),
    careerOk: Boolean(roadmap),
    gymOk: Boolean(gym),
    plannedTasksToday: tasks.filter((t) => t.status === 'planned').length,
    careerStreak: streak.currentStreak,
    alertsCreated,
    briefingGenerated,
    radarRefreshed,
  });

  await db.run(
    `INSERT INTO monitoring_heartbeats (id, last_tick_at, tick_count, status_json)
     VALUES ('global', ?, 1, ?)
     ON CONFLICT(id) DO UPDATE SET
       last_tick_at = excluded.last_tick_at,
       tick_count = monitoring_heartbeats.tick_count + 1,
       status_json = excluded.status_json`,
    now.toISOString(),
    statusPayload,
  );

  return {
    alertsCreated,
    briefingGenerated,
    radarRefreshed,
    careerStreak: streak.currentStreak,
  };
}

export async function getMonitoringSnapshot(): Promise<MonitoringSnapshot> {
  await ensureMonitoringTables();
  const db = await getSchedulerDb();
  const [hb, alertRows, roadmap] = await Promise.all([
    db.get<HeartbeatRow>("SELECT * FROM monitoring_heartbeats WHERE id = 'global'"),
    db.all<AlertRow>(
      'SELECT * FROM monitoring_alerts WHERE dismissed = 0 ORDER BY created_at DESC LIMIT 15',
    ),
    getCareerRoadmap().catch(() => null),
  ]);

  let subsystems: Record<string, unknown> = {};
  if (hb?.status_json) {
    try {
      subsystems = JSON.parse(hb.status_json) as Record<string, unknown>;
    } catch {
      subsystems = {};
    }
  }

  const careerStreak = roadmap
    ? computeCareerStreak(roadmap.logs)
    : { currentStreak: 0, loggedToday: false, totalLogs: 0 };

  return {
    lastTickAt: hb?.last_tick_at ?? null,
    tickCount: Number(hb?.tick_count ?? 0),
    subsystems,
    careerStreak,
    alerts: alertRows.map((row) => ({
      id: row.id,
      kind: row.kind,
      severity: row.severity,
      title: row.title,
      body: row.body,
      dedupeKey: row.dedupe_key,
      emailSent: Boolean(row.email_sent),
      dismissed: Boolean(row.dismissed),
      createdAt: row.created_at,
    })),
  };
}

export async function dismissMonitoringAlert(id: string): Promise<void> {
  await ensureMonitoringTables();
  const db = await getSchedulerDb();
  await db.run('UPDATE monitoring_alerts SET dismissed = 1 WHERE id = ?', id);
}
