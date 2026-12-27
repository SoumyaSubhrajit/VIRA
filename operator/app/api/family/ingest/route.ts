import { NextRequest, NextResponse } from 'next/server';
import { analyzeBatchDocuments, extractPdfText, type InputUploadFile } from '@/lib/family/ai';
import { attachDocumentsToPolicy } from '@/lib/family/db';
import { splitMixedPdfToPages } from '@/lib/family/pdfSplit';
import { isSupportedFamilyDocMime, storeFamilyFile } from '@/lib/family/storage';
import type { FamilyDocument, FamilyHolder } from '@/lib/family/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MAX_FILE_BYTES = 50 * 1024 * 1024; // 50 MB per file (local); 3.5 MB Turso cloud blob limit applies without Blob token
const MAX_FILES_PER_BATCH = 10;

export async function POST(request: NextRequest) {
  try {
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
    const rawFiles = form.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
    if (rawFiles.length === 0) {
      return NextResponse.json({ error: 'Select at least one PDF, JPG, PNG, or WebP file.' }, { status: 400 });
    }
    if (rawFiles.length > MAX_FILES_PER_BATCH) {
      return NextResponse.json({ error: `Upload up to ${MAX_FILES_PER_BATCH} files per batch.` }, { status: 400 });
    }

    const hintHolderRaw = String(form.get('hintHolder') ?? '').trim();
    const hintHolder: FamilyHolder | undefined =
      hintHolderRaw === 'Mom' || hintHolderRaw === 'Dad' || hintHolderRaw === 'Joint'
        ? hintHolderRaw
        : undefined;
    const userNote = String(form.get('userNote') ?? '').trim();
    const attachToPolicyId = String(form.get('attachToPolicyId') ?? '').trim();
    const separateRaw = String(form.get('separateMode') ?? '').trim();
    const separateMode: 'auto_split' | 'single' =
      separateRaw === 'single' ? 'single' : 'auto_split';

    const parsedFiles: InputUploadFile[] = [];
    const uploadedDocs: FamilyDocument[] = [];
    const warnings: string[] = [];

    for (const file of rawFiles) {
      if (file.size > MAX_FILE_BYTES) {
        return NextResponse.json(
          { error: `${file.name} exceeds the 50 MB limit.` },
          { status: 400 },
        );
      }
      const safeMime = isSupportedFamilyDocMime(file.type, file.name);
      if (!safeMime) {
        return NextResponse.json(
          { error: `${file.name}: only PDF, JPG, PNG, and WebP files are supported.` },
          { status: 400 },
        );
      }
      const bytes = Buffer.from(await file.arrayBuffer());

      // When uploading a multi-page or >3.5 MB scanned mixed PDF in auto_split mode,
      // split into compact per-page files (text PDFs or compressed JPEGs) so Cloud DB & AI
      // can read and categorize PAN, Aadhaar, Bank, Bonds, and Official pages separately.
      if (safeMime === 'application/pdf' && !attachToPolicyId && separateMode === 'auto_split') {
        const splitResult = await splitMixedPdfToPages(bytes, file.name).catch(() => null);
        if (splitResult && splitResult.pages.length > 0) {
          if (splitResult.truncated) {
            warnings.push(
              `${file.name} had ${splitResult.totalPages} pages; processed the first ${splitResult.pages.length} pages cleanly.`,
            );
          }
          for (const pageItem of splitResult.pages) {
            const pageFile = new File([new Uint8Array(pageItem.bytes)], pageItem.name, { type: pageItem.mimeType });
            const stored = await storeFamilyFile({
              file: pageFile,
              bytes: pageItem.bytes,
              policyId: null,
              extractedText: pageItem.extractedText,
            });
            uploadedDocs.push(stored);
            parsedFiles.push({
              name: pageItem.name,
              mimeType: pageItem.mimeType,
              bytes: pageItem.bytes,
              preExtractedText: pageItem.extractedText,
            });
          }
          continue;
        }
      }

      const extractedText =
        safeMime === 'application/pdf' ? await extractPdfText(bytes).catch(() => '') : '';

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
