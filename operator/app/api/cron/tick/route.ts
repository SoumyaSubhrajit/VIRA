import crypto from 'crypto';
import { after, NextRequest, NextResponse } from 'next/server';
import { dispatchFamilyReminders } from '@/lib/family/reminders';
import { dispatchFinanceEmail } from '@/lib/finance/email';
import { dispatchGymReminders } from '@/lib/gym/reminders';
import { runBackgroundIntelSweep, runMonitoringTick } from '@/lib/monitoring/monitor';
import { drainNotionOutbox } from '@/lib/notion/sync';
import { dispatchDueReminders } from '@/lib/scheduler/reminders';
import { dispatchScheduledWhatsAppBriefings } from '@/lib/whatsapp/notify';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

function authorized(request: NextRequest): boolean {
  const secrets = [process.env.SCHEDULER_SECRET?.trim(), process.env.CRON_SECRET?.trim()].filter(
    (s): s is string => Boolean(s),
  );
  if (secrets.length === 0) return process.env.NODE_ENV !== 'production';

  const authHeader = request.headers.get('authorization')?.trim() ?? '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (secrets.some((secret) => safeEqual(token, secret))) return true;
  }

  return request.headers.get('x-vercel-cron') === '1';
}

async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const start = Date.now();
  const value = await fn();
  return { value, ms: Date.now() - start };
}

async function handleTick(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });

  const startedAt = Date.now();
  const names = ['scheduler', 'gym', 'finance', 'family', 'whatsapp', 'notion', 'monitoring'] as const;
  const settled = await Promise.allSettled([
    timed(() => dispatchDueReminders()),
    timed(() => dispatchGymReminders()),
    timed(() => dispatchFinanceEmail()),
    timed(() => dispatchFamilyReminders()),
    timed(() => dispatchScheduledWhatsAppBriefings()),
    timed(() => drainNotionOutbox()),
    timed(() => runMonitoringTick(new Date(), { includeBackgroundIntel: false })),
  ]);

  after(async () => {
    await runBackgroundIntelSweep().catch(() => null);
  });

  const results = Object.fromEntries(settled.map((result, index) => [
    names[index],
    result.status === 'fulfilled'
      ? { ok: true, ms: result.value.ms, result: result.value.value }
      : { ok: false, error: result.reason instanceof Error ? result.reason.message : String(result.reason) },
  ]));
  const failed = settled.filter((result) => result.status === 'rejected').length;
  return NextResponse.json(
    { ok: failed === 0, failed, durationMs: Date.now() - startedAt, results },
    { status: failed === settled.length ? 500 : 200 },
  );
}

export async function GET(request: NextRequest) {
  return handleTick(request);
}

export async function POST(request: NextRequest) {
  return handleTick(request);
}
