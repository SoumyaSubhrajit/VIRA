import { NextRequest, NextResponse } from 'next/server';
import { dispatchFamilyReminders } from '@/lib/family/reminders';
import { dispatchFinanceEmail } from '@/lib/finance/email';
import { dispatchGymReminders } from '@/lib/gym/reminders';
import { replyToInactivityCheckIn } from '@/lib/monitoring/inactivity';
import {
  dismissAllMonitoringAlerts,
  dismissMonitoringAlert,
  getMonitoringSnapshot,
  runInactivityWatchdog,
  runMonitoringTick,
} from '@/lib/monitoring/monitor';
import { dispatchDueReminders } from '@/lib/scheduler/reminders';
import { getViraMoodReport, setViraMoodOverride } from '@/lib/vira/mood';
import type { ViraMoodState } from '@/lib/vira/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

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
      state?: string;
      replyText?: string;
      sendEmail?: boolean;
    };

    if (body.action === 'dismiss' && body.alertId) {
      await dismissMonitoringAlert(body.alertId);
      const snapshot = await getMonitoringSnapshot();
      return NextResponse.json({ ok: true, snapshot });
    }

    if (body.action === 'dismiss_all') {
      const dismissedCount = await dismissAllMonitoringAlerts();
      const snapshot = await getMonitoringSnapshot();
      return NextResponse.json({ ok: true, dismissedCount, snapshot });
    }

    if (body.action === 'check_now') {
      const tickResult = await runMonitoringTick();
      const snapshot = await getMonitoringSnapshot();
      return NextResponse.json({ ok: true, tickResult, snapshot });
    }

    if (body.action === 'run_tick_now') {
      const [scheduler, gym, finance, family, monitoring] = await Promise.allSettled([
        dispatchDueReminders(),
        dispatchGymReminders(),
        dispatchFinanceEmail(),
        dispatchFamilyReminders(),
        runMonitoringTick(new Date(), { includeBackgroundIntel: false }),
      ]);
      const snapshot = await getMonitoringSnapshot();
      return NextResponse.json({
        ok: true,
        results: {
          scheduler: scheduler.status === 'fulfilled' ? scheduler.value : { error: String(scheduler.reason) },
          gym: gym.status === 'fulfilled' ? gym.value : { error: String(gym.reason) },
          finance: finance.status === 'fulfilled' ? finance.value : { error: String(finance.reason) },
          family: family.status === 'fulfilled' ? family.value : { error: String(family.reason) },
          monitoring: monitoring.status === 'fulfilled' ? monitoring.value : { error: String(monitoring.reason) },
        },
        snapshot,
      });
    }

    if (body.action === 'set_mood' && body.state) {
      await setViraMoodOverride(body.state as ViraMoodState | 'auto');
      const [snapshot, mood] = await Promise.all([
        getMonitoringSnapshot(),
        getViraMoodReport({ generateRewards: true }),
      ]);
      return NextResponse.json({
        ok: true,
        snapshot: { ...snapshot, mood },
        mood,
      });
    }

    if (body.action === 'reply_checkin' && body.replyText?.trim()) {
      const result = await replyToInactivityCheckIn(body.replyText);
      const snapshot = await getMonitoringSnapshot();
      return NextResponse.json({ ok: true, ...result, snapshot });
    }

    if (body.action === 'check_inactivity_now') {
      const watchdog = await runInactivityWatchdog(new Date(), {
        force: true,
        sendEmail: body.sendEmail === true,
      });
      const snapshot = await getMonitoringSnapshot();
      return NextResponse.json({ ok: true, watchdog, snapshot });
    }

    return NextResponse.json({ error: 'Invalid action.' }, { status: 400 });
  } catch (err) {
    console.error('[api/monitoring] POST error:', err);
    return NextResponse.json({ error: 'Monitoring action failed.' }, { status: 500 });
  }
}
