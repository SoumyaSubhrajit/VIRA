import { sendViraMail, viraAppUrl } from '@/lib/mail/deliver';
import { adaptSubjectToMood } from '@/lib/mail/template';
import { getViraMoodReport } from '@/lib/vira/mood';
import {
  claimDispatchSlot,
  getDayPlan,
  getPendingReminderTasks,
  getSchedulerSettings,
  getTasksForDate,
  markDayPlanHourlySent,
  markReminderSent,
  releaseDispatchSlot,
} from './db';
import { formatTime12, renderMissionEmail } from './emailTemplate';
import { PERSONALITY_BY_ID } from './personalities';
import type { SchedulerSettings, SchedulerTask } from './types';

function timeToMinutes(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

function minutesToTime(minutes: number): string {
  const normalized = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(normalized / 60)).padStart(2, '0')}:${String(normalized % 60).padStart(2, '0')}`;
}

function zonedParts(now: Date, timezone: string): { dateKey: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '';
  return {
    dateKey: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
  };
}

function addDays(dateKey: string, amount: number): string {
  const date = new Date(`${dateKey}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

export interface DueCheckInSlot {
  slotKey: string;
  slotTime: string;
  planDate: string;
}

/** Returns the locked-plan date and local-time slot when an hourly email is due. */
export function getDueCheckInSlot(now: Date, settings: SchedulerSettings): DueCheckInSlot | null {
  if (!settings.checkInEnabled) return null;
  const current = zonedParts(now, settings.timezone);
  const start = timeToMinutes(settings.checkInStartTime);
  const end = timeToMinutes(settings.checkInEndTime);
  const interval = settings.checkInIntervalHours * 60;
  let planDate = current.dateKey;
  let elapsed: number;
  let duration: number;

  if (start <= end) {
    if (current.minutes < start || current.minutes > end) return null;
    elapsed = current.minutes - start;
    duration = end - start;
  } else if (current.minutes >= start) {
    elapsed = current.minutes - start;
    duration = (1440 - start) + end;
  } else if (current.minutes <= end) {
    planDate = addDays(current.dateKey, -1);
    elapsed = (1440 - start) + current.minutes;
    duration = (1440 - start) + end;
  } else {
    return null;
  }

  const slotOffset = Math.floor(elapsed / interval) * interval;
  const graceMinutes = Math.min(29, Math.max(9, interval - 1));
  if (slotOffset > duration || elapsed - slotOffset > graceMinutes) return null;
  const absoluteSlotMinutes = start + slotOffset;
  const slotDate = addDays(planDate, Math.floor(absoluteSlotMinutes / 1440));
  const slotTime = minutesToTime(absoluteSlotMinutes);
  return { slotKey: `${slotDate}T${slotTime}`, slotTime, planDate };
}

function taskForCheckIn(tasks: SchedulerTask[], now: Date): SchedulerTask | null {
  const planned = tasks.filter((task) => task.status === 'planned');
  return planned.find((task) => {
    const start = new Date(task.scheduledAt).getTime();
    const end = task.endAt
      ? new Date(task.endAt).getTime()
      : start + 60 * 60_000;
    return now.getTime() >= start && now.getTime() < end;
  }) ?? planned.find((task) => new Date(task.scheduledAt).getTime() > now.getTime()) ?? null;
}

function taskTimeLabel(task: SchedulerTask, timezone: string): string {
  if (!task.endTime) return formatTime12(task.startTime);
  const crossesMidnight = task.endAt
    ? zonedParts(new Date(task.endAt), timezone).dateKey !== task.taskDate
    : false;
  return `${formatTime12(task.startTime)} — ${formatTime12(task.endTime)}${crossesMidnight ? ' next day' : ''}`;
}

function planProgress(tasks: SchedulerTask[], timezone: string) {
  const completed = tasks.filter((task) => task.status === 'completed').length;
  const total = tasks.length;
  return {
    completed,
    total,
    percent: total ? Math.round((completed / total) * 100) : 0,
    items: tasks.map((task) => ({
      title: task.title,
      timeLabel: taskTimeLabel(task, timezone),
      status: task.status,
      modeLabel: PERSONALITY_BY_ID[task.personalityId].shortName,
    })),
  };
}

function latestCompletionTime(tasks: SchedulerTask[]): number {
  return Math.max(0, ...tasks.map((task) => task.completedAt ? new Date(task.completedAt).getTime() : 0));
}

function taskActionUrl(id: string, action: 'done' | 'skip' | 'reopen'): string {
  return viraAppUrl(`/api/scheduler/respond?id=${encodeURIComponent(id)}&action=${action}`);
}

export interface ReminderDispatchResult {
  sent: number;
  failed: number;
  skipped: number;
  taskRemindersSent?: number;
  focusCheckInsSent?: number;
  reason?: string;
}

export async function dispatchDueReminders(now = new Date()): Promise<ReminderDispatchResult> {
  const settings = await getSchedulerSettings();
  let recipientEmail = settings.reminderEmail?.trim();
  if (!recipientEmail) {
    const { getGymReminderSettings } = await import('@/lib/gym/reminderStore');
    const gymSettings = await getGymReminderSettings().catch(() => null);
    recipientEmail = gymSettings?.recipientEmail?.trim() || '';
  }
  if (!settings.emailEnabled || !recipientEmail) {
    return { sent: 0, failed: 0, skipped: 1, reason: 'Email reminders are disabled or no reminder email is configured.' };
  }

  const tasks = await getPendingReminderTasks(now);
  const checkInSlot = getDueCheckInSlot(now, settings);

  let checkInReady = false;
  let planTasks: SchedulerTask[] = [];
  if (checkInSlot) {
    const plan = await getDayPlan(checkInSlot.planDate);
    const lastSent = plan.hourlyLastSentAt ? zonedParts(new Date(plan.hourlyLastSentAt), settings.timezone) : null;
    const lastSlotKey = lastSent ? `${lastSent.dateKey}T${minutesToTime(lastSent.minutes)}` : null;
    planTasks = plan.locked ? await getTasksForDate(checkInSlot.planDate) : [];
    const progress = planProgress(planTasks, settings.timezone);
    const allCompleted = progress.total > 0 && progress.completed === progress.total;
    const finalProgressAlreadySent = allCompleted
      && Boolean(plan.hourlyLastSentAt)
      && new Date(plan.hourlyLastSentAt as string).getTime() >= latestCompletionTime(planTasks);
    checkInReady = Boolean(
      plan.locked &&
        planTasks.length > 0 &&
        (!lastSlotKey || lastSlotKey < checkInSlot.slotKey) &&
        !finalProgressAlreadySent,
    );
  }

  if (tasks.length === 0 && !checkInReady) {
    return { sent: 0, failed: 0, skipped: 0, taskRemindersSent: 0, focusCheckInsSent: 0 };
  }

  const mood = await getViraMoodReport({ generateRewards: true, now }).catch(() => null);
  let sent = 0;
  let failed = 0;
  let taskRemindersSent = 0;
  let focusCheckInsSent = 0;

  for (const task of tasks) {
    const claimKey = `task:${task.id}`;
    if (!await claimDispatchSlot(claimKey, now.toISOString())) continue;
    try {
      const personality = PERSONALITY_BY_ID[task.personalityId];
      const timeLabel = taskTimeLabel(task, settings.timezone);
      const subject = adaptSubjectToMood(`VIRA · ${formatTime12(task.startTime)} — ${task.title}`, mood);
      const directive = `${personality.identityStatement} You set this aside deliberately — protect the window and settle into a clean start.`;
      const rendered = await renderMissionEmail({
        kind: 'task',
        eyebrow: `${personality.shortName}`,
        headline: `Up at ${formatTime12(task.startTime)}: ${task.title}`,
        objective: task.title,
        timeLabel,
        modeLabel: personality.shortName,
        priorityLabel: `P${task.priority}`,
        directive,
        details: task.details || undefined,
        mood,
        scheduleLabel: `${task.reminderMinutes}m notice · ${settings.timezone}`,
        primaryCta: {
          label: 'Mark Done',
          href: taskActionUrl(task.id, 'done'),
          preserveLabel: true,
        },
        secondaryCta: {
          label: 'Skip',
          href: taskActionUrl(task.id, 'skip'),
          preserveLabel: true,
        },
      });
      const response = await sendViraMail({
        to: recipientEmail,
        subject,
        html: rendered.html,
        text: rendered.text,
      });

      if (!response.sent) {
        failed += 1;
        await releaseDispatchSlot(claimKey);
        console.error('[scheduler/reminder] Send failed', { taskId: task.id, message: response.error });
      } else {
        sent += 1;
        taskRemindersSent += 1;
        await markReminderSent(task.id, now.toISOString());
      }
    } catch (error) {
      failed += 1;
      await releaseDispatchSlot(claimKey);
      console.error('[scheduler/reminder] Render failed', { taskId: task.id, error });
    }
  }

  if (checkInSlot && checkInReady) {
    const claimKey = `checkin:${checkInSlot.planDate}:${checkInSlot.slotKey}`;
    if (await claimDispatchSlot(claimKey, now.toISOString())) {
      try {
        const progress = planProgress(planTasks, settings.timezone);
        const allCompleted = progress.total > 0 && progress.completed === progress.total;
        const focusTask = taskForCheckIn(planTasks, now);
        const personality = focusTask ? PERSONALITY_BY_ID[focusTask.personalityId] : null;
        const objective = allCompleted
          ? 'Every locked priority for today is checked off.'
          : focusTask?.title ?? 'Close out one remaining locked priority.';
        const isCurrent = focusTask ? new Date(focusTask.scheduledAt).getTime() <= now.getTime() : false;
        const subject = adaptSubjectToMood(
          allCompleted
            ? `VIRA · Day Complete (${progress.completed}/${progress.total})`
            : `VIRA · ${formatTime12(checkInSlot.slotTime)} Check-In (${progress.percent}% complete)`,
          mood,
        );
        const directive = allCompleted
          ? 'Nicely done — every locked priority is complete. Step away from the screen, recharge guilt-free, and enjoy the evening.'
          : focusTask && personality
            ? `Checking in quietly: ${isCurrent ? 'your active window' : 'your next priority'} is below. ${personality.identityStatement}`
            : 'Just a gentle nudge on the remaining open block — knock out one clear piece before deciding what comes next.';
        const rendered = await renderMissionEmail({
          kind: 'check-in',
          eyebrow: 'Hourly Pulse',
          headline: allCompleted ? 'Clean sweep. Today is wrapped.' : 'Quick check-in on the hour.',
          objective,
          timeLabel: focusTask
            ? taskTimeLabel(focusTask, settings.timezone)
            : `${formatTime12(checkInSlot.slotTime)} checkpoint`,
          modeLabel: personality?.shortName ?? 'Builder',
          priorityLabel: focusTask ? `P${focusTask.priority}` : 'Focus',
          directive,
          details: focusTask?.details || undefined,
          progress,
          mood,
          questions: allCompleted
            ? undefined
            : [
                'What actually moved forward in the last 60 minutes?',
                'What is the single clean deliverable for the next hour?',
                'Are you working on the main thing, or tidying the edges?',
              ],
          butlerNote: allCompleted
            ? 'Rest is part of sustaining pace. Close the laptop gracefully tonight.'
            : 'Small honest progress compounds faster than ambitious plans sitting untouched.',
          scheduleLabel: `Locked plan ${checkInSlot.planDate} · every ${settings.checkInIntervalHours}h · ${settings.timezone}`,
          primaryCta: focusTask
            ? {
                label: focusTask.status === 'completed' ? 'Reopen' : 'Mark Done',
                href: taskActionUrl(focusTask.id, focusTask.status === 'completed' ? 'reopen' : 'done'),
                preserveLabel: true,
              }
            : undefined,
          secondaryCta: focusTask
            ? {
                label: 'Skip',
                href: taskActionUrl(focusTask.id, 'skip'),
                preserveLabel: true,
              }
            : undefined,
        });
        const response = await sendViraMail({
          to: recipientEmail,
          subject,
          html: rendered.html,
          text: rendered.text,
        });

        if (!response.sent) {
          failed += 1;
          await releaseDispatchSlot(claimKey);
          console.error('[scheduler/check-in] Send failed', { slot: checkInSlot.slotKey, message: response.error });
        } else {
          sent += 1;
          focusCheckInsSent += 1;
          await markDayPlanHourlySent(checkInSlot.planDate, now.toISOString());
        }
      } catch (error) {
        failed += 1;
        await releaseDispatchSlot(claimKey);
        console.error('[scheduler/check-in] Render failed', { slot: checkInSlot.slotKey, error });
      }
    }
  }

  return { sent, failed, skipped: 0, taskRemindersSent, focusCheckInsSent };
}
