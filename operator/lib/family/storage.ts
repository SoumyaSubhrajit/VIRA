import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { get, put } from '@vercel/blob';
import {
  familyDocsDirectory,
  getFamilyDocumentBlob,
  saveFamilyDocumentBlob,
  saveFamilyDocumentRecord,
} from './db';
import type { FamilyDocument } from './types';

const ALLOWED_EXTENSIONS: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

const MAX_TURSO_BLOB_BYTES = 3.5 * 1024 * 1024;

export function isSupportedFamilyDocMime(mime: string, filename: string): string | null {
  const lower = filename.toLowerCase();
  if (ALLOWED_EXTENSIONS[mime]) return mime;
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return null;
}

export async function storeFamilyFile(input: {
  file: File;
  bytes: Buffer;
  policyId?: string | null;
  extractedText?: string;
}): Promise<FamilyDocument> {
  const safeMime = isSupportedFamilyDocMime(input.file.type, input.file.name);
  if (!safeMime) {
    throw new Error('Upload a PDF, JPG, PNG, or WebP document.');
  }
  const ext = ALLOWED_EXTENSIONS[safeMime];
  const docId = crypto.randomUUID();
  const filename = `${Date.now()}-${docId}${ext}`;

  let storageKind: 'local' | 'blob' | 'turso_db' = 'local';
  let storagePath = '';

  if (process.env.BLOB_READ_WRITE_TOKEN) {
    const blob = await put(`family-vault/${filename}`, input.bytes, {
      access: 'private',
      addRandomSuffix: false,
      contentType: safeMime,
      token: process.env.BLOB_READ_WRITE_TOKEN,
    });
    storageKind = 'blob';
    storagePath = blob.pathname;
  } else if ((process.env.TURSO_DATABASE_URL || process.env.VERCEL) && input.bytes.byteLength <= MAX_TURSO_BLOB_BYTES) {
    await saveFamilyDocumentBlob(docId, input.bytes);
    storageKind = 'turso_db';
    storagePath = `turso://${docId}`;
  } else if (!process.env.VERCEL) {
    const fullPath = path.join(familyDocsDirectory(), filename);
    await fs.writeFile(fullPath, input.bytes);
    storageKind = 'local';
    storagePath = fullPath;
  } else {
    throw new Error('File exceeds 3.5 MB cloud DB limit without BLOB_READ_WRITE_TOKEN. Compress photo/PDF or configure Vercel Blob.');
  }

  return saveFamilyDocumentRecord({
    id: docId,
    policyId: input.policyId ?? null,
    originalName: input.file.name,
    mimeType: safeMime,
    sizeBytes: input.bytes.byteLength,
    storageKind,
    storagePath,
    extractedText: input.extractedText ?? '',
  });
}

export async function readFamilyFileStream(doc: FamilyDocument): Promise<{
  bytes?: Buffer;
  stream?: ReadableStream<Uint8Array>;
  contentType: string;
}> {
  if (doc.storageKind === 'blob') {
    const token = process.env.BLOB_READ_WRITE_TOKEN;
    if (!token) throw new Error('BLOB_READ_WRITE_TOKEN is not configured.');
    const result = await get(doc.storagePath, { access: 'private', token });
    if (!result || result.statusCode !== 200 || !result.stream) {
      throw new Error('Document blob not found.');
    }
    return {
      stream: result.stream,
      contentType: result.blob.contentType || doc.mimeType,
    };
  }

  if (doc.storageKind === 'turso_db') {
    const bytes = await getFamilyDocumentBlob(doc.id);
    if (!bytes) {
      throw new Error('Cloud document payload not found in Turso DB.');
    }
    return {
      bytes,
      contentType: doc.mimeType,
    };
  }

  const bytes = await fs.readFile(doc.storagePath);
  return {
    bytes,
    contentType: doc.mimeType,
  };
}
