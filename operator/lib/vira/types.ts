export type ViraMemoryCategory =
  | 'habit'
  | 'gym'
  | 'career'
  | 'preference'
  | 'failure'
  | 'win'
  | 'market';

export type MarketIntelKind =
  | 'hiring'
  | 'public_market'
  | 'startup_idea'
  | 'blind_spot';

export type ViraMoodState =
  | 'thriving_reward'
  | 'steady'
  | 'worried_care'
  | 'pleading_comeback'
  | 'fierce_push';

export interface ViraRewardDrop {
  id: string;
  category: 'Deep Knowledge' | 'Market Research' | 'New Discovery';
  title: string;
  insight: string;
  url?: string;
}

export interface ViraMoodReport {
  state: ViraMoodState;
  overrideActive: boolean;
  label: string;
  headline: string;
  message: string;
  emailBanner: string;
  actionLabel: string;
  actionHref: string;
  emailTone: 'emerald' | 'blue' | 'amber' | 'rose' | 'indigo';
  accentHex: string;
  skippedCount: number;
  streakDays: number;
  extraLoggedScore: number;
  truthScore: number;
  rewardDrops: ViraRewardDrop[];
  signalsSummary: string;
  computedAt: string;
}

export interface ViraProfile {
  userId: string;
  name: string;
  wakeTime: string;
  gymWindow: string;
  officeWindow: string;
  grindWindow: string;
  sleepCutoff: string;
  targetRoles: string;
  likes: string;
  dislikes: string;
  resumeText: string;
  resumeUpdatedAt: string | null;
  updatedAt: string;
}

export interface ViraMemoryItem {
  id: string;
  category: ViraMemoryCategory;
  fact: string;
  source: string;
  createdAt: string;
}

export interface ViraEmailDraft {
  to: string;
  subject: string;
  body: string;
  sent?: boolean;
}

export interface ViraMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  executedActions: string[];
  emailDraft: ViraEmailDraft | null;
  createdAt: string;
}

export interface MarketIntelItem {
  id: string;
  kind: MarketIntelKind;
  title: string;
  companyOrSource: string;
  url: string;
  summary: string;
  whyItMattersForYou: string;
  fetchedDate: string;
  createdAt: string;
}

export interface McpServerConfig {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  createdAt: string;
}

export interface ViraSnapshot {
  profile: ViraProfile;
  memories: ViraMemoryItem[];
  messages: ViraMessage[];
  marketIntel: MarketIntelItem[];
  mcpServers: McpServerConfig[];
  mood: ViraMoodReport;
  mem0Connected: boolean;
  aiConfigured: boolean;
}
