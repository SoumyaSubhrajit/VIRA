/**
 * Client-safe commitment types and metadata.
 * No DB imports here so the finance UI can import this without pulling in SQLite.
 */

export type CommitmentKind = 'emi' | 'loan_given' | 'loan_taken' | 'monthly_expense' | 'one_time';

export const COMMITMENT_KINDS: Array<{
  id: CommitmentKind;
  label: string;
  direction: 'out' | 'in' | 'one_off';
  hint: string;
}> = [
  { id: 'emi', label: 'EMI', direction: 'out', hint: 'Monthly instalment (PC, laptop, bike...)' },
  { id: 'monthly_expense', label: 'Monthly living cost', direction: 'out', hint: 'Rent, food, utilities you pay every month' },
  { id: 'loan_taken', label: 'Loan taken', direction: 'out', hint: 'Money you owe and repay monthly' },
  { id: 'loan_given', label: 'Loan given', direction: 'in', hint: 'Money someone repays you monthly' },
  { id: 'one_time', label: 'One-time purchase', direction: 'one_off', hint: 'Single purchase like a table or monitor' },
];

export const KIND_LABEL: Record<CommitmentKind, string> = {
  emi: 'EMI',
  monthly_expense: 'Living cost',
  loan_taken: 'Loan taken',
  loan_given: 'Loan given',
  one_time: 'One-time',
};

export interface FinanceCommitment {
  id: string;
  kind: CommitmentKind;
  label: string;
  counterparty: string;
  amount: number;
  principal: number | null;
  paidAmount: number;
  dueDay: number | null;
  startDate: string;
  months: number | null;
  notes: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface EnrichedCommitment extends FinanceCommitment {
  paidInstallments: number;
  remainingMonths: number | null;
  outstanding: number | null;
  nextDueDate: string | null;
  progress: number | null;
}

export interface CommitmentsSummary {
  monthlyOutflow: number;
  monthlyInflow: number;
  netMonthly: number;
  oneTimeUpcoming: number;
  receivableOutstanding: number;
  payableOutstanding: number;
  activeCount: number;
}

export interface CommitmentInput {
  kind: CommitmentKind;
  label: string;
  counterparty?: string;
  amount: number;
  principal?: number | null;
  paidAmount?: number;
  dueDay?: number | null;
  startDate: string;
  months?: number | null;
  notes?: string;
  active?: boolean;
}
