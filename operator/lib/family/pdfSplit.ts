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
  truncated: boolean;
}

async function encodePngToJpeg(pngBytes: Buffer): Promise<{ bytes: Buffer; mimeType: 'image/jpeg' | 'image/png'; ext: '.jpg' | '.png' }> {
  try {
    const img = await loadImage(pngBytes);
    const canvas = createCanvas(img.width, img.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, img.width, img.height);
    ctx.drawImage(img, 0, 0);
    const jpg = Buffer.from(await canvas.encode('jpeg', 82));
    return { bytes: jpg, mimeType: 'image/jpeg', ext: '.jpg' };
  } catch {
    return { bytes: pngBytes, mimeType: 'image/png', ext: '.png' };
  }
}

/**
 * Splits a multi-page or oversized (>3.2 MB) mixed PDF into compact per-page files.
 * - Text-rich pages under 3.2 MB stay single-page PDFs.
 * - Scanned/image-only or oversized pages are rendered to compressed JPEG images
 *   so Turso Cloud DB (<3.5 MB) and OpenAI Vision can store and read every page cleanly.
 */
export async function splitMixedPdfToPages(
  bytes: Buffer,
  filename: string,
  maxPages = DEFAULT_MAX_PAGES,
): Promise<SplitMixedPdfResult | null> {
  let srcDoc: PDFDocument;
  try {
    srcDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  } catch {
    return null;
  }

  const totalPages = srcDoc.getPageCount();
  if (totalPages <= 1 && bytes.byteLength <= MAX_CLOUD_PAGE_BYTES) {
    return null;
  }

  const baseName = filename.replace(/\.pdf$/i, '') || 'document';
  const countToProcess = Math.min(totalPages, maxPages);
  const pageIndices = Array.from({ length: countToProcess }, (_, i) => i + 1);

  const parser = new PDFParse({ data: bytes });
  const textByPage = new Map<number, string>();
  try {
    const textResult = await parser.getText({ partial: pageIndices }).catch(() => null);
    for (const p of textResult?.pages ?? []) {
      textByPage.set(p.num, cleanExtractedPdfText(p.text ?? ''));
    }

    const artifacts: SplitPdfPageArtifact[] = [];
    for (const pageNum of pageIndices) {
      const pageText = textByPage.get(pageNum) ?? '';
      let chosen: SplitPdfPageArtifact | null = null;

      // Keep crisp single-page PDF only if it has selectable text and fits Turso cloud DB limit.
      if (pageText.length >= 40) {
        try {
          const singleDoc = await PDFDocument.create();
          const [copied] = await singleDoc.copyPages(srcDoc, [pageNum - 1]);
          singleDoc.addPage(copied);
          const singleBytes = Buffer.from(await singleDoc.save());
          if (singleBytes.byteLength <= MAX_CLOUD_PAGE_BYTES) {
            chosen = {
              name: `${baseName}-p${pageNum}.pdf`,
              mimeType: 'application/pdf',
              bytes: singleBytes,
              extractedText: pageText,
              pageNumber: pageNum,
              totalPages,
            };
          }
        } catch {
          // Fall through to raster page render
        }
      }

      if (!chosen) {
        const shots = await parser
          .getScreenshot({
            partial: [pageNum],
            desiredWidth: 1200,
            imageBuffer: true,
            imageDataUrl: false,
          })
          .catch(() => null);
        const pngData = shots?.pages?.[0]?.data;
        if (pngData && pngData.length > 0) {
          const encoded = await encodePngToJpeg(Buffer.from(pngData));
          chosen = {
            name: `${baseName}-p${pageNum}${encoded.ext}`,
            mimeType: encoded.mimeType,
            bytes: encoded.bytes,
            extractedText: pageText,
            pageNumber: pageNum,
            totalPages,
          };
        }
      }

      if (!chosen) {
        // Last-resort single-page PDF copy even if sparse text
        try {
          const singleDoc = await PDFDocument.create();
          const [copied] = await singleDoc.copyPages(srcDoc, [pageNum - 1]);
          singleDoc.addPage(copied);
          const singleBytes = Buffer.from(await singleDoc.save());
          chosen = {
            name: `${baseName}-p${pageNum}.pdf`,
            mimeType: 'application/pdf',
            bytes: singleBytes,
            extractedText: pageText,
            pageNumber: pageNum,
            totalPages,
          };
        } catch {
          // Skip unreadable page
        }
      }

      if (chosen) artifacts.push(chosen);
    }

    if (artifacts.length === 0) return null;
    return {
      pages: artifacts,
      totalPages,
      truncated: totalPages > maxPages,
    };
  } finally {
    await parser.destroy().catch(() => undefined);
  }
}
