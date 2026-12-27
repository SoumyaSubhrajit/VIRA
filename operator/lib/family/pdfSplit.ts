import { createCanvas, loadImage } from '@napi-rs/canvas';
import { PDFDocument } from 'pdf-lib';
import { PDFParse } from 'pdf-parse';
import { cleanExtractedPdfText } from './ai';

const MAX_CLOUD_PAGE_BYTES = 3.2 * 1024 * 1024;
const DEFAULT_MAX_PAGES = 12;

export interface SplitPdfPageArtifact {
  name: string;
  mimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
  bytes: Buffer;
  extractedText: string;
  pageNumber: number;
  totalPages: number;
}

export interface SplitMixedPdfResult {
  pages: SplitPdfPageArtifact[];
  totalPages: number;
  startPage: number;
  endPage: number;
  hasMore: boolean;
  truncated: boolean;
}

async function encodePngToJpeg(
  pngBytes: Buffer,
): Promise<{ bytes: Buffer; mimeType: 'image/jpeg' | 'image/png'; ext: '.jpg' | '.png' }> {
  try {
    const img = await loadImage(pngBytes);
    const canvas = createCanvas(img.width, img.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, img.width, img.height);
    ctx.drawImage(img, 0, 0);
    const jpg = Buffer.from(await canvas.encode('jpeg', 78));
    return { bytes: jpg, mimeType: 'image/jpeg', ext: '.jpg' };
  } catch {
    return { bytes: pngBytes, mimeType: 'image/png', ext: '.png' };
  }
}

export async function countPdfPages(bytes: Buffer): Promise<number> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  return doc.getPageCount();
}

/**
 * Splits a specific page range of a multi-page or oversized (>3.2 MB) PDF into
 * compact per-page files:
 * - Text-rich pages under 3.2 MB stay single-page PDFs.
 * - Scanned/image-only or oversized pages are rendered in a single batch call to
 *   compressed JPEGs (<= ~500 KB) so Turso Cloud DB and OpenAI Vision handle all pages fast.
 */
export async function splitMixedPdfPageRange(
  bytes: Buffer,
  filename: string,
  options: { startPage?: number; maxPages?: number; forceSplitSingleOversized?: boolean } = {},
): Promise<SplitMixedPdfResult | null> {
  let srcDoc: PDFDocument;
  try {
    srcDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  } catch {
    return null;
  }

  const totalPages = srcDoc.getPageCount();
  if (totalPages === 0) return null;

  const startPage = Math.max(1, Math.min(totalPages, Math.floor(options.startPage ?? 1)));
  const maxPages = Math.max(1, Math.floor(options.maxPages ?? DEFAULT_MAX_PAGES));
  const endPage = Math.min(totalPages, startPage + maxPages - 1);

  if (totalPages <= 1 && bytes.byteLength <= MAX_CLOUD_PAGE_BYTES && !options.forceSplitSingleOversized) {
    return null;
  }

  const baseName = filename.replace(/\.pdf$/i, '') || 'document';
  const pageIndices = Array.from({ length: endPage - startPage + 1 }, (_, i) => startPage + i);

  const parser = new PDFParse({ data: bytes });
  const textByPage = new Map<number, string>();
  try {
    const textResult = await parser.getText({ partial: pageIndices }).catch(() => null);
    for (const p of textResult?.pages ?? []) {
      textByPage.set(p.num, cleanExtractedPdfText(p.text ?? ''));
    }

    const pdfCandidates = new Map<number, SplitPdfPageArtifact>();
    const rasterNeeded: number[] = [];

    for (const pageNum of pageIndices) {
      const pageText = textByPage.get(pageNum) ?? '';
      if (pageText.length >= 40) {
        try {
          const singleDoc = await PDFDocument.create();
          const [copied] = await singleDoc.copyPages(srcDoc, [pageNum - 1]);
          singleDoc.addPage(copied);
          const singleBytes = Buffer.from(await singleDoc.save());
          if (singleBytes.byteLength <= MAX_CLOUD_PAGE_BYTES) {
            pdfCandidates.set(pageNum, {
              name: `${baseName}-p${pageNum}.pdf`,
              mimeType: 'application/pdf',
              bytes: singleBytes,
              extractedText: pageText,
              pageNumber: pageNum,
              totalPages,
            });
            continue;
          }
        } catch {
          // Fall through to batch screenshot render
        }
      }
      rasterNeeded.push(pageNum);
    }

    const rasterMap = new Map<number, SplitPdfPageArtifact>();
    if (rasterNeeded.length > 0) {
      const shots = await parser
        .getScreenshot({
          partial: rasterNeeded,
          desiredWidth: 1050,
          imageBuffer: true,
          imageDataUrl: false,
        })
        .catch(() => null);

      const encodedList = await Promise.all(
        (shots?.pages ?? []).map(async (shot) => {
          if (!shot?.data || shot.data.length === 0) return null;
          const encoded = await encodePngToJpeg(Buffer.from(shot.data));
          return {
            pageNumber: shot.pageNumber,
            artifact: {
              name: `${baseName}-p${shot.pageNumber}${encoded.ext}`,
              mimeType: encoded.mimeType,
              bytes: encoded.bytes,
              extractedText: textByPage.get(shot.pageNumber) ?? '',
              pageNumber: shot.pageNumber,
              totalPages,
            } satisfies SplitPdfPageArtifact,
          };
        }),
      );
      for (const item of encodedList) {
        if (item) rasterMap.set(item.pageNumber, item.artifact);
      }
    }

    const artifacts: SplitPdfPageArtifact[] = [];
    for (const pageNum of pageIndices) {
      const chosen = pdfCandidates.get(pageNum) ?? rasterMap.get(pageNum);
      if (chosen) {
        artifacts.push(chosen);
        continue;
      }
      try {
        const singleDoc = await PDFDocument.create();
        const [copied] = await singleDoc.copyPages(srcDoc, [pageNum - 1]);
        singleDoc.addPage(copied);
        const singleBytes = Buffer.from(await singleDoc.save());
        artifacts.push({
          name: `${baseName}-p${pageNum}.pdf`,
          mimeType: 'application/pdf',
          bytes: singleBytes,
          extractedText: textByPage.get(pageNum) ?? '',
          pageNumber: pageNum,
          totalPages,
        });
      } catch {
        // Skip unreadable page
      }
    }

    if (artifacts.length === 0) return null;
    return {
      pages: artifacts,
      totalPages,
      startPage,
      endPage,
      hasMore: endPage < totalPages,
      truncated: startPage === 1 && endPage < totalPages,
    };
  } finally {
    await parser.destroy().catch(() => undefined);
  }
}

export async function splitMixedPdfToPages(
  bytes: Buffer,
  filename: string,
  maxPages = DEFAULT_MAX_PAGES,
): Promise<SplitMixedPdfResult | null> {
  return splitMixedPdfPageRange(bytes, filename, { startPage: 1, maxPages });
}
