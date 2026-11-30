import { composeFamilyVaultEmail } from '@/lib/mail/composers';
import { resolveViraRecipient, sendViraMail } from '@/lib/mail/deliver';
import { adaptSubjectToMood, renderViraEmail } from '@/lib/mail/template';
import { getViraMoodReport } from '@/lib/vira/mood';
import { createTask, getSchedulerSettings } from '@/lib/scheduler/db';
import { claimFamilyReminderDelivery, computeUpcomingEvents, listFamilyPolicies } from './db';

const MILESTONE_THRESHOLDS = [30, 7, 1, 0] as const;

function istTodayKey(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function formatInr(n: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(n);
}

export async function dispatchFamilyReminders(now = new Date()): Promise<{
  checked: number;
  triggered: number;
  emailed: number;
}> {
  const today = istTodayKey(now);
  const policies = await listFamilyPolicies();
  const events = computeUpcomingEvents(policies, today);
  const settings = await getSchedulerSettings().catch(() => null);

  let triggered = 0;
  let emailed = 0;

  for (const ev of events) {
    if (ev.daysUntil < 0) continue;
    const matchedMilestone = MILESTONE_THRESHOLDS.find((m) => ev.daysUntil === m);
    if (matchedMilestone === undefined) continue;

    const claimed = await claimFamilyReminderDelivery({
      policyId: ev.policyId,
      kind: ev.kind,
      dueDate: ev.dueDate,
      milestoneDays: matchedMilestone,
    });
    if (!claimed) continue;

    triggered += 1;
    const label = ev.kind === 'maturity' ? 'Bond / Policy Maturity' : 'Premium / Renewal Due';
    const timing =
      ev.daysUntil === 0
        ? 'TODAY'
        : ev.daysUntil === 1
          ? 'TOMORROW'
          : `in ${ev.daysUntil} days`;
    const amountText = ev.amount > 0 ? ` (${formatInr(ev.amount)})` : '';
    const title = `[Family Vault] ${ev.holder}: ${ev.title} ${label} ${timing}${amountText}`;

    // Surface as an in-app task reminder on today's dashboard
    await createTask({
      title: title.slice(0, 140),
      details: `${label} on ${ev.dueDate} for ${ev.holder}. Check /family for full document & claim checklist.`,
      taskDate: today,
      startTime: '09:00',
      scheduledAt: new Date(`${today}T09:00:00+05:30`).toISOString(),
      personalityId: 'home',
      priority: ev.daysUntil <= 7 ? 1 : 2,
      reminderMinutes: 0,
      reminderChannel: 'in_app',
    }).catch(() => null);

    if (settings?.emailEnabled !== false) {
      const recipient = await resolveViraRecipient(settings?.reminderEmail);
      if (recipient) {
        const mood = await getViraMoodReport({ generateRewards: false, now }).catch(() => null);
        const composed = composeFamilyVaultEmail({
          holder: ev.holder,
          title: ev.title,
          kindLabel: label,
          dueDate: ev.dueDate,
          daysUntil: ev.daysUntil,
          amount: ev.amount,
          now,
        });
        const rendered = await renderViraEmail({ ...composed.email, mood });
        const res = await sendViraMail({
          to: recipient,
          subject: adaptSubjectToMood(composed.subject, mood),
          text: rendered.text,
          html: rendered.html,
        });
        if (res.sent) emailed += 1;
      }
    }
  }

  return { checked: events.length, triggered, emailed };
}
