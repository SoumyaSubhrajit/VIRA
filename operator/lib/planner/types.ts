import type { SchedulerTask } from '@/lib/scheduler/types';

export type SprintOutcome = 'pending' | 'shipped' | 'partial' | 'doomscrolled';

export type SystemDesignStatus =
  | 'not_started'
  | 'studying'
  | 'practiced'
  | 'interview_ready';

export type JobApplicationStatus =
  | 'target'
  | 'applied'
  | 'screening'
  | 'interview'
  | 'offer'
  | 'rejected';

export interface DailyClockBlock {
  id: string;
  timeRange: string;
  label: string;
  mode: 'home' | 'builder' | 'free';
  minutes: number;
  note: string;
  isFocusWindow?: boolean;
}

export interface WarRoomDay {
  date: string;
  targetMinutes: number;
  loggedMinutes: number;
  block1Title: string;
  block1Minutes: number;
  block1Done: boolean;
  block1Proof: string;
  block2Title: string;
  block2Minutes: number;
  block2Done: boolean;
  block2Proof: string;
  block3Title: string;
  block3Minutes: number;
  block3Done: boolean;
  block3Proof: string;
  outcome: SprintOutcome;
  shippedNote: string;
  tomorrowLock: string;
  updatedAt: string;
}

export interface SystemDesignTopic {
  id: string;
  sortOrder: number;
  title: string;
  category: string;
  stackMapping: string;
  tradeoffs: string;
  status: SystemDesignStatus;
  notes: string;
  updatedAt: string;
}

export interface JobApplication {
  id: string;
  company: string;
  role: string;
  source: string;
  stack: string;
  compensation: string;
  url: string;
  status: JobApplicationStatus;
  appliedDate: string;
  notes: string;
  updatedAt: string;
}

export interface StartupIdea {
  id: string;
  title: string;
  domain: string;
  painPoint: string;
  outcomeModel: string;
  aiVerdict: string;
  moatScore: number;
  status: 'exploring' | 'validating' | 'building' | 'parked';
  createdAt: string;
}

export interface YcDomainTrack {
  id: string;
  name: string;
  shift: string;
  whyPostSaas: string;
  examplePlay: string;
  fitWithYourStack: string;
}

export interface WarRoomMetrics {
  doomscrollFreeStreak: number;
  weeklyFocusMinutes: number;
  weeklyTargetMinutes: number;
  systemDesignReadyCount: number;
  systemDesignTotalCount: number;
  activeJobApplicationsCount: number;
  appliedThisWeekCount: number;
}

export type GoalStatus = 'active' | 'paused' | 'done';
export type KeyResultMetricType = 'count' | 'percent' | 'boolean' | 'currency' | 'duration';
export type KeyResultStatus = 'active' | 'paused' | 'done';
export type GoalEnergy = 'low' | 'medium' | 'high';

export interface PlannerKeyResult {
  id: string;
  goalId: string;
  title: string;
  metricType: KeyResultMetricType;
  unit: string;
  baseline: number;
  target: number;
  current: number;
  estimatedMinutes: number;
  energy: GoalEnergy;
  taskTemplate: string;
  status: KeyResultStatus;
  sortOrder: number;
  updatedAt: string;
}

export interface PlannerGoal {
  id: string;
  title: string;
  why: string;
  deadline: string;
  priority: 1 | 2 | 3;
  successMetric: string;
  targetValue: number;
  currentValue: number;
  confidence: number;
  status: GoalStatus;
  keyResults: PlannerKeyResult[];
  updatedAt: string;
}

export interface GymPulse {
  date: string;
  workoutName: string;
  focus: string;
  status: string;
  workingSetsLogged: number;
  targetSetsTotal: number;
  volumeKg: number;
  durationMinutes: number;
  weightKg: number | null;
  sleepHours: number | null;
  topOverloadCue: string | null;
  verifiedTrained: boolean;
}

export interface CarryoverAudit {
  yesterdayDate: string;
  yesterdayWorkoutName: string;
  yesterdayGymSets: number;
  yesterdayGymVolumeKg: number;
  yesterdaySprintMinutes: number;
  yesterdayOutcome: SprintOutcome | 'none';
  yesterdayPromisedLock: string;
  yesterdayAppliesCount: number;
  unfinishedCarryover: string[];
}

export interface LifePulse {
  gymToday: GymPulse;
  yesterdayAudit: CarryoverAudit;
  financeTodaySpent: number;
  financeDailyLimit: number;
  familyNextAlert: string | null;
  careerGoalTitle: string;
  careerProgressPct: number;
  jobsAppliedToday: number;
  topicsUpdatedToday: number;
  truthScore: number;
  bluffWarnings: string[];
}

export type BrainVerdictStatus = 'honest_progress' | 'drifting' | 'bluffing_detected';

export interface SecondBrainReport {
  date: string;
  truthScore: number;
  verdictStatus: BrainVerdictStatus;
  morningVerdict: string;
  bluffFlags: string[];
  carryoverLeft: string[];
  todaysNonNegotiables: string[];
  patternAlert: string;
  generatedAt: string;
}

export interface WarRoomSnapshot {
  today: string;
  day: WarRoomDay;
  clockBlocks: DailyClockBlock[];
  tasks: SchedulerTask[];
  goals: PlannerGoal[];
  recentDays: WarRoomDay[];
  systemDesignTopics: SystemDesignTopic[];
  jobApplications: JobApplication[];
  startupIdeas: StartupIdea[];
  ycDomains: YcDomainTrack[];
  metrics: WarRoomMetrics;
  lifePulse: LifePulse;
  brainReport: SecondBrainReport | null;
  aiConfigured: boolean;
}
