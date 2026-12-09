import { googleOAuthConfigured } from '@/lib/google/auth';
import { getGoogleTaskLink } from '@/lib/google/db';
import { syncTaskToGoogle } from '@/lib/google/sync';
import { getSchedulerDb, getTasksForDate } from '@/lib/scheduler/db';
import { getFinanceData } from '@/lib/financeData';
import { sendViraMail, viraAppUrl } from '@/lib/mail/deliver';
import {
  adaptSubjectToMood,
  renderViraEmail,
  type ViraEmailInput,
  type ViraMailRowItem,
  type ViraMailSection,
} from '@/lib/mail/template';
import { butlerGreeting, formatInrWhole, getIstCalendarContext } from '@/lib/mail/voice';
import { getViraMoodReport } from '@/lib/vira/mood';
import type { ViraMoodReport } from '@/lib/vira/types';
import { getGymOsSnapshot } from './db';
import {
  claimGymReminder,
  completeGymReminder,
  ensureGymSchedulerTask,
  getGymReminderSettings,
  gymReminderSchedule,
  timeToMinutes,
} from './reminderStore';
import type { GymOsSnapshot, GymReminderScheduleItem, GymReminderSlot, GymSetLog } from './types';

type DeliveryResult = { sent: boolean; provider?: 'gmail' | 'resend'; error?: string };

export type DueGymReminder = {
  workoutDate: string;
  slot: GymReminderScheduleItem;
};

function zonedParts(now: Date, timezone: string): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

const TERMINAL_SESSION_SKIP_SLOTS = new Set<GymReminderSlot>([
  'launch',
  'checkpoint-1',
  'checkpoint-2',
  'checkpoint-3',
]);

function slotWindowEndMinutes(
  schedule: GymReminderScheduleItem[],
  index: number,
  scheduledMinutes: number,
): number {
  const slot = schedule[index].slot;
  if (slot === 'briefing') return Math.min(1439, scheduledMinutes + 240);
  if (slot === 'debrief') return Math.min(1439, scheduledMinutes + 240);

  const next = schedule[index + 1];
  const nextScheduled = next ? timeToMinutes(next.time) : scheduledMinutes + 30;
  const untilNext = nextScheduled > scheduledMinutes ? nextScheduled - 1 : scheduledMinutes + 25;
  return Math.min(1439, Math.max(scheduledMinutes + 9, Math.min(scheduledMinutes + 25, untilNext)));
}

function evaluateDueGymSlots(now: Date, snapshot: GymOsSnapshot): {
  workoutDate: string;
  due: GymReminderScheduleItem[];
  exactMatch: GymReminderScheduleItem | null;
} {
  const current = zonedParts(now, snapshot.reminders.timezone);
  const schedule = gymReminderSchedule(snapshot.profile);
  const deliveryBySlot = new Map(snapshot.reminders.deliveries.map((d) => [d.slot, d]));
  const sessionCompleted = snapshot.todaySession?.status === 'completed';

  const exactMatch =
    schedule.find((item) => {
      const scheduled = timeToMinutes(item.time);
      return current.minutes >= scheduled && current.minutes <= scheduled + 9;
    }) ?? null;

  const due = schedule.filter((item, index) => {
    const existing = deliveryBySlot.get(item.slot);
    if (existing?.status === 'sent' || (existing?.attempts ?? 0) >= 5) return false;
    if (sessionCompleted && TERMINAL_SESSION_SKIP_SLOTS.has(item.slot)) return false;

    const scheduled = timeToMinutes(item.time);
    const windowEnd = slotWindowEndMinutes(schedule, index, scheduled);
    return current.minutes >= scheduled && current.minutes <= windowEnd;
  });

  return { workoutDate: current.date, due, exactMatch };
}

export function getDueGymReminder(now: Date, snapshot: GymOsSnapshot): DueGymReminder | null {
  const { workoutDate, due, exactMatch } = evaluateDueGymSlots(now, snapshot);
  if (due.length > 0) return { workoutDate, slot: due[0] };
  return exactMatch ? { workoutDate, slot: exactMatch } : null;
}

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#039;');
}

function time12(time: string): string {
  const [hour, minute] = time.split(':').map(Number);
  const suffix = hour >= 12 ? 'PM' : 'AM';
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${suffix}`;
}

function phaseCopy(slot: GymReminderSlot, snapshot: GymOsSnapshot, nextExercise: string, completed: number, total: number) {
  if (slot === 'briefing') return {
    subject: `VIRA · Morning & Training Brief: ${snapshot.todayTemplate.name}`,
    badge: 'Gym Briefing',
    tone: 'emerald' as const,
    headline: `Today’s session is set: ${snapshot.todayTemplate.name}.`,
    directive: `I’ve pulled your target split (${snapshot.todayTemplate.focus}) and your previous working numbers below so you can walk in calm and focused without guessing weights.`,
    butlerNote: 'Warm up the joints patiently on set one, keep the eccentric clean, and remember — consistency beats heroics by a wide margin.',
  };
  if (slot === 'launch') return {
    subject: `VIRA · Gym in 5m: ${snapshot.todayTemplate.name}`,
    badge: 'Session Starting',
    tone: 'blue' as const,
    headline: 'Five minutes out — kit up cleanly.',
    directive: `Close the open tabs for now, grab your water, and open with ${nextExercise}. The hardest half of training is simply stepping onto the floor.`,
    butlerNote: 'Put the phone on Focus, trust the weights listed below, and enjoy the session.',
  };
  if (slot === 'checkpoint-1') return {
    subject: `VIRA · Gym Checkpoint 1/3 (${completed}/${total} sets)`,
    badge: 'Checkpoint 1/3',
    tone: 'blue' as const,
    headline: 'Opening pace check.',
    directive: `Tap in the sets already behind you when you catch your breath. Up next: ${nextExercise}. Clean reps first; ego weights later.`,
    butlerNote: 'If anything feels sticky or tweaky today, log the pain score honestly so I adjust future loads instead of compounding strain.',
  };
  if (slot === 'checkpoint-2') return {
    subject: `VIRA · Gym Checkpoint 2/3 (${completed}/${total} sets)`,
    badge: 'Halfway Check',
    tone: 'indigo' as const,
    headline: 'Halfway through — steady posture.',
    directive: `You have ${completed} of ${total} target working sets logged. Next movement in queue: ${nextExercise}. Keep rest strict enough to stay warm, long enough to lift well.`,
    butlerNote: 'Quality tension builds far more than rushed junk volume.',
  };
  if (slot === 'checkpoint-3') return {
    subject: `VIRA · Closing Block (${completed}/${total} sets)`,
    badge: 'Final Block',
    tone: 'amber' as const,
    headline: 'Final working stretch.',
    directive: `Finish cleanly starting with ${nextExercise}. Keep form crisp on the fatigue sets and save a little energy for recovery tonight.`,
    butlerNote: 'Once your last rep lands, hit finish in Gym OS while rest-time accuracy is still fresh.',
  };
  return {
    subject: `VIRA · Session Debrief: ${snapshot.todayTemplate.name}`,
    badge: 'Post-Workout',
    tone: 'emerald' as const,
    headline: snapshot.todaySession?.status === 'completed'
      ? 'Nicely handled. Session closed and logged.'
      : 'Training window closed — seal the record.',
    directive: snapshot.todaySession?.status === 'completed'
      ? `You closed today’s ${snapshot.todayTemplate.name} session with ${completed} working sets. Note soreness, energy, and anything worth remembering while it is fresh.`
      : `Log any remaining sets, post-session soreness, and mental fatigue in Gym OS. What isn't recorded won't inform next week's progression.`,
    butlerNote: 'Hydrate, get proper protein in tonight, and take pride in having shown up.',
  };
}

async function batchPerformancesFor(
  snapshot: GymOsSnapshot,
): Promise<Map<string, { label: string; sets: GymSetLog[] }>> {
  const result = new Map<string, { label: string; sets: GymSetLog[] }>();
  const missingNames: string[] = [];

  for (const exercise of snapshot.todayTemplate.exercises) {
    const key = exercise.name.toLowerCase();
    const current =
      snapshot.todaySession?.sets.filter(
        (set) => !set.warmup && set.exerciseName.toLowerCase() === key,
      ) ?? [];
    if (current.length) {
      result.set(key, { label: 'Tonight', sets: current });
    } else if (!missingNames.includes(key)) {
      missingNames.push(key);
    }
  }

  if (missingNames.length === 0) return result;

  const database = await getSchedulerDb();
  const placeholders = missingNames.map(() => '?').join(',');
  const rows = (await database
    .prepare(
      `SELECT s.id, s.template_exercise_id, s.exercise_name, s.set_number, s.weight_kg, s.reps,
              s.rir, s.pain, s.warmup, s.notes, s.logged_at, g.session_date,
              lower(s.exercise_name) AS norm_name
       FROM gym_set_logs s
       JOIN gym_sessions g ON g.id = s.session_id
       WHERE g.user_id = 'default-user'
         AND g.session_date < ?
         AND lower(s.exercise_name) IN (${placeholders})
         AND s.warmup = 0
       ORDER BY norm_name, g.session_date DESC, s.set_number ASC`,
    )
    .all(snapshot.date, ...missingNames)) as Array<Record<string, unknown>>;

  const latestDateByName = new Map<string, string>();
  const setsByName = new Map<string, GymSetLog[]>();
  for (const row of rows) {
    const norm = String(row.norm_name);
    const sessionDate = String(row.session_date);
    const latest = latestDateByName.get(norm);
    if (!latest) {
      latestDateByName.set(norm, sessionDate);
      setsByName.set(norm, []);
    } else if (sessionDate !== latest) {
      continue;
    }
    setsByName.get(norm)!.push({
      id: String(row.id),
      exerciseId: row.template_exercise_id ? String(row.template_exercise_id) : null,
      exerciseName: String(row.exercise_name),
      setNumber: Number(row.set_number),
      weightKg: Number(row.weight_kg),
      reps: Number(row.reps),
      rir: Number(row.rir),
      pain: Number(row.pain),
      warmup: Boolean(row.warmup),
      notes: String(row.notes ?? ''),
      loggedAt: String(row.logged_at),
      volumeKg: Number(row.weight_kg) * Number(row.reps),
      estimatedOneRepMax: Number(row.weight_kg) * (1 + Number(row.reps) / 30),
    });
  }

  for (const [norm, dateLabel] of latestDateByName.entries()) {
    const sets = setsByName.get(norm);
    if (sets?.length) {
      result.set(norm, { label: `Last · ${dateLabel}`, sets });
    }
  }

  return result;
}

async function buildMorningBriefBullets(snapshot: GymOsSnapshot): Promise<string[]> {
  try {
    const [finance, tasks] = await Promise.all([
      getFinanceData('default-user').catch(() => null),
      getTasksForDate(snapshot.date).catch(() => []),
    ]);

    const openTasks = tasks
      .filter((t) => !t.id.startsWith('gym-os:') && t.status === 'planned')
      .slice(0, 3)
      .map((t) => `${t.startTime} ${t.title}`);

    const moneyLine = finance && !finance.isMock
      ? `Spent ${formatInrWhole(finance.totalSpent)} / ${formatInrWhole(finance.totalBudget)}${typeof finance.liquidBalance === 'number' ? ` · Bank buffer ${formatInrWhole(finance.liquidBalance)}` : ''}`
      : null;

    let bullets: string[] = [];
    const apiKey = process.env.OPENAI_API_KEY;
    if (apiKey) {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(6_000),
        body: JSON.stringify({
          model: process.env.OPENAI_FINANCE_MODEL || 'gpt-4o-mini',
          temperature: 0.35,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content:
                'You are VIRA, a calm, smart, witty, caring personal butler. Write a 20-second morning brief for someone who likes focus without clutter. Return JSON: { "bullets": ["Gym: ...", "Money: ...", "Focus: ..."] } — max 18 words per bullet, sharp and warm.',
            },
            {
              role: 'user',
              content: JSON.stringify({
                gym: `${snapshot.todayTemplate.name} (${snapshot.todayTemplate.focus}) at ${snapshot.profile.trainingStartTime}`,
                money: moneyLine ?? 'Open Finance to review month spend',
                tasks: openTasks,
              }),
            },
          ],
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
        const raw = json.choices?.[0]?.message?.content;
        if (raw) {
          const parsed = JSON.parse(raw) as { bullets?: string[] };
          if (Array.isArray(parsed.bullets)) {
            bullets = parsed.bullets.filter((b) => typeof b === 'string' && b.trim()).slice(0, 3);
          }
        }
      }
    }

    if (bullets.length === 0) {
      bullets = [
        `Training: ${snapshot.todayTemplate.name} at ${time12(snapshot.profile.trainingStartTime)} (${snapshot.todayTemplate.exercises.length} movements).`,
        moneyLine ? `Money: ${moneyLine}.` : 'Money: Ledger ready whenever you want to glance at Finance.',
        openTasks.length ? `Top Focus: ${openTasks.join(' · ')}` : 'Focus: Clean runway — execute your primary sprint before distractions arrive.',
      ];
    }

    return bullets;
  } catch {
    return [];
  }
}

export async function buildGymEmailPayload(
  slot: GymReminderSlot,
  snapshot: GymOsSnapshot,
  now = new Date(),
  forcedMood?: ViraMoodReport | null,
): Promise<{ subject: string; emailInput: ViraEmailInput }> {
  const ist = getIstCalendarContext(now);
  const mood =
    forcedMood !== undefined
      ? forcedMood
      : await getViraMoodReport({ generateRewards: slot === 'briefing', now }).catch(() => null);
  const total = snapshot.todayTemplate.exercises.reduce((sum, exercise) => sum + exercise.targetSets, 0);
  const completed = snapshot.todaySession?.sets.filter((set) => !set.warmup).length ?? 0;
  const nextExercise = snapshot.todayTemplate.exercises.find((exercise) => {
    const logged = snapshot.todaySession?.sets.filter((set) => !set.warmup && set.exerciseName.toLowerCase() === exercise.name.toLowerCase()).length ?? 0;
    return logged < exercise.targetSets;
  })?.name ?? 'session debrief';

  const copy = phaseCopy(slot, snapshot, nextExercise, completed, total);
  const morningBullets = slot === 'briefing' ? await buildMorningBriefBullets(snapshot) : [];
  const percent = total ? Math.min(100, Math.round((completed / total) * 100)) : 100;
  const muscles = Array.from(new Set(snapshot.todayTemplate.exercises.map((exercise) => exercise.muscleGroup))).join(' · ');

  const performances = await batchPerformancesFor(snapshot);

  const exerciseRows: ViraMailRowItem[] = snapshot.todayTemplate.exercises.map((exercise, index) => {
    const performance = performances.get(exercise.name.toLowerCase());
    const hint = snapshot.exerciseHints?.[exercise.id];
    const setLine = performance?.sets.map((set) => `${set.weightKg}kg × ${set.reps} @RIR${set.rir}`).join(' · ') ?? 'No prior working-set record';
    return {
      label: `${String(index + 1).padStart(2, '0')}. ${exercise.name}`,
      detail: `${exercise.muscleGroup} · ${exercise.targetSets} × ${exercise.minReps}-${exercise.maxReps} reps · ${exercise.restSeconds}s rest`,
      accentText: `${performance?.label ?? 'Last'}: ${setLine}${hint ? ` · Target: ${hint.hint}` : ''}`,
    };
  });

  const schedule = gymReminderSchedule(snapshot.profile);
  const scheduleLine = schedule.map((item) => `${time12(item.time)} ${item.label}`).join(' · ');

  const sections: ViraMailSection[] = [
    ...(morningBullets.length ? [{ title: 'Morning Snapshot', bullets: morningBullets }] : []),
    {
      title: `Session Blueprint · ${snapshot.todayTemplate.focus}`,
      rows: exerciseRows,
    },
    {
      title: 'Check-In Rhythm',
      paragraphs: [scheduleLine],
    },
  ];

  const emailInput: ViraEmailInput = {
    previewText: `${snapshot.todayTemplate.name} (${completed}/${total} sets) — ${copy.directive}`,
    badge: copy.badge,
    timestampLabel: ist.time12,
    tone: copy.tone,
    headline: copy.headline,
    lead: `${butlerGreeting(ist.minutesOfDay)} ${copy.directive}`,
    metrics: [
      {
        label: 'Split',
        value: snapshot.todayTemplate.name,
        detail: muscles.slice(0, 32),
      },
      {
        label: 'Working Sets',
        value: `${completed}/${total}`,
        detail: `${percent}% complete`,
      },
      {
        label: 'Up Next',
        value: nextExercise.slice(0, 22),
        detail: time12(snapshot.profile.trainingStartTime),
      },
    ],
    progress: {
      label: 'Session Completion',
      valueLabel: `${completed} / ${total} working sets (${percent}%)`,
      percent,
      tone: copy.tone,
    },
    sections,
    butlerNote: copy.butlerNote,
    mood,
    primaryCta: {
      label: 'Open Gym OS →',
      href: viraAppUrl('/gym'),
    },
    secondaryCta: {
      label: 'Ask VIRA About Form / Swaps',
      href: viraAppUrl('/vira'),
    },
    footerNote: `VIRA · Gym OS · ${snapshot.date} · Asia/Kolkata`,
  };

  return { subject: adaptSubjectToMood(copy.subject, mood), emailInput };
}

async function emailContent(
  slot: GymReminderSlot,
  snapshot: GymOsSnapshot,
  now = new Date(),
  forcedMood?: ViraMoodReport | null,
): Promise<{ subject: string; html: string; text: string }> {
  const { subject, emailInput } = await buildGymEmailPayload(slot, snapshot, now, forcedMood);
  const rendered = await renderViraEmail(emailInput);
  return { subject, html: rendered.html, text: rendered.text };
}

async function deliver(input: { to: string; subject: string; html: string; text: string }): Promise<DeliveryResult> {
  const result = await sendViraMail(input);
  return {
    sent: result.sent,
    provider: result.provider,
    error: result.error,
  };
}

async function synchronizeTask(snapshot: GymOsSnapshot) {
  if (!googleOAuthConfigured()) return;
  const sync = await ensureGymSchedulerTask({ date: snapshot.date, profile: snapshot.profile, template: snapshot.todayTemplate, session: snapshot.todaySession });
  if (!sync.task) return;
  const link = await getGoogleTaskLink(sync.task.id);
  if (sync.changed || !link?.syncedAt) await syncTaskToGoogle(sync.task);
}

export async function dispatchGymReminders(now = new Date()) {
  const settings = await getGymReminderSettings();
  if (!settings.enabled || !settings.recipientEmail) return { status: 'disabled', sent: 0, failed: 0 };
  const local = zonedParts(now, settings.timezone);
  const snapshot = await getGymOsSnapshot(local.date);
  if (snapshot.todayTemplate.weekday === 0) return { status: 'rest-day', sent: 0, failed: 0 };
  await synchronizeTask(snapshot);

  const { workoutDate, due, exactMatch } = evaluateDueGymSlots(now, snapshot);
  if (due.length === 0) {
    return exactMatch
      ? { status: 'already-attempted', slot: exactMatch.slot, sent: 0, failed: 0 }
      : { status: 'not-due', sent: 0, failed: 0 };
  }

  let sentCount = 0;
  let failedCount = 0;
  let primarySlot: GymReminderSlot | undefined;
  let lastProvider: 'gmail' | 'resend' | null = null;
  let lastError: string | undefined;
  let mood: ViraMoodReport | null | undefined;
  const sentSlots: GymReminderSlot[] = [];

  for (const item of due) {
    const claimed = await claimGymReminder({ workoutDate, slot: item.slot, scheduledTime: item.time, now });
    if (!claimed) continue;

    if (mood === undefined) {
      mood = await getViraMoodReport({ generateRewards: due.some((d) => d.slot === 'briefing'), now }).catch(() => null);
    }

    primarySlot ??= item.slot;
    const content = await emailContent(item.slot, snapshot, now, mood);
    const result = await deliver({ to: settings.recipientEmail, ...content });
    await completeGymReminder({
      workoutDate,
      slot: item.slot,
      sent: result.sent,
      provider: result.provider,
      error: result.error,
      now,
    });

    if (result.provider) lastProvider = result.provider;
    if (result.sent) {
      sentCount += 1;
      sentSlots.push(item.slot);
    } else {
      failedCount += 1;
      lastError = result.error;
    }
  }

  if (sentCount === 0 && failedCount === 0) {
    return { status: 'already-attempted', slot: due[0].slot, sent: 0, failed: 0 };
  }

  return {
    status: sentCount > 0 ? 'sent' : 'failed',
    slot: sentSlots[0] ?? primarySlot,
    slots: sentSlots,
    provider: lastProvider,
    sent: sentCount,
    failed: failedCount,
    error: lastError,
  };
}

export async function sendGymReminderTest(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Use a date in YYYY-MM-DD format.');
  const settings = await getGymReminderSettings();
  if (!settings.enabled) throw new Error('Gym emails are paused. Enable them before testing.');
  const snapshot = await getGymOsSnapshot(date);
  if (snapshot.todayTemplate.weekday === 0) throw new Error('Select a training day, not Sunday recovery.');
  await synchronizeTask(snapshot);
  const content = await emailContent('briefing', snapshot);
  const result = await deliver({ to: settings.recipientEmail, ...content, subject: `[TEST] ${content.subject}` });
  if (!result.sent) throw new Error(result.error ?? 'Test email failed.');
  return { sent: true, provider: result.provider, recipient: settings.recipientEmail };
}
