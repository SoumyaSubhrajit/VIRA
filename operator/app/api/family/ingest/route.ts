import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { NextRequest, NextResponse } from 'next/server';
import { analyzeBatchDocuments, extractPdfText, type InputUploadFile } from '@/lib/family/ai';
import {
  attachDocumentsToPolicy,
  createFamilyPolicy,
  familyDocsDirectory,
  getFamilyDocumentById,
} from '@/lib/family/db';
import { countPdfPages, splitMixedPdfPageRange, type SplitPdfPageArtifact } from '@/lib/family/pdfSplit';
import { isSupportedFamilyDocMime, readFamilyFileStream, storeFamilyFile } from '@/lib/family/storage';
import type { ExtractedBondDraft, FamilyDocument, FamilyHolder } from '@/lib/family/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_FILES_PER_BATCH = 10;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STAGED_TTL_MS = 2 * 60 * 60_000;

function stagedPdfDir(): string {
  return path.join(familyDocsDirectory(), '_staged');
}

async function cleanupStaleStagedPdfs(): Promise<void> {
  try {
    const dir = stagedPdfDir();
    await fs.mkdir(dir, { recursive: true });
    const entries = await fs.readdir(dir);
    const now = Date.now();
    await Promise.all(
      entries.map(async (name) => {
        const full = path.join(dir, name);
        const st = await fs.stat(full).catch(() => null);
        if (st && now - st.mtimeMs > STAGED_TTL_MS) {
          await fs.unlink(full).catch(() => undefined);
        }
      }),
    );
  } catch {
    // ignore cleanup failures
  }
}

function parseHolder(raw: unknown): FamilyHolder | undefined {
  const s = String(raw ?? '').trim();
  return s === 'Mom' || s === 'Dad' || s === 'Joint' ? s : undefined;
}

async function readDocumentBytes(doc: FamilyDocument): Promise<Buffer> {
  const res = await readFamilyFileStream(doc);
  if (res.bytes) return res.bytes;
  if (res.stream) {
    const arr = await new Response(res.stream).arrayBuffer();
    return Buffer.from(arr);
  }
  throw new Error('Could not read stored PDF bytes.');
}

async function storeAndAnalyzeArtifacts(input: {
  artifacts: SplitPdfPageArtifact[];
  hintHolder?: FamilyHolder;
  userNote?: string;
}): Promise<ExtractedBondDraft[]> {
  const uploadedDocs = await Promise.all(
    input.artifacts.map((pageItem) => {
      const pageFile = new File([new Uint8Array(pageItem.bytes)], pageItem.name, {
        type: pageItem.mimeType,
      });
      return storeFamilyFile({
        file: pageFile,
        bytes: pageItem.bytes,
        policyId: null,
        extractedText: pageItem.extractedText,
      });
    }),
  );

  const parsedFiles: InputUploadFile[] = input.artifacts.map((pageItem) => ({
    name: pageItem.name,
    mimeType: pageItem.mimeType,
    bytes: pageItem.bytes,
    preExtractedText: pageItem.extractedText,
  }));

  const drafts = await analyzeBatchDocuments({
    files: parsedFiles,
    uploadedDocuments: uploadedDocs,
    hintHolder: input.hintHolder,
    userNote: input.userNote || undefined,
    separateMode: 'auto_split',
  });
  return drafts;
}

async function autoSaveDraftsToVault(drafts: ExtractedBondDraft[]) {
  const saved = [];
  for (const item of drafts) {
    const policy = await createFamilyPolicy({
      holder: item.holder,
      category: item.category,
      title: item.title,
      issuer: item.issuer,
      policyNumber: item.policyNumber,
      nominee: item.nominee,
      principalAmount: item.principalAmount,
      currentValue: item.currentValue,
      sumAssured: item.sumAssured,
      maturityAmount: item.maturityAmount,
      premiumAmount: item.premiumAmount,
      premiumFrequency: item.premiumFrequency,
      interestRate: item.interestRate,
      startDate: item.startDate,
      nextDueDate: item.nextDueDate,
      maturityDate: item.maturityDate,
      status: item.status,
      plainSummary: item.plainSummary,
      earlyExitRules: item.earlyExitRules,
      claimChecklist: item.claimChecklist,
      rawExtractedText: item.rawExtractedText,
      attachDocumentIds: item.uploadedDocuments.map((d) => d.id),
    });
    saved.push(policy);
  }
  return saved;
}

async function handleJsonBatchPhase(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as {
    phase?: string;
    stageId?: string;
    docId?: string;
    filename?: string;
    startPage?: number;
    batchSize?: number;
    hintHolder?: string;
    userNote?: string;
    autoSave?: boolean;
    cleanup?: boolean;
  };

  const hintHolder = parseHolder(body.hintHolder);
  const userNote = String(body.userNote ?? '').trim();
  const startPage = Math.max(1, Number(body.startPage ?? 1) || 1);
  const batchSize = Math.max(1, Math.min(8, Number(body.batchSize ?? 4) || 4));
  const autoSave = Boolean(body.autoSave);

  if (body.phase === 'process_staged_range') {
    const stageId = String(body.stageId ?? '').trim();
    if (!UUID_RE.test(stageId)) {
      return NextResponse.json({ error: 'Invalid staging session ID.' }, { status: 400 });
    }
    const stagedPath = path.join(stagedPdfDir(), `${stageId}.pdf`);
    const bytes = await fs.readFile(stagedPath).catch(() => null);
    if (!bytes) {
      return NextResponse.json({ error: 'Staged PDF expired or not found. Upload the file again.' }, { status: 404 });
    }

    if (body.cleanup) {
      await fs.unlink(stagedPath).catch(() => undefined);
      return NextResponse.json({ ok: true, cleaned: true });
    }

    const filename = String(body.filename ?? 'mixed-bundle.pdf').trim() || 'mixed-bundle.pdf';
    const split = await splitMixedPdfPageRange(bytes, filename, {
      startPage,
      maxPages: batchSize,
      forceSplitSingleOversized: true,
    });
    if (!split || split.pages.length === 0) {
      await fs.unlink(stagedPath).catch(() => undefined);
      return NextResponse.json({ error: 'Could not read pages from staged PDF.' }, { status: 400 });
    }

    const drafts = await storeAndAnalyzeArtifacts({
      artifacts: split.pages,
      hintHolder,
      userNote: userNote || undefined,
    });
    const savedPolicies = autoSave ? await autoSaveDraftsToVault(drafts) : [];

    if (!split.hasMore) {
      await fs.unlink(stagedPath).catch(() => undefined);
    }

    return NextResponse.json({
      ok: true,
      drafts,
      savedCount: savedPolicies.length,
      totalPages: split.totalPages,
      startPage: split.startPage,
      endPage: split.endPage,
      hasMore: split.hasMore,
    });
  }

  if (body.phase === 'split_existing_doc') {
    const docId = String(body.docId ?? '').trim();
    if (!docId) {
      return NextResponse.json({ error: 'Document ID is required.' }, { status: 400 });
    }
    const doc = await getFamilyDocumentById(docId);
    if (!doc) {
      return NextResponse.json({ error: 'Saved document not found.' }, { status: 404 });
    }
    if (doc.mimeType !== 'application/pdf') {
      return NextResponse.json({ error: 'Selected document is not a PDF.' }, { status: 400 });
    }
    const bytes = await readDocumentBytes(doc);
    const split = await splitMixedPdfPageRange(bytes, doc.originalName, {
      startPage,
      maxPages: batchSize,
      forceSplitSingleOversized: true,
    });
    if (!split || split.pages.length === 0) {
      return NextResponse.json({ error: 'Could not extract pages from this saved PDF.' }, { status: 400 });
    }
    const drafts = await storeAndAnalyzeArtifacts({
      artifacts: split.pages,
      hintHolder,
      userNote: userNote || undefined,
    });
    const savedPolicies = autoSave ? await autoSaveDraftsToVault(drafts) : [];
    return NextResponse.json({
      ok: true,
      drafts,
      savedCount: savedPolicies.length,
      totalPages: split.totalPages,
      startPage: split.startPage,
      endPage: split.endPage,
      hasMore: split.hasMore,
    });
  }

  return NextResponse.json({ error: 'Invalid ingestion phase.' }, { status: 400 });
}

export async function POST(request: NextRequest) {
  try {
    const contentType = request.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      return await handleJsonBatchPhase(request);
    }

    let form: FormData;
    try {
      form = await request.formData();
    } catch (formErr) {
      const detail = formErr instanceof Error ? formErr.message : String(formErr);
      console.error('[api/family/ingest formData]', detail);
      return NextResponse.json(
        { error: `Could not read uploaded files (${detail}). Check file size (max 50 MB) or try one PDF at a time.` },
        { status: 400 },
      );
    }

    const phase = String(form.get('phase') ?? '').trim();
    const rawFiles = form.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
    if (rawFiles.length === 0) {
      return NextResponse.json({ error: 'Select at least one PDF, JPG, PNG, or WebP file.' }, { status: 400 });
    }
    if (rawFiles.length > MAX_FILES_PER_BATCH) {
      return NextResponse.json({ error: `Upload up to ${MAX_FILES_PER_BATCH} files per batch.` }, { status: 400 });
    }

    if (phase === 'stage_pdf') {
      const file = rawFiles[0];
      if (file.size > MAX_FILE_BYTES) {
        return NextResponse.json({ error: `${file.name} exceeds the 50 MB limit.` }, { status: 400 });
      }
      const safeMime = isSupportedFamilyDocMime(file.type, file.name);
      if (safeMime !== 'application/pdf') {
        return NextResponse.json({ error: `${file.name} is not a PDF.` }, { status: 400 });
      }
      await cleanupStaleStagedPdfs();
      const bytes = Buffer.from(await file.arrayBuffer());
      const totalPages = await countPdfPages(bytes).catch(() => 1);
      const stageId = crypto.randomUUID();
      await fs.mkdir(stagedPdfDir(), { recursive: true });
      await fs.writeFile(path.join(stagedPdfDir(), `${stageId}.pdf`), bytes);
      return NextResponse.json({
        ok: true,
        stageId,
        filename: file.name,
        totalPages,
      });
    }

    const hintHolder = parseHolder(form.get('hintHolder'));
    const userNote = String(form.get('userNote') ?? '').trim();
    const attachToPolicyId = String(form.get('attachToPolicyId') ?? '').trim();
    const separateRaw = String(form.get('separateMode') ?? '').trim();
    const separateMode: 'auto_split' | 'single' = separateRaw === 'single' ? 'single' : 'auto_split';

    const parsedFiles: InputUploadFile[] = [];
    const uploadedDocs: FamilyDocument[] = [];
    const warnings: string[] = [];

    for (const file of rawFiles) {
      if (file.size > MAX_FILE_BYTES) {
        return NextResponse.json({ error: `${file.name} exceeds the 50 MB limit.` }, { status: 400 });
      }
      const safeMime = isSupportedFamilyDocMime(file.type, file.name);
      if (!safeMime) {
        return NextResponse.json(
          { error: `${file.name}: only PDF, JPG, PNG, and WebP files are supported.` },
          { status: 400 },
        );
      }
      const bytes = Buffer.from(await file.arrayBuffer());

      if (safeMime === 'application/pdf' && !attachToPolicyId && separateMode === 'auto_split') {
        const splitResult = await splitMixedPdfPageRange(bytes, file.name, { startPage: 1, maxPages: 6 }).catch(
          () => null,
        );
        if (splitResult && splitResult.pages.length > 0) {
          if (splitResult.hasMore) {
            warnings.push(
              `${file.name} had ${splitResult.totalPages} pages; processed pages 1–${splitResult.endPage}.`,
            );
          }
          const storedBatch = await Promise.all(
            splitResult.pages.map((pageItem) => {
              const pageFile = new File([new Uint8Array(pageItem.bytes)], pageItem.name, {
                type: pageItem.mimeType,
              });
              return storeFamilyFile({
                file: pageFile,
                bytes: pageItem.bytes,
                policyId: null,
                extractedText: pageItem.extractedText,
              });
            }),
          );
          for (let idx = 0; idx < splitResult.pages.length; idx += 1) {
            uploadedDocs.push(storedBatch[idx]);
            parsedFiles.push({
              name: splitResult.pages[idx].name,
              mimeType: splitResult.pages[idx].mimeType,
              bytes: splitResult.pages[idx].bytes,
              preExtractedText: splitResult.pages[idx].extractedText,
            });
          }
          continue;
        }
      }

      const extractedText = safeMime === 'application/pdf' ? await extractPdfText(bytes).catch(() => '') : '';
      const stored = await storeFamilyFile({
        file,
        bytes,
        policyId: attachToPolicyId || null,
        extractedText,
      });
      uploadedDocs.push(stored);
      parsedFiles.push({
        name: file.name,
        mimeType: safeMime,
        bytes,
        preExtractedText: extractedText,
      });
    }

    if (attachToPolicyId) {
      await attachDocumentsToPolicy(
        attachToPolicyId,
        uploadedDocs.map((d) => d.id),
      );
      return NextResponse.json({ ok: true, attachedDocuments: uploadedDocs });
    }

    const drafts = await analyzeBatchDocuments({
      files: parsedFiles,
      uploadedDocuments: uploadedDocs,
      hintHolder,
      userNote: userNote || undefined,
      separateMode,
    });

    return NextResponse.json({
      ok: true,
      draft: drafts[0],
      drafts,
      warning: warnings.length > 0 ? warnings.join(' ') : undefined,
    });
  } catch (error) {
    console.error('[api/family/ingest POST]', error);
    const message = error instanceof Error ? error.message : 'Document ingestion failed.';
    const status = /3\.5 MB|exceeds/i.test(message) ? 413 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
