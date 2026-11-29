import { NextRequest, NextResponse } from 'next/server';
import { getFamilyDocumentById } from '@/lib/family/db';
import { readFamilyFileStream } from '@/lib/family/storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const doc = await getFamilyDocumentById(id);
    if (!doc) {
      return NextResponse.json({ error: 'Document not found.' }, { status: 404 });
    }

    const data = await readFamilyFileStream(doc);
    const safeName = doc.originalName.replace(/["\r\n]/g, '_');

    if (data.stream) {
      return new NextResponse(data.stream, {
        status: 200,
        headers: {
          'Content-Type': data.contentType,
          'Content-Disposition': `inline; filename="${safeName}"`,
          'Cache-Control': 'private, no-store',
        },
      });
    }

    return new NextResponse(new Uint8Array(data.bytes ?? []), {
      status: 200,
      headers: {
        'Content-Type': data.contentType,
        'Content-Disposition': `inline; filename="${safeName}"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    console.error('[api/family/doc GET]', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to load document.' },
      { status: 500 },
    );
  }
}
