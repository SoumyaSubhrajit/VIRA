export const RADAR_CATEGORIES = [
  'Startup Ideas',
  'Local LLM Builds',
  'Rising Languages',
  'AI & Agents',
  'Dev Tools',
  'GitHub Repos',
  'Security',
  '.NET / Automation',
] as const;

export const RADAR_REGIONS = [
  'USA / YC',
  'China',
  'Germany / EU',
  'Finland / Nordics',
  'Ukraine',
  'Global',
] as const;

export const RADAR_STAGES = ['early_signal', 'community', 'media'] as const;

export type RadarCategory = (typeof RADAR_CATEGORIES)[number];
export type RadarRegion = (typeof RADAR_REGIONS)[number];
export type SignalStage = (typeof RADAR_STAGES)[number];

export interface TechRadarItem {
  id: string;
  title: string;
  url: string;
  source: string;
  region: RadarRegion;
  stage: SignalStage;
  category: RadarCategory;
  language?: string | null;
  metric: string;
  tldr: string;
  howToUse: string;
  saved: boolean;
  fetchedDate: string;
}

export interface LanguageTrend {
  language: string;
  repoCount7d: number;
  totalStars7d: number;
  sharePct: number;
  topRepo: string;
  topRepoUrl: string;
  topRepoStars: number;
}

export interface VerticalConvergence {
  vertical: string;
  signalCount: number;
  regions: RadarRegion[];
  earlyCount: number;
  convergenceScore: number;
  topExamples: Array<{ title: string; url: string; region: RadarRegion; source: string }>;
  opportunity: string;
}

export interface RegionalBrief {
  region: RadarRegion;
  signalCount: number;
  earlyCount: number;
  dominantVertical: string;
  topSignalTitle: string;
  topSignalUrl: string;
}

export interface IndustryStartupSample {
  name: string;
  whatTheyBuild: string;
  url: string;
  source: string;
}

export interface IndustryBoomStat {
  industry: string;
  ycBatchCount: number;
  ycSharePct: number;
  liveSignalCount: number;
  earlySignalCount: number;
  heatLevel: 'Booming' | 'Crowded' | 'Steady' | 'Niche';
  previousCount: number | null;
  delta: number | null;
  samples: IndustryStartupSample[];
  boringWedgeHint: string;
}

export interface LocalLlmBuildSummary {
  topUseCases: string[];
  builds: Array<{
    title: string;
    url: string;
    source: string;
    metric: string;
    whatItDoes: string;
  }>;
}

export interface GlobalStartupReport {
  generatedAt: string;
  fetchedDate: string;
  totalSignalsAnalyzed: number;
  earlySignalCount: number;
  communityCount: number;
  mediaCount: number;
  topLanguage: string;
  siliconValleyShift: string;
  industryBoom: IndustryBoomStat[];
  localLlmBuilds: LocalLlmBuildSummary;
  hotVerticals: VerticalConvergence[];
  regionalBriefs: RegionalBrief[];
  whereYouStand: {
    matchingSignalsCount: number;
    strongestFitVertical: string;
    gapToWatch: string;
    recommendedAction: string;
  };
}

export interface TechRadarPayload {
  items: TechRadarItem[];
  fetchedDate: string;
  lastSyncedAt: string | null;
  languageTrends: LanguageTrend[];
  sourceCount: number;
  report: GlobalStartupReport | null;
  stale?: boolean;
  refreshingInBackground?: boolean;
}
