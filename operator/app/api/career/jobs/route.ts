import { after, NextRequest, NextResponse } from 'next/server';
import { getCareerJobRadar, refreshCareerJobRadar } from '@/lib/career/jobRadar';
import {
  createJobApplication,
  listJobApplications,
  updateJobApplicationStatus,
} from '@/lib/planner/db';
import type { JobApplicationStatus } from '@/lib/planner/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const [cached, applications] = await Promise.all([
      getCareerJobRadar(false),
      listJobApplications(),
    ]);

    if (cached.jobs.length === 0) {
      const fresh = await refreshCareerJobRadar();
      return NextResponse.json({ ...fresh, applications, refreshingInBackground: false });
    }

    if (cached.stale) {
      after(async () => {
        await refreshCareerJobRadar().catch(() => null);
      });
      return NextResponse.json({ ...cached, applications, refreshingInBackground: true });
    }

    return NextResponse.json({ ...cached, applications, refreshingInBackground: false });
  } catch (error) {
    console.error('[api/career/jobs GET]', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to load job radar' },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const action = String(body.action ?? '');

    if (action === 'refresh') {
      const [fresh, applications] = await Promise.all([
        refreshCareerJobRadar(),
        listJobApplications(),
      ]);
      return NextResponse.json({ ...fresh, applications, refreshingInBackground: false });
    }

    if (action === 'log_apply') {
      const created = await createJobApplication({
        company: String(body.company ?? ''),
        role: String(body.role ?? ''),
        source: String(body.source ?? 'Career Radar'),
        stack: String(body.stack ?? '.NET / Playwright / Full-Stack'),
        compensation: String(body.compensation ?? '12+ LPA Target'),
        url: String(body.url ?? ''),
        status: (body.status as JobApplicationStatus) || 'applied',
        notes: String(body.notes ?? ''),
      });
      const applications = await listJobApplications();
      return NextResponse.json({ ok: true, created, applications });
    }

    if (action === 'update_status') {
      const id = String(body.id ?? '');
      const status = String(body.status ?? '') as JobApplicationStatus;
      const notes = typeof body.notes === 'string' ? body.notes : undefined;
      if (!id || !status) {
        return NextResponse.json({ error: 'id and status are required' }, { status: 400 });
      }
      await updateJobApplicationStatus(id, status, notes);
      const applications = await listJobApplications();
      return NextResponse.json({ ok: true, applications });
    }

    return NextResponse.json({ error: 'Unknown career jobs action.' }, { status: 400 });
  } catch (error) {
    console.error('[api/career/jobs POST]', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Career jobs action failed' },
      { status: 400 },
    );
  }
}
