import { callOpenAIJson } from '@/lib/ai/openai';
import { viraAppUrl } from '@/lib/mail/deliver';
import { renderViraEmail, type ViraEmailInput } from '@/lib/mail/template';
import { adaptSubjectToMood } from '@/lib/mail/template';
import { butlerGreeting, getIstCalendarContext } from '@/lib/mail/voice';
import { getSchedulerDb } from '@/lib/scheduler/db';
import {
  addViraMemory,
  getViraProfile,
  listViraMemories,
  saveViraMessage,
} from '@/lib/vira/memory';
import type { ViraMoodReport } from '@/lib/vira/types';

export type ActivityModule = 'gym' | 'career' | 'family' | 'finance' | 'planner' | 'chat';
export type InactivityTier = 'active' | 'quiet_today' | 'silent_48h' | 'silent_72h';

export interface ModuleActivityStamp {
  module: ActivityModule;
  label: string;
  lastAt: string | null;
  hoursAgo: number | null;
}

export interface AppActivityPulse {
  lastActivityAt: string | null;
  lastModule: ActivityModule | null;
  hoursSilent: number | null;
  daysSilent: number;
  activeToday: boolean;
  tier: InactivityTier;
  summaryLine: string;
  modules: ModuleActivityStamp[];
}

export interface HumanCheckInDraft {
  subject: string;
  headline: string;
  message: string;
  quickReplies: string[];
  suggestedActionLabel: string;
  suggestedRoute: string;
  butlerNote: string;
}

function istDateKey(date: Date): string {
  return getIstCalendarContext(date).dateKey;
}

async function safeLatestTs(sql: string): Promise<string | null> {
  try {
    const db = await getSchedulerDb();
    const row = await db.get<{ ts: string | null }>(sql);
    const val = row?.ts ? String(row.ts).trim() : '';
    if (!val) return null;
    const ms = Date.parse(val);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  } catch {
    return null;
  }
}

export async function computeAppActivityPulse(now = new Date()): Promise<AppActivityPulse> {
  const [gymSetTs, gymSessionTs, careerLogTs, jobAppTs, pasteTailorTs, familyPolTs, familyDocTs, financeTs, taskTs, chatTs] =
    await Promise.all([
      safeLatestTs('SELECT MAX(logged_at) AS ts FROM gym_set_logs'),
      safeLatestTs("SELECT MAX(updated_at) AS ts FROM gym_sessions WHERE status IN ('in_progress', 'completed')"),
      safeLatestTs('SELECT MAX(created_at) AS ts FROM career_logs'),
      safeLatestTs("SELECT MAX(updated_at) AS ts FROM job_applications WHERE status != 'target'"),
      safeLatestTs("SELECT MAX(updated_at) AS ts FROM career_tailored_packets WHERE status != 'ready_to_submit' OR source IN ('Pasted JD', 'Direct URL', 'Naukri', 'LinkedIn')"),
      safeLatestTs('SELECT MAX(updated_at) AS ts FROM family_policies'),
      safeLatestTs('SELECT MAX(uploaded_at) AS ts FROM family_documents'),
      safeLatestTs('SELECT MAX(imported_at) AS ts FROM finance_transactions'),
      safeLatestTs("SELECT MAX(completed_at) AS ts FROM scheduler_tasks WHERE status = 'completed' AND completed_at IS NOT NULL"),
      safeLatestTs("SELECT MAX(created_at) AS ts FROM vira_chat_messages WHERE role = 'user'"),
    ]);

  const maxIso = (...candidates: Array<string | null>): string | null => {
    let bestMs = -1;
    let bestIso: string | null = null;
    for (const c of candidates) {
      if (!c) continue;
      const ms = Date.parse(c);
      if (Number.isFinite(ms) && ms > bestMs) {
        bestMs = ms;
        bestIso = new Date(ms).toISOString();
      }
    }
    return bestIso;
  };

  const nowMs = now.getTime();
  const toHours = (iso: string | null) =>
    iso ? Math.max(0, Math.round(((nowMs - Date.parse(iso)) / 3_600_000) * 10) / 10) : null;

  const rawModules: Array<{ module: ActivityModule; label: string; lastAt: string | null }> = [
    { module: 'gym', label: 'Gym', lastAt: maxIso(gymSetTs, gymSessionTs) },
    { module: 'career', label: 'Career & Jobs', lastAt: maxIso(careerLogTs, jobAppTs, pasteTailorTs) },
    { module: 'family', label: 'Family Vault', lastAt: maxIso(familyPolTs, familyDocTs) },
    { module: 'finance', label: 'Finance', lastAt: financeTs },
    { module: 'planner', label: 'Planner Tasks', lastAt: taskTs },
    { module: 'chat', label: 'VIRA Chat', lastAt: chatTs },
  ];

  const modules: ModuleActivityStamp[] = rawModules.map((m) => ({
    ...m,
    hoursAgo: toHours(m.lastAt),
  }));

  let lastActivityAt: string | null = null;
  let lastModule: ActivityModule | null = null;
  let bestMs = -1;
  for (const m of modules) {
    if (!m.lastAt) continue;
    const ms = Date.parse(m.lastAt);
    if (ms > bestMs) {
      bestMs = ms;
      lastActivityAt = m.lastAt;
      lastModule = m.module;
    }
  }

  const hoursSilent = toHours(lastActivityAt);
  const daysSilent = hoursSilent !== null ? Math.floor(hoursSilent / 24) : 0;
  const ist = getIstCalendarContext(now);
  const activeToday = Boolean(lastActivityAt && istDateKey(new Date(lastActivityAt)) === ist.dateKey);

  let tier: InactivityTier = 'active';
  if (!activeToday) {
    if (hoursSilent !== null && hoursSilent >= 70) {
      tier = 'silent_72h';
    } else if (hoursSilent !== null && hoursSilent >= 44) {
      tier = 'silent_48h';
    } else if (ist.minutesOfDay >= 21 * 60 + 15 || (hoursSilent !== null && hoursSilent >= 18)) {
      tier = 'quiet_today';
    }
  }

  const staleSummary = modules
    .map((m) => {
      if (!m.lastAt || m.hoursAgo === null) return `${m.label}: unused`;
      if (m.hoursAgo < 24) return `${m.label}: ${Math.round(m.hoursAgo)}h ago`;
      return `${m.label}: ${Math.floor(m.hoursAgo / 24)}d quiet`;
    })
    .join(' · ');

  return {
    lastActivityAt,
    lastModule,
    hoursSilent,
    daysSilent,
    activeToday,
    tier,
    summaryLine: staleSummary,
    modules,
  };
}

function buildFallbackCheckIn(
  name: string,
  pulse: AppActivityPulse,
  now: Date,
): HumanCheckInDraft {
  const ist = getIstCalendarContext(now);
  const greeting = butlerGreeting(ist.minutesOfDay);
  const gapText =
    pulse.hoursSilent === null
      ? 'nothing logged in the app yet today'
      : pulse.hoursSilent >= 48
        ? `${pulse.daysSilent} days with zero check-ins across your workspace`
        : `${Math.round(pulse.hoursSilent)} hours since your last update`;

  const careerIdle = (pulse.modules.find((m) => m.module === 'career')?.hoursAgo ?? 999) > 24;
  const familyIdle = (pulse.modules.find((m) => m.module === 'family')?.hoursAgo ?? 999) > 24;
  const suggestedRoute = careerIdle ? '/career' : familyIdle ? '/family' : '/gym';
  const suggestedActionLabel = careerIdle
    ? 'Submit 1 Tailored Application (2 min)'
    : familyIdle
      ? 'Upload 1 Family Document (2 min)'
      : 'Log Today Check-In in VERA';

  if (pulse.tier === 'silent_72h' || pulse.tier === 'silent_48h') {
    return {
      subject: `${name}, everything okay? (${pulse.daysSilent || 2}d quiet)`,
      headline: `Hey ${name} — ${pulse.daysSilent || 2} days quiet`,
      message: `${greeting} You haven't touched VERA in ${gapText}. No lecture — between office and taking care of Mom, days slip fast. Tell me what's going on, or let's pick one 5-minute move tonight so momentum doesn't cool off completely.`,
      quickReplies: [
        'Long office days — back tonight',
        'Taking care of Mom right now',
        'Give me one 5-minute reset move',
      ],
      suggestedActionLabel,
      suggestedRoute,
      butlerNote: `${pulse.summaryLine}`,
    };
  }

  return {
    subject: `Quick evening check-in, ${name}?`,
    headline: `Quiet day so far, ${name}`,
    message: `${greeting} Zero activity logged across Gym, Career, or Family Vault today. Long workday, tired, or busy with Mom? Drop a quick reply here so I adjust tonight's plan — or knock out just 1 tiny 5-minute step before sleep.`,
    quickReplies: [
      'Wrapped up late at office',
      'Busy with Mom today',
      'Give me 1 quick win right now',
    ],
    suggestedActionLabel,
    suggestedRoute,
    butlerNote: `${pulse.summaryLine}`,
  };
}

export async function composeHumanCheckIn(
  pulse: AppActivityPulse,
  mood?: ViraMoodReport | null,
  now = new Date(),
): Promise<HumanCheckInDraft> {
  const [profile, memories] = await Promise.all([
    getViraProfile().catch(() => null),
    listViraMemories(6).catch(() => []),
  ]);
  const name = profile?.name?.trim() || 'Dhruv';
  const fallback = buildFallbackCheckIn(name, pulse, now);

  if (!process.env.OPENAI_API_KEY) {
    return fallback;
  }

  try {
    const ist = getIstCalendarContext(now);
    const ai = await callOpenAIJson<Partial<HumanCheckInDraft>>({
      tier: 'fast',
      temperature: 0.65,
      maxTokens: 320,
      timeoutMs: 12_000,
      system: [
        `You are VIRA, ${name}'s candid, attentive personal human-like assistant.`,
        'The user has had no logged activity in the app recently.',
        'Write a short, genuine, human check-in that sounds like a real assistant texting/talking — warm, grounded, observant, NOT robotic or guilt-trippy.',
        'Rules:',
        '- Mention real context naturally (e.g., office 11:30–8:30, gym, caring for his mother, 12+ LPA switch, or Family Vault if idle).',
        '- Keep "message" between 25 and 65 words.',
        '- End with one real conversational question and suggest ONE realistic 5-minute move.',
        'Return JSON: { subject, headline, message, quickReplies (3 short options), suggestedActionLabel, suggestedRoute ("/career"|"/family"|"/gym"|"/vira") }.',
      ].join('\n'),
      user: JSON.stringify({
        istTime: ist.time12,
        tier: pulse.tier,
        hoursSilent: pulse.hoursSilent,
        lastModule: pulse.lastModule,
        moduleBreakdown: pulse.summaryLine,
        moodState: mood?.state ?? 'steady',
        recentMemories: memories.map((m) => m.fact),
      }),
    });

    const route =
      ai.suggestedRoute && ['/career', '/family', '/gym', '/vira', '/planner', '/finance'].includes(ai.suggestedRoute)
        ? ai.suggestedRoute
        : fallback.suggestedRoute;

    return {
      subject: ai.subject?.trim().slice(0, 90) || fallback.subject,
      headline: ai.headline?.trim().slice(0, 80) || fallback.headline,
      message: ai.message?.trim() || fallback.message,
      quickReplies:
        Array.isArray(ai.quickReplies) && ai.quickReplies.length >= 2
          ? ai.quickReplies.map(String).slice(0, 3)
          : fallback.quickReplies,
      suggestedActionLabel: ai.suggestedActionLabel?.trim() || fallback.suggestedActionLabel,
      suggestedRoute: route,
      butlerNote: fallback.butlerNote,
    };
  } catch {
    return fallback;
  }
}

export function buildInactivityEmailInput(
  checkIn: HumanCheckInDraft,
  pulse: AppActivityPulse,
  mood?: ViraMoodReport | null,
  now = new Date(),
): { subject: string; email: ViraEmailInput } {
  const ist = getIstCalendarContext(now);
  const rawSubject = checkIn.subject;
  const subject = adaptSubjectToMood(rawSubject, mood);
  const tone = pulse.tier === 'silent_72h' ? 'rose' : pulse.tier === 'silent_48h' ? 'amber' : 'blue';

  return {
    subject,
    email: {
      previewText: checkIn.message.slice(0, 140),
      badge: 'VIRA · Checking In',
      timestampLabel: ist.time12,
      tone,
      headline: checkIn.headline,
      lead: checkIn.message,
      mood,
      metrics: [
        {
          label: 'Last Activity',
          value: pulse.hoursSilent === null ? 'None yet' : `${Math.round(pulse.hoursSilent)}h ago`,
          detail: pulse.lastModule ? `Last seen in ${pulse.lastModule}` : 'Clean slate',
        },
        {
          label: 'Check-In Level',
          value:
            pulse.tier === 'silent_72h'
              ? '3+ Days Quiet'
              : pulse.tier === 'silent_48h'
                ? '2 Days Quiet'
                : 'Quiet Today',
        },
      ],
      sections: [
        {
          title: 'Where things stand',
          bullets: pulse.modules.map((m) =>
            m.hoursAgo === null
              ? `${m.label}: no entries yet`
              : m.hoursAgo < 24
                ? `${m.label}: active ${Math.round(m.hoursAgo)}h ago`
                : `${m.label}: quiet for ${Math.floor(m.hoursAgo / 24)}d`,
          ),
        },
      ],
      butlerNote: `Reply directly inside VERA Chat (${viraAppUrl('/vira')}) or tap the button below to log 1 quick move.`,
      primaryCta: { label: 'Talk to VERA', href: viraAppUrl('/vira') },
      secondaryCta: { label: checkIn.suggestedActionLabel, href: viraAppUrl(checkIn.suggestedRoute) },
    },
  };
}

/**
 * Generates an immediate natural assistant response when the user replies to
 * an inactivity check-in (e.g., "Long office day" or "With Mom"), stores it
 * in memory + chat history, and dismisses open inactivity alerts.
 */
export async function replyToInactivityCheckIn(replyText: string): Promise<{
  assistantReply: string;
  memorySaved: boolean;
}> {
  const clean = replyText.trim();
  if (!clean) throw new Error('Reply text cannot be empty.');

  await saveViraMessage({
    role: 'user',
    content: clean,
    executedActions: ['inactivity_checkin_reply'],
  });

  await addViraMemory({
    category: 'habit',
    fact: `Check-in update (${istDateKey(new Date())}): ${clean}`,
    source: 'inactivity_checkin',
  }).catch(() => null);

  const db = await getSchedulerDb();
  await db
    .run("UPDATE monitoring_alerts SET dismissed = 1 WHERE kind = 'inactivity' AND dismissed = 0")
    .catch(() => null);

  let assistantReply =
    `Got it — logged "${clean}". Take a breather if today was heavy; whenever you have 5 spare minutes, just pick one small step in Career or Mom's Family Vault and we'll stay on track.`;

  if (process.env.OPENAI_API_KEY) {
    try {
      const pulse = await computeAppActivityPulse(new Date());
      const ai = await callOpenAIJson<{ reply?: string }>({
        tier: 'fast',
        temperature: 0.5,
        maxTokens: 160,
        timeoutMs: 10_000,
        system:
          'You are VIRA, a calm, supportive human-like assistant. The user just replied to your "no activity" check-in. Acknowledge their reason warmly without nagging and give 1 practical low-friction suggestion (<= 45 words). Return JSON {"reply": "..."}.',
        user: JSON.stringify({ userReply: clean, summary: pulse.summaryLine }),
      });
      if (ai.reply?.trim()) assistantReply = ai.reply.trim();
    } catch {
      // use clean deterministic reply
    }
  }

  await saveViraMessage({
    role: 'assistant',
    content: assistantReply,
    executedActions: ['acknowledged_checkin'],
  });

  return { assistantReply, memorySaved: true };
}

export { renderViraEmail };
