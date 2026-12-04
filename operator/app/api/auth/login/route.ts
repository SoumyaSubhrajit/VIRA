import { NextRequest, NextResponse } from 'next/server';
import { getSchedulerDb } from '@/lib/scheduler/db';
import {
  createSessionToken,
  isAuthenticationConfigured,
  passwordMatches,
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
} from '@/lib/auth/session';

export const runtime = 'nodejs';

const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;

let rateLimitTable: Promise<void> | null = null;
function ensureRateLimitTable(): Promise<void> {
  if (!rateLimitTable) {
    rateLimitTable = (async () => {
      const db = await getSchedulerDb();
      await db.exec(`
        CREATE TABLE IF NOT EXISTS login_attempts (
          ip TEXT PRIMARY KEY,
          count INTEGER NOT NULL,
          reset_at INTEGER NOT NULL
        )
      `);
    })();
  }
  return rateLimitTable;
}

function clientIp(request: NextRequest): string {
  const realIp = request.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  const vercelForwarded = request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim();
  if (vercelForwarded) return vercelForwarded;
  return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
}

type FailureRow = { count: number; resetAt: number };

async function getFailure(ip: string): Promise<FailureRow | undefined> {
  return (await getSchedulerDb())
    .prepare('SELECT count, reset_at AS resetAt FROM login_attempts WHERE ip = ?')
    .get<FailureRow>(ip);
}

export async function POST(request: NextRequest) {
  if (!isAuthenticationConfigured()) {
    return NextResponse.json({ error: 'Login has not been configured on this deployment.' }, { status: 503 });
  }

  const ip = clientIp(request);
  await ensureRateLimitTable();
  const db = await getSchedulerDb();
  const now = Date.now();
  const record = await getFailure(ip);

  if (record && now < record.resetAt && record.count >= MAX_ATTEMPTS) {
    const retryMins = Math.ceil((record.resetAt - now) / 60_000);
    return NextResponse.json(
      { error: `Too many failed login attempts. Try again in ${retryMins} minute(s).` },
      { status: 429 },
    );
  }

  const body = (await request.json().catch(() => ({}))) as { password?: unknown };
  if (!passwordMatches(String(body.password ?? ''))) {
    const nextCount = record && now < record.resetAt ? record.count + 1 : 1;
    const resetAt = record && now < record.resetAt ? record.resetAt : now + WINDOW_MS;
    await db.prepare(`
      INSERT INTO login_attempts (ip, count, reset_at) VALUES (?, ?, ?)
      ON CONFLICT(ip) DO UPDATE SET count = excluded.count, reset_at = excluded.reset_at
    `).run(ip, nextCount, resetAt);
    await db.prepare('DELETE FROM login_attempts WHERE reset_at < ?').run(now - WINDOW_MS);
    return NextResponse.json({ error: 'Incorrect password.' }, { status: 401 });
  }

  await db.prepare('DELETE FROM login_attempts WHERE ip = ?').run(ip);
  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE, await createSessionToken(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
  return response;
}
