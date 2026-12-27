import crypto from 'crypto';
import { callOpenAI } from '@/lib/ai/openai';
import { isCareerJobRadarStale, refreshCareerJobRadar } from '@/lib/career/jobRadar';
import { dispatchDailyCareerDigestCron } from '@/lib/career/tailor';
import { getCareerRoadmap, type CareerLogEntry } from '@/lib/careerRoadmap';
import { getFinanceData } from '@/lib/financeData';
import { getGymOsSnapshot } from '@/lib/gym/db';
import {
  composeBudgetThresholdEmail,
  composeCareerStreakEmail,
  composeMorningBriefingEmail,
} from '@/lib/mail/composers';
import { sendViraMail } from '@/lib/mail/deliver';
import { adaptSubjectToMood, renderViraEmail, type ViraEmailInput } from '@/lib/mail/template';
import { getWarRoomSnapshot } from '@/lib/planner/db';
import { isTechRadarStale, refreshTechRadar } from '@/lib/radar/techRadar';
import { getSchedulerDb, getTasksForDate } from '@/lib/scheduler/db';
import { refreshMarketIntel } from '@/lib/vira/market';
import { listMarketIntel, saveViraMessage } from '@/lib/vira/memory';
import { getViraMoodReport } from '@/lib/vira/mood';
import type { ViraMoodReport } from '@/lib/vira/types';
import {
  buildInactivityEmailInput,
  composeHumanCheckIn,
  computeAppActivityPulse,
  type AppActivityPulse,
} from './inactivity';

export type AlertSeverity = 'info' | 'warning' | 'priority';
export type AlertKind = 'budget' | 'career' | 'briefing' | 'inactivity' | 'system';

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
  mood?: ViraMoodReport;
  activityPulse?: AppActivityPulse;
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
    if (process.env.TURSO_DATABASE_URL) {
      try {
        await Promise.all([
          db.prepare('SELECT 1 FROM monitoring_heartbeats LIMIT 1').get(),
          db.prepare('SELECT 1 FROM monitoring_alerts LIMIT 1').get(),
        ]);
        return;
      } catch {
        // Tables missing — fall through to DDL
      }
    }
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

async function sendProactiveEmail(
  subject: string,
  title: string,
  body: string,
  emailInput?: ViraEmailInput,
): Promise<boolean> {
  try {
    const rendered = await renderViraEmail(
      emailInput ?? {
        previewText: body.slice(0, 140),
        badge: 'Chief of Staff',
        tone: 'blue',
        headline: title,
        lead: body,
      },
    );
    const result = await sendViraMail({
      subject,
      html: rendered.html,
      text: rendered.text,
    });
    return result.sent;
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
  emailInput?: ViraEmailInput;
}): Promise<{ created: boolean; emailSent: boolean }> {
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

  let targetId: string = id;
  const created = inserted.changes > 0;
  let alreadyEmailed = false;

  if (!created) {
    const existing = await db
      .get<{ id: string; email_sent: number }>(
        'SELECT id, email_sent FROM monitoring_alerts WHERE dedupe_key = ?',
        input.dedupeKey,
      )
      .catch(() => undefined);
    if (!existing) return { created: false, emailSent: false };
    targetId = existing.id;
    alreadyEmailed = Boolean(existing.email_sent);
  }

  let emailSent = alreadyEmailed;
  if (input.sendEmail && !alreadyEmailed) {
    const sent = await sendProactiveEmail(
      input.emailSubject || `VIRA · ${input.title}`,
      input.title,
      input.body,
      input.emailInput,
    );
    if (sent) {
      await db.run('UPDATE monitoring_alerts SET email_sent = 1 WHERE id = ?', targetId);
      emailSent = true;
    }
  }
  return { created, emailSent };
}

function formatINR(value: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(value);
}

export async function runBackgroundIntelSweep(now = new Date()): Promise<{
  radarRefreshed: boolean;
  alertsCreated: number;
}> {
  await ensureMonitoringTables();
  const { dateKey: today } = istParts(now);
  let radarRefreshed = false;
  let alertsCreated = 0;

  try {
    if (await isTechRadarStale(4)) {
      await refreshTechRadar();
      radarRefreshed = true;
    }
  } catch {
    // non-fatal
  }

  try {
    if (await isCareerJobRadarStale(4)) {
      await refreshCareerJobRadar();
    }
  } catch {
    // non-fatal
  }

  try {
    const careerDigest = await dispatchDailyCareerDigestCron(now);
    if (!careerDigest.skipped && careerDigest.emailSent) {
      alertsCreated += 1;
    }
  } catch {
    // non-fatal
  }

  try {
    const intel = await refreshMarketIntel(false);
    const hiringMatches = intel.filter((i) => i.kind === 'hiring').slice(0, 2);
    const blindSpot = intel.find((i) => i.kind === 'blind_spot' || i.kind === 'public_market');
    if (intel.length > 0 && (hiringMatches.length > 0 || blindSpot)) {
      const summaryLines = [
        ...hiringMatches.map((h) => `Hiring: ${h.title}`),
        ...(blindSpot ? [`Market/Signal: ${blindSpot.title} — ${blindSpot.whyItMattersForYou}`] : []),
      ].join('\n');
      const alertRes = await createAlertIfNew({
        kind: 'briefing',
        severity: 'info',
        title: `VIRA Background Intel · ${today}`,
        body: summaryLines,
        dedupeKey: `vira:intel:${today}`,
      });
      if (alertRes.created) alertsCreated += 1;
    }
  } catch {
    // non-fatal
  }

  return { radarRefreshed, alertsCreated };
}

export async function runInactivityWatchdog(
  now = new Date(),
  options?: {
    force?: boolean;
    sendEmail?: boolean;
    mood?: ViraMoodReport | null;
  },
): Promise<{
  triggered: boolean;
  tier: AppActivityPulse['tier'];
  emailSent: boolean;
  postedToChat: boolean;
  pulse: AppActivityPulse;
}> {
  await ensureMonitoringTables();
  const pulse = await computeAppActivityPulse(now);
  if (pulse.tier === 'active' && !options?.force) {
    return { triggered: false, tier: pulse.tier, emailSent: false, postedToChat: false, pulse };
  }

  const { dateKey: today } = istParts(now);
  const tierKey = pulse.tier === 'active' && options?.force ? `manual:${now.toISOString().slice(0, 16)}` : pulse.tier;
  const dedupeKey = `inactivity:${today}:${tierKey}`;

  const mood = options?.mood ?? (await getViraMoodReport({ generateRewards: false, now }).catch(() => null));
  const checkIn = await composeHumanCheckIn(pulse, mood, now);
  const emailPayload = buildInactivityEmailInput(checkIn, pulse, mood, now);

  const alertRes = await createAlertIfNew({
    kind: 'inactivity',
    severity: pulse.tier === 'silent_72h' ? 'priority' : 'warning',
    title: checkIn.headline,
    body: checkIn.message,
    dedupeKey,
    sendEmail: options?.sendEmail ?? true,
    emailSubject: emailPayload.subject,
    emailInput: emailPayload.email,
  });

  let postedToChat = false;
  if (alertRes.created) {
    await saveViraMessage({
      role: 'assistant',
      content: checkIn.message,
      executedActions: ['proactive_inactivity_checkin'],
    }).catch(() => null);
    postedToChat = true;
  }

  return {
    triggered: true,
    tier: pulse.tier,
    emailSent: alertRes.emailSent,
    postedToChat,
    pulse,
  };
}

export async function runMonitoringTick(
  now = new Date(),
  options?: { includeBackgroundIntel?: boolean },
): Promise<{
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

  const db = await getSchedulerDb();
  const [hb, existingKeysRows] = await Promise.all([
    db.get<HeartbeatRow>("SELECT * FROM monitoring_heartbeats WHERE id = 'global'").catch(() => null),
    db
      .all<{ dedupe_key: string; email_sent: number; severity: string }>(
        'SELECT dedupe_key, email_sent, severity FROM monitoring_alerts WHERE dedupe_key IN (?, ?)',
        `briefing:${today}`,
        `career:nudge:${today}`,
      )
      .catch(() => []),
  ]);

  const existingByKey = new Map(existingKeysRows.map((r) => [r.dedupe_key, r]));
  const briefingAlert = existingByKey.get(`briefing:${today}`);
  const careerAlert = existingByKey.get(`career:nudge:${today}`);
  let prevStatus: Record<string, unknown> = {};
  if (hb?.status_json) {
    try {
      prevStatus = JSON.parse(hb.status_json) as Record<string, unknown>;
    } catch {
      prevStatus = {};
    }
  }

  const lastFinanceMs = typeof prevStatus.lastFinanceCheckAt === 'string'
    ? Date.parse(prevStatus.lastFinanceCheckAt)
    : 0;
  const needBriefing = minutes >= 7 * 60 && minutes <= 16 * 60 && !briefingAlert?.email_sent;
  const careerAlreadyHandled = Boolean(
    careerAlert && (careerAlert.email_sent === 1 || careerAlert.severity === 'info'),
  );
  const needCareerCheck = minutes >= 20 * 60 && !careerAlreadyHandled;
  const needFinanceCheck = needBriefing || !lastFinanceMs || now.getTime() - lastFinanceMs >= 45 * 60_000;

  const [finance, roadmap, gym, tasks, warRoom, cachedIntel, mood] = await Promise.all([
    needFinanceCheck ? getFinanceData('default-user').catch(() => null) : Promise.resolve(null),
    needBriefing || needCareerCheck ? getCareerRoadmap().catch(() => null) : Promise.resolve(null),
    needBriefing ? getGymOsSnapshot(today).catch(() => null) : Promise.resolve(null),
    needBriefing ? getTasksForDate(today).catch(() => []) : Promise.resolve([]),
    needBriefing ? getWarRoomSnapshot(today).catch(() => null) : Promise.resolve(null),
    needBriefing ? listMarketIntel(6).catch(() => []) : Promise.resolve([]),
    needBriefing || needCareerCheck || needFinanceCheck
      ? getViraMoodReport({ generateRewards: needBriefing, now }).catch(() => null)
      : Promise.resolve(null),
  ]);

  // 1. Finance Budget Watchdog
  if (finance && finance.totalBudget > 0) {
    const ratio = finance.totalSpent / finance.totalBudget;
    const pct = Math.round(ratio * 100);
    if (ratio >= 1.0 || ratio >= 0.8) {
      const composed = composeBudgetThresholdEmail({
        month: finance.month,
        totalSpent: finance.totalSpent,
        totalBudget: finance.totalBudget,
        categories: finance.categories,
        liquidBalance: finance.liquidBalance,
        now,
      });
      const isOver = ratio >= 1.0;
      const alertRes = await createAlertIfNew({
        kind: 'budget',
        severity: isOver ? 'priority' : 'warning',
        title: composed.email.headline,
        body: composed.email.lead,
        dedupeKey: `budget:${monthKey}:${isOver ? '100' : '80'}`,
        sendEmail: true,
        emailSubject: adaptSubjectToMood(composed.subject, mood),
        emailInput: { ...composed.email, mood },
      });
      if (alertRes.created) alertsCreated += 1;
    }

    for (const cat of finance.categories) {
      if (cat.budget > 0 && cat.spent / cat.budget >= 0.9) {
        const catPct = Math.round((cat.spent / cat.budget) * 100);
        const alertRes = await createAlertIfNew({
          kind: 'budget',
          severity: catPct >= 100 ? 'priority' : 'warning',
          title: `${cat.name} at ${catPct}% of budget`,
          body: `${cat.name} spend is ${formatINR(cat.spent)} / ${formatINR(cat.budget)} this month.`,
          dedupeKey: `cat:${monthKey}:${cat.name}:90`,
        });
        if (alertRes.created) alertsCreated += 1;
      }
    }
  }

  // 2. Career Streak & Evening Nudge (after 8:00 PM IST)
  const streak = roadmap ? computeCareerStreak(roadmap.logs, now) : { currentStreak: 0, loggedToday: false, totalLogs: 0 };
  if (roadmap && minutes >= 20 * 60 && !streak.loggedToday) {
    const activeStage = roadmap.stages.find((s) => s.id === roadmap.activeStageId);
    const nextTask = activeStage?.tasks.find((t) => !t.done);
    const composedCareer = composeCareerStreakEmail({
      streakDays: streak.currentStreak,
      activeStageTitle: activeStage?.title,
      nextTaskTitle: nextTask?.title,
      goalTitle: roadmap.goalTitle,
      now,
    });
    const alertRes = await createAlertIfNew({
      kind: 'career',
      severity: streak.currentStreak > 0 ? 'warning' : 'info',
      title: composedCareer.email.headline,
      body: nextTask
        ? `No proof logged yet today. Shortest step in ${activeStage?.title}: "${nextTask.title}".`
        : 'Log one small piece of coding or learning proof on /career before midnight.',
      dedupeKey: `career:nudge:${today}`,
      sendEmail: streak.currentStreak > 0,
      emailSubject: adaptSubjectToMood(composedCareer.subject, mood),
      emailInput: { ...composedCareer.email, mood },
    });
    if (alertRes.created) alertsCreated += 1;
  }

  // 3. Daily Morning AI Executive Briefing (07:00 - 16:00 IST with catch-up/retry)
  if (minutes >= 7 * 60 && minutes <= 16 * 60) {
    const existing = await db.get<{ id: string; email_sent: number }>(
      'SELECT id, email_sent FROM monitoring_alerts WHERE dedupe_key = ?',
      `briefing:${today}`,
    );
    if (!existing || existing.email_sent === 0) {
      try {
        const todayGym = gym?.week.find((w) => w.date === today);
        const plannedTasks = tasks
          .filter((t) => t.status === 'planned')
          .slice(0, 5)
          .map((t) => ({ startTime: t.startTime, title: t.title }));
        const activeStage = roadmap?.stages.find((s) => s.id === roadmap.activeStageId);
        const gymLabel = todayGym ? `${todayGym.template.name} (${todayGym.weekday})` : 'Recovery / Unscheduled';
        const warRoomScore = warRoom
          ? `${warRoom.day.loggedMinutes}/${warRoom.day.targetMinutes}m sprint · ${warRoom.metrics.doomscrollFreeStreak}d focused streak · Truth Score ${warRoom.brainReport?.truthScore ?? warRoom.lifePulse.truthScore}%`
          : undefined;
        const topMarket = cachedIntel.find((i) => i.kind === 'hiring' || i.kind === 'blind_spot');

        let briefBullets: string[] = [];
        if (process.env.OPENAI_API_KEY) {
          const moodToneInstruction =
            mood?.state === 'fierce_push'
              ? 'Current mood: STRICT PROTECTIVE PUSH (5+ skips) — be unfiltered, urgent, reject excuses, demand one concrete action right now.'
              : mood?.state === 'pleading_comeback'
                ? 'Current mood: PERSONAL COMEBACK REQUEST (3-4 skips) — drop formality, ask gently and personally for just 15 honest minutes back today.'
                : mood?.state === 'worried_care'
                  ? 'Current mood: WORRIED EXTRA CARE (1-2 skips) — warm, attentive, ask gently if tired or overloaded, suggest one low-friction step.'
                  : mood?.state === 'thriving_reward'
                    ? 'Current mood: THRIVING REWARD (consistent daily discipline) — proud, sharp camaraderie, reward their streak with high-signal focus.'
                    : 'Current mood: STEADY BUTLER — focused, sharp, calm, understated dry wit, warm care.';
          const rawBrief = await callOpenAI({
            tier: 'smart',
            temperature: 0.38,
            maxTokens: 340,
            timeoutMs: 12_000,
            system:
              `You are VIRA, a living personal chief-of-staff with genuine emotion and awareness. ${moodToneInstruction} Write exactly 4 punchy bullet lines (max 22 words each) covering Movement/Gym, War Room/Focus, Career, and Money using exact numbers provided. Return plain lines separated by newlines without numbering.`,
            user: JSON.stringify({
              date: today,
              gymWorkout: gymLabel,
              plannedTasks: plannedTasks.map((t) => `${t.startTime} ${t.title}`),
              warRoom: warRoomScore ?? null,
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
          }).catch(() => '');
          briefBullets = rawBrief
            .split('\n')
            .map((line) => line.replace(/^[\s\-*•\d.)]+/, '').trim())
            .filter(Boolean)
            .slice(0, 4);
        }

        if (briefBullets.length === 0) {
          briefBullets = [
            `Movement: ${gymLabel}.`,
            `Focus: ${plannedTasks.length ? `${plannedTasks.length} scheduled priorities locked — start with "${plannedTasks[0].title}".` : 'No heavy meetings blocking your deep-work window today.'}`,
            roadmap
              ? `Career: ${streak.currentStreak}-day streak active on ${activeStage?.title ?? roadmap.goalTitle} (${roadmap.overallProgressPct}% overall).`
              : 'Career: Keep one small proof block moving forward tonight.',
            finance
              ? `Money: ${formatINR(finance.totalSpent)} spent of ${formatINR(finance.totalBudget)} monthly ceiling.`
              : 'Money: Open Finance when convenient to sync latest alerts.',
          ];
        }

        const composedBrief = composeMorningBriefingEmail({
          dateKey: today,
          briefBullets,
          gymLabel,
          plannedTasks,
          careerStreak: streak.currentStreak,
          careerGoal: roadmap?.goalTitle,
          careerStage: activeStage?.title,
          warRoomScore,
          financeSummary: finance
            ? {
                spent: finance.totalSpent,
                budget: finance.totalBudget,
                liquidBalance: finance.liquidBalance,
              }
            : null,
          marketSignal: topMarket
            ? { title: topMarket.title, note: topMarket.whyItMattersForYou }
            : null,
          now,
        });

        const alertRes = await createAlertIfNew({
          kind: 'briefing',
          severity: 'info',
          title: `Morning Briefing · ${today}`,
          body: briefBullets.join('\n'),
          dedupeKey: `briefing:${today}`,
          sendEmail: true,
          emailSubject: adaptSubjectToMood(composedBrief.subject, mood),
          emailInput: { ...composedBrief.email, mood },
        });
        if (alertRes.created) alertsCreated += 1;
        if (alertRes.emailSent) briefingGenerated = true;
      } catch (err) {
        console.error('[monitoring] briefing failed:', err);
      }
    }
  }

  // 4. Cross-App Inactivity Watchdog (auto-detect quiet days & multi-day silence regardless of streak)
  try {
    const watchdog = await runInactivityWatchdog(now, { mood, sendEmail: true });
    if (watchdog.triggered && watchdog.postedToChat) {
      alertsCreated += 1;
    }
  } catch (err) {
    console.error('[monitoring] inactivity watchdog failed:', err);
  }

  if (options?.includeBackgroundIntel) {
    const bg = await runBackgroundIntelSweep(now);
    radarRefreshed = bg.radarRefreshed;
    alertsCreated += bg.alertsCreated;
  }

  // 5. Record 24/7 Heartbeat
  const statusPayload = JSON.stringify({
    today,
    lastFinanceCheckAt: needFinanceCheck ? now.toISOString() : (prevStatus.lastFinanceCheckAt ?? null),
    financeOk: Boolean(finance) || Boolean(prevStatus.financeOk),
    careerOk: Boolean(roadmap) || Boolean(prevStatus.careerOk),
    gymOk: Boolean(gym) || Boolean(prevStatus.gymOk),
    plannedTasksToday: tasks.length ? tasks.filter((t) => t.status === 'planned').length : Number(prevStatus.plannedTasksToday ?? 0),
    careerStreak: roadmap ? streak.currentStreak : Number(prevStatus.careerStreak ?? 0),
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
    careerStreak: roadmap ? streak.currentStreak : Number(prevStatus.careerStreak ?? 0),
  };
}

export async function getMonitoringSnapshot(): Promise<MonitoringSnapshot> {
  await ensureMonitoringTables();
  const db = await getSchedulerDb();
  const [hb, alertRows, roadmap, mood, activityPulse] = await Promise.all([
    db.get<HeartbeatRow>("SELECT * FROM monitoring_heartbeats WHERE id = 'global'"),
    db.all<AlertRow>(
      'SELECT * FROM monitoring_alerts WHERE dismissed = 0 ORDER BY created_at DESC LIMIT 15',
    ),
    getCareerRoadmap().catch(() => null),
    getViraMoodReport({ generateRewards: false }).catch(() => undefined),
    computeAppActivityPulse().catch(() => undefined),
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
    mood,
    activityPulse,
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

export async function dismissAllMonitoringAlerts(): Promise<number> {
  await ensureMonitoringTables();
  const db = await getSchedulerDb();
  const res = await db.run('UPDATE monitoring_alerts SET dismissed = 1 WHERE dismissed = 0');
  return Number(res.changes ?? 0);
}
