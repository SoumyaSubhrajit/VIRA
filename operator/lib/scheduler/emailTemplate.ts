import { viraAppUrl } from '@/lib/mail/deliver';
import { renderViraEmail, type RenderedViraEmail, type ViraMailSection, type ViraMailTone } from '@/lib/mail/template';
import { butlerGreeting, getIstCalendarContext } from '@/lib/mail/voice';
import type { ViraMoodReport } from '@/lib/vira/types';

export type MissionEmailKind = 'task' | 'check-in' | 'confirmation';

export interface MissionEmailInput {
  kind: MissionEmailKind;
  eyebrow: string;
  headline: string;
  objective: string;
  timeLabel: string;
  modeLabel: string;
  directive: string;
  details?: string;
  priorityLabel?: string;
  questions?: string[];
  scheduleLabel?: string;
  butlerNote?: string;
  mood?: ViraMoodReport | null;
  progress?: {
    completed: number;
    total: number;
    percent: number;
    items: Array<{
      title: string;
      timeLabel: string;
      status: 'planned' | 'completed' | 'skipped';
      modeLabel: string;
    }>;
  };
  primaryCta?: { label: string; href: string; preserveLabel?: boolean };
  secondaryCta?: { label: string; href: string; preserveLabel?: boolean };
}

export function formatTime12(time: string): string {
  const [hours, minutes] = time.split(':').map(Number);
  const period = hours >= 12 ? 'PM' : 'AM';
  return `${hours % 12 || 12}:${String(minutes).padStart(2, '0')} ${period}`;
}

export async function renderMissionEmail(input: MissionEmailInput): Promise<RenderedViraEmail> {
  const ist = getIstCalendarContext();
  const badge =
    input.kind === 'task'
      ? 'Focus Block'
      : input.kind === 'check-in'
        ? 'Hour Check-In'
        : 'Mail Confirmed';
  const tone: ViraMailTone =
    input.kind === 'check-in' ? 'indigo' : input.kind === 'confirmation' ? 'emerald' : 'blue';

  const sections: ViraMailSection[] = [
    {
      title: `Primary Focus · ${input.eyebrow}`,
      paragraphs: [input.objective, ...(input.details ? [input.details] : [])],
    },
  ];

  if (input.progress && input.progress.items.length > 0) {
    sections.push({
      title: 'Today’s Locked Sequence',
      rows: input.progress.items.map((item) => ({
        label: item.title,
        detail: item.modeLabel,
        right: item.timeLabel,
        status: item.status === 'completed' ? 'done' : item.status === 'skipped' ? 'skipped' : 'open',
      })),
    });
  }

  if (input.questions?.length) {
    sections.push({
      title: 'Honest Quick Audit',
      bullets: input.questions,
    });
  }

  const pct = input.progress ? Math.max(0, Math.min(100, Math.round(input.progress.percent))) : null;

  return renderViraEmail({
    previewText: `${input.objective} (${input.timeLabel})`,
    badge,
    timestampLabel: ist.time12,
    tone,
    headline: input.headline,
    lead: `${butlerGreeting(ist.minutesOfDay)} ${input.directive}`,
    metrics: [
      {
        label: 'Window',
        value: input.timeLabel,
        detail: input.modeLabel,
      },
      {
        label: input.progress ? 'Completed' : 'Priority',
        value: input.progress ? `${input.progress.completed}/${input.progress.total}` : input.priorityLabel || 'Focus',
        detail: input.progress ? `${pct}% done today` : input.modeLabel,
      },
    ],
    progress: input.progress
      ? {
          label: 'Day Plan Completion',
          valueLabel: `${input.progress.completed} of ${input.progress.total} blocks (${pct}%)`,
          percent: pct ?? 0,
          tone,
        }
      : undefined,
    sections,
    butlerNote:
      input.butlerNote ??
      (input.kind === 'check-in'
        ? 'An hour passes quickly when split across five tabs. Pick one block below, silence notifications, and give it clean attention.'
        : 'Start before motivation asks for permission. Momentum usually arrives five minutes after you begin.'),
    mood: input.mood,
    primaryCta: input.primaryCta ?? {
      label: 'Open War Room →',
      href: viraAppUrl('/planner'),
    },
    secondaryCta: input.secondaryCta ?? {
      label: 'Ask VIRA',
      href: viraAppUrl('/vira'),
    },
    footerNote: input.scheduleLabel
      ? `VIRA · War Room · ${input.scheduleLabel}`
      : 'VIRA · War Room · Asia/Kolkata',
  });
}
