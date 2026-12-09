import { after, NextRequest, NextResponse } from 'next/server';
import { dispatchFamilyReminders } from '@/lib/family/reminders';
import { dispatchFinanceEmail } from '@/lib/finance/email';
import { dispatchGymReminders } from '@/lib/gym/reminders';
import { runBackgroundIntelSweep, runMonitoringTick } from '@/lib/monitoring/monitor';
import { drainNotionOutbox } from '@/lib/notion/sync';
import { ensurePlannerGoalsScheduled } from '@/lib/planner/db';
import { dispatchDueReminders } from '@/lib/scheduler/reminders';
import { dispatchScheduledWhatsAppBriefings } from '@/lib/whatsapp/notify';
import { bearerMatches } from '@/lib/security/safeEqual';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function authorized(request: NextRequest): boolean {
  const secrets = [process.env.SCHEDULER_SECRET?.trim(), process.env.CRON_SECRET?.trim()].filter(
    (s): s is string => Boolean(s),
  );
  if (secrets.length === 0) return process.env.NODE_ENV !== 'production';

  const authHeader = request.headers.get('authorization')?.trim() ?? '';
  if (secrets.some((secret) => bearerMatches(authHeader, secret))) return true;
  return request.headers.get('x-vercel-cron') === '1';
}

async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const start = Date.now();
  const value = await fn();
  return { value, ms: Date.now() - start };
}

async function executeFullTick(startedAt: number) {
  const names = ['planner_goals', 'scheduler', 'gym', 'finance', 'family', 'whatsapp', 'notion', 'monitoring'] as const;

  // Prep today's goal tasks before reminder dispatch so the same tick can see them.
  const plannerResult = await timed(() => ensurePlannerGoalsScheduled()).then(
    (value) => ({ status: 'fulfilled' as const, value }),
    (reason: unknown) => ({ status: 'rejected' as const, reason }),
  );

  const settled = await Promise.allSettled([
    timed(() => dispatchDueReminders()),
    timed(() => dispatchGymReminders()),
    timed(() => dispatchFinanceEmail()),
    timed(() => dispatchFamilyReminders()),
    timed(() => dispatchScheduledWhatsAppBriefings()),
    timed(() => drainNotionOutbox()),
    timed(() => runMonitoringTick(new Date(), { includeBackgroundIntel: false })),
  ]);

  const all = [plannerResult, ...settled];
  const results = Object.fromEntries(all.map((result, index) => [
    names[index],
    result.status === 'fulfilled'
      ? { ok: true, ms: result.value.ms, result: result.value.value }
      : { ok: false, error: result.reason instanceof Error ? result.reason.message : String(result.reason) },
  ]));
  const failed = all.filter((result) => result.status === 'rejected').length;
  return { ok: failed === 0, failed, durationMs: Date.now() - startedAt, results };
}

async function handleTick(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });

  const startedAt = Date.now();
  const asyncParam = request.nextUrl.searchParams.get('background');
  const asyncHeader = request.headers.get('x-cron-async');
  if (asyncParam === '1' || asyncHeader === '1') {
    after(async () => {
      await executeFullTick(startedAt).catch(() => null);
      await runBackgroundIntelSweep().catch(() => null);
    });
    return NextResponse.json({ ok: true, accepted: true, queuedAt: new Date(startedAt).toISOString() }, { status: 202 });
  }

  const summary = await executeFullTick(startedAt);
  after(async () => {
    await runBackgroundIntelSweep().catch(() => null);
  });

  const failed = summary.failed;
  const stageCount = Object.keys(summary.results).length;
  return NextResponse.json(
    summary,
    { status: failed === stageCount ? 500 : 200 },
  );
}

export async function GET(request: NextRequest) {
  return handleTick(request);
}

export async function POST(request: NextRequest) {
  return handleTick(request);
}
