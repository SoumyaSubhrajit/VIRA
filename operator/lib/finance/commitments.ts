import crypto from 'crypto';
import { getSchedulerDb } from '@/lib/scheduler/db';
import {
  COMMITMENT_KINDS,
  type CommitmentInput,
  type CommitmentKind,
  type CommitmentsSummary,
  type EnrichedCommitment,
  type FinanceCommitment,
} from './commitmentKinds';

/**
 * Manual commitments ledger.
 *
 * Fold/bank data only knows what already hit the account. This table tracks the
 * scheduled money movement that hasn't happened yet or never will show up as a
 * bank transaction: EMIs, loans given/taken, recurring living costs and one-offs.
 */

export {
  COMMITMENT_KINDS,
  type CommitmentInput,
  type CommitmentKind,
  type CommitmentsSummary,
  type EnrichedCommitment,
  type FinanceCommitment,
} from './commitmentKinds';

type CommitmentRow = {
  id: string;
  kind: CommitmentKind;
  label: string;
  counterparty: string;
  amount: number;
  principal: number | null;
  paid_amount: number;
  due_day: number | null;
  start_date: string;
  months: number | null;
  notes: string;
  active: number;
  created_at: string;
  updated_at: string;
};

let initialization: Promise<void> | null = null;

const KIND_IDS = new Set(COMMITMENT_KINDS.map((item) => item.id));

async function ensureColumn(table: string, column: string, definition: string): Promise<void> {
  const db = await getSchedulerDb();
  const columns = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
  if (!columns.some((item) => item.name === column)) await db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

function initialize(): Promise<void> {
  if (initialization) return initialization;
  initialization = (async () => {
    const db = await getSchedulerDb();
    if (process.env.TURSO_DATABASE_URL) {
      try {
        await db.prepare('SELECT paid_amount FROM finance_commitments LIMIT 1').get();
        return;
      } catch {
        // Missing schema or column — fall through to DDL
      }
    }
    await db.exec(`
      CREATE TABLE IF NOT EXISTS finance_commitments (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('emi', 'loan_given', 'loan_taken', 'monthly_expense', 'one_time')),
        label TEXT NOT NULL,
        counterparty TEXT NOT NULL DEFAULT '',
        amount REAL NOT NULL DEFAULT 0 CHECK (amount >= 0),
        principal REAL,
        paid_amount REAL NOT NULL DEFAULT 0,
        due_day INTEGER,
        start_date TEXT NOT NULL,
        months INTEGER,
        notes TEXT NOT NULL DEFAULT '',
        active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_finance_commitments_kind
        ON finance_commitments(kind, active);
    `);
    await ensureColumn('finance_commitments', 'paid_amount', 'REAL NOT NULL DEFAULT 0');
    await seedIfEmpty();
  })();
  return initialization;
}

/** Seeds the user's known commitments once, only when the ledger is empty. */
async function seedIfEmpty(): Promise<void> {
  const db = await getSchedulerDb();
  const count = await db.prepare('SELECT COUNT(*) AS count FROM finance_commitments').get<{ count: number }>();
  if ((count?.count ?? 0) > 0) return;

  const now = new Date();
  const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const timestamp = new Date().toISOString();

  const seeds: CommitmentInput[] = [
    { kind: 'emi', label: 'PC EMI', amount: 0, dueDay: 5, startDate: monthStart, notes: 'Set the monthly EMI amount' },
    { kind: 'emi', label: 'Laptop EMI', amount: 0, dueDay: 5, startDate: monthStart, notes: 'Set the monthly EMI amount' },
    {
      kind: 'loan_taken',
      label: 'Loan from friend',
      counterparty: 'Friend',
      amount: 5000,
      principal: 80000,
      paidAmount: 10000,
      dueDay: 5,
      startDate: monthStart,
      months: 16,
      notes: 'Borrowed 80k · repaying 5k/mo · 10k settled',
    },
    { kind: 'monthly_expense', label: 'Room + food + misc', amount: 18000, dueDay: 1, startDate: monthStart, notes: 'This month base living cost' },
    { kind: 'one_time', label: 'Table', amount: 6000, startDate: today, notes: '3 x 2000 pending' },
  ];

  const insert = db.transaction(async (transaction) => {
    for (const seed of seeds) {
      const input = normalizeInput(seed);
      await transaction.prepare(`
        INSERT INTO finance_commitments (
          id, kind, label, counterparty, amount, principal, paid_amount, due_day,
          start_date, months, notes, active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        crypto.randomUUID(), input.kind, input.label, input.counterparty, input.amount,
        input.principal, input.paidAmount, input.dueDay, input.startDate, input.months, input.notes,
        input.active ? 1 : 0, timestamp, timestamp,
      );
    }
  });
  await insert();
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

function normalizeInput(input: CommitmentInput): Required<Omit<CommitmentInput, 'principal' | 'dueDay' | 'months'>> & {
  principal: number | null;
  dueDay: number | null;
  months: number | null;
} {
  if (!KIND_IDS.has(input.kind)) throw new Error('Pick a valid commitment type.');
  const label = String(input.label ?? '').trim();
  if (!label || label.length > 120) throw new Error('Give the commitment a name (up to 120 characters).');
  const counterparty = String(input.counterparty ?? '').trim();
  if (counterparty.length > 120) throw new Error('Counterparty name is too long.');
  if (typeof input.amount !== 'number' || !Number.isFinite(input.amount) || input.amount < 0 || input.amount > 1_000_000_000) {
    throw new Error('Enter a valid amount.');
  }
  const principal = input.principal == null
    ? null
    : (Number.isFinite(input.principal) && input.principal >= 0 && input.principal <= 1_000_000_000 ? round(input.principal) : null);
  if (input.principal != null && principal == null) throw new Error('Principal must be a valid amount.');
  const paidAmount = input.paidAmount == null
    ? 0
    : (Number.isFinite(input.paidAmount) && input.paidAmount >= 0 && input.paidAmount <= 1_000_000_000 ? round(input.paidAmount) : NaN);
  if (Number.isNaN(paidAmount)) throw new Error('Already paid amount must be a valid amount.');
  const dueDay = input.dueDay == null
    ? null
    : (Number.isInteger(input.dueDay) && input.dueDay >= 1 && input.dueDay <= 31 ? input.dueDay : null);
  if (input.dueDay != null && dueDay == null) throw new Error('Due day must be between 1 and 31.');
  const startDate = String(input.startDate ?? '').trim();
  if (!isValidDate(startDate)) throw new Error('Pick a valid start date.');
  const months = input.months == null
    ? null
    : (Number.isInteger(input.months) && input.months >= 1 && input.months <= 600 ? input.months : null);
  if (input.months != null && months == null) throw new Error('Tenure must be between 1 and 600 months.');
  const notes = String(input.notes ?? '').trim();
  if (notes.length > 1000) throw new Error('Notes can be up to 1000 characters.');
  return {
    kind: input.kind,
    label,
    counterparty,
    amount: round(input.amount),
    principal,
    paidAmount,
    dueDay,
    startDate,
    months,
    notes,
    active: input.active ?? true,
  };
}

function parseDate(value: string): Date {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
}

function formatDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function daysInMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate();
}

/** Number of instalments whose due date has already arrived (including the start month). */
function dueInstallments(startDate: string, dueDay: number | null, months: number | null, now = new Date()): number {
  const start = parseDate(startDate);
  if (start > now) return 0;
  const day = dueDay ?? start.getDate();
  const monthDiff = (now.getFullYear() - start.getFullYear()) * 12 + (now.getMonth() - start.getMonth());
  const effectiveDay = Math.min(day, daysInMonth(now.getFullYear(), now.getMonth()));
  const arrivedThisMonth = now.getDate() >= effectiveDay ? 1 : 0;
  const count = Math.max(0, monthDiff + arrivedThisMonth);
  return months != null ? Math.min(count, months) : count;
}

function nextDueDate(startDate: string, dueDay: number | null, now = new Date()): string {
  const start = parseDate(startDate);
  if (start > now) return startDate;
  const day = dueDay ?? start.getDate();
  const thisMonthDay = Math.min(day, daysInMonth(now.getFullYear(), now.getMonth()));
  const candidate = new Date(now.getFullYear(), now.getMonth(), thisMonthDay);
  if (candidate > now) return formatDate(candidate);
  const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  return formatDate(new Date(next.getFullYear(), next.getMonth(), Math.min(day, daysInMonth(next.getFullYear(), next.getMonth()))));
}

function mapRow(row: CommitmentRow): FinanceCommitment {
  return {
    id: row.id,
    kind: row.kind,
    label: row.label,
    counterparty: row.counterparty,
    amount: row.amount,
    principal: row.principal,
    paidAmount: row.paid_amount ?? 0,
    dueDay: row.due_day,
    startDate: row.start_date,
    months: row.months,
    notes: row.notes,
    active: row.active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function enrich(commitment: FinanceCommitment, now = new Date()): EnrichedCommitment {
  const projectedInstallments = dueInstallments(commitment.startDate, commitment.dueDay, commitment.months, now);
  const totalRepayable = commitment.principal ?? (commitment.months != null ? commitment.amount * commitment.months : null);
  // A manually entered paid amount is the source of truth. Otherwise project what should be paid by now.
  const settled = commitment.paidAmount > 0
    ? commitment.paidAmount
    : Math.min(totalRepayable ?? Number.POSITIVE_INFINITY, projectedInstallments * commitment.amount);
  const outstanding = totalRepayable != null ? Math.max(0, round(totalRepayable - settled)) : null;
  const paidInstallments = commitment.amount > 0
    ? Math.min(commitment.months ?? Number.POSITIVE_INFINITY, Math.floor(settled / commitment.amount))
    : projectedInstallments;
  const remainingMonths = commitment.months != null
    ? Math.max(0, commitment.months - paidInstallments)
    : outstanding != null && commitment.amount > 0
      ? Math.ceil(outstanding / commitment.amount)
      : null;
  return {
    ...commitment,
    paidInstallments,
    remainingMonths,
    outstanding,
    nextDueDate: commitment.active && commitment.kind !== 'one_time'
      ? nextDueDate(commitment.startDate, commitment.dueDay, now)
      : null,
    progress: commitment.months != null && commitment.months > 0
      ? Math.min(1, paidInstallments / commitment.months)
      : null,
  };
}

export async function getCommitments(): Promise<{ items: EnrichedCommitment[]; summary: CommitmentsSummary }> {
  await initialize();
  const rows = await (await getSchedulerDb())
    .prepare('SELECT * FROM finance_commitments ORDER BY active DESC, kind ASC, created_at ASC')
    .all<CommitmentRow>();
  const now = new Date();
  const items = rows.map((row) => enrich(mapRow(row), now));
  return { items, summary: summarize(items, now) };
}

function summarize(items: EnrichedCommitment[], now: Date): CommitmentsSummary {
  const monthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  let monthlyOutflow = 0;
  let monthlyInflow = 0;
  let oneTimeUpcoming = 0;
  let receivableOutstanding = 0;
  let payableOutstanding = 0;
  let activeCount = 0;

  for (const item of items) {
    if (!item.active) continue;
    activeCount += 1;
    if (item.kind === 'emi' || item.kind === 'monthly_expense' || item.kind === 'loan_taken') {
      monthlyOutflow += item.amount;
      if (item.outstanding != null) payableOutstanding += item.outstanding;
    } else if (item.kind === 'loan_given') {
      monthlyInflow += item.amount;
      if (item.outstanding != null) receivableOutstanding += item.outstanding;
    } else if (item.kind === 'one_time' && item.startDate.startsWith(monthPrefix)) {
      oneTimeUpcoming += item.amount;
    }
  }

  return {
    monthlyOutflow: round(monthlyOutflow),
    monthlyInflow: round(monthlyInflow),
    netMonthly: round(monthlyInflow - monthlyOutflow),
    oneTimeUpcoming: round(oneTimeUpcoming),
    receivableOutstanding: round(receivableOutstanding),
    payableOutstanding: round(payableOutstanding),
    activeCount,
  };
}

export async function getCommitment(id: string): Promise<EnrichedCommitment | null> {
  await initialize();
  const row = await (await getSchedulerDb())
    .prepare('SELECT * FROM finance_commitments WHERE id = ?')
    .get<CommitmentRow>(id);
  return row ? enrich(mapRow(row)) : null;
}

export async function createCommitment(input: CommitmentInput): Promise<EnrichedCommitment> {
  await initialize();
  const normalized = normalizeInput(input);
  const id = crypto.randomUUID();
  const timestamp = new Date().toISOString();
  await (await getSchedulerDb()).prepare(`
    INSERT INTO finance_commitments (
      id, kind, label, counterparty, amount, principal, paid_amount, due_day,
      start_date, months, notes, active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, normalized.kind, normalized.label, normalized.counterparty, normalized.amount,
    normalized.principal, normalized.paidAmount, normalized.dueDay, normalized.startDate, normalized.months,
    normalized.notes, normalized.active ? 1 : 0, timestamp, timestamp,
  );
  return (await getCommitment(id)) as EnrichedCommitment;
}

export async function updateCommitment(id: string, input: CommitmentInput): Promise<EnrichedCommitment | null> {
  await initialize();
  const existing = await getCommitment(id);
  if (!existing) return null;
  const normalized = normalizeInput(input);
  await (await getSchedulerDb()).prepare(`
    UPDATE finance_commitments SET
      kind = ?, label = ?, counterparty = ?, amount = ?, principal = ?, paid_amount = ?,
      due_day = ?, start_date = ?, months = ?, notes = ?, active = ?, updated_at = ?
    WHERE id = ?
  `).run(
    normalized.kind, normalized.label, normalized.counterparty, normalized.amount,
    normalized.principal, normalized.paidAmount, normalized.dueDay, normalized.startDate, normalized.months,
    normalized.notes, normalized.active ? 1 : 0, new Date().toISOString(), id,
  );
  return getCommitment(id);
}

export async function deleteCommitment(id: string): Promise<boolean> {
  await initialize();
  const result = await (await getSchedulerDb())
    .prepare('DELETE FROM finance_commitments WHERE id = ?')
    .run(id);
  return result.changes > 0;
}
