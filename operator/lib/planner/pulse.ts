import { getCareerRoadmap } from '@/lib/careerRoadmap';
import { getFamilyVaultSnapshot } from '@/lib/family/db';
import { dailyFinance } from '@/lib/finance/control';
import { getSchedulerDb } from '@/lib/scheduler/db';
import type {
  CarryoverAudit,
  GymPulse,
  JobApplication,
  LifePulse,
  SystemDesignTopic,
  WarRoomDay,
} from './types';

function shiftDateIst(dateKey: string, delta: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

type DayGymSummary = {
  templateName: string;
  templateFocus: string;
  weekday: number;
  status: string;
  durationMinutes: number;
  workingSetsLogged: number;
  targetSetsTotal: number;
  volumeKg: number;
  topExerciseName: string | null;
  topExerciseHint: string | null;
};

async function fetchCompactGymSummaries(today: string, yesterdayDate: string): Promise<{
  todayGym: DayGymSummary;
  yesterdayGym: DayGymSummary;
  weightKg: number | null;
  sleepHours: number | null;
}> {
  const empty = (dateKey: string): DayGymSummary => ({
    templateName: 'Scheduled Split',
    templateFocus: '',
    weekday: new Date(`${dateKey}T12:00:00Z`).getUTCDay(),
    status: 'planned',
    durationMinutes: 0,
    workingSetsLogged: 0,
    targetSetsTotal: 0,
    volumeKg: 0,
    topExerciseName: null,
    topExerciseHint: null,
  });

  try {
    const db = await getSchedulerDb();
    const [sessions, sets, overrides, templates, targetRows, checkIn] = await Promise.all([
      db
        .prepare(
          `SELECT id, session_date, template_id, name, status, duration_minutes
           FROM gym_sessions WHERE user_id='default-user' AND session_date IN (?, ?)`,
        )
        .all<{
          id: string;
          session_date: string;
          template_id: string | null;
          name: string;
          status: string;
          duration_minutes: number | null;
        }>(today, yesterdayDate)
        .catch(() => []),
      db
        .prepare(
          `SELECT g.session_date, s.exercise_name, s.weight_kg, s.reps
           FROM gym_set_logs s JOIN gym_sessions g ON g.id = s.session_id
           WHERE g.user_id='default-user' AND g.session_date IN (?, ?) AND s.warmup = 0`,
        )
        .all<{ session_date: string; exercise_name: string; weight_kg: number; reps: number }>(
          today,
          yesterdayDate,
        )
        .catch(() => []),
      db
        .prepare(
          `SELECT schedule_date, template_id FROM gym_schedule_overrides
           WHERE user_id='default-user' AND schedule_date IN (?, ?)`,
        )
        .all<{ schedule_date: string; template_id: string }>(today, yesterdayDate)
        .catch(() => []),
      db
        .prepare(`SELECT id, weekday, name, focus FROM gym_workout_templates WHERE user_id='default-user' AND active=1`)
        .all<{ id: string; weekday: number; name: string; focus: string }>()
        .catch(() => []),
      db
        .prepare(
          `SELECT template_id, SUM(target_sets) AS total_sets,
             MIN(CASE WHEN exercise_order = 1 THEN name END) AS first_ex
           FROM gym_template_exercises GROUP BY template_id`,
        )
        .all<{ template_id: string; total_sets: number; first_ex: string | null }>()
        .catch(() => []),
      db
        .prepare(`SELECT weight_kg, sleep_hours FROM gym_daily_checkins WHERE user_id='default-user' AND checkin_date=?`)
        .get<{ weight_kg: number | null; sleep_hours: number | null }>(today)
        .catch(() => null),
    ]);

    const targetsByTpl = new Map(targetRows.map((r) => [r.template_id, r]));

    const buildForDate = (dateKey: string): DayGymSummary => {
      const weekday = new Date(`${dateKey}T12:00:00Z`).getUTCDay();
      const session = sessions.find((s) => s.session_date === dateKey);
      const override = overrides.find((o) => o.schedule_date === dateKey);
      const tpl =
        (override ? templates.find((t) => t.id === override.template_id) : undefined) ??
        (session?.template_id ? templates.find((t) => t.id === session.template_id) : undefined) ??
        templates.find((t) => t.weekday === weekday) ??
        templates.find((t) => t.weekday === 0);

      const dateSets = sets.filter((s) => s.session_date === dateKey);
      const volumeKg = Math.round(
        dateSets.reduce((sum, s) => sum + Number(s.weight_kg || 0) * Number(s.reps || 0), 0),
      );
      const tgt = tpl ? targetsByTpl.get(tpl.id) : undefined;

      return {
        templateName: tpl?.name ?? session?.name ?? 'Scheduled Split',
        templateFocus: tpl?.focus ?? '',
        weekday: tpl?.weekday ?? weekday,
        status: session?.status ?? 'planned',
        durationMinutes: Number(session?.duration_minutes ?? 0),
        workingSetsLogged: dateSets.length,
        targetSetsTotal: Number(tgt?.total_sets ?? 0),
        volumeKg,
        topExerciseName: tgt?.first_ex ?? null,
        topExerciseHint: null,
      };
    };

    const todayGym = buildForDate(today);
    const yesterdayGym = buildForDate(yesterdayDate);

    if (todayGym.topExerciseName) {
      const prevTop = await db
        .prepare(
          `SELECT s.weight_kg, s.reps
           FROM gym_set_logs s JOIN gym_sessions g ON g.id = s.session_id
           WHERE g.user_id='default-user' AND g.session_date < ? AND lower(s.exercise_name) = lower(?) AND s.warmup = 0
           ORDER BY g.session_date DESC, s.set_number ASC LIMIT 6`,
        )
        .all<{ weight_kg: number; reps: number }>(today, todayGym.topExerciseName)
        .catch(() => []);
      if (prevTop.length > 0) {
        const topKg = Math.max(...prevTop.map((r) => Number(r.weight_kg)));
        todayGym.topExerciseHint = `Last top ${topKg}kg (${prevTop[0].reps} reps) — aim +1 rep or clean form`;
      }
    }

    return {
      todayGym,
      yesterdayGym,
      weightKg: checkIn?.weight_kg != null ? Number(checkIn.weight_kg) : null,
      sleepHours: checkIn?.sleep_hours != null ? Number(checkIn.sleep_hours) : null,
    };
  } catch {
    return {
      todayGym: empty(today),
      yesterdayGym: empty(yesterdayDate),
      weightKg: null,
      sleepHours: null,
    };
  }
}

export async function computeLifePulse(input: {
  today: string;
  day: WarRoomDay;
  recentDays: WarRoomDay[];
  topics: SystemDesignTopic[];
  jobs: JobApplication[];
}): Promise<LifePulse> {
  const yesterdayDate = shiftDateIst(input.today, -1);

  const [gymSummary, financeToday, familySnap, careerSnap] = await Promise.all([
    fetchCompactGymSummaries(input.today, yesterdayDate),
    dailyFinance().catch(() => null),
    getFamilyVaultSnapshot().catch(() => null),
    getCareerRoadmap().catch(() => null),
  ]);

  // 1. Real Today's Gym Proof
  const gymToday: GymPulse = {
    date: input.today,
    workoutName: gymSummary.todayGym.templateName,
    focus: gymSummary.todayGym.templateFocus,
    status: gymSummary.todayGym.status,
    workingSetsLogged: gymSummary.todayGym.workingSetsLogged,
    targetSetsTotal: gymSummary.todayGym.targetSetsTotal,
    volumeKg: gymSummary.todayGym.volumeKg,
    durationMinutes: gymSummary.todayGym.durationMinutes,
    weightKg: gymSummary.weightKg,
    sleepHours: gymSummary.sleepHours,
    topOverloadCue:
      gymSummary.todayGym.topExerciseName && gymSummary.todayGym.topExerciseHint
        ? `${gymSummary.todayGym.topExerciseName}: ${gymSummary.todayGym.topExerciseHint}`
        : null,
    verifiedTrained: gymSummary.todayGym.workingSetsLogged > 0,
  };

  // 2. Yesterday Carryover Audit (What was promised vs hard proof)
  const yDayRec = input.recentDays.find((d) => d.date === yesterdayDate) ?? null;
  const twoDaysAgoRec = input.recentDays.find((d) => d.date === shiftDateIst(input.today, -2)) ?? null;
  const yApplies = input.jobs.filter((j) => j.appliedDate === yesterdayDate).length;

  const unfinishedCarryover: string[] = [];
  if (yDayRec) {
    if (!yDayRec.block1Done) unfinishedCarryover.push(`Yesterday Block 1 unfinished: ${yDayRec.block1Title}`);
    if (!yDayRec.block2Done) unfinishedCarryover.push(`Yesterday Block 2 unfinished: ${yDayRec.block2Title}`);
    if (!yDayRec.block3Done) unfinishedCarryover.push(`Yesterday Block 3 unfinished: ${yDayRec.block3Title}`);
    if (yDayRec.outcome === 'doomscrolled') {
      unfinishedCarryover.push('Yesterday marked Doomscrolled — recover momentum with a clean 150m sprint today.');
    }
  }
  if (
    gymSummary.yesterdayGym.weekday !== 0 &&
    gymSummary.yesterdayGym.templateName !== 'Rest / Recovery' &&
    gymSummary.yesterdayGym.templateName !== 'Rest' &&
    gymSummary.yesterdayGym.workingSetsLogged === 0
  ) {
    unfinishedCarryover.push(`Yesterday Gym (${gymSummary.yesterdayGym.templateName}) had 0 working sets logged.`);
  }
  if (yApplies === 0) {
    unfinishedCarryover.push('0 job applications logged yesterday — do not skip outreach today.');
  }

  const yesterdayAudit: CarryoverAudit = {
    yesterdayDate,
    yesterdayWorkoutName: gymSummary.yesterdayGym.templateName,
    yesterdayGymSets: gymSummary.yesterdayGym.workingSetsLogged,
    yesterdayGymVolumeKg: gymSummary.yesterdayGym.volumeKg,
    yesterdaySprintMinutes: yDayRec?.loggedMinutes ?? 0,
    yesterdayOutcome: yDayRec?.outcome ?? 'none',
    yesterdayPromisedLock: twoDaysAgoRec?.tomorrowLock || yDayRec?.tomorrowLock || '',
    yesterdayAppliesCount: yApplies,
    unfinishedCarryover,
  };

  // 3. Today's Hard Evidence & Bluff Detector
  const jobsAppliedToday = input.jobs.filter((j) => j.appliedDate === input.today).length;
  const topicsUpdatedToday = input.topics.filter((t) => t.updatedAt.slice(0, 10) === input.today).length;

  const bluffWarnings: string[] = [];
  let integrityPenalty = 0;

  if (input.day.block1Done && !input.day.block1Proof.trim() && topicsUpdatedToday === 0) {
    bluffWarnings.push('Block 1 (System Design) marked Done with 0 proof note and 0 topic updates today.');
    integrityPenalty += 25;
  }
  if (input.day.block2Done && !input.day.block2Proof.trim() && input.day.loggedMinutes < 45) {
    bluffWarnings.push('Block 2 (Build/Code) marked Done without a concrete artifact note or logged focus minutes.');
    integrityPenalty += 25;
  }
  if (input.day.block3Done && jobsAppliedToday === 0 && !input.day.block3Proof.trim()) {
    bluffWarnings.push('Block 3 (Job Switch + YC) marked Done, but 0 job applications were logged today.');
    integrityPenalty += 25;
  }
  if (input.day.outcome === 'shipped' && input.day.loggedMinutes < 90 && !input.day.shippedNote.trim()) {
    bluffWarnings.push('Claimed "Shipped" with under 90m logged and no shipped summary.');
    integrityPenalty += 20;
  }
  if (gymToday.status === 'completed' && gymToday.workingSetsLogged === 0) {
    bluffWarnings.push('Gym session marked completed with 0 working sets/weights logged.');
    integrityPenalty += 20;
  }

  const threeDaysAgo = shiftDateIst(input.today, -3);
  const recentApplies3d = input.jobs.filter((j) => j.appliedDate >= threeDaysAgo && j.appliedDate <= input.today).length;
  const recentClaims3d = input.recentDays.filter(
    (d) => d.date >= threeDaysAgo && d.date <= input.today && d.block3Done,
  ).length;
  if (recentClaims3d >= 2 && recentApplies3d === 0) {
    bluffWarnings.push(`Pattern alert: Block 3 marked Done ${recentClaims3d} times in last 4 days, yet 0 applications logged.`);
    integrityPenalty += 15;
  }

  const truthScore = Math.max(0, Math.min(100, 100 - integrityPenalty));

  const nextFamilyEv = familySnap?.summary.nextUpcomingEvent;
  const familyNextAlert =
    nextFamilyEv && nextFamilyEv.daysUntil <= 30
      ? `${nextFamilyEv.holder}: ${nextFamilyEv.title} (${nextFamilyEv.kind === 'maturity' ? 'Maturity' : 'Due'} in ${nextFamilyEv.daysUntil}d)`
      : null;

  return {
    gymToday,
    yesterdayAudit,
    financeTodaySpent: Number(financeToday?.spent ?? 0),
    financeDailyLimit: Number(financeToday?.dailyLimit ?? 0),
    familyNextAlert,
    careerGoalTitle: careerSnap?.goalTitle ?? 'C# / .NET & Automation Developer',
    careerProgressPct: Number(careerSnap?.overallProgressPct ?? 0),
    jobsAppliedToday,
    topicsUpdatedToday,
    truthScore,
    bluffWarnings,
  };
}
