import { getFinanceData } from '@/lib/financeData';
import { composeDailyFinanceEmail } from '@/lib/mail/composers';
import { sendViraMail } from '@/lib/mail/deliver';
import { adaptSubjectToMood, renderViraEmail } from '@/lib/mail/template';
import { getViraMoodReport } from '@/lib/vira/mood';
import { getFinanceTransactionsForMonth, getFinanceMonthSummaries } from './db';
import { controlDb, dailyFinance, enrichTransactions } from './control';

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
  const claim = await db
    .prepare("INSERT OR IGNORE INTO finance_email_deliveries(day,status,updated_at) VALUES(?,'sending',?)")
    .run(daily.day, now.toISOString());
  if (!claim.changes) return { status: 'already-attempted' };

  try {
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString();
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
        result.sent ? null : result.error ?? 'Mail delivery failed. Reconnect Google or check Resend configuration.',
        daily.day,
      );
    return { status };
  } catch {
    await db
      .prepare("UPDATE finance_email_deliveries SET status='failed',error='Delivery outcome uncertain. Check mail logs before retrying.' WHERE day=?")
      .run(daily.day);
    return { status: 'failed' };
  }
}
