import { NextRequest, NextResponse } from 'next/server';
import {
  getCareerDailyChecklistAndMilestones,
  listTailoredPackets,
  markLinkedInRequested,
  prepareBatchPacketsAndEmail,
  sendCareerPacketsEmail,
  tailorResumeForJob,
  updateTailoredPacketStatus,
  type PacketStatus,
} from '@/lib/career/tailor';
import type { JobTrack } from '@/lib/career/jobRadar';
import { listJobApplications } from '@/lib/planner/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function loadCareerTailorState() {
  const [packets, applications, summary] = await Promise.all([
    listTailoredPackets(100),
    listJobApplications(),
    getCareerDailyChecklistAndMilestones(),
  ]);
  return { packets, applications, summary };
}

export async function GET() {
  try {
    return NextResponse.json(await loadCareerTailorState());
  } catch (error) {
    console.error('[api/career/tailor GET]', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to load tailored packets' },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const action = String(body.action ?? 'tailor_one');

    if (action === 'tailor_one') {
      const company = typeof body.company === 'string' ? body.company : undefined;
      const role = typeof body.role === 'string' ? body.role : undefined;
      const url = typeof body.url === 'string' ? body.url : undefined;
      const jdText = typeof body.jdText === 'string' ? body.jdText : undefined;

      if (!url?.trim() && !jdText?.trim() && !role?.trim()) {
        return NextResponse.json(
          { error: 'Provide a job URL, job description text, or role title.' },
          { status: 400 },
        );
      }

      const packet = await tailorResumeForJob({
        jobId: typeof body.jobId === 'string' ? body.jobId : undefined,
        company,
        role,
        location: typeof body.location === 'string' ? body.location : undefined,
        source: typeof body.source === 'string' ? body.source : undefined,
        url,
        jdText,
        track: typeof body.track === 'string' ? (body.track as JobTrack) : undefined,
        postedAt: typeof body.postedAt === 'string' ? body.postedAt : undefined,
        postingTiming: typeof body.postingTiming === 'string' ? body.postingTiming : undefined,
        bestStrategy: typeof body.bestStrategy === 'string' ? body.bestStrategy : undefined,
        salaryHint: typeof body.salaryHint === 'string' ? body.salaryHint : undefined,
      });

      const state = await loadCareerTailorState();
      return NextResponse.json({ ok: true, packet, ...state });
    }

    if (action === 'batch_prepare_and_email') {
      const limit = Math.max(1, Math.min(30, Number(body.limit ?? 20) || 20));
      const sendEmail = body.sendEmail !== false;
      const result = await prepareBatchPacketsAndEmail({ limit, sendEmail });
      const state = await loadCareerTailorState();
      return NextResponse.json({
        ok: true,
        ...result,
        ...state,
      });
    }

    if (action === 'update_status') {
      const id = String(body.id ?? '');
      const status = String(body.status ?? '') as PacketStatus;
      const notes = typeof body.notes === 'string' ? body.notes : undefined;
      if (!id || !status) {
        return NextResponse.json({ error: 'id and status are required' }, { status: 400 });
      }
      const updated = await updateTailoredPacketStatus(id, status, notes);
      const state = await loadCareerTailorState();
      return NextResponse.json({ ok: true, updated, ...state });
    }

    if (action === 'mark_linkedin_sent') {
      const id = String(body.id ?? '');
      const sent = body.sent !== false;
      if (!id) {
        return NextResponse.json({ error: 'id is required' }, { status: 400 });
      }
      const updated = await markLinkedInRequested(id, sent);
      const state = await loadCareerTailorState();
      return NextResponse.json({ ok: true, updated, ...state });
    }

    if (action === 'email_history') {
      const packets = await listTailoredPackets(30);
      if (packets.length === 0) {
        return NextResponse.json(
          { error: 'No tailored packets in history yet. Prepare a batch or tailor a role first.' },
          { status: 400 },
        );
      }
      const emailResult = await sendCareerPacketsEmail(
        packets.slice(0, 25),
        'VERA Career Tracker: Current Job & Tailored Resume History',
      );
      return NextResponse.json({ ok: emailResult.sent, emailResult });
    }

    return NextResponse.json({ error: 'Unknown career tailor action.' }, { status: 400 });
  } catch (error) {
    console.error('[api/career/tailor POST]', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Career tailor failed' },
      { status: 500 },
    );
  }
}
