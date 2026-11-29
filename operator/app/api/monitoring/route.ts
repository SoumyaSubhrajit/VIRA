import { NextRequest, NextResponse } from 'next/server';
import {
  dismissMonitoringAlert,
  getMonitoringSnapshot,
  runMonitoringTick,
} from '@/lib/monitoring/monitor';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const snapshot = await getMonitoringSnapshot();
    return NextResponse.json(snapshot);
  } catch (err) {
    console.error('[api/monitoring] GET error:', err);
    return NextResponse.json({ error: 'Failed to load monitoring state.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      alertId?: string;
    };

    if (body.action === 'dismiss' && body.alertId) {
      await dismissMonitoringAlert(body.alertId);
      const snapshot = await getMonitoringSnapshot();
      return NextResponse.json({ ok: true, snapshot });
    }

    if (body.action === 'check_now') {
      const tickResult = await runMonitoringTick();
      const snapshot = await getMonitoringSnapshot();
      return NextResponse.json({ ok: true, tickResult, snapshot });
    }

    return NextResponse.json({ error: 'Invalid action.' }, { status: 400 });
  } catch (err) {
    console.error('[api/monitoring] POST error:', err);
    return NextResponse.json({ error: 'Monitoring action failed.' }, { status: 500 });
  }
}
