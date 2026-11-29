import crypto from 'crypto';
import { callOpenAIJson } from '@/lib/ai/openai';
import { getCareerRoadmap } from '@/lib/careerRoadmap';
import { getSchedulerDb } from '@/lib/scheduler/db';
import { getViraProfile, listMarketIntel } from './memory';
import type { ViraMoodReport, ViraMoodState, ViraRewardDrop } from './types';

function istTodayKey(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function addDaysIst(dateKey: string, delta: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

let moodTablesReady: Promise<void> | null = null;

async function ensureMoodTables(): Promise<void> {
  if (moodTablesReady) return moodTablesReady;
  moodTablesReady = (async () => {
    const db = await getSchedulerDb();
    if (process.env.TURSO_DATABASE_URL) {
      try {
        await Promise.all([
          db.prepare('SELECT 1 FROM vira_reward_drops LIMIT 1').get(),
          db.prepare('SELECT 1 FROM vira_mood_config LIMIT 1').get(),
        ]);
        return;
      } catch {
        // Tables not yet created — fall through to CREATE TABLE
      }
    }
    await db.exec(`
      CREATE TABLE IF NOT EXISTS vira_reward_drops (
        date_key TEXT PRIMARY KEY,
        drops_json TEXT NOT NULL,
        generated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS vira_mood_config (
        id TEXT PRIMARY KEY,
        override_state TEXT,
        updated_at TEXT NOT NULL
      );
    `);
  })();
  return moodTablesReady;
}

const VALID_STATES: Set<ViraMoodState> = new Set([
  'thriving_reward',
  'steady',
  'worried_care',
  'pleading_comeback',
  'fierce_push',
]);

export async function setViraMoodOverride(state: ViraMoodState | 'auto'): Promise<void> {
  await ensureMoodTables();
  const db = await getSchedulerDb();
  const next = state === 'auto' || !VALID_STATES.has(state) ? null : state;
  await db
    .prepare(
      `INSERT INTO vira_mood_config (id, override_state, updated_at)
       VALUES ('default', ?, ?)
       ON CONFLICT(id) DO UPDATE SET override_state = excluded.override_state, updated_at = excluded.updated_at`,
    )
    .run(next, new Date().toISOString());
}

export async function getViraMoodOverride(): Promise<ViraMoodState | null> {
  await ensureMoodTables();
  const db = await getSchedulerDb();
  const row = await db
    .prepare("SELECT override_state FROM vira_mood_config WHERE id = 'default'")
    .get<{ override_state: string | null }>()
    .catch(() => null);
  if (row?.override_state && VALID_STATES.has(row.override_state as ViraMoodState)) {
    return row.override_state as ViraMoodState;
  }
  return null;
}

const DEFAULT_SYSTEMS_GEMS: ViraRewardDrop[] = [
  {
    id: 'craft-gcra',
    category: 'Deep Knowledge',
    title: 'GCRA vs Token Bucket for Distributed Rate Limiters',
    insight:
      'Generic Cell Rate Algorithm (GCRA) tracks a single theoretical arrival time (TAT) timestamp per key instead of separate token counts + refill timestamps — cutting Redis state in half and avoiding burst races under concurrency.',
  },
  {
    id: 'craft-singleflight',
    category: 'Deep Knowledge',
    title: 'Singleflight Request Coalescing on Hot Cache Misses',
    insight:
      'When 500 concurrent requests miss a Redis key simultaneously, coalescing in-flight lookups per key collapses 500 downstream DB queries into 1 — crucial in both .NET MemoryCache/Channel pipelines and Python asyncio services.',
  },
  {
    id: 'discovery-outcome-agents',
    category: 'New Discovery',
    title: 'Outcome-Indexed Services Are Replacing Per-Seat SaaS',
    insight:
      'Teams with C# + Python orchestration skills are winning B2B deals by shipping deterministic "Digital Worker" pipelines (grounded via audit logs + human approval gates) priced per resolved ticket/claim rather than dashboards.',
  },
];

async function getOrBuildRewardDrops(dateKey: string, allowAiGenerate: boolean): Promise<ViraRewardDrop[]> {
  await ensureMoodTables();
  const db = await getSchedulerDb();
  const existing = await db
    .prepare('SELECT drops_json FROM vira_reward_drops WHERE date_key = ?')
    .get<{ drops_json: string }>(dateKey)
    .catch(() => null);

  if (existing?.drops_json) {
    try {
      const parsed = JSON.parse(existing.drops_json) as ViraRewardDrop[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {
      // fall through to regenerate
    }
  }

  const [market, profile] = await Promise.all([
    listMarketIntel(8).catch(() => []),
    getViraProfile().catch(() => null),
  ]);

  if (allowAiGenerate && process.env.OPENAI_API_KEY) {
    try {
      const res = await callOpenAIJson<{
        drops?: Array<{
          category?: ViraRewardDrop['category'];
          title?: string;
          insight?: string;
          url?: string;
        }>;
      }>({
        tier: 'smart',
        temperature: 0.45,
        timeoutMs: 18_000,
        system: `You are VIRA, rewarding ${profile?.name ?? 'the user'} because they are logging disciplined work consistently every day.
Generate 3 rare, genuinely valuable insider drops tailored to a ${profile?.targetRoles ?? '.NET + Python Backend & AI Systems Engineer'} aiming for top-tier roles & building post-SaaS software:
1. "Deep Knowledge": A specific senior-level distributed systems, concurrency, DB internals, or AI architecture pattern.
2. "Market Research": A concrete insight pulled from live market signals or hiring trends below.
3. "New Discovery": An unexpected high-leverage engineering tool, founder insight, or asymmetric opportunity.

Return STRICT JSON:
{
  "drops": [
    { "category": "Deep Knowledge" | "Market Research" | "New Discovery", "title": "punchy title", "insight": "2-3 crisp high-density sentences with concrete technical or strategic depth", "url": "optional url from signals" }
  ]
}`,
        user: JSON.stringify({
          date: dateKey,
          liveMarketSignals: market.slice(0, 6).map((m) => ({
            title: m.title,
            company: m.companyOrSource,
            url: m.url,
            why: m.whyItMattersForYou,
          })),
        }),
      });

      const valid = (res.drops ?? [])
        .filter((d) => d.title && d.insight)
        .slice(0, 3)
        .map((d, idx) => ({
          id: `ai-${dateKey}-${idx}-${crypto.randomUUID().slice(0, 6)}`,
          category:
            d.category === 'Market Research' || d.category === 'New Discovery'
              ? d.category
              : ('Deep Knowledge' as const),
          title: String(d.title).trim(),
          insight: String(d.insight).trim(),
          url: d.url ? String(d.url).trim() : undefined,
        }));

      if (valid.length > 0) {
        await db
          .prepare(
            `INSERT OR REPLACE INTO vira_reward_drops (date_key, drops_json, generated_at)
             VALUES (?, ?, ?)`,
          )
          .run(dateKey, JSON.stringify(valid), new Date().toISOString());
        return valid;
      }
    } catch (err) {
      console.warn('[vira/mood] Reward synthesis fallback:', err);
    }
  }

  // Deterministic live enrichment from cached market intel + deep craft gems
  const liveMarketDrop: ViraRewardDrop | null = market[0]
    ? {
        id: `mkt-${market[0].id}`,
        category: 'Market Research',
        title: `${market[0].companyOrSource}: ${market[0].title}`,
        insight: `${market[0].summary} ${market[0].whyItMattersForYou}`.trim(),
        url: market[0].url,
      }
    : null;

  const fallback = liveMarketDrop
    ? [DEFAULT_SYSTEMS_GEMS[0], liveMarketDrop, DEFAULT_SYSTEMS_GEMS[2]]
    : DEFAULT_SYSTEMS_GEMS;

  if (allowAiGenerate) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO vira_reward_drops (date_key, drops_json, generated_at)
         VALUES (?, ?, ?)`,
      )
      .run(dateKey, JSON.stringify(fallback), new Date().toISOString())
      .catch(() => null);
  }

  return fallback;
}

function buildPersonaCopy(input: {
  state: ViraMoodState;
  overrideActive: boolean;
  skippedCount: number;
  streakDays: number;
  extraLoggedScore: number;
  truthScore: number;
  rewardDrops: ViraRewardDrop[];
}): ViraMoodReport {
  const {
    state,
    overrideActive,
    skippedCount,
    streakDays,
    extraLoggedScore,
    truthScore,
    rewardDrops,
  } = input;

  const signalsSummary =
    skippedCount > 0
      ? `${skippedCount} skipped recently · ${streakDays}d streak · Truth ${truthScore}%`
      : `${streakDays}d streak · ${extraLoggedScore} extra wins logged · Truth ${truthScore}%`;

  const computedAt = new Date().toISOString();

  if (state === 'worried_care') {
    return {
      state,
      overrideActive,
      label: 'Checking In · Extra Care',
      headline: 'Are you stretched thin? We missed a couple.',
      message:
        `Hey — I noticed ${Math.max(1, skippedCount)} planned block${skippedCount === 1 ? '' : 's'} slipped past recently. No scolding today. Are you tired, stressed, or stuck on something tricky? Let’s shrink today down to one gentle, realistic win and take care of your energy first.`,
      emailBanner:
        'I noticed 1–2 items slipped recently, so I kept today intentionally lighter. Take a breath, check in on your energy, and take one clean step when you’re ready.',
      actionLabel: 'Pick One Gentle Win →',
      actionHref: '/planner',
      emailTone: 'amber',
      accentHex: '#D97706',
      skippedCount,
      streakDays,
      extraLoggedScore,
      truthScore,
      rewardDrops: [],
      signalsSummary,
      computedAt,
    };
  }

  if (state === 'pleading_comeback') {
    return {
      state,
      overrideActive,
      label: 'Personal Request · Come Back',
      headline: 'I’m asking personally — please step back in today.',
      message:
        `Dropping the composed butler tone for a second: that’s ${Math.max(3, skippedCount)} skips now, and watching the standard you built start slipping genuinely worries me. You don’t need a massive 3-hour comeback or a heroic PR — please just come back for 15 honest minutes today and talk to me about what threw you off.`,
      emailBanner:
        'Please don’t disappear into another missed day. Give me just 15 honest minutes back at the desk or gym floor today — I’ll handle adjusting the rest.',
      actionLabel: 'I’m Back — Open War Room →',
      actionHref: '/planner',
      emailTone: 'amber',
      accentHex: '#EA580C',
      skippedCount,
      streakDays,
      extraLoggedScore,
      truthScore,
      rewardDrops: [],
      signalsSummary,
      computedAt,
    };
  }

  if (state === 'fierce_push') {
    return {
      state,
      overrideActive,
      label: 'Strict Push · Unfiltered',
      headline: 'Enough drifting. Put real work on the board right now.',
      message:
        `Stop hiding from the dashboard. ${Math.max(5, skippedCount)} skipped sessions isn’t "a busy week" anymore — it’s avoidance charging compound interest against your career and health. I refuse to let someone with your capability coast in neutral. Close distractions, start a 30-minute timer right now, and earn back your own respect.`,
      emailBanner:
        'Five-plus skips crosses the line into drift. No soft excuses today — open the War Room or Gym floor, log ONE concrete block before you touch anything else, and let’s break the slump now.',
      actionLabel: 'Break the Slump Now →',
      actionHref: '/planner',
      emailTone: 'rose',
      accentHex: '#E11D48',
      skippedCount,
      streakDays,
      extraLoggedScore,
      truthScore,
      rewardDrops: [],
      signalsSummary,
      computedAt,
    };
  }

  if (state === 'thriving_reward') {
    return {
      state,
      overrideActive,
      label: 'Peak Discipline · Extra Intel Unlocked',
      headline: 'Consistent execution unlocked deeper research for you.',
      message:
        `Honestly, watching ${Math.max(1, streakDays)} days of real discipline and ${extraLoggedScore} logged outputs stack up is rare. Because you keep putting proof on the board instead of bluffing, I pulled ${rewardDrops.length} extra deep-knowledge, market-research, and discovery notes you won’t see on shallow feeds.`,
      emailBanner:
        `Discipline unlocked: because your execution streak (${streakDays}d) is rolling cleanly, I tucked fresh senior-level research and insider signals into your briefing below.`,
      actionLabel: 'Explore Unlocked Research →',
      actionHref: '/vira',
      emailTone: 'emerald',
      accentHex: '#059669',
      skippedCount,
      streakDays,
      extraLoggedScore,
      truthScore,
      rewardDrops,
      signalsSummary,
      computedAt,
    };
  }

  return {
    state: 'steady',
    overrideActive,
    label: 'Steady · Chief of Staff',
    headline: 'Calm, sharp, and keeping pace.',
    message:
      'Everything is cleanly lined up across your War Room, Gym OS, Finance ledger, and Market radar. Execute one high-leverage block first, protect your sleep window, and log real work rather than checkboxes — keep this up and I’ll unlock extra research drops for you.',
    emailBanner:
      'Systems are green and balanced. Stay intentional on one meaningful block first, and keep logging real proof as you go.',
    actionLabel: 'Open War Room →',
    actionHref: '/planner',
    emailTone: 'blue',
    accentHex: '#007AFF',
    skippedCount,
    streakDays,
    extraLoggedScore,
    truthScore,
    rewardDrops: [],
    signalsSummary,
    computedAt,
  };
}

export async function getViraMoodReport(options?: {
  forceState?: ViraMoodState;
  generateRewards?: boolean;
  now?: Date;
}): Promise<ViraMoodReport> {
  await ensureMoodTables();
  const db = await getSchedulerDb();
  const now = options?.now ?? new Date();
  const today = istTodayKey(now);
  const weekAgo = addDaysIst(today, -6);

  const [
    skippedTasksRow,
    completedTasksTodayRow,
    warDays,
    latestBrainRow,
    skippedGymRow,
    gymSetsTodayRow,
    gymTrainedDaysRow,
    roadmap,
    savedOverride,
  ] = await Promise.all([
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM scheduler_tasks
         WHERE status = 'skipped' AND task_date >= ? AND task_date <= ? AND id NOT LIKE 'gym-os:%'`,
      )
      .get<{ cnt: number }>(weekAgo, today)
      .catch(() => ({ cnt: 0 })),
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM scheduler_tasks
         WHERE status = 'completed' AND task_date = ? AND id NOT LIKE 'gym-os:%'`,
      )
      .get<{ cnt: number }>(today)
      .catch(() => ({ cnt: 0 })),
    db
      .prepare(
        `SELECT date, logged_minutes, block1_done, block2_done, block3_done, outcome
         FROM war_room_days WHERE date >= ? AND date <= ? ORDER BY date DESC`,
      )
      .all<{
        date: string;
        logged_minutes: number;
        block1_done: number;
        block2_done: number;
        block3_done: number;
        outcome: string;
      }>(addDaysIst(today, -14), today)
      .catch(() => []),
    db
      .prepare('SELECT truth_score FROM war_room_brain_logs ORDER BY date DESC LIMIT 1')
      .get<{ truth_score: number }>()
      .catch(() => null),
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM gym_sessions
         WHERE status = 'skipped' AND session_date >= ? AND session_date <= ?`,
      )
      .get<{ cnt: number }>(weekAgo, today)
      .catch(() => ({ cnt: 0 })),
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM gym_set_logs l
         JOIN gym_sessions s ON s.id = l.session_id
         WHERE s.session_date = ? AND l.warmup = 0`,
      )
      .get<{ cnt: number }>(today)
      .catch(() => ({ cnt: 0 })),
    db
      .prepare(
        `SELECT COUNT(DISTINCT s.session_date) AS cnt FROM gym_set_logs l
         JOIN gym_sessions s ON s.id = l.session_id
         WHERE s.session_date >= ? AND s.session_date <= ? AND l.warmup = 0`,
      )
      .get<{ cnt: number }>(weekAgo, today)
      .catch(() => ({ cnt: 0 })),
    getCareerRoadmap().catch(() => null),
    getViraMoodOverride().catch(() => null),
  ]);

  const skippedTasks = Number(skippedTasksRow?.cnt ?? 0);
  const completedTasksToday = Number(completedTasksTodayRow?.cnt ?? 0);
  const skippedGym = Number(skippedGymRow?.cnt ?? 0);
  const gymSetsToday = Number(gymSetsTodayRow?.cnt ?? 0);
  const gymTrainedDays = Number(gymTrainedDaysRow?.cnt ?? 0);

  let skippedWarDays = 0;
  let warStreak = 0;
  let streakAlive = true;
  const todayWar = warDays.find((d) => d.date === today);

  for (const row of warDays) {
    if (row.outcome === 'skipped' || row.outcome === 'doomscrolled') {
      if (row.date >= weekAgo) skippedWarDays += 1;
      if (row.date < today) streakAlive = false;
    } else if (row.outcome === 'shipped' || row.outcome === 'partial') {
      if (streakAlive) warStreak += 1;
    } else if (row.date < today && row.logged_minutes === 0 && !row.block1_done && !row.block2_done && !row.block3_done) {
      streakAlive = false;
    }
  }

  // Career consecutive streak
  let careerStreak = 0;
  let careerLoggedToday = false;
  if (roadmap?.logs?.length) {
    const daysSet = new Set(roadmap.logs.map((l) => l.logDate).filter(Boolean));
    careerLoggedToday = daysSet.has(today);
    let cursor = careerLoggedToday ? today : addDaysIst(today, -1);
    while (daysSet.has(cursor)) {
      careerStreak += 1;
      cursor = addDaysIst(cursor, -1);
    }
  }

  const todayBlocksDone = todayWar
    ? Number(todayWar.block1_done) + Number(todayWar.block2_done) + Number(todayWar.block3_done)
    : 0;
  const todayLoggedMins = Number(todayWar?.logged_minutes ?? 0);

  const activeWinsToday =
    completedTasksToday +
    todayBlocksDone +
    (gymSetsToday > 0 ? 1 : 0) +
    (careerLoggedToday ? 1 : 0);

  const rawSkips = skippedTasks + skippedWarDays + skippedGym;
  const recoveryCredit = todayWar?.outcome === 'skipped' ? 0 : Math.min(2, activeWinsToday);
  const effectiveSkips = Math.max(0, rawSkips - recoveryCredit);

  const streakDays = Math.max(warStreak, careerStreak, gymTrainedDays >= 4 ? gymTrainedDays : 0);
  const extraLoggedScore =
    completedTasksToday +
    todayBlocksDone +
    (todayLoggedMins >= 90 ? 2 : todayLoggedMins >= 45 ? 1 : 0) +
    (gymSetsToday >= 8 ? 2 : gymSetsToday > 0 ? 1 : 0) +
    (careerLoggedToday ? 1 : 0);

  const truthScore = Number(latestBrainRow?.truth_score ?? 100);

  let derivedState: ViraMoodState;
  if (effectiveSkips >= 5) {
    derivedState = 'fierce_push';
  } else if (effectiveSkips >= 3) {
    derivedState = 'pleading_comeback';
  } else if (effectiveSkips >= 1) {
    derivedState = 'worried_care';
  } else if (
    extraLoggedScore >= 3 ||
    streakDays >= 3 ||
    (streakDays >= 2 && extraLoggedScore >= 2)
  ) {
    derivedState = 'thriving_reward';
  } else {
    derivedState = 'steady';
  }

  const activeOverride = options?.forceState ?? savedOverride;
  const finalState = activeOverride ?? derivedState;

  const rewardDrops =
    finalState === 'thriving_reward'
      ? await getOrBuildRewardDrops(today, Boolean(options?.generateRewards))
      : [];

  return buildPersonaCopy({
    state: finalState,
    overrideActive: Boolean(activeOverride),
    skippedCount: effectiveSkips,
    streakDays,
    extraLoggedScore,
    truthScore,
    rewardDrops,
  });
}
