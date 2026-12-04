import { NextRequest, NextResponse } from 'next/server';
import { isAuthenticationConfigured, SESSION_COOKIE, verifySessionToken } from '@/lib/auth/session';
import { bearerMatches } from '@/lib/security/safeEqual';
import {
  composeDailyWhatsAppDigest,
  detectWhatsAppProvider,
  dispatchScheduledWhatsAppBriefings,
  sendWhatsAppMessage,
  type WhatsAppSlot,
} from '@/lib/whatsapp/notify';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function isAuthorized(request: NextRequest): Promise<boolean> {
  if (request.headers.get('x-vercel-cron') === '1') return true;
  const secret = process.env.SCHEDULER_SECRET || process.env.CRON_SECRET;
  if (secret && bearerMatches(request.headers.get('authorization'), secret)) return true;
  if (isAuthenticationConfigured()) {
    const cookieVal = request.cookies.get(SESSION_COOKIE)?.value;
    if (await verifySessionToken(cookieVal)) return true;
  }
  return !isAuthenticationConfigured() && process.env.NODE_ENV !== 'production';
}

export async function GET(request: NextRequest) {
  if (!(await isAuthorized(request))) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }
  try {
    const status = detectWhatsAppProvider();
    const preview = await composeDailyWhatsAppDigest('manual');
    return NextResponse.json({ ...status, preview });
  } catch (error) {
    console.error('[api/whatsapp/dispatch GET]', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to build WhatsApp preview.' },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  if (!(await isAuthorized(request))) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }
  try {
    const body = (await request.json().catch(() => ({}))) as {
      mode?: 'scheduled' | 'manual';
      slot?: WhatsAppSlot;
    };

    if (body.mode === 'manual') {
      const slot = body.slot ?? 'manual';
      const text = await composeDailyWhatsAppDigest(slot);
      const result = await sendWhatsAppMessage(text);
      return NextResponse.json({ ...result, preview: text }, { status: result.sent ? 200 : 400 });
    }

    const scheduledResult = await dispatchScheduledWhatsAppBriefings();
    return NextResponse.json(scheduledResult);
  } catch (error) {
    console.error('[api/whatsapp/dispatch POST]', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'WhatsApp dispatch failed.' },
      { status: 500 },
    );
  }
}
