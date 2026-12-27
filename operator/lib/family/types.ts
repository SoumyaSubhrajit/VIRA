export type FamilyHolder = 'Mom' | 'Dad' | 'Joint';

export type FamilyInstrumentCategory =
  | 'identity_kyc'
  | 'bank_account'
  | 'official_doc'
  | 'health_insurance'
  | 'life_insurance'
  | 'govt_bond'
  | 'post_office'
  | 'fd_rd'
  | 'pension_govt'
  | 'other';

export type PremiumFrequency =
  | 'monthly'
  | 'quarterly'
  | 'half_yearly'
  | 'yearly'
  | 'one_time'
  | 'none';

export type PolicyStatus = 'active' | 'matured' | 'paid_up' | 'closed';

export type MonthlyEntryType = 'pension' | 'income' | 'expense' | 'premium' | 'investment';

export interface FamilyDocument {
  id: string;
  policyId: string | null;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  storageKind: 'local' | 'blob' | 'turso_db';
  storagePath: string;
  extractedText: string;
  uploadedAt: string;
}

export interface FamilyPolicy {
  id: string;
  holder: FamilyHolder;
  category: FamilyInstrumentCategory;
  title: string;
  issuer: string;
  policyNumber: string;
  nominee: string;
  principalAmount: number;
  currentValue: number;
  sumAssured: number;
  maturityAmount: number;
  premiumAmount: number;
  premiumFrequency: PremiumFrequency;
  interestRate: number | null;
  startDate: string;
  nextDueDate: string;
  maturityDate: string;
  status: PolicyStatus;
  plainSummary: string;
  earlyExitRules: string;
  claimChecklist: string;
  rawExtractedText: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
  documents: FamilyDocument[];
}

export interface FamilyPolicyInput {
  holder: FamilyHolder;
  category: FamilyInstrumentCategory;
  title: string;
  issuer?: string;
  policyNumber?: string;
  nominee?: string;
  principalAmount?: number;
  currentValue?: number;
  sumAssured?: number;
  maturityAmount?: number;
  premiumAmount?: number;
  premiumFrequency?: PremiumFrequency;
  interestRate?: number | null;
  startDate?: string;
  nextDueDate?: string;
  maturityDate?: string;
  status?: PolicyStatus;
  plainSummary?: string;
  earlyExitRules?: string;
  claimChecklist?: string;
  rawExtractedText?: string;
  notes?: string;
  attachDocumentIds?: string[];
}

export interface FamilyMonthlyEntry {
  id: string;
  month: string;
  holder: FamilyHolder;
  entryType: MonthlyEntryType;
  title: string;
  category: string;
  amount: number;
  policyId: string | null;
  status: 'paid' | 'due';
  entryDate: string;
  notes: string;
  createdAt: string;
}

export interface FamilyReminderEvent {
  policyId: string;
  title: string;
  holder: FamilyHolder;
  category: FamilyInstrumentCategory;
  kind: 'premium_due' | 'maturity';
  dueDate: string;
  daysUntil: number;
  amount: number;
}

export interface FamilySummaryMetrics {
  totalInvestedOrCurrent: number;
  totalProjectedMaturity: number;
  healthCoverTotal: number;
  lifeCoverTotal: number;
  momWealth: number;
  dadWealth: number;
  jointWealth: number;
  activePoliciesCount: number;
  monthIncomeTotal: number;
  monthExpenseTotal: number;
  monthPremiumTotal: number;
  monthNetSurplus: number;
  nextUpcomingEvent: FamilyReminderEvent | null;
}

export interface FamilyVaultSnapshot {
  month: string;
  availableMonths: string[];
  policies: FamilyPolicy[];
  monthlyEntries: FamilyMonthlyEntry[];
  upcomingEvents: FamilyReminderEvent[];
  summary: FamilySummaryMetrics;
  aiConfigured: boolean;
}

export interface ExtractedBondDraft {
  holder: FamilyHolder;
  category: FamilyInstrumentCategory;
  title: string;
  issuer: string;
  policyNumber: string;
  nominee: string;
  principalAmount: number;
  currentValue: number;
  sumAssured: number;
  maturityAmount: number;
  premiumAmount: number;
  premiumFrequency: PremiumFrequency;
  interestRate: number | null;
  startDate: string;
  nextDueDate: string;
  maturityDate: string;
  status: PolicyStatus;
  plainSummary: string;
  earlyExitRules: string;
  claimChecklist: string;
  rawExtractedText: string;
  confidenceNote: string;
  uploadedDocuments: FamilyDocument[];
}

export const FAMILY_CATEGORY_LABELS: Record<FamilyInstrumentCategory, string> = {
  identity_kyc: 'Aadhaar / PAN / KYC',
  bank_account: 'Bank Account / Passbook',
  official_doc: 'Official / Office File',
  health_insurance: 'Health Insurance',
  life_insurance: 'Life / LIC',
  govt_bond: 'Govt / RBI / SGB Bond',
  post_office: 'Post Office / Small Savings',
  fd_rd: 'Bank FD / RD',
  pension_govt: 'Pension / GPF / PPO',
  other: 'Other Asset',
};
