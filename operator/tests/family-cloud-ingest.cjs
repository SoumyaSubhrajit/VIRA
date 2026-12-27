// Isolated SQLite + mocked OpenAI Vision test for Family Cloud Storage & Mixed Document Auto-Separation.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const Module = require('node:module');
const ts = require('typescript');
const { PDFDocument } = require('pdf-lib');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vira-family-cloud-test-'));
process.env.SCHEDULER_DB_PATH = path.join(tmpDir, 'test.sqlite');
delete process.env.TURSO_DATABASE_URL;
delete process.env.BLOB_READ_WRITE_TOKEN;
process.env.VERCEL = '1'; // Force cloud turso_db path
process.env.OPENAI_API_KEY = 'sk-mock-family-key';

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

const familyDb = require('../lib/family/db.ts');
const storage = require('../lib/family/storage.ts');
const ai = require('../lib/family/ai.ts');
const pdfSplit = require('../lib/family/pdfSplit.ts');
const types = require('../lib/family/types.ts');
const openaiRouter = require('../lib/ai/openai.ts');
const ollamaClient = require('../lib/ai/ollama.ts');

async function main() {
  const originalFetch = global.fetch;
  let aiCallCount = 0;

  global.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('api.openai.com/v1/chat/completions')) {
      aiCallCount += 1;
      const bodyStr = String(init?.body || '');
      const isAadhaar = aiCallCount === 1;
      const isPan = aiCallCount === 2;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify(
                  isAadhaar
                    ? {
                        holder: 'Mom',
                        category: 'identity_kyc',
                        title: 'Mom Aadhaar Card',
                        issuer: 'UIDAI',
                        policyNumber: 'XXXX-XXXX-4321',
                        nominee: '',
                        principalAmount: 0,
                        currentValue: 0,
                        sumAssured: 0,
                        maturityAmount: 0,
                        premiumAmount: 0,
                        premiumFrequency: 'none',
                        plainSummary: 'Aadhaar identity card for Mom ending in 4321.',
                        rawExtractedText: 'UIDAI Aadhaar 4321',
                        confidenceNote: 'Clear image',
                      }
                    : isPan
                      ? {
                          holder: 'Mom',
                          category: 'identity_kyc',
                          title: 'Mom PAN Card',
                          issuer: 'Income Tax Department',
                          policyNumber: 'ABCDE1234F',
                          nominee: '',
                          principalAmount: 0,
                          currentValue: 0,
                          sumAssured: 0,
                          maturityAmount: 0,
                          premiumAmount: 0,
                          premiumFrequency: 'none',
                          plainSummary: 'PAN card ABCDE1234F for Mom.',
                          rawExtractedText: 'PAN ABCDE1234F',
                          confidenceNote: 'Clear image',
                        }
                      : {
                          holder: 'Mom',
                          category: 'bank_account',
                          title: 'SBI Pension Savings Account',
                          issuer: 'State Bank of India',
                          policyNumber: 'Acct 3011223344 / IFSC SBIN0001234',
                          nominee: 'Soumya Bag (Son)',
                          principalAmount: 0,
                          currentValue: 185000,
                          sumAssured: 0,
                          maturityAmount: 0,
                          premiumAmount: 0,
                          premiumFrequency: 'none',
                          plainSummary: 'SBI Pension savings passbook for Mom with IFSC SBIN0001234.',
                          rawExtractedText: 'SBI IFSC SBIN0001234 ' + bodyStr.length,
                          confidenceNote: 'Clear image',
                        },
                ),
              },
            },
          ],
        }),
      };
    }
    throw new Error(`Unexpected fetch URL: ${u}`);
  };

  try {
    assert.ok(types.FAMILY_CATEGORY_LABELS.identity_kyc);
    assert.ok(types.FAMILY_CATEGORY_LABELS.bank_account);

    // 1. Store 3 distinct files in Turso cloud DB (no Vercel Blob token configured)
    const sampleBytes = Buffer.from('fake-jpeg-bytes-for-test');
    const docs = [];
    const files = [
      { name: 'mom_aadhaar.jpg', mimeType: 'image/jpeg', bytes: sampleBytes },
      { name: 'mom_pan.jpg', mimeType: 'image/jpeg', bytes: sampleBytes },
      { name: 'mom_sbi_passbook.jpg', mimeType: 'image/jpeg', bytes: sampleBytes },
    ];
    for (const f of files) {
      const stored = await storage.storeFamilyFile({
        file: new File([f.bytes], f.name, { type: f.mimeType }),
        bytes: f.bytes,
      });
      assert.equal(stored.storageKind, 'turso_db');
      docs.push(stored);
    }

    // 2. Verify cloud DB stream retrieval works
    const loaded = await storage.readFamilyFileStream(docs[0]);
    assert.equal(loaded.bytes.toString(), sampleBytes.toString());

    // 3. Separate mixed batch into 3 distinct categorized drafts
    const drafts = await ai.analyzeBatchDocuments({
      files,
      uploadedDocuments: docs,
      hintHolder: 'Mom',
      separateMode: 'auto_split',
    });
    assert.equal(drafts.length, 3);
    assert.equal(drafts[0].category, 'identity_kyc');
    assert.equal(drafts[1].category, 'identity_kyc');
    assert.equal(drafts[2].category, 'bank_account');
    assert.equal(drafts[2].currentValue, 185000);

    // 4. Save policy with attached cloud doc and verify cleanup deletes blob row too
    const created = await familyDb.createFamilyPolicy({
      holder: drafts[2].holder,
      category: drafts[2].category,
      title: drafts[2].title,
      issuer: drafts[2].issuer,
      policyNumber: drafts[2].policyNumber,
      currentValue: drafts[2].currentValue,
      attachDocumentIds: [docs[2].id],
    });
    assert.equal(created.documents.length, 1);
    assert.ok(await familyDb.getFamilyDocumentBlob(docs[2].id));

    await familyDb.deleteFamilyPolicy(created.id);
    assert.equal(await familyDb.getFamilyDocumentBlob(docs[2].id), null, 'Deleting policy must delete cloud blob');

    // 5. Verify blank/scanned PDF strips "-- 1 of 1 --" page marker & OpenAI failure falls back gracefully for 3 PDFs
    const blankDoc = await PDFDocument.create();
    blankDoc.addPage([300, 300]);
    const blankPdfBytes = Buffer.from(await blankDoc.save());
    const blankText = await ai.extractPdfText(blankPdfBytes);
    assert.equal(blankText, '', 'Scanned/blank PDF should yield empty string without "-- 1 of 1 --" marker');

    const failFetchSaved = global.fetch;
    global.fetch = async () => ({
      ok: false,
      status: 429,
      text: async () => 'quota exceeded',
    });
    try {
      const pdfFallbackDrafts = await ai.analyzeBatchDocuments({
        files: [
          { name: 'mom_aadhaar_scan.pdf', mimeType: 'application/pdf', bytes: blankPdfBytes, preExtractedText: '' },
          { name: 'mom_pan_scan.pdf', mimeType: 'application/pdf', bytes: blankPdfBytes, preExtractedText: '' },
          { name: 'mom_sbi_passbook.pdf', mimeType: 'application/pdf', bytes: blankPdfBytes, preExtractedText: '' },
        ],
        uploadedDocuments: docs,
        hintHolder: 'Mom',
        separateMode: 'auto_split',
      });
      assert.equal(pdfFallbackDrafts.length, 3);
      assert.equal(pdfFallbackDrafts[0].category, 'identity_kyc');
      assert.equal(pdfFallbackDrafts[1].category, 'identity_kyc');
      assert.equal(pdfFallbackDrafts[2].category, 'bank_account');
    } finally {
      global.fetch = failFetchSaved;
    }

    // 6. Split a 4-page mixed PDF (Aadhaar + PAN + Bank + Official Service Order) and categorize per page
    const mixedDoc = await PDFDocument.create();
    mixedDoc.addPage([400, 300]).drawText('UIDAI Aadhaar Card 1234 5678 9012 for Mom', { x: 20, y: 200, size: 12 });
    mixedDoc.addPage([400, 300]).drawText('Income Tax Department PAN ABCDE1234F', { x: 20, y: 200, size: 12 });
    mixedDoc.addPage([400, 300]).drawText('SBI Savings Bank Passbook Acct 3011223344 IFSC SBIN0001234', { x: 20, y: 200, size: 12 });
    mixedDoc.addPage([400, 300]).drawText('Official Govt Office Order No. 45 Service Promotion Memo', { x: 20, y: 200, size: 12 });
    const mixedBytes = Buffer.from(await mixedDoc.save());

    const splitRes = await pdfSplit.splitMixedPdfToPages(mixedBytes, 'mixed_family_bundle.pdf');
    assert.ok(splitRes);
    assert.equal(splitRes.totalPages, 4);
    assert.equal(splitRes.pages.length, 4);
    assert.equal(splitRes.truncated, false);

    const splitUploaded = [];
    const splitFiles = [];
    for (const p of splitRes.pages) {
      const f = new File([p.bytes], p.name, { type: p.mimeType });
      const stored = await storage.storeFamilyFile({
        file: f,
        bytes: p.bytes,
        extractedText: p.extractedText,
      });
      assert.equal(stored.storageKind, 'turso_db');
      splitUploaded.push(stored);
      splitFiles.push({
        name: p.name,
        mimeType: p.mimeType,
        bytes: p.bytes,
        preExtractedText: p.extractedText,
      });
    }

    const failFetch2 = global.fetch;
    global.fetch = async () => ({
      ok: false,
      status: 429,
      text: async () => 'quota exceeded',
    });
    try {
      const mixedDrafts = await ai.analyzeBatchDocuments({
        files: splitFiles,
        uploadedDocuments: splitUploaded,
        hintHolder: 'Mom',
        separateMode: 'auto_split',
      });
      assert.equal(mixedDrafts.length, 4);
      assert.equal(mixedDrafts[0].category, 'identity_kyc');
      assert.equal(mixedDrafts[1].category, 'identity_kyc');
      assert.equal(mixedDrafts[2].category, 'bank_account');
      assert.equal(mixedDrafts[3].category, 'official_doc');
    } finally {
      global.fetch = failFetch2;
    }

    // 7. Verify smart LLM router uses local Ollama ($0) for large text prompts before OpenAI
    const savedFetchForOllama = global.fetch;
    process.env.OLLAMA_FORCE_LOCAL = '1';
    ollamaClient.resetOllamaCacheForTest();
    let hitOpenAiCount = 0;
    let hitOllamaCount = 0;
    global.fetch = async (url) => {
      const u = String(url);
      if (u.endsWith('/api/tags')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ models: [{ name: 'qwen3:4b' }] }),
        };
      }
      if (u.endsWith('/api/chat')) {
        hitOllamaCount += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            message: { content: JSON.stringify({ routedTo: 'local_ollama', cost: 0 }) },
          }),
        };
      }
      if (u.includes('api.openai.com')) {
        hitOpenAiCount += 1;
      }
      throw new Error(`Unexpected URL ${u}`);
    };
    try {
      const largeText = 'Bank Statement & Govt Bond Line\n'.repeat(120); // > 2,200 chars
      const routed = await openaiRouter.callOpenAIJson({
        system: 'Return JSON',
        user: largeText,
      });
      assert.equal(routed.routedTo, 'local_ollama');
      assert.equal(routed.cost, 0);
      assert.equal(hitOllamaCount, 1);
      assert.equal(hitOpenAiCount, 0, 'Large text prompt should stay local on Ollama without spending OpenAI quota');
    } finally {
      global.fetch = savedFetchForOllama;
      delete process.env.OLLAMA_FORCE_LOCAL;
      ollamaClient.resetOllamaCacheForTest();
    }

    console.log('PASS: Turso cloud storage, Aadhaar/PAN/Bank/Official categories, mixed PDF splitting, local Ollama routing, and blob cleanup verified.');
  } finally {
    global.fetch = originalFetch;
    delete process.env.VERCEL;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
