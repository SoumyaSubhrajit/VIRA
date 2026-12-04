import type { FinanceData, FinanceCategory } from './types';
import { getFinanceImportState, getFinanceTransactionsForMonth } from './finance/db';
import {
  fetchFoldRecentTransactions,
  fetchFoldSpendingSummary,
  fetchFoldTotalBalance,
  fetchFoldNetWorth,
  isFoldConnected,
} from './finance/foldClient';
import {
  applyAiCategoriesToSummary,
  classifyUntaggedFoldTransactions,
} from './finance/foldCategorizer';

const DEFAULT_BUDGETS: Record<string, number> = {
  Bill: 15000,
  'Food & Drinks': 10000,
  Transport: 5000,
  Groceries: 4000,
  Shopping: 3000,
  Subscription: 2000,
  Entertainment: 2000,
  Investment: 5000,
  'Medical': 2000,
  'Transfers & P2P': 10000,
  Other: 5000,
  Misc: 5000,
  'Untagged / Other': 5000,
};

const MOCK: FinanceData = {
  month: new Date().toLocaleString('en-IN', { month: 'long', year: 'numeric' }),
  totalSpent: 28400,
  totalBudget: 40000,
  savingsRate: 0.29,
  categories: [
    { name: 'Rent', spent: 12000, budget: 12000 },
    { name: 'Food', spent: 6200, budget: 8000 },
    { name: 'Transport', spent: 2100, budget: 2500 },
    { name: 'Gym', spent: 1500, budget: 1500 },
    { name: 'Entertainment', spent: 3200, budget: 3000 },
    { name: 'Misc', spent: 3400, budget: 5000 },
  ],
  isMock: true,
  source: 'mock',
};

let cachedFinanceInflight: { at: number; promise: Promise<FinanceData> } | null = null;

function istYearMonth(now = new Date()): { year: number; month: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  return { year: get('year'), month: get('month') };
}

function istMonthBounds(now = new Date()): { startIso: string; endIso: string } {
  const { year, month } = istYearMonth(now);
  const key = `${year}-${String(month).padStart(2, '0')}`;
  const next = new Date(Date.UTC(year, month, 1));
  const nextKey = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}`;
  return {
    startIso: new Date(`${key}-01T00:00:00+05:30`).toISOString(),
    endIso: new Date(`${nextKey}-01T00:00:00+05:30`).toISOString(),
  };
}

function financeMonthLabel(now = new Date()): string {
  return new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(now);
}

export async function getFinanceData(userId: string): Promise<FinanceData> {
  const nowMs = Date.now();
  if (cachedFinanceInflight && nowMs - cachedFinanceInflight.at < 15_000) {
    return cachedFinanceInflight.promise;
  }
  const promise = loadFinanceData(userId).catch((err) => {
    cachedFinanceInflight = null;
    throw err;
  });
  cachedFinanceInflight = { at: nowMs, promise };
  return promise;
}

async function loadFinanceData(_userId: string): Promise<FinanceData> {
  const now = new Date();
  const { year: istYear, month: istMonth } = istYearMonth(now);
  const foldConnected = await isFoldConnected().catch(() => false);

  // 1. Try querying Fold live spending summary & balances first
  if (foldConnected) try {
    const [spendingSummary, balanceData, netWorthData, recentTx] = await Promise.all([
      fetchFoldSpendingSummary(istMonth, istYear).catch(() => null),
      fetchFoldTotalBalance().catch(() => null),
      fetchFoldNetWorth().catch(() => null),
      fetchFoldRecentTransactions(200).catch(() => null),
    ]);

    if (spendingSummary && spendingSummary.categories) {
      const monthPrefix = `${istYear}-${String(istMonth).padStart(2, '0')}`;
      const monthDebitTx = (recentTx?.transactions ?? []).filter(
        (tx) => tx.type === 'DEBIT' && tx.date.startsWith(monthPrefix),
      );
      const aiCatMap = await classifyUntaggedFoldTransactions(monthDebitTx);

      const baseCategories: FinanceCategory[] = spendingSummary.categories.map((c) => ({
        name: c.category_name,
        spent: Math.round(c.amount),
        budget: DEFAULT_BUDGETS[c.category_name] ?? Math.max(Math.round(c.amount * 1.2), 1000),
      }));

      const categories = applyAiCategoriesToSummary(
        baseCategories,
        spendingSummary.untagged?.amount ?? 0,
        monthDebitTx,
        aiCatMap,
        DEFAULT_BUDGETS,
      );

      const totalBudget = categories.reduce((sum, c) => sum + c.budget, 0);
      const totalSpent = Math.round(spendingSummary.total_amount);
      const liquidBalance = balanceData?.total;
      const netWorth = netWorthData?.total;

      return {
        month: financeMonthLabel(now),
        totalSpent,
        totalBudget,
        savingsRate: totalBudget > totalSpent ? Math.max(0, (totalBudget - totalSpent) / totalBudget) : 0,
        categories,
        isMock: false,
        liquidBalance,
        netWorth,
        source: 'fold',
        foldConnected: true,
        lastImportAt: new Date().toISOString(),
      };
    }
  } catch (foldErr) {
    console.warn('[getFinanceData] Fold live query skipped, checking local SQLite:', foldErr);
  }

  // 2. Fallback to local SQLite transactions if available
  const { startIso, endIso } = istMonthBounds(now);
  const transactions = await getFinanceTransactionsForMonth(startIso, endIso);
  const importState = await getFinanceImportState();

  if (transactions.length === 0 && !importState.lastImportAt) {
    return { ...MOCK, foldConnected };
  }

  const budgetByCategory = DEFAULT_BUDGETS;
  const spentByCategory: Record<string, number> = {};
  let income = 0;
  let totalSpent = 0;
  for (const transaction of transactions) {
    if (transaction.direction === 'credit') {
      income += transaction.amount;
    } else {
      totalSpent += transaction.amount;
      spentByCategory[transaction.category] = (spentByCategory[transaction.category] ?? 0) + transaction.amount;
    }
  }
  const totalBudget = Object.values(budgetByCategory).reduce((sum, value) => sum + value, 0);
  const categoryNames = Array.from(new Set([...Object.keys(budgetByCategory), ...Object.keys(spentByCategory)]));

  return {
    month: financeMonthLabel(now),
    totalSpent,
    totalBudget,
    savingsRate: income > 0 ? Math.max(0, (income - totalSpent) / income) : 0,
    categories: categoryNames.map((name) => ({
      name,
      spent: spentByCategory[name] ?? 0,
      budget: budgetByCategory[name] ?? 0,
    })),
    isMock: false,
    transactionCount: transactions.length,
    lastImportAt: importState.lastImportAt,
    source: 'local',
    foldConnected,
  };
}
