import { Resend } from 'resend';
import { sendWithConnectedGmail } from '@/lib/google/gmail';
import { getGymReminderSettings } from '@/lib/gym/reminderStore';
import { getSchedulerSettings } from '@/lib/scheduler/db';

export type ViraMailProvider = 'gmail' | 'resend';

export interface ViraMailDispatchInput {
  to?: string;
  subject: string;
  html: string;
  text: string;
}

export interface ViraMailDispatchResult {
  sent: boolean;
  provider?: ViraMailProvider;
  recipient: string;
  error?: string;
}

const DEFAULT_PUBLIC_APP_URL = 'https://vira-two-tau.vercel.app';
const DEFAULT_RECIPIENT_EMAIL = 'soumyasubhrajit@gmail.com';
const MAIL_TIMEOUT_MS = 12_000;
const RESEND_MIN_GAP_MS = 600;

let resendQueue: Promise<unknown> = Promise.resolve();
let lastResendAt = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function scheduleResend<T>(fn: () => Promise<T>): Promise<T> {
  const run = resendQueue.catch(() => undefined).then(async () => {
    const waitMs = Math.max(0, lastResendAt + RESEND_MIN_GAP_MS - Date.now());
    if (waitMs > 0) await sleep(waitMs);
    try {
      return await fn();
    } finally {
      lastResendAt = Date.now();
    }
  });
  resendQueue = run.catch(() => undefined);
  return run;
}

function isTransientResendError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('too many requests') ||
    lower.includes('rate') ||
    lower.includes('429') ||
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    lower.includes('502') ||
    lower.includes('503') ||
    lower.includes('504') ||
    lower.includes('fetch failed') ||
    lower.includes('econnreset')
  );
}

/**
 * Resolves the canonical public URL for VIRA deep links inside emails.
 */
export function resolveViraBaseUrl(): string {
  const raw =
    process.env.VERA_PUBLIC_URL ||
    process.env.VERA_BASE_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : null) ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null) ||
    DEFAULT_PUBLIC_APP_URL;

  const withProtocol =
    raw.startsWith('http://') || raw.startsWith('https://') ? raw : `https://${raw}`;
  return withProtocol.replace(/\/$/, '');
}

/**
 * Builds an absolute deep link into a VIRA surface (e.g. `/finance`, `/planner`).
 */
export function viraAppUrl(path = '/planner'): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return `${resolveViraBaseUrl()}${cleanPath}`;
}

/**
 * Normalizes any configured Resend sender address so Gmail always displays `VIRA`
 * rather than legacy module names such as `VIRA Gym`.
 */
export function resolveViraFromAddress(): string {
  const configured =
    process.env.VIRA_FROM_EMAIL?.trim() ||
    process.env.REMINDER_FROM_EMAIL?.trim() ||
    'onboarding@resend.dev';

  const angleMatch = configured.match(/<([^>]+)>/);
  const emailOnly = (angleMatch ? angleMatch[1] : configured).trim() || 'onboarding@resend.dev';
  return `VIRA <${emailOnly}>`;
}

/**
 * Resolves the active recipient email from scheduler settings, gym settings, or fallback.
 */
export async function resolveViraRecipient(explicitTo?: string | null): Promise<string> {
  if (explicitTo && explicitTo.trim()) {
    return explicitTo.trim();
  }
  const settings = await getSchedulerSettings().catch(() => null);
  const schedulerEmail = settings?.reminderEmail?.trim();
  if (schedulerEmail) return schedulerEmail;

  const gymSettings = await getGymReminderSettings().catch(() => null);
  const gymEmail = gymSettings?.recipientEmail?.trim();
  if (gymEmail) return gymEmail;

  return process.env.VIRA_USER_EMAIL?.trim() || DEFAULT_RECIPIENT_EMAIL;
}

/**
 * Sends a VIRA email through connected Gmail first, falling back to Resend.
 */
export async function sendViraMail(
  input: ViraMailDispatchInput,
): Promise<ViraMailDispatchResult> {
  const recipient = await resolveViraRecipient(input.to);
  if (!recipient) {
    return {
      sent: false,
      recipient: '',
      error: 'No recipient email is configured.',
    };
  }

  const gmail = await withTimeout(
    sendWithConnectedGmail({
      to: recipient,
      subject: input.subject,
      html: input.html,
      text: input.text,
    }),
    MAIL_TIMEOUT_MS,
    'Gmail send',
  ).catch((err) => ({
    attempted: true,
    sent: false,
    error: err instanceof Error ? err.message : 'Gmail delivery failed.',
  }));
  if (gmail.sent) {
    return { sent: true, provider: 'gmail', recipient };
  }

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    return {
      sent: false,
      recipient,
      error: gmail.error ?? 'Connected Gmail is unavailable and RESEND_API_KEY is not configured.',
    };
  }

  const resend = new Resend(apiKey);
  const from = resolveViraFromAddress();

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const res = await scheduleResend(() =>
        withTimeout(
          resend.emails.send({
            from,
            to: [recipient],
            subject: input.subject,
            html: input.html,
            text: input.text,
          }),
          MAIL_TIMEOUT_MS,
          'Resend send',
        ),
      );
      if (!res.error) {
        return { sent: true, recipient, provider: 'resend' };
      }
      if (attempt < 2 && isTransientResendError(res.error.message)) {
        await sleep(1100);
        continue;
      }
      return { sent: false, recipient, provider: 'resend', error: res.error.message };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Resend delivery failed.';
      if (attempt < 2 && isTransientResendError(message)) {
        await sleep(1100);
        continue;
      }
      return {
        sent: false,
        recipient,
        provider: 'resend',
        error: message,
      };
    }
  }

  return { sent: false, recipient, provider: 'resend', error: 'Resend delivery failed.' };
}
