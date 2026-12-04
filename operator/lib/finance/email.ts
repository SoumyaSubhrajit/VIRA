import { getFinanceData } from '@/lib/financeData';
import { composeDailyFinanceEmail } from '@/lib/mail/composers';
import { sendViraMail } from '@/lib/mail/deliver';
import { adaptSubjectToMood, renderViraEmail } from '@/lib/mail/template';
import { getViraMoodReport } from '@/lib/vira/mood';
import { getFinanceTransactionsForMonth, getFinanceMonthSummaries } from './db';
import { controlDb, dailyFinance, enrichTransactions } from './control';

const STALE_SENDING_MS = 2 * 60_000;

function istMonthBounds(dayKey: string): { startOfMonth: string; endOfMonth: string } {
  const [year, month] = dayKey.split('-').map(Number);
  const startOfMonth = new Date(`${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01T00:00:00+05:30`).toISOString();
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const endOfMonth = new Date(`${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}-01T00:00:00+05:30`).toISOString();
  return { startOfMonth, endOfMonth };
}

export async function dispatchFinanceEmail(now = new Date()) {
  await getFinanceMonthSummaries();
  const daily = await dailyFinance(now);
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);
  if (!daily.emailEnabled || time < daily.emailTime) return { status: 'not-due' };

  const db = await controlDb();
  const nowIso = now.toISOString();
  const claim = await db
    .prepare("INSERT OR IGNORE INTO finance_email_deliveries(day,status,updated_at) VALUES(?,'sending',?)")
    .run(daily.day, nowIso);

  if (!claim.changes) {
    const existing = await db
      .prepare('SELECT status, updated_at FROM finance_email_deliveries WHERE day = ?')
      .get<{ status: string; updated_at: string }>(daily.day);
    if (existing?.status === 'sent') return { status: 'already-sent' };
    if (
      existing?.status === 'sending' &&
      now.getTime() - new Date(existing.updated_at).getTime() < STALE_SENDING_MS
    ) {
      return { status: 'in-progress' };
    }
    const reclaim = await db
      .prepare("UPDATE finance_email_deliveries SET status='sending',updated_at=?,error=NULL WHERE day=? AND status IN ('failed','sending') AND updated_at=?")
      .run(nowIso, daily.day, existing?.updated_at ?? '');
    if (!reclaim.changes) return { status: 'already-attempted' };
  }

  try {
    const { startOfMonth, endOfMonth } = istMonthBounds(daily.day);
    const [finance, monthRows, mood] = await Promise.all([
      getFinanceData('default-user').catch(() => null),
      getFinanceTransactionsForMonth(startOfMonth, endOfMonth).catch(() => []),
      getViraMoodReport({ generateRewards: true, now }).catch(() => null),
    ]);

    const enriched = monthRows.length ? await enrichTransactions(monthRows).catch(() => []) : [];
    const unreviewedCount = enriched.filter((row) => row.needsReview).length;

    const { subject, email } = composeDailyFinanceEmail({
      day: daily.day,
      spentToday: daily.spent,
      txCount: daily.count,
      dailyLimit: daily.dailyLimit,
      latestAt: daily.latest,
      monthSpent: finance && !finance.isMock ? finance.totalSpent : undefined,
      monthBudget: finance && !finance.isMock ? finance.totalBudget : undefined,
      monthLabel: finance?.month,
      unreviewedCount,
      now,
    });

    const rendered = await renderViraEmail({ ...email, mood });
    const result = await sendViraMail({
      subject: adaptSubjectToMood(subject, mood),
      html: rendered.html,
      text: rendered.text,
    });

    const status = result.sent ? 'sent' : 'failed';
    await db
      .prepare('UPDATE finance_email_deliveries SET status=?,updated_at=?,error=? WHERE day=?')
      .run(
        status,
        new Date().toISOString(),
        result.sent ? null : result.error ?? 'Mail delivery failed.',
        daily.day,
      );
    return { status, error: result.error };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Delivery failed unexpectedly.';
    await db
      .prepare("UPDATE finance_email_deliveries SET status='failed',updated_at=?,error=? WHERE day=?")
      .run(new Date().toISOString(), message.slice(0, 1000), daily.day);
    return { status: 'failed', error: message };
  }
}
