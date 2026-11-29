import { getFamilyVaultSnapshot } from '@/lib/family/db';
import { getGymOsSnapshot } from '@/lib/gym/db';
import { getWarRoomSnapshot, istTodayKey } from '@/lib/planner/db';
import { getSchedulerDb } from '@/lib/scheduler/db';

export type WhatsAppSlot = 'morning' | 'sprint' | 'night' | 'manual';
export type WhatsAppProvider = 'twilio' | 'meta' | 'webhook' | 'none';

export interface WhatsAppDeliveryResult {
  sent: boolean;
  provider: WhatsAppProvider;
  status?: string;
  error?: string;
}

function istTimeHHMM(now = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);
}

let tableReady: Promise<void> | null = null;

async function ensureDeliveryTable(): Promise<void> {
  if (tableReady) return tableReady;
  tableReady = (async () => {
    const db = await getSchedulerDb();
    await db.exec(`
      CREATE TABLE IF NOT EXISTS whatsapp_deliveries (
        dedupe_key TEXT PRIMARY KEY,
        slot TEXT NOT NULL,
        day TEXT NOT NULL,
        provider TEXT NOT NULL,
        status TEXT NOT NULL,
        error TEXT,
        sent_at TEXT NOT NULL
      );
    `);
  })();
  return tableReady;
}

export function detectWhatsAppProvider(): {
  provider: WhatsAppProvider;
  configured: boolean;
  targetMasked: string;
} {
  const to = (process.env.WHATSAPP_TO || '').trim();
  const masked = to.length >= 6 ? `${to.slice(0, 4)}****${to.slice(-3)}` : to ? 'Configured' : '';

  if (
    process.env.TWILIO_ACCOUNT_SID &&
    process.env.TWILIO_AUTH_TOKEN &&
    process.env.TWILIO_WHATSAPP_FROM &&
    to
  ) {
    return { provider: 'twilio', configured: true, targetMasked: masked };
  }
  if (process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID && to) {
    return { provider: 'meta', configured: true, targetMasked: masked };
  }
  if (process.env.WHATSAPP_WEBHOOK_URL) {
    return { provider: 'webhook', configured: true, targetMasked: masked || 'Webhook' };
  }
  return { provider: 'none', configured: false, targetMasked: '' };
}

export async function composeDailyWhatsAppDigest(
  slot: WhatsAppSlot = 'manual',
  now = new Date(),
): Promise<string> {
  const today = istTodayKey(now);
  const [warRoom, family, gym] = await Promise.all([
    getWarRoomSnapshot(today),
    getFamilyVaultSnapshot().catch(() => null),
    getGymOsSnapshot(today).catch(() => null),
  ]);

  const todayWorkout = gym?.week.find((w) => w.date === today)?.template.name ?? 'Scheduled Split';
  const pendingTasks = warRoom.tasks.filter((t) => t.status === 'planned');
  const familyAlerts = (family?.upcomingEvents ?? []).filter((ev) => ev.daysUntil >= 0 && ev.daysUntil <= 30);

  const heading =
    slot === 'morning'
      ? `☀️ *VIRA MORNING PLAN · ${today}*`
      : slot === 'sprint'
        ? `🔥 *VIRA 2.5h SPRINT STARTING · ${today}*`
        : slot === 'night'
          ? `🌙 *VIRA NIGHT CLOSEOUT · ${today}*`
          : `✦ *VIRA PLAN & TARGETS · ${today}*`;

  const lines: string[] = [
    heading,
    '',
    `*Today's 2.5h Sprint Targets (${warRoom.day.loggedMinutes}/150m):*`,
    `${warRoom.day.block1Done ? '✅' : '⬜'} 60m SysDesign: ${warRoom.day.block1Title}`,
    `${warRoom.day.block2Done ? '✅' : '⬜'} 60m Code/Build: ${warRoom.day.block2Title}`,
    `${warRoom.day.block3Done ? '✅' : '⬜'} 30m Switch/YC: ${warRoom.day.block3Title}`,
    '',
    `*Scoreboard:* ${warRoom.metrics.doomscrollFreeStreak}d doomscroll-free · SysDesign ${warRoom.metrics.systemDesignReadyCount}/${warRoom.metrics.systemDesignTotalCount} · Jobs Active: ${warRoom.metrics.activeJobApplicationsCount}`,
    `*Gym OS Today:* ${todayWorkout}`,
  ];

  if (pendingTasks.length > 0) {
    lines.push('', '*Upcoming Scheduled Tasks:*');
    for (const t of pendingTasks.slice(0, 5)) {
      lines.push(`• ${t.startTime} — ${t.title}`);
    }
  }

  if (familyAlerts.length > 0) {
    lines.push('', '*Family Vault Upcoming (≤30d):*');
    for (const ev of familyAlerts.slice(0, 3)) {
      lines.push(
        `• ${ev.holder}: ${ev.title} (${ev.kind === 'maturity' ? 'Matures' : 'Due'} in ${ev.daysUntil}d · ${ev.dueDate})`,
      );
    }
  }

  if (slot === 'sprint') {
    lines.push('', '📵 Phone away. Zero decisions — hit Start Sprint in War Room!');
  } else if (slot === 'night') {
    lines.push('', '📝 Log Shipped vs Doomscrolled + lock tomorrow’s Block 2 before 12:30 AM.');
  }

  return lines.join('\n');
}

export async function sendWhatsAppMessage(text: string): Promise<WhatsAppDeliveryResult> {
  const { provider } = detectWhatsAppProvider();
  const toRaw = (process.env.WHATSAPP_TO || '').trim();

  if (provider === 'twilio') {
    const sid = process.env.TWILIO_ACCOUNT_SID!;
    const auth = process.env.TWILIO_AUTH_TOKEN!;
    const fromRaw = process.env.TWILIO_WHATSAPP_FROM!;
    const from = fromRaw.startsWith('whatsapp:') ? fromRaw : `whatsapp:${fromRaw}`;
    const to = toRaw.startsWith('whatsapp:') ? toRaw : `whatsapp:${toRaw}`;

    const form = new URLSearchParams({ From: from, To: to, Body: text });
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${sid}:${auth}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const err = await res.text().catch(() => '');
      return { sent: false, provider: 'twilio', error: `Twilio error (${res.status}): ${err.slice(0, 180)}` };
    }
    return { sent: true, provider: 'twilio', status: 'sent' };
  }

  if (provider === 'meta') {
    const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID!;
    const token = process.env.WHATSAPP_TOKEN!;
    const recipient = toRaw.replace(/[^0-9]/g, '');
    const res = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: recipient,
        type: 'text',
        text: { body: text },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const err = await res.text().catch(() => '');
      return { sent: false, provider: 'meta', error: `Meta WhatsApp error (${res.status}): ${err.slice(0, 180)}` };
    }
    return { sent: true, provider: 'meta', status: 'sent' };
  }

  if (provider === 'webhook') {
    const res = await fetch(process.env.WHATSAPP_WEBHOOK_URL!, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: toRaw, text }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const err = await res.text().catch(() => '');
      return { sent: false, provider: 'webhook', error: `Webhook error (${res.status}): ${err.slice(0, 180)}` };
    }
    return { sent: true, provider: 'webhook', status: 'sent' };
  }

  return {
    sent: false,
    provider: 'none',
    error: 'No WhatsApp sender configured. Add Twilio WhatsApp, Meta Cloud API, or WHATSAPP_WEBHOOK_URL to .env.local.',
  };
}

const SCHEDULED_SLOTS: Array<{ slot: Exclude<WhatsAppSlot, 'manual'>; atHHMM: string }> = [
  { slot: 'morning', atHHMM: '07:15' },
  { slot: 'sprint', atHHMM: '21:40' },
  { slot: 'night', atHHMM: '23:55' },
];

export async function dispatchScheduledWhatsAppBriefings(now = new Date()): Promise<{
  status: string;
  slot?: string;
  provider?: WhatsAppProvider;
  error?: string;
}> {
  const info = detectWhatsAppProvider();
  if (!info.configured) return { status: 'unconfigured' };

  await ensureDeliveryTable();
  const today = istTodayKey(now);
  const hhmm = istTimeHHMM(now);
  const db = await getSchedulerDb();

  // Match within a 20-minute window after each scheduled slot
  const dueSlot = SCHEDULED_SLOTS.find((s) => hhmm >= s.atHHMM && hhmm <= addMinutesHHMM(s.atHHMM, 20));
  if (!dueSlot) return { status: 'not-due' };

  const dedupeKey = `${today}:${dueSlot.slot}`;
  const claim = await db
    .prepare(
      "INSERT OR IGNORE INTO whatsapp_deliveries(dedupe_key, slot, day, provider, status, sent_at) VALUES (?, ?, ?, ?, 'sending', ?)",
    )
    .run(dedupeKey, dueSlot.slot, today, info.provider, now.toISOString());

  if (!claim.changes) return { status: 'already-sent', slot: dueSlot.slot };

  const text = await composeDailyWhatsAppDigest(dueSlot.slot, now);
  const res = await sendWhatsAppMessage(text);
  await db
    .prepare('UPDATE whatsapp_deliveries SET status = ?, error = ? WHERE dedupe_key = ?')
    .run(res.sent ? 'sent' : 'failed', res.error ?? null, dedupeKey);

  return {
    status: res.sent ? 'sent' : 'failed',
    slot: dueSlot.slot,
    provider: res.provider,
    error: res.error,
  };
}

function addMinutesHHMM(hhmm: string, delta: number): string {
  const [h, m] = hhmm.split(':').map(Number);
  const total = h * 60 + m + delta;
  const nh = Math.floor(total / 60) % 24;
  const nm = total % 60;
  return `${String(nh).padStart(2, '0')}:${String(nm).padStart(2, '0')}`;
}
