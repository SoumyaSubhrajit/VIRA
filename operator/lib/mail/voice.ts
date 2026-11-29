export interface IstCalendarContext {
  dateKey: string;
  monthKey: string;
  year: number;
  month: number;
  dayOfMonth: number;
  daysInMonth: number;
  daysRemainingInclusive: number;
  minutesOfDay: number;
  time12: string;
}

/**
 * Computes clean Asia/Kolkata calendar and pacing metrics for VIRA's emails.
 */
export function getIstCalendarContext(now = new Date()): IstCalendarContext {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);

  const pick = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';

  const year = Number(pick('year'));
  const month = Number(pick('month'));
  const dayOfMonth = Number(pick('day'));
  const hour = Number(pick('hour'));
  const minute = Number(pick('minute'));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const daysRemainingInclusive = Math.max(1, daysInMonth - dayOfMonth + 1);
  const period = hour >= 12 ? 'PM' : 'AM';
  const time12 = `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${period} IST`;

  return {
    dateKey: `${year}-${String(month).padStart(2, '0')}-${String(dayOfMonth).padStart(2, '0')}`,
    monthKey: `${year}-${String(month).padStart(2, '0')}`,
    year,
    month,
    dayOfMonth,
    daysInMonth,
    daysRemainingInclusive,
    minutesOfDay: hour * 60 + minute,
    time12,
  };
}

/**
 * Formats INR values consistently across all VIRA briefs without decimal noise.
 */
export function formatInrWhole(value: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Math.round(value));
}

/**
 * Returns a calm, subtly witty time-aware greeting tailored to IST hours.
 */
export function butlerGreeting(minutesOfDay: number): string {
  if (minutesOfDay < 300) return 'Working late, I see.';
  if (minutesOfDay < 12 * 60) return 'Good morning.';
  if (minutesOfDay < 17 * 60) return 'Good afternoon.';
  if (minutesOfDay < 22 * 60) return 'Good evening.';
  return 'Evening wrap-up.';
}

export interface BudgetCommentary {
  headline: string;
  summary: string;
  butlerNote: string;
  tone: 'amber' | 'rose' | 'blue';
  remaining: number;
  safeDailyCap: number;
}

/**
 * Crafts perceptive, calendar-aware finance commentary instead of raw alert text.
 */
export function composeMonthlyBudgetCommentary(input: {
  monthLabel: string;
  spent: number;
  budget: number;
  topCategories: Array<{ name: string; spent: number; budget: number }>;
  liquidBalance?: number;
  now?: Date;
}): BudgetCommentary {
  const ist = getIstCalendarContext(input.now);
  const ratio = input.budget > 0 ? input.spent / input.budget : 0;
  const pct = Math.round(ratio * 100);
  const remaining = Math.max(0, input.budget - input.spent);
  const overage = Math.max(0, input.spent - input.budget);
  const safeDailyCap = Math.round(remaining / ist.daysRemainingInclusive);
  const expectedPacePct = Math.round((ist.dayOfMonth / ist.daysInMonth) * 100);
  const driverText = input.topCategories.length > 0
    ? input.topCategories
        .slice(0, 2)
        .map((c) => `${c.name} (${formatInrWhole(c.spent)})`)
        .join(' and ')
    : 'your recorded categories';

  const dayWord = ist.daysRemainingInclusive === 1 ? 'day' : 'days';

  if (ratio >= 1) {
    return {
      headline: `${input.monthLabel} stepped past its ceiling`,
      summary: `${butlerGreeting(ist.minutesOfDay)} You have spent ${formatInrWhole(input.spent)} against your ${formatInrWhole(input.budget)} cap (${pct}%), leaving you ${formatInrWhole(overage)} over plan with ${ist.daysRemainingInclusive} ${dayWord} left. Most of the weight came from ${driverText}.`,
      butlerNote: `No panic required — just pause discretionary swipes for the remaining ${ist.daysRemainingInclusive} ${dayWord} and skim Finance once so no mystery subscription hitched a ride.${typeof input.liquidBalance === 'number' ? ` Bank buffer stands at ${formatInrWhole(input.liquidBalance)}.` : ''}`,
      tone: 'rose',
      remaining: 0,
      safeDailyCap: 0,
    };
  }

  const endOfMonthClose = ist.daysRemainingInclusive <= 3 || pct <= expectedPacePct + 8;

  if (endOfMonthClose) {
    return {
      headline: `${pct}% used — right on cue for ${input.monthLabel}`,
      summary: `${butlerGreeting(ist.minutesOfDay)} Your ${input.monthLabel} spend sits at ${formatInrWhole(input.spent)} of ${formatInrWhole(input.budget)}, with ${formatInrWhole(remaining)} remaining across the final ${ist.daysRemainingInclusive} ${dayWord}. Primary drivers so far are ${driverText}.`,
      butlerNote: `Honestly, that is remarkably disciplined pacing. Keep non-essential outflow under ${formatInrWhole(safeDailyCap)}/day and you close the month cleanly in the green.`,
      tone: 'blue',
      remaining,
      safeDailyCap,
    };
  }

  return {
    headline: `A quiet tap on the shoulder: ${pct}% spent`,
    summary: `${butlerGreeting(ist.minutesOfDay)} You are at ${formatInrWhole(input.spent)} of ${formatInrWhole(input.budget)} for ${input.monthLabel} with ${ist.daysRemainingInclusive} ${dayWord} still on the calendar — ahead of typical ${expectedPacePct}% mid-month pacing. Top culprits are ${driverText}.`,
    butlerNote: `Not a crisis, merely an early heads-up before the last week feels tight. Trim casual taps to roughly ${formatInrWhole(safeDailyCap)}/day from here and your savings rate stays intact.`,
    tone: 'amber',
    remaining,
    safeDailyCap,
  };
}
