import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getSchedulerDb } from '@/lib/scheduler/db';
import type {
  FamilyDocument,
  FamilyHolder,
  FamilyInstrumentCategory,
  FamilyMonthlyEntry,
  FamilyPolicy,
  FamilyPolicyInput,
  FamilyReminderEvent,
  FamilySummaryMetrics,
  FamilyVaultSnapshot,
  MonthlyEntryType,
  PolicyStatus,
  PremiumFrequency,
} from './types';

function istTodayKey(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function currentIstMonth(now = new Date()): string {
  return istTodayKey(now).slice(0, 7);
}

export function familyDocsDirectory(): string {
  const dir = path.join(process.cwd(), 'data', 'family-docs');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

let initialization: Promise<void> | null = null;

async function ensureInitialized(): Promise<void> {
  if (initialization) return initialization;
  initialization = (async () => {
    const db = await getSchedulerDb();
    if (process.env.TURSO_DATABASE_URL) {
      try {
        await Promise.all([
          db.prepare('SELECT 1 FROM family_policies LIMIT 1').get(),
          db.prepare('SELECT 1 FROM family_documents LIMIT 1').get(),
          db.prepare('SELECT 1 FROM family_document_blobs LIMIT 1').get(),
          db.prepare('SELECT 1 FROM family_monthly_entries LIMIT 1').get(),
          db.prepare('SELECT 1 FROM family_reminder_deliveries LIMIT 1').get(),
        ]);
        return;
      } catch {
        // Missing tables — fall through to DDL
      }
    }
    await db.exec(`
      CREATE TABLE IF NOT EXISTS family_policies (
        id TEXT PRIMARY KEY,
        holder TEXT NOT NULL DEFAULT 'Mom',
        category TEXT NOT NULL DEFAULT 'other',
        title TEXT NOT NULL,
        issuer TEXT NOT NULL DEFAULT '',
        policy_number TEXT NOT NULL DEFAULT '',
        nominee TEXT NOT NULL DEFAULT '',
        principal_amount REAL NOT NULL DEFAULT 0,
        current_value REAL NOT NULL DEFAULT 0,
        sum_assured REAL NOT NULL DEFAULT 0,
        maturity_amount REAL NOT NULL DEFAULT 0,
        premium_amount REAL NOT NULL DEFAULT 0,
        premium_frequency TEXT NOT NULL DEFAULT 'yearly',
        interest_rate REAL,
        start_date TEXT NOT NULL DEFAULT '',
        next_due_date TEXT NOT NULL DEFAULT '',
        maturity_date TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        plain_summary TEXT NOT NULL DEFAULT '',
        early_exit_rules TEXT NOT NULL DEFAULT '',
        claim_checklist TEXT NOT NULL DEFAULT '',
        raw_extracted_text TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS family_documents (
        id TEXT PRIMARY KEY,
        policy_id TEXT,
        original_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        storage_kind TEXT NOT NULL DEFAULT 'local',
        storage_path TEXT NOT NULL,
        extracted_text TEXT NOT NULL DEFAULT '',
        uploaded_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_family_documents_policy
        ON family_documents(policy_id);

      CREATE TABLE IF NOT EXISTS family_document_blobs (
        doc_id TEXT PRIMARY KEY,
        data_base64 TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS family_monthly_entries (
        id TEXT PRIMARY KEY,
        month TEXT NOT NULL,
        holder TEXT NOT NULL DEFAULT 'Mom',
        entry_type TEXT NOT NULL DEFAULT 'expense',
        title TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'Household',
        amount REAL NOT NULL DEFAULT 0,
        policy_id TEXT,
        status TEXT NOT NULL DEFAULT 'paid',
        entry_date TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_family_monthly_month
        ON family_monthly_entries(month, entry_type);

      CREATE TABLE IF NOT EXISTS family_reminder_deliveries (
        dedupe_key TEXT PRIMARY KEY,
        policy_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        due_date TEXT NOT NULL,
        milestone_days INTEGER NOT NULL,
        sent_at TEXT NOT NULL
      );
    `);
  })();
  return initialization;
}

type PolicyRow = {
  id: string;
  holder: FamilyHolder;
  category: FamilyInstrumentCategory;
  title: string;
  issuer: string;
  policy_number: string;
  nominee: string;
  principal_amount: number;
  current_value: number;
  sum_assured: number;
  maturity_amount: number;
  premium_amount: number;
  premium_frequency: PremiumFrequency;
  interest_rate: number | null;
  start_date: string;
  next_due_date: string;
  maturity_date: string;
  status: PolicyStatus;
  plain_summary: string;
  early_exit_rules: string;
  claim_checklist: string;
  raw_extracted_text: string;
  notes: string;
  created_at: string;
  updated_at: string;
};

type DocumentRow = {
  id: string;
  policy_id: string | null;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  storage_kind: 'local' | 'blob' | 'turso_db';
  storage_path: string;
  extracted_text?: string;
  uploaded_at: string;
};

type MonthlyRow = {
  id: string;
  month: string;
  holder: FamilyHolder;
  entry_type: MonthlyEntryType;
  title: string;
  category: string;
  amount: number;
  policy_id: string | null;
  status: 'paid' | 'due';
  entry_date: string;
  notes: string;
  created_at: string;
};

function mapDoc(row: DocumentRow): FamilyDocument {
  return {
    id: row.id,
    policyId: row.policy_id,
    originalName: row.original_name,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes ?? 0),
    storageKind: row.storage_kind,
    storagePath: row.storage_path,
    extractedText: row.extracted_text ?? '',
    uploadedAt: row.uploaded_at,
  };
}

function mapPolicy(row: PolicyRow, docs: FamilyDocument[]): FamilyPolicy {
  return {
    id: row.id,
    holder: row.holder,
    category: row.category,
    title: row.title,
    issuer: row.issuer,
    policyNumber: row.policy_number,
    nominee: row.nominee,
    principalAmount: Number(row.principal_amount ?? 0),
    currentValue: Number(row.current_value ?? 0),
    sumAssured: Number(row.sum_assured ?? 0),
    maturityAmount: Number(row.maturity_amount ?? 0),
    premiumAmount: Number(row.premium_amount ?? 0),
    premiumFrequency: row.premium_frequency,
    interestRate: row.interest_rate === null || row.interest_rate === undefined ? null : Number(row.interest_rate),
    startDate: row.start_date,
    nextDueDate: row.next_due_date,
    maturityDate: row.maturity_date,
    status: row.status,
    plainSummary: row.plain_summary,
    earlyExitRules: row.early_exit_rules,
    claimChecklist: row.claim_checklist,
    rawExtractedText: row.raw_extracted_text,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    documents: docs,
  };
}

function mapMonthly(row: MonthlyRow): FamilyMonthlyEntry {
  return {
    id: row.id,
    month: row.month,
    holder: row.holder,
    entryType: row.entry_type,
    title: row.title,
    category: row.category,
    amount: Number(row.amount ?? 0),
    policyId: row.policy_id,
    status: row.status,
    entryDate: row.entry_date,
    notes: row.notes,
    createdAt: row.created_at,
  };
}

function num(v: unknown, fallback = 0): number {
  const parsed = Number(v);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) / 100 : fallback;
}

function cleanDate(v: unknown): string {
  const s = String(v ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function daysBetweenIst(fromDate: string, toDate: string): number {
  const a = new Date(`${fromDate}T00:00:00Z`).getTime();
  const b = new Date(`${toDate}T00:00:00Z`).getTime();
  return Math.round((b - a) / 86_400_000);
}

export function addFrequencyToDate(dateStr: string, frequency: PremiumFrequency): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (frequency === 'monthly') dt.setUTCMonth(dt.getUTCMonth() + 1);
  else if (frequency === 'quarterly') dt.setUTCMonth(dt.getUTCMonth() + 3);
  else if (frequency === 'half_yearly') dt.setUTCMonth(dt.getUTCMonth() + 6);
  else if (frequency === 'yearly') dt.setUTCFullYear(dt.getUTCFullYear() + 1);
  else return '';
  return dt.toISOString().slice(0, 10);
}

export async function listFamilyPolicies(): Promise<FamilyPolicy[]> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const policyRows = await db.prepare('SELECT * FROM family_policies ORDER BY updated_at DESC').all<PolicyRow>();
  const docRows = await db.prepare(`
    SELECT id, policy_id, original_name, mime_type, size_bytes, storage_kind, storage_path, uploaded_at
    FROM family_documents ORDER BY uploaded_at DESC
  `).all<DocumentRow>();
  const docsByPolicy = new Map<string, FamilyDocument[]>();
  for (const doc of docRows) {
    if (!doc.policy_id) continue;
    const arr = docsByPolicy.get(doc.policy_id) ?? [];
    arr.push(mapDoc(doc));
    docsByPolicy.set(doc.policy_id, arr);
  }
  return policyRows.map((row) => mapPolicy(row, docsByPolicy.get(row.id) ?? []));
}

export async function createFamilyPolicy(input: FamilyPolicyInput): Promise<FamilyPolicy> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const title = String(input.title ?? '').trim() || 'Untitled Family Policy';

  await db.prepare(`
    INSERT INTO family_policies (
      id, holder, category, title, issuer, policy_number, nominee,
      principal_amount, current_value, sum_assured, maturity_amount,
      premium_amount, premium_frequency, interest_rate,
      start_date, next_due_date, maturity_date, status,
      plain_summary, early_exit_rules, claim_checklist, raw_extracted_text, notes,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.holder ?? 'Mom',
    input.category ?? 'other',
    title,
    String(input.issuer ?? '').trim(),
    String(input.policyNumber ?? '').trim(),
    String(input.nominee ?? '').trim(),
    num(input.principalAmount),
    num(input.currentValue),
    num(input.sumAssured),
    num(input.maturityAmount),
    num(input.premiumAmount),
    input.premiumFrequency ?? 'yearly',
    input.interestRate !== null && input.interestRate !== undefined && Number.isFinite(Number(input.interestRate))
      ? Number(input.interestRate)
      : null,
    cleanDate(input.startDate),
    cleanDate(input.nextDueDate),
    cleanDate(input.maturityDate),
    input.status ?? 'active',
    String(input.plainSummary ?? '').trim(),
    String(input.earlyExitRules ?? '').trim(),
    String(input.claimChecklist ?? '').trim(),
    String(input.rawExtractedText ?? '').trim(),
    String(input.notes ?? '').trim(),
    now,
    now,
  );

  if (Array.isArray(input.attachDocumentIds) && input.attachDocumentIds.length > 0) {
    await attachDocumentsToPolicy(id, input.attachDocumentIds);
  }

  const created = (await listFamilyPolicies()).find((p) => p.id === id);
  if (!created) throw new Error('Failed to create policy record.');
  return created;
}

export async function updateFamilyPolicy(id: string, patch: Partial<FamilyPolicyInput>): Promise<FamilyPolicy> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const existing = await db.prepare('SELECT * FROM family_policies WHERE id = ?').get<PolicyRow>(id);
  if (!existing) throw new Error('Policy not found.');

  const now = new Date().toISOString();
  await db.prepare(`
    UPDATE family_policies SET
      holder = ?, category = ?, title = ?, issuer = ?, policy_number = ?, nominee = ?,
      principal_amount = ?, current_value = ?, sum_assured = ?, maturity_amount = ?,
      premium_amount = ?, premium_frequency = ?, interest_rate = ?,
      start_date = ?, next_due_date = ?, maturity_date = ?, status = ?,
      plain_summary = ?, early_exit_rules = ?, claim_checklist = ?, raw_extracted_text = ?, notes = ?,
      updated_at = ?
    WHERE id = ?
  `).run(
    patch.holder ?? existing.holder,
    patch.category ?? existing.category,
    patch.title !== undefined ? String(patch.title).trim() || existing.title : existing.title,
    patch.issuer !== undefined ? String(patch.issuer).trim() : existing.issuer,
    patch.policyNumber !== undefined ? String(patch.policyNumber).trim() : existing.policy_number,
    patch.nominee !== undefined ? String(patch.nominee).trim() : existing.nominee,
    patch.principalAmount !== undefined ? num(patch.principalAmount) : existing.principal_amount,
    patch.currentValue !== undefined ? num(patch.currentValue) : existing.current_value,
    patch.sumAssured !== undefined ? num(patch.sumAssured) : existing.sum_assured,
    patch.maturityAmount !== undefined ? num(patch.maturityAmount) : existing.maturity_amount,
    patch.premiumAmount !== undefined ? num(patch.premiumAmount) : existing.premium_amount,
    patch.premiumFrequency ?? existing.premium_frequency,
    patch.interestRate !== undefined
      ? (patch.interestRate === null ? null : Number(patch.interestRate))
      : existing.interest_rate,
    patch.startDate !== undefined ? cleanDate(patch.startDate) : existing.start_date,
    patch.nextDueDate !== undefined ? cleanDate(patch.nextDueDate) : existing.next_due_date,
    patch.maturityDate !== undefined ? cleanDate(patch.maturityDate) : existing.maturity_date,
    patch.status ?? existing.status,
    patch.plainSummary !== undefined ? String(patch.plainSummary).trim() : existing.plain_summary,
    patch.earlyExitRules !== undefined ? String(patch.earlyExitRules).trim() : existing.early_exit_rules,
    patch.claimChecklist !== undefined ? String(patch.claimChecklist).trim() : existing.claim_checklist,
    patch.rawExtractedText !== undefined ? String(patch.rawExtractedText).trim() : existing.raw_extracted_text,
    patch.notes !== undefined ? String(patch.notes).trim() : existing.notes,
    now,
    id,
  );

  if (Array.isArray(patch.attachDocumentIds) && patch.attachDocumentIds.length > 0) {
    await attachDocumentsToPolicy(id, patch.attachDocumentIds);
  }

  const updated = (await listFamilyPolicies()).find((p) => p.id === id);
  if (!updated) throw new Error('Policy not found after update.');
  return updated;
}

export async function markPolicyPremiumPaid(id: string, month?: string): Promise<FamilyPolicy> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const row = await db.prepare('SELECT * FROM family_policies WHERE id = ?').get<PolicyRow>(id);
  if (!row) throw new Error('Policy not found.');

  const targetMonth = month && /^\d{4}-\d{2}$/.test(month) ? month : currentIstMonth();
  const today = istTodayKey();
  const alreadyRecorded = await db.prepare(
    "SELECT 1 FROM family_monthly_entries WHERE policy_id = ? AND month = ? AND entry_type = 'premium' LIMIT 1"
  ).get(row.id, targetMonth);
  if (alreadyRecorded) {
    const current = (await listFamilyPolicies()).find((policy) => policy.id === id);
    if (current) return current;
  }
  const nextDue = row.next_due_date
    ? addFrequencyToDate(row.next_due_date, row.premium_frequency)
    : '';

  if (row.premium_amount > 0) {
    await createMonthlyEntry({
      month: targetMonth,
      holder: row.holder,
      entryType: 'premium',
      title: `${row.title} Premium`,
      category: 'Premium',
      amount: Number(row.premium_amount),
      policyId: row.id,
      status: 'paid',
      entryDate: today,
      notes: `Recorded payment for ${row.issuer || row.title}`,
    });
  }

  return updateFamilyPolicy(id, { nextDueDate: nextDue });
}

export async function deleteFamilyPolicy(id: string): Promise<void> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const docs = await db.prepare(
    'SELECT id, storage_kind, storage_path FROM family_documents WHERE policy_id = ?'
  ).all<{ id: string; storage_kind: 'local' | 'blob' | 'turso_db'; storage_path: string }>(id);
  for (const doc of docs) {
    if (doc.storage_kind === 'turso_db') {
      await db.prepare('DELETE FROM family_document_blobs WHERE doc_id = ?').run(doc.id).catch(() => null);
    } else if (doc.storage_kind === 'blob') {
      const token = process.env.BLOB_READ_WRITE_TOKEN;
      if (token) {
        const { del } = await import('@vercel/blob');
        await del(doc.storage_path, { token }).catch(() => null);
      }
    } else {
      await fs.promises.unlink(doc.storage_path).catch(() => null);
    }
  }
  await db.prepare('DELETE FROM family_documents WHERE policy_id = ?').run(id);
  await db.prepare('DELETE FROM family_policies WHERE id = ?').run(id);
}

export async function saveFamilyDocumentBlob(docId: string, bytes: Buffer): Promise<void> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  await db.prepare(`
    INSERT INTO family_document_blobs (doc_id, data_base64, created_at)
    VALUES (?, ?, ?)
    ON CONFLICT(doc_id) DO UPDATE SET data_base64 = excluded.data_base64
  `).run(docId, bytes.toString('base64'), new Date().toISOString());
}

export async function getFamilyDocumentBlob(docId: string): Promise<Buffer | null> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const row = await db
    .prepare('SELECT data_base64 FROM family_document_blobs WHERE doc_id = ?')
    .get<{ data_base64: string }>(docId);
  return row?.data_base64 ? Buffer.from(row.data_base64, 'base64') : null;
}

export async function saveFamilyDocumentRecord(input: {
  id?: string;
  policyId?: string | null;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  storageKind: 'local' | 'blob' | 'turso_db';
  storagePath: string;
  extractedText?: string;
}): Promise<FamilyDocument> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const id = input.id || crypto.randomUUID();
  const uploadedAt = new Date().toISOString();
  await db.prepare(`
    INSERT INTO family_documents (
      id, policy_id, original_name, mime_type, size_bytes, storage_kind, storage_path, extracted_text, uploaded_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.policyId ?? null,
    input.originalName,
    input.mimeType,
    input.sizeBytes,
    input.storageKind,
    input.storagePath,
    String(input.extractedText ?? ''),
    uploadedAt,
  );
  return {
    id,
    policyId: input.policyId ?? null,
    originalName: input.originalName,
    mimeType: input.mimeType,
    sizeBytes: input.sizeBytes,
    storageKind: input.storageKind,
    storagePath: input.storagePath,
    extractedText: String(input.extractedText ?? ''),
    uploadedAt,
  };
}

export async function attachDocumentsToPolicy(policyId: string, docIds: string[]): Promise<void> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  for (const docId of docIds) {
    if (!docId) continue;
    await db.prepare('UPDATE family_documents SET policy_id = ? WHERE id = ?').run(policyId, docId);
  }
}

export async function getFamilyDocumentById(id: string): Promise<FamilyDocument | null> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const row = await db.prepare('SELECT * FROM family_documents WHERE id = ?').get<DocumentRow>(id);
  return row ? mapDoc(row) : null;
}

export async function createMonthlyEntry(input: {
  month: string;
  holder: FamilyHolder;
  entryType: MonthlyEntryType;
  title: string;
  category?: string;
  amount: number;
  policyId?: string | null;
  status?: 'paid' | 'due';
  entryDate?: string;
  notes?: string;
}): Promise<FamilyMonthlyEntry> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const month = /^\d{4}-\d{2}$/.test(input.month) ? input.month : currentIstMonth();
  const entryDate = cleanDate(input.entryDate) || istTodayKey();

  await db.prepare(`
    INSERT INTO family_monthly_entries (
      id, month, holder, entry_type, title, category, amount, policy_id, status, entry_date, notes, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    month,
    input.holder ?? 'Mom',
    input.entryType ?? 'expense',
    String(input.title ?? '').trim() || 'Monthly Entry',
    String(input.category ?? 'General').trim(),
    num(input.amount),
    input.policyId ?? null,
    input.status ?? 'paid',
    entryDate,
    String(input.notes ?? '').trim(),
    now,
  );

  const row = await db.prepare('SELECT * FROM family_monthly_entries WHERE id = ?').get<MonthlyRow>(id);
  if (!row) throw new Error('Failed to create monthly entry.');
  return mapMonthly(row);
}

export async function toggleMonthlyEntryStatus(id: string): Promise<void> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const row = await db.prepare('SELECT * FROM family_monthly_entries WHERE id = ?').get<MonthlyRow>(id);
  if (!row) throw new Error('Entry not found.');
  const nextStatus = row.status === 'paid' ? 'due' : 'paid';
  await db.prepare('UPDATE family_monthly_entries SET status = ? WHERE id = ?').run(nextStatus, id);
}

export async function deleteMonthlyEntry(id: string): Promise<void> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  await db.prepare('DELETE FROM family_monthly_entries WHERE id = ?').run(id);
}

export async function copyPreviousMonthEntries(targetMonth: string): Promise<{ copied: number }> {
  await ensureInitialized();
  if (!/^\d{4}-\d{2}$/.test(targetMonth)) throw new Error('Invalid month format (expected YYYY-MM).');
  const [y, m] = targetMonth.split('-').map(Number);
  const prevDate = new Date(Date.UTC(y, m - 2, 1));
  const prevMonth = prevDate.toISOString().slice(0, 7);

  const db = await getSchedulerDb();
  const existing = await db.prepare('SELECT id FROM family_monthly_entries WHERE month = ? LIMIT 1').get<{ id: string }>(targetMonth);
  if (existing) {
    return { copied: 0 };
  }

  const prevRows = await db.prepare('SELECT * FROM family_monthly_entries WHERE month = ?').all<MonthlyRow>(prevMonth);
  let copied = 0;
  for (const r of prevRows) {
    if (r.entry_type === 'pension' || r.entry_type === 'income' || r.entry_type === 'expense') {
      await createMonthlyEntry({
        month: targetMonth,
        holder: r.holder,
        entryType: r.entry_type,
        title: r.title,
        category: r.category,
        amount: Number(r.amount),
        policyId: r.policy_id,
        status: r.entry_type === 'expense' ? 'due' : 'paid',
        entryDate: `${targetMonth}-01`,
        notes: r.notes,
      });
      copied += 1;
    }
  }
  return { copied };
}

export function computeUpcomingEvents(policies: FamilyPolicy[], today = istTodayKey()): FamilyReminderEvent[] {
  const events: FamilyReminderEvent[] = [];
  for (const p of policies) {
    if (p.status !== 'active') continue;
    if (p.nextDueDate) {
      const daysUntil = daysBetweenIst(today, p.nextDueDate);
      if (daysUntil >= -7 && daysUntil <= 365) {
        events.push({
          policyId: p.id,
          title: p.title,
          holder: p.holder,
          category: p.category,
          kind: 'premium_due',
          dueDate: p.nextDueDate,
          daysUntil,
          amount: p.premiumAmount,
        });
      }
    }
    if (p.maturityDate) {
      const daysUntil = daysBetweenIst(today, p.maturityDate);
      if (daysUntil >= -7 && daysUntil <= 365 * 2) {
        events.push({
          policyId: p.id,
          title: p.title,
          holder: p.holder,
          category: p.category,
          kind: 'maturity',
          dueDate: p.maturityDate,
          daysUntil,
          amount: p.maturityAmount || p.sumAssured || p.currentValue || p.principalAmount,
        });
      }
    }
  }
  events.sort((a, b) => a.daysUntil - b.daysUntil);
  return events;
}

export async function getFamilyVaultSnapshot(requestedMonth?: string): Promise<FamilyVaultSnapshot> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const currentMonth = currentIstMonth();
  const month = requestedMonth && /^\d{4}-\d{2}$/.test(requestedMonth) ? requestedMonth : currentMonth;

  const policies = await listFamilyPolicies();
  const entryRows = await db
    .prepare('SELECT * FROM family_monthly_entries WHERE month = ? ORDER BY entry_date DESC, created_at DESC')
    .all<MonthlyRow>(month);
  const monthlyEntries = entryRows.map(mapMonthly);

  const monthRows = await db
    .prepare('SELECT DISTINCT month FROM family_monthly_entries ORDER BY month DESC')
    .all<{ month: string }>();
  const availableMonths = [...new Set([currentMonth, month, ...monthRows.map((r) => r.month)])].sort().reverse();

  let totalInvestedOrCurrent = 0;
  let totalProjectedMaturity = 0;
  let healthCoverTotal = 0;
  let lifeCoverTotal = 0;
  let momWealth = 0;
  let dadWealth = 0;
  let jointWealth = 0;
  let activePoliciesCount = 0;

  for (const p of policies) {
    if (p.status === 'closed') continue;
    if (p.status === 'active') activePoliciesCount += 1;
    const assetValue = p.currentValue > 0 ? p.currentValue : p.principalAmount;
    const projectedValue = p.maturityAmount > 0 ? p.maturityAmount : assetValue;

    if (p.category !== 'health_insurance') {
      totalInvestedOrCurrent += assetValue;
      totalProjectedMaturity += projectedValue;
      if (p.holder === 'Mom') momWealth += assetValue;
      else if (p.holder === 'Dad') dadWealth += assetValue;
      else jointWealth += assetValue;
    }

    if (p.category === 'health_insurance') {
      healthCoverTotal += p.sumAssured;
    } else if (p.category === 'life_insurance') {
      lifeCoverTotal += p.sumAssured;
    }
  }

  let monthIncomeTotal = 0;
  let monthExpenseTotal = 0;
  let monthPremiumTotal = 0;

  for (const e of monthlyEntries) {
    if (e.entryType === 'pension' || e.entryType === 'income') {
      monthIncomeTotal += e.amount;
    } else if (e.entryType === 'expense') {
      monthExpenseTotal += e.amount;
    } else if (e.entryType === 'premium' || e.entryType === 'investment') {
      monthPremiumTotal += e.amount;
    }
  }

  const upcomingEvents = computeUpcomingEvents(policies);

  const summary: FamilySummaryMetrics = {
    totalInvestedOrCurrent,
    totalProjectedMaturity,
    healthCoverTotal,
    lifeCoverTotal,
    momWealth,
    dadWealth,
    jointWealth,
    activePoliciesCount,
    monthIncomeTotal,
    monthExpenseTotal,
    monthPremiumTotal,
    monthNetSurplus: monthIncomeTotal - monthExpenseTotal - monthPremiumTotal,
    nextUpcomingEvent: upcomingEvents[0] ?? null,
  };

  return {
    month,
    availableMonths,
    policies,
    monthlyEntries,
    upcomingEvents,
    summary,
    aiConfigured: Boolean(process.env.OPENAI_API_KEY),
  };
}

export async function claimFamilyReminderDelivery(input: {
  policyId: string;
  kind: string;
  dueDate: string;
  milestoneDays: number;
}): Promise<boolean> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const dedupeKey = `${input.policyId}:${input.kind}:${input.dueDate}:${input.milestoneDays}`;
  const res = await db
    .prepare(
      'INSERT OR IGNORE INTO family_reminder_deliveries(dedupe_key, policy_id, kind, due_date, milestone_days, sent_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(dedupeKey, input.policyId, input.kind, input.dueDate, input.milestoneDays, new Date().toISOString());
  return res.changes > 0;
}

export async function releaseFamilyReminderDelivery(input: {
  policyId: string;
  kind: string;
  dueDate: string;
  milestoneDays: number;
}): Promise<void> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const dedupeKey = `${input.policyId}:${input.kind}:${input.dueDate}:${input.milestoneDays}`;
  await db
    .prepare('DELETE FROM family_reminder_deliveries WHERE dedupe_key = ?')
    .run(dedupeKey);
}

export async function buildFamilyAiContext(): Promise<string> {
  const snapshot = await getFamilyVaultSnapshot();
  const compact = {
    month: snapshot.month,
    summaryInr: snapshot.summary,
    policies: snapshot.policies.map((p) => ({
      id: p.id,
      holder: p.holder,
      category: p.category,
      title: p.title,
      issuer: p.issuer,
      policyNumber: p.policyNumber,
      nominee: p.nominee,
      principalAmount: p.principalAmount,
      currentValue: p.currentValue,
      sumAssured: p.sumAssured,
      maturityAmount: p.maturityAmount,
      premiumAmount: p.premiumAmount,
      premiumFrequency: p.premiumFrequency,
      interestRate: p.interestRate,
      startDate: p.startDate,
      nextDueDate: p.nextDueDate,
      maturityDate: p.maturityDate,
      status: p.status,
      plainSummary: p.plainSummary,
      earlyExitRules: p.earlyExitRules,
      claimChecklist: p.claimChecklist,
      notes: p.notes,
      extractedSnippet: p.rawExtractedText.slice(0, 1200),
    })),
    currentMonthLedger: snapshot.monthlyEntries.map((e) => ({
      holder: e.holder,
      type: e.entryType,
      title: e.title,
      category: e.category,
      amount: e.amount,
      status: e.status,
      date: e.entryDate,
    })),
    upcomingEvents: snapshot.upcomingEvents.slice(0, 12),
  };
  return JSON.stringify(compact);
}
