import { getCareerRoadmap } from '@/lib/careerRoadmap';
import { getFamilyVaultSnapshot } from '@/lib/family/db';
import { dailyFinance } from '@/lib/finance/control';
import { getGymOsSnapshot } from '@/lib/gym/db';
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

export async function computeLifePulse(input: {
  today: string;
  day: WarRoomDay;
  recentDays: WarRoomDay[];
  topics: SystemDesignTopic[];
  jobs: JobApplication[];
}): Promise<LifePulse> {
  const yesterdayDate = shiftDateIst(input.today, -1);

  const [gymTodaySnap, gymYesterdaySnap, financeToday, familySnap, careerSnap] = await Promise.all([
    getGymOsSnapshot(input.today).catch(() => null),
    getGymOsSnapshot(yesterdayDate).catch(() => null),
    dailyFinance().catch(() => null),
    getFamilyVaultSnapshot().catch(() => null),
    getCareerRoadmap().catch(() => null),
  ]);

  // 1. Real Today's Gym Proof
  const todaySets = gymTodaySnap?.todaySession?.sets.filter((s) => !s.warmup) ?? [];
  const todayTargetSets =
    gymTodaySnap?.todayTemplate?.exercises.reduce((sum, ex) => sum + ex.targetSets, 0) ?? 0;
  const todayVolume = todaySets.reduce((sum, s) => sum + Number(s.volumeKg || 0), 0);
  const firstHintKey = gymTodaySnap?.todayTemplate?.exercises[0]?.id;
  const firstCue = firstHintKey ? gymTodaySnap?.exerciseHints?.[firstHintKey] : undefined;

  const gymToday: GymPulse = {
    date: input.today,
    workoutName: gymTodaySnap?.todayTemplate?.name ?? 'Scheduled Split',
    focus: gymTodaySnap?.todayTemplate?.focus ?? '',
    status: gymTodaySnap?.todaySession?.status ?? 'planned',
    workingSetsLogged: todaySets.length,
    targetSetsTotal: todayTargetSets,
    volumeKg: Math.round(todayVolume),
    durationMinutes: Number(gymTodaySnap?.todaySession?.durationMinutes ?? 0),
    weightKg: gymTodaySnap?.todayCheckIn?.weightKg ?? null,
    sleepHours: gymTodaySnap?.todayCheckIn?.sleepHours ?? null,
    topOverloadCue: firstCue ? `${gymTodaySnap?.todayTemplate?.exercises[0]?.name}: ${firstCue.hint}` : null,
    verifiedTrained: todaySets.length > 0,
  };

  // 2. Yesterday Carryover Audit (What was promised vs hard proof)
  const yDayRec = input.recentDays.find((d) => d.date === yesterdayDate) ?? null;
  const twoDaysAgoRec = input.recentDays.find((d) => d.date === shiftDateIst(input.today, -2)) ?? null;
  const ySets = gymYesterdaySnap?.todaySession?.sets.filter((s) => !s.warmup) ?? [];
  const yVolume = Math.round(ySets.reduce((sum, s) => sum + Number(s.volumeKg || 0), 0));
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
    gymYesterdaySnap?.todayTemplate?.weekday !== 0 &&
    gymYesterdaySnap?.todayTemplate?.name !== 'Rest / Recovery' &&
    ySets.length === 0
  ) {
    unfinishedCarryover.push(`Yesterday Gym (${gymYesterdaySnap?.todayTemplate?.name ?? 'Workout'}) had 0 working sets logged.`);
  }
  if (yApplies === 0) {
    unfinishedCarryover.push('0 job applications logged yesterday — do not skip outreach today.');
  }

  const yesterdayAudit: CarryoverAudit = {
    yesterdayDate,
    yesterdayWorkoutName: gymYesterdaySnap?.todayTemplate?.name ?? 'Workout',
    yesterdayGymSets: ySets.length,
    yesterdayGymVolumeKg: yVolume,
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

  // Also check recent 3-day pattern: claiming done repeatedly while 0 applies in 3 days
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
