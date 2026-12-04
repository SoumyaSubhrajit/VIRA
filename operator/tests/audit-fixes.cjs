// Isolated database regression tests for the audit fixes.
// Never reads real data or sends email.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const Module = require('node:module');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vira-audit-fixes-'));
process.env.SCHEDULER_DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.GYM_EXCEL_PATH = path.join(os.tmpdir(), 'vira-no-legacy-workbook.xlsx');
process.env.OPENAI_API_KEY = '';

const resolve = Module._resolveFilename;
Module._resolveFilename = function (name, ...args) {
  return resolve.call(this, name.startsWith('@/') ? path.join(root, name.slice(2)) : name, ...args);
};
require.extensions['.ts'] = (mod, file) =>
  mod._compile(
    ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText,
    file,
  );

const schedulerDb = require('../lib/scheduler/db.ts');
const familyDb = require('../lib/family/db.ts');
const financeDb = require('../lib/finance/db.ts');

async function main() {
  // 1. Marking a premium paid twice must not create two premium entries.
  const policy = await familyDb.createFamilyPolicy({
    holder: 'Mom',
    category: 'lic',
    title: 'Premium Idempotency Test',
    premiumAmount: 500,
    premiumFrequency: 'yearly',
    nextDueDate: '2026-06-15',
    status: 'active',
  });
  await familyDb.markPolicyPremiumPaid(policy.id);
  await familyDb.markPolicyPremiumPaid(policy.id);
  const snapshot = await familyDb.getFamilyVaultSnapshot();
  const premiums = snapshot.monthlyEntries.filter(
    (entry) => entry.entryType === 'premium' && entry.policyId === policy.id,
  );
  assert.equal(premiums.length, 1, 'Marking a premium paid twice must not duplicate the entry');

  // 2. The policy list must not load full document OCR text; the viewer still must.
  const doc = await familyDb.saveFamilyDocumentRecord({
    policyId: policy.id,
    originalName: 'policy.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 10,
    storageKind: 'local',
    storagePath: path.join(tmpDir, 'policy.pdf'),
    extractedText: 'SECRET_OCR_TEXT',
  });
  const listedDoc = (await familyDb.listFamilyPolicies())
    .find((item) => item.id === policy.id)
    .documents.find((item) => item.id === doc.id);
  assert.equal(listedDoc.extractedText, '', 'Policy list must not load document OCR text');
  const fullDoc = await familyDb.getFamilyDocumentById(doc.id);
  assert.equal(fullDoc.extractedText, 'SECRET_OCR_TEXT', 'Document viewer must still return OCR text');

  // 3. Money is rounded to cents at the write boundary.
  await financeDb.saveFinanceTransaction({
    sourceId: 'round-1',
    source: 'statement',
    amount: 10.239,
    direction: 'debit',
    merchant: 'Rounding',
    category: 'Misc',
    occurredAt: '2026-04-01T05:00:00.000Z',
    reference: null,
    subject: '',
    sender: '',
  });
  const raw = await (await schedulerDb.getSchedulerDb())
    .prepare('SELECT amount FROM finance_transactions WHERE source_id = ?')
    .get('round-1');
  assert.equal(raw.amount, 10.24, 'Amount must be stored rounded to 2 decimals');

  // 4. A transaction on 2026-06-01 01:30 IST belongs to the June report.
  await financeDb.saveFinanceTransaction({
    sourceId: 'ist-1',
    source: 'statement',
    amount: 100,
    direction: 'debit',
    merchant: 'IST Boundary',
    category: 'Misc',
    occurredAt: '2026-05-31T20:00:00.000Z',
    reference: null,
    subject: '',
    sender: '',
  });
  const summaries = await financeDb.getFinanceMonthSummaries();
  const june = summaries.find((item) => item.month === '2026-06');
  assert(june, 'A 2026-06-01 01:30 IST transaction must be reported under 2026-06');
  assert.equal(june.spent, 100);
  const juneHistory = await financeDb.getFinanceHistoryTransactions('2026-06');
  assert(juneHistory.some((row) => row.sourceId === 'ist-1'), 'June history must include the IST-month transaction');

  // 5. Deleting a policy also deletes its documents.
  await familyDb.deleteFamilyPolicy(policy.id);
  assert.equal(await familyDb.getFamilyDocumentById(doc.id), null, 'Deleting a policy must delete its documents');

  console.log('PASS: premium idempotency, lazy OCR, money rounding, IST month grouping, document cleanup.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Windows keeps the in-process SQLite file locked until process exit
    }
  });
