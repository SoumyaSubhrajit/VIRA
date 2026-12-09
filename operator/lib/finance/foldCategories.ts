// Category vocabulary used by the Fold live ledger. Kept client-safe (no server imports)
// so the finance tab's review form and the categorizer share one source of truth.
export const ALLOWED_FOLD_CATEGORIES = [
  'Bill',
  'Food & Drinks',
  'Transport',
  'Groceries',
  'Shopping',
  'Subscription',
  'Entertainment',
  'Investment',
  'Medical',
  'Transfers & P2P',
  'Other',
] as const;

export type FoldCategory = (typeof ALLOWED_FOLD_CATEGORIES)[number];
