import { dispatchFamilyReminders } from '@/lib/family/reminders';
import { runSecondBrainAnalysis } from '@/lib/planner/ai';
import { refreshMarketIntel } from '@/lib/vira/market';
import { inngest } from './client';

export const viraMarketScanJob = inngest.createFunction(
  {
    id: 'vira-market-intel-scan',
    triggers: [
      { event: 'vira/market.scan' },
      { cron: 'TZ=Asia/Kolkata 15 7 * * *' },
    ],
  },
  async ({ step }) => {
    const items = await step.run('scan-hiring-and-market', async () => {
      return await refreshMarketIntel(true);
    });
    return {
      ok: true,
      count: items.length,
      topHiring: items.filter((i) => i.kind === 'hiring').slice(0, 3).map((i) => i.title),
    };
  },
);

export const viraMorningTruthAuditJob = inngest.createFunction(
  {
    id: 'vira-morning-truth-audit',
    triggers: [
      { event: 'vira/brain.audit' },
      { cron: 'TZ=Asia/Kolkata 5 7 * * *' },
    ],
  },
  async ({ step }) => {
    const report = await step.run('run-second-brain-truth-audit', async () => {
      return await runSecondBrainAnalysis();
    });
    return {
      ok: true,
      date: report.date,
      truthScore: report.truthScore,
      verdictStatus: report.verdictStatus,
    };
  },
);

export const viraFamilyReminderJob = inngest.createFunction(
  {
    id: 'vira-family-bond-reminders',
    triggers: [
      { event: 'vira/family.reminders' },
      { cron: 'TZ=Asia/Kolkata 30 8 * * *' },
    ],
  },
  async ({ step }) => {
    return await step.run('dispatch-family-reminders', async () => {
      return await dispatchFamilyReminders();
    });
  },
);

export const viraInngestFunctions = [
  viraMarketScanJob,
  viraMorningTruthAuditJob,
  viraFamilyReminderJob,
];
