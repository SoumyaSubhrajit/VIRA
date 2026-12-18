import { NextRequest, NextResponse } from 'next/server';
import type { JobTrack } from '@/lib/career/jobRadar';
import { TRACK_TEMPLATES, VERIFIED_RESUME } from '@/lib/career/resumeCore';
import { generateTailoredResumePdf } from '@/lib/career/resumePdf';
import { getTailoredPacketById } from '@/lib/career/tailor';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function safeFilenamePart(value: string): string {
  return value
    .replace(/[^a-z0-9]+/gi, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32) || 'Target';
}

export async function GET(request: NextRequest) {
  try {
    const packetId = request.nextUrl.searchParams.get('packetId')?.trim();
    const trackParam = request.nextUrl.searchParams.get('track')?.trim() as JobTrack | undefined;

    if (packetId) {
      const packet = await getTailoredPacketById(packetId);
      if (!packet) {
        return NextResponse.json({ error: 'Tailored resume packet not found.' }, { status: 404 });
      }

      const pdfBytes = await generateTailoredResumePdf({
        company: packet.company,
        role: packet.role,
        track: packet.track,
        headline: packet.tailoredHeadline,
        summary: packet.tailoredSummary,
        skillCategories: packet.tailoredSkills,
        leadBullets: packet.leadBullets,
        assocBullets: packet.assocBullets,
      });

      const fileName = `Soumya_Bag_${safeFilenamePart(packet.company)}_${safeFilenamePart(packet.role)}.pdf`;
      return new NextResponse(Buffer.from(pdfBytes), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${fileName}"`,
          'Cache-Control': 'no-store',
        },
      });
    }

    const track: JobTrack =
      trackParam && trackParam in TRACK_TEMPLATES ? trackParam : 'dotnet_fullstack';
    const tmpl = TRACK_TEMPLATES[track];

    const pdfBytes = await generateTailoredResumePdf({
      company: 'General',
      role: track,
      track,
      headline: tmpl.headline,
      summary: tmpl.summary,
      skillCategories: tmpl.skillCategories,
      leadBullets: VERIFIED_RESUME.experiences[0].bullets,
      assocBullets: VERIFIED_RESUME.experiences[1].bullets,
    });

    const fileName = `Soumya_Bag_${safeFilenamePart(track)}.pdf`;
    return new NextResponse(Buffer.from(pdfBytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${fileName}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    console.error('[api/career/resume-pdf GET]', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to generate resume PDF' },
      { status: 500 },
    );
  }
}
