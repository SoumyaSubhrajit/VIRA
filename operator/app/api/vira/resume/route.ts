import { NextRequest, NextResponse } from 'next/server';
import { PDFParse } from 'pdf-parse';
import { updateViraProfile } from '@/lib/vira/memory';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const form = await request.formData();
    const file = form.get('resume');
    if (!(file instanceof File) || file.size <= 0) {
      return NextResponse.json({ error: 'Upload a PDF or TXT/Markdown resume file.' }, { status: 400 });
    }
    if (file.size > 10 * 1024 * 1024) {
      return NextResponse.json({ error: 'Resume must be 10 MB or smaller.' }, { status: 400 });
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const lower = file.name.toLowerCase();
    let resumeText = '';

    if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
      const parser = new PDFParse({ data: bytes });
      try {
        resumeText = (await parser.getText()).text.trim();
      } finally {
        await parser.destroy();
      }
    } else {
      resumeText = bytes.toString('utf-8').trim();
    }

    if (!resumeText) {
      return NextResponse.json(
        { error: 'Could not extract selectable text from that resume. Paste it directly if scanned.' },
        { status: 400 },
      );
    }

    const profile = await updateViraProfile({ resumeText: resumeText.slice(0, 20_000) });
    return NextResponse.json({ ok: true, profile });
  } catch (error) {
    console.error('[api/vira/resume POST]', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Resume upload failed.' },
      { status: 500 },
    );
  }
}
