import { viraAppUrl } from './deliver';
import { type ViraEmailInput, type ViraMailRowItem, type ViraMailSection } from './template';
import {
  butlerGreeting,
  composeMonthlyBudgetCommentary,
  formatInrWhole,
  getIstCalendarContext,
} from './voice';

export interface BudgetCategorySummary {
  name: string;
  spent: number;
  budget: number;
}

export function composeBudgetThresholdEmail(input: {
  month: string;
  totalSpent: number;
  totalBudget: number;
  categories: BudgetCategorySummary[];
  liquidBalance?: number;
  now?: Date;
}): { subject: string; email: ViraEmailInput } {
  const ist = getIstCalendarContext(input.now);
  const pct = input.totalBudget > 0 ? Math.round((input.totalSpent / input.totalBudget) * 100) : 0;
  const sortedCats = [...input.categories]
    .filter((c) => c.spent > 0)
    .sort((a, b) => b.spent - a.spent)
    .slice(0, 3);

  const commentary = composeMonthlyBudgetCommentary({
    monthLabel: input.month,
    spent: input.totalSpent,
    budget: input.totalBudget,
    topCategories: sortedCats,
    liquidBalance: input.liquidBalance,
    now: input.now,
  });

  const dayWord = ist.daysRemainingInclusive === 1 ? 'day' : 'days';
  const subject =
    pct >= 100
      ? `VIRA · ${input.month}: ${pct}% used (${formatInrWhole(input.totalSpent - input.totalBudget)} over ceiling)`
      : `VIRA · ${input.month} Pacing: ${formatInrWhole(commentary.remaining)} left (${ist.daysRemainingInclusive} ${dayWord} remaining)`;

  const categoryRows: ViraMailRowItem[] = sortedCats.map((cat) => {
    const catPct = cat.budget > 0 ? Math.round((cat.spent / cat.budget) * 100) : null;
    return {
      label: cat.name,
      detail: cat.budget > 0 ? `Target ${formatInrWhole(cat.budget)} (${catPct}% used)` : 'Tracked outflow',
      right: formatInrWhole(cat.spent),
      status: catPct !== null && catPct >= 95 ? 'highlight' : undefined,
    };
  });

  const sections: ViraMailSection[] = categoryRows.length
    ? [{ title: 'Where the month went', rows: categoryRows }]
    : [];

  return {
    subject,
    email: {
      previewText: `${formatInrWhole(input.totalSpent)} of ${formatInrWhole(input.totalBudget)} spent (${pct}%). Safe daily cap: ${formatInrWhole(commentary.safeDailyCap)}/day.`,
      badge: pct >= 100 ? 'Finance Alert' : 'Finance Brief',
      timestampLabel: ist.time12,
      tone: commentary.tone,
      headline: commentary.headline,
      lead: commentary.summary,
      metrics: [
        {
          label: 'Spent',
          value: formatInrWhole(input.totalSpent),
          detail: `of ${formatInrWhole(input.totalBudget)} cap`,
        },
        {
          label: pct >= 100 ? 'Over Ceiling' : 'Remaining',
          value: pct >= 100
            ? formatInrWhole(input.totalSpent - input.totalBudget)
            : formatInrWhole(commentary.remaining),
          detail: `${ist.daysRemainingInclusive} ${dayWord} left in month`,
        },
        {
          label: 'Safe / Day',
          value: pct >= 100 ? '₹0' : formatInrWhole(commentary.safeDailyCap),
          detail: typeof input.liquidBalance === 'number'
            ? `Cash: ${formatInrWhole(input.liquidBalance)}`
            : `Day ${ist.dayOfMonth} of ${ist.daysInMonth}`,
        },
      ],
      progress: {
        label: `${input.month} Budget Used`,
        valueLabel: `${pct}% (${formatInrWhole(input.totalSpent)})`,
        percent: pct,
        caption: `Calendar pace today: Day ${ist.dayOfMonth} of ${ist.daysInMonth} (${Math.round((ist.dayOfMonth / ist.daysInMonth) * 100)}%).`,
        tone: commentary.tone,
      },
      sections,
      butlerNote: commentary.butlerNote,
      primaryCta: {
        label: 'Inspect Finance Ledger →',
        href: viraAppUrl('/finance'),
      },
      secondaryCta: {
        label: 'Ask VIRA to Re-plan',
        href: viraAppUrl('/vira'),
      },
      footerNote: `VIRA · Finance Intelligence · ${ist.dateKey} · Asia/Kolkata`,
    },
  };
}

export function composeDailyFinanceEmail(input: {
  day: string;
  spentToday: number;
  txCount: number;
  dailyLimit: number;
  latestAt: string | null;
  monthSpent?: number;
  monthBudget?: number;
  monthLabel?: string;
  unreviewedCount?: number;
  now?: Date;
}): { subject: string; email: ViraEmailInput } {
  const ist = getIstCalendarContext(input.now);
  const hasLimit = input.dailyLimit > 0;
  const overLimit = hasLimit && input.spentToday > input.dailyLimit;
  const delta = Math.abs(input.dailyLimit - input.spentToday);
  const pct = hasLimit ? Math.round((input.spentToday / input.dailyLimit) * 100) : 0;

  const tone = overLimit ? 'rose' : hasLimit && pct >= 85 ? 'amber' : 'blue';
  const subject = overLimit
    ? `VIRA · Daily Ledger (${input.day}): ${formatInrWhole(delta)} over daily cap`
    : `VIRA · Daily Ledger (${input.day}): ${formatInrWhole(input.spentToday)} recorded`;

  const headline = input.spentToday === 0
    ? 'A remarkably quiet day on the wallet.'
    : overLimit
      ? 'Today leaned slightly past your daily cap.'
      : 'Evening ledger, balanced and accounted for.';

  const lead = input.spentToday === 0
    ? `${butlerGreeting(ist.minutesOfDay)} Zero debits showed up in today's ledger across ${input.txCount} entries. Assuming no cash slipped through unlogged, you kept the day completely clean.`
    : `${butlerGreeting(ist.minutesOfDay)} You recorded ${formatInrWhole(input.spentToday)} across ${input.txCount} transaction${input.txCount === 1 ? '' : 's'} today.${hasLimit ? overLimit ? ` That puts you ${formatInrWhole(delta)} above your ${formatInrWhole(input.dailyLimit)} daily allowance.` : ` You still have ${formatInrWhole(delta)} left under your ${formatInrWhole(input.dailyLimit)} daily ceiling.` : ''}`;

  const monthMetric =
    typeof input.monthSpent === 'number' && typeof input.monthBudget === 'number' && input.monthBudget > 0
      ? {
          label: input.monthLabel ?? 'Month Spend',
          value: formatInrWhole(input.monthSpent),
          detail: `${Math.round((input.monthSpent / input.monthBudget) * 100)}% of ${formatInrWhole(input.monthBudget)}`,
        }
      : {
          label: 'Entries Today',
          value: String(input.txCount),
          detail: 'Recorded movements',
        };

  const latestFormatted = input.latestAt
    ? new Date(input.latestAt).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
    : 'No transactions imported yet';

  const rows: ViraMailRowItem[] = [
    { label: 'Latest Recorded Entry', right: latestFormatted },
    ...(typeof input.unreviewedCount === 'number' && input.unreviewedCount > 0
      ? [
          {
            label: 'Unclassified Entries',
            detail: 'Tag purpose notes so future categorization learns your habits.',
            right: `${input.unreviewedCount} waiting`,
            status: 'highlight' as const,
          },
        ]
      : []),
  ];

  const butlerNote =
    input.unreviewedCount && input.unreviewedCount > 0
      ? `Friendly reminder: imported data only knows what hit your inbox or statements — a missing entry isn't a free lunch. Take 60 seconds to tag those ${input.unreviewedCount} unreviewed items.`
      : 'Imported statements reflect bank/UPI emails already synced. Give any unlabelled transfer a quick note tomorrow morning so your monthly audit stays razor sharp.';

  return {
    subject,
    email: {
      previewText: `Today: ${formatInrWhole(input.spentToday)} across ${input.txCount} entries${hasLimit ? ` (${pct}% of daily cap)` : ''}.`,
      badge: 'Daily Finance',
      timestampLabel: ist.time12,
      tone,
      headline,
      lead,
      metrics: [
        {
          label: 'Today Outflow',
          value: formatInrWhole(input.spentToday),
          detail: `${input.txCount} tx today`,
        },
        {
          label: overLimit ? 'Over Daily Cap' : 'Daily Allowance',
          value: hasLimit ? formatInrWhole(delta) : 'Unset',
          detail: hasLimit ? `Cap ${formatInrWhole(input.dailyLimit)}` : 'Configure in Finance',
        },
        monthMetric,
      ],
      progress: hasLimit
        ? {
            label: 'Daily Outflow Allowance',
            valueLabel: `${pct}% of ${formatInrWhole(input.dailyLimit)}`,
            percent: pct,
            caption: overLimit ? `Exceeded limit by ${formatInrWhole(delta)} today.` : `${formatInrWhole(delta)} remaining for today.`,
            tone,
          }
        : undefined,
      sections: [{ title: 'Ledger Hygiene', rows }],
      butlerNote,
      primaryCta: {
        label: 'Open Finance Control →',
        href: viraAppUrl('/finance'),
      },
      secondaryCta: {
        label: 'Review in VIRA Chat',
        href: viraAppUrl('/vira'),
      },
      footerNote: `VIRA · Daily Finance Closeout · ${input.day} · Asia/Kolkata`,
    },
  };
}

export function composeMorningBriefingEmail(input: {
  dateKey: string;
  briefBullets: string[];
  gymLabel: string;
  plannedTasks: Array<{ startTime: string; title: string }>;
  careerStreak: number;
  careerGoal?: string;
  careerStage?: string;
  warRoomScore?: string;
  financeSummary?: { spent: number; budget: number; liquidBalance?: number } | null;
  marketSignal?: { title: string; note: string } | null;
  now?: Date;
}): { subject: string; email: ViraEmailInput } {
  const ist = getIstCalendarContext(input.now);
  const prettyDate = new Date(`${input.dateKey}T12:00:00Z`).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });

  const sections: ViraMailSection[] = [
    {
      title: "Morning Dossier",
      bullets: input.briefBullets.length
        ? input.briefBullets
        : ['Your schedule is ready in the War Room — execute the highest-leverage block first.'],
    },
  ];

  if (input.plannedTasks.length > 0) {
    sections.push({
      title: 'Today on Your Radar',
      rows: input.plannedTasks.slice(0, 4).map((t) => ({
        label: t.title,
        right: t.startTime,
        status: 'open',
      })),
    });
  }

  if (input.marketSignal) {
    sections.push({
      title: 'Market & Opportunity Signal',
      paragraphs: [`${input.marketSignal.title} — ${input.marketSignal.note}`],
    });
  }

  const budgetPct =
    input.financeSummary && input.financeSummary.budget > 0
      ? Math.round((input.financeSummary.spent / input.financeSummary.budget) * 100)
      : null;

  return {
    subject: `VIRA · Morning Brief — ${prettyDate}`,
    email: {
      previewText: `${input.gymLabel} · Career streak ${input.careerStreak}d · ${input.plannedTasks.length} scheduled objectives.`,
      badge: 'Morning Brief',
      timestampLabel: prettyDate,
      tone: 'blue',
      headline: 'Your day, already briefed and laid out.',
      lead: `${butlerGreeting(ist.minutesOfDay)} I checked the ledger, your training split, career momentum, and background market signals before your morning got noisy. Here is what actually matters today.`,
      metrics: [
        {
          label: 'Training',
          value: input.gymLabel.split('(')[0].trim().slice(0, 20) || 'Scheduled',
          detail: input.gymLabel.includes('(') ? input.gymLabel.match(/\(([^)]+)\)/)?.[1] : 'Gym OS',
        },
        {
          label: 'Career Streak',
          value: `${input.careerStreak}d`,
          detail: input.careerStage ? input.careerStage.slice(0, 24) : 'Active momentum',
        },
        {
          label: 'Month Budget',
          value: budgetPct !== null ? `${budgetPct}%` : 'Tracked',
          detail:
            input.financeSummary
              ? `${formatInrWhole(input.financeSummary.spent)} spent`
              : 'Open Finance',
        },
      ],
      sections,
      butlerNote:
        input.warRoomScore
          ? `War Room read: ${input.warRoomScore}. Protect your deep-work window early, drink some water first, and don't let low-value busyness steal the morning.`
          : "One honest block of deep work plus one clean training session usually solves 90% of a day's anxiety. Start small, protect your focus, and tell me if plans shift.",
      primaryCta: {
        label: 'Open War Room →',
        href: viraAppUrl('/planner'),
      },
      secondaryCta: {
        label: 'Brief with VIRA',
        href: viraAppUrl('/vira'),
      },
      footerNote: `VIRA · Morning Executive Brief · ${input.dateKey} · Asia/Kolkata`,
    },
  };
}

export function composeCareerStreakEmail(input: {
  streakDays: number;
  activeStageTitle?: string;
  nextTaskTitle?: string;
  goalTitle?: string;
  now?: Date;
}): { subject: string; email: ViraEmailInput } {
  const ist = getIstCalendarContext(input.now);
  const subject =
    input.streakDays > 0
      ? `VIRA · Protect your ${input.streakDays}-day Career streak tonight`
      : 'VIRA · Quick evening check on your Career proof';

  return {
    subject,
    email: {
      previewText: input.nextTaskTitle
        ? `Next up: ${input.nextTaskTitle}`
        : 'Log one honest piece of learning/code proof before midnight.',
      badge: 'Career Watch',
      timestampLabel: ist.time12,
      tone: 'indigo',
      headline:
        input.streakDays > 0
          ? `Let’s not leave a ${input.streakDays}-day streak on the table.`
          : 'A quiet nudge before the day wraps.',
      lead: `${butlerGreeting(ist.minutesOfDay)} No career proof has landed in VIRA yet today. Rather than watching a streak you earned the hard way reset at midnight, five focused minutes tonight keeps the chain unbroken.`,
      metrics: [
        {
          label: 'Current Streak',
          value: `${input.streakDays} days`,
          detail: input.goalTitle?.slice(0, 26) || 'Career roadmap',
        },
        {
          label: 'Active Stage',
          value: input.activeStageTitle?.slice(0, 22) || 'In Progress',
          detail: 'Log proof on /career',
        },
      ],
      sections: input.nextTaskTitle
        ? [
            {
              title: 'Shortest Path to Done Tonight',
              rows: [
                {
                  label: input.nextTaskTitle,
                  detail: input.activeStageTitle ? `From stage: ${input.activeStageTitle}` : undefined,
                  status: 'open',
                },
              ],
            },
          ]
        : undefined,
      butlerNote:
        'Perfectionism loves to wait until tomorrow; craftsmanship settles for 15 honest minutes tonight. Ship one note, commit, or concept summary and call it a good day.',
      primaryCta: {
        label: 'Log Career Proof →',
        href: viraAppUrl('/career'),
      },
      secondaryCta: {
        label: 'Ask VIRA to Quiz You',
        href: viraAppUrl('/vira'),
      },
      footerNote: `VIRA · Career Continuity · ${ist.dateKey} · Asia/Kolkata`,
    },
  };
}

export function composeFamilyVaultEmail(input: {
  holder: string;
  title: string;
  kindLabel: string;
  dueDate: string;
  daysUntil: number;
  amount: number;
  now?: Date;
}): { subject: string; email: ViraEmailInput } {
  const ist = getIstCalendarContext(input.now);
  const timing =
    input.daysUntil === 0
      ? 'Due Today'
      : input.daysUntil === 1
        ? 'Tomorrow'
        : `In ${input.daysUntil} days`;

  const amountDisplay = input.amount > 0 ? formatInrWhole(input.amount) : 'Check document';
  const tone = input.daysUntil <= 1 ? 'rose' : input.daysUntil <= 7 ? 'amber' : 'emerald';

  return {
    subject: `VIRA · Family Vault: ${input.holder} — ${input.title} (${timing})`,
    email: {
      previewText: `${input.kindLabel} on ${input.dueDate} (${timing}) · ${amountDisplay}.`,
      badge: 'Family Vault',
      timestampLabel: timing,
      tone,
      headline: `${input.holder}: ${input.title}`,
      lead: `${butlerGreeting(ist.minutesOfDay)} Keeping family paperwork calm and predictable: this ${input.kindLabel.toLowerCase()} comes up ${timing.toLowerCase()} (${input.dueDate}).`,
      metrics: [
        {
          label: 'Policy Holder',
          value: input.holder,
          detail: input.kindLabel,
        },
        {
          label: 'Due Date',
          value: input.dueDate,
          detail: timing,
        },
        {
          label: 'Value / Amount',
          value: amountDisplay,
          detail: 'Stored in Family Vault',
        },
      ],
      butlerNote:
        'A quick 2-minute check of the uploaded bond/policy PDF now ensures nominees, bank details, and receipts never turn into a last-minute family scramble.',
      primaryCta: {
        label: 'Open Family Vault →',
        href: viraAppUrl('/family'),
      },
      footerNote: `VIRA · Family Wealth & Bond Vault · ${ist.dateKey} · Asia/Kolkata`,
    },
  };
}
