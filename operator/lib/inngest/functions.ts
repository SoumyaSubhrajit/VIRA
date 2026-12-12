import { dispatchFamilyReminders } from '@/lib/family/reminders';
import { dispatchFinanceEmail } from '@/lib/finance/email';
import { dispatchGymReminders } from '@/lib/gym/reminders';
import { runMonitoringTick } from '@/lib/monitoring/monitor';
import { runSecondBrainAnalysis } from '@/lib/planner/ai';
import { refreshTechRadar } from '@/lib/radar/techRadar';
import { dispatchDueReminders } from '@/lib/scheduler/reminders';
import { refreshMarketIntel } from '@/lib/vira/market';
import { dispatchScheduledWhatsAppBriefings } from '@/lib/whatsapp/notify';
import { inngest } from './client';

export const viraUnifiedTickJob = inngest.createFunction(
  {
    id: 'vira-unified-cron-tick',
    triggers: [
      { event: 'vira/cron.tick' },
      { cron: 'TZ=Asia/Kolkata */5 * * * *' },
    ],
  },
  async ({ step }) => {
    return await step.run('dispatch-all-vira-queues', async () => {
      const settled = await Promise.allSettled([
        dispatchDueReminders(),
        dispatchGymReminders(),
        dispatchFinanceEmail(),
        dispatchFamilyReminders(),
        dispatchScheduledWhatsAppBriefings(),
        runMonitoringTick(new Date(), { includeBackgroundIntel: false }),
      ]);
      return {
        ok: settled.every((r) => r.status === 'fulfilled'),
        results: settled.map((r) =>
          r.status === 'fulfilled'
            ? r.value
            : { error: r.reason instanceof Error ? r.reason.message : String(r.reason) },
        ),
      };
    });
  },
);

export const viraMarketScanJob = inngest.createFunction(
  {
    id: 'vira-market-intel-scan',
    triggers: [
      { event: 'vira/market.scan' },
      { cron: 'TZ=Asia/Kolkata 15 7,12,17,22 * * *' },
    ],
  },
  async ({ step }) => {
    const [items, radar] = await step.run('scan-hiring-startups-and-radar', async () => {
      return await Promise.all([refreshMarketIntel(true), refreshTechRadar()]);
    });
    return {
      ok: true,
      count: items.length,
      radarCount: radar.items.length,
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
  viraUnifiedTickJob,
  viraMarketScanJob,
  viraMorningTruthAuditJob,
  viraFamilyReminderJob,
];
