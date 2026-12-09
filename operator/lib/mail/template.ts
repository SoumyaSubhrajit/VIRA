import {
  Body,
  Button,
  Column,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Link,
  Preview,
  Row,
  Section,
  Text,
} from '@react-email/components';
import { render } from '@react-email/render';
import * as React from 'react';
import type { ViraMoodReport } from '@/lib/vira/types';

export type ViraMailTone = 'blue' | 'amber' | 'rose' | 'emerald' | 'indigo' | 'slate';

export interface ViraMailMetric {
  label: string;
  value: string;
  detail?: string;
}

export interface ViraMailProgress {
  label: string;
  valueLabel: string;
  percent: number;
  caption?: string;
  tone?: ViraMailTone;
}

export interface ViraMailRowItem {
  label: string;
  detail?: string;
  right?: string;
  accentText?: string;
  status?: 'done' | 'skipped' | 'open' | 'highlight';
}

export interface ViraMailSection {
  title: string;
  paragraphs?: string[];
  bullets?: string[];
  rows?: ViraMailRowItem[];
}

export interface ViraMailCta {
  label: string;
  href: string;
  preserveLabel?: boolean;
}

export interface ViraEmailInput {
  previewText: string;
  badge: string;
  timestampLabel?: string;
  tone?: ViraMailTone;
  headline: string;
  lead: string;
  metrics?: ViraMailMetric[];
  progress?: ViraMailProgress;
  sections?: ViraMailSection[];
  butlerNote?: string;
  mood?: ViraMoodReport | null;
  primaryCta?: ViraMailCta;
  secondaryCta?: ViraMailCta;
  footerNote?: string;
}

export interface RenderedViraEmail {
  html: string;
  text: string;
}

type ToneTokens = {
  accent: string;
  pillBg: string;
  pillText: string;
  pillBorder: string;
  noteBg: string;
  noteBorder: string;
  noteEyebrow: string;
};

const TONE_MAP: Record<ViraMailTone, ToneTokens> = {
  blue: {
    accent: '#007AFF',
    pillBg: '#EFF6FF',
    pillText: '#1D4ED8',
    pillBorder: '#DBEAFE',
    noteBg: '#F0F7FF',
    noteBorder: '#D6E8FF',
    noteEyebrow: '#0369A1',
  },
  amber: {
    accent: '#D97706',
    pillBg: '#FFFBEB',
    pillText: '#B45309',
    pillBorder: '#FDE68A',
    noteBg: '#FFFBEB',
    noteBorder: '#FDE68A',
    noteEyebrow: '#B45309',
  },
  rose: {
    accent: '#E11D48',
    pillBg: '#FFF1F2',
    pillText: '#BE123C',
    pillBorder: '#FECDD3',
    noteBg: '#FFF5F6',
    noteBorder: '#FECDD3',
    noteEyebrow: '#BE123C',
  },
  emerald: {
    accent: '#059669',
    pillBg: '#ECFDF5',
    pillText: '#047857',
    pillBorder: '#A7F3D0',
    noteBg: '#F0FDF4',
    noteBorder: '#BBF7D0',
    noteEyebrow: '#047857',
  },
  indigo: {
    accent: '#4F46E5',
    pillBg: '#EEF2FF',
    pillText: '#4338CA',
    pillBorder: '#C7D2FE',
    noteBg: '#F5F7FF',
    noteBorder: '#D8DFFE',
    noteEyebrow: '#4338CA',
  },
  slate: {
    accent: '#334155',
    pillBg: '#F1F5F9',
    pillText: '#334155',
    pillBorder: '#CBD5E1',
    noteBg: '#F8FAFC',
    noteBorder: '#E2E8F0',
    noteEyebrow: '#475569',
  },
};

const FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

const h = React.createElement;

function buildPlainText(input: ViraEmailInput): string {
  const lines: string[] = [
    `VIRA · ${input.badge}`,
    input.timestampLabel ? input.timestampLabel : '',
    '',
    input.headline,
    input.lead,
  ];

  if (input.metrics?.length) {
    lines.push('');
    for (const metric of input.metrics) {
      lines.push(`${metric.label}: ${metric.value}${metric.detail ? ` (${metric.detail})` : ''}`);
    }
  }

  if (input.progress) {
    lines.push('');
    lines.push(`${input.progress.label}: ${input.progress.valueLabel}`);
    if (input.progress.caption) lines.push(input.progress.caption);
  }

  if (input.sections?.length) {
    for (const section of input.sections) {
      lines.push('');
      lines.push(section.title.toUpperCase());
      for (const p of section.paragraphs ?? []) lines.push(p);
      for (const b of section.bullets ?? []) lines.push(`- ${b}`);
      for (const row of section.rows ?? []) {
        const prefix =
          row.status === 'done'
            ? '[DONE] '
            : row.status === 'skipped'
              ? '[SKIPPED] '
              : row.status === 'open'
                ? '[OPEN] '
                : '';
        lines.push(`${prefix}${row.label}${row.right ? ` · ${row.right}` : ''}`);
        if (row.detail) lines.push(`  ${row.detail}`);
        if (row.accentText) lines.push(`  ${row.accentText}`);
      }
    }
  }

  if (input.butlerNote) {
    lines.push('');
    lines.push(`VIRA'S NOTE: ${input.butlerNote}`);
  }

  if (input.primaryCta) {
    lines.push('');
    lines.push(`${input.primaryCta.label}: ${input.primaryCta.href}`);
  }
  if (input.secondaryCta) {
    lines.push(`${input.secondaryCta.label}: ${input.secondaryCta.href}`);
  }

  if (input.footerNote) {
    lines.push('');
    lines.push(input.footerNote);
  }

  return lines.filter((line, idx, arr) => !(line === '' && arr[idx - 1] === '')).join('\n').trim();
}

function renderMetricsRow(metrics: ViraMailMetric[]): React.ReactNode {
  const children: React.ReactNode[] = [];
  metrics.slice(0, 3).forEach((metric, idx) => {
    if (idx > 0) {
      children.push(h(Column, { key: `sp-${idx}`, style: { width: '10px' } }));
    }
    children.push(
      h(
        Column,
        {
          key: `m-${idx}`,
          style: {
            width: metrics.length === 2 ? '49%' : '32%',
            verticalAlign: 'top',
            backgroundColor: '#F8FAFC',
            border: '1px solid #E6EBF2',
            borderRadius: '14px',
            padding: '13px 14px',
          },
        },
        h(
          Text,
          {
            style: {
              margin: '0 0 4px 0',
              fontSize: '10px',
              fontWeight: '700',
              letterSpacing: '0.08em',
              textTransform: 'uppercase',
              color: '#64748B',
              lineHeight: '1.2',
            },
          },
          metric.label,
        ),
        h(
          Text,
          {
            style: {
              margin: '0',
              fontSize: '18px',
              fontWeight: '700',
              letterSpacing: '-0.02em',
              color: '#0F172A',
              lineHeight: '1.2',
            },
          },
          metric.value,
        ),
        metric.detail
          ? h(
              Text,
              {
                style: {
                  margin: '4px 0 0 0',
                  fontSize: '11.5px',
                  color: '#64748B',
                  lineHeight: '1.35',
                },
              },
              metric.detail,
            )
          : null,
      ),
    );
  });

  return h(
    Section,
    { style: { marginTop: '20px' } },
    h(Row, null, ...children),
  );
}

function renderProgressCard(progress: ViraMailProgress, defaultTone: ViraMailTone): React.ReactNode {
  const pct = Math.max(0, Math.min(100, Math.round(progress.percent)));
  const fillTone = TONE_MAP[progress.tone ?? defaultTone];

  return h(
    Section,
    {
      style: {
        marginTop: '18px',
        backgroundColor: '#F8FAFC',
        border: '1px solid #E6EBF2',
        borderRadius: '14px',
        padding: '14px 16px',
      },
    },
    h(
      Row,
      null,
      h(
        Column,
        { align: 'left' },
        h(
          Text,
          {
            style: {
              margin: '0',
              fontSize: '11.5px',
              fontWeight: '600',
              color: '#475569',
            },
          },
          progress.label,
        ),
      ),
      h(
        Column,
        { align: 'right' },
        h(
          Text,
          {
            style: {
              margin: '0',
              fontSize: '12px',
              fontWeight: '700',
              color: '#0F172A',
            },
          },
          progress.valueLabel,
        ),
      ),
    ),
    h(
      'div',
      {
        style: {
          marginTop: '9px',
          width: '100%',
          height: '8px',
          backgroundColor: '#E2E8F0',
          borderRadius: '999px',
          overflow: 'hidden',
        },
      },
      h('div', {
        style: {
          width: `${pct}%`,
          height: '8px',
          backgroundColor: fillTone.accent,
          borderRadius: '999px',
        },
      }),
    ),
    progress.caption
      ? h(
          Text,
          {
            style: {
              margin: '8px 0 0 0',
              fontSize: '12px',
              color: '#64748B',
              lineHeight: '1.45',
            },
          },
          progress.caption,
        )
      : null,
  );
}

function renderContentSection(
  section: ViraMailSection,
  idx: number,
  tone: ToneTokens,
): React.ReactNode {
  return h(
    Section,
    {
      key: `sec-${idx}`,
      style: {
        marginTop: '16px',
        backgroundColor: '#F8FAFC',
        border: '1px solid #E6EBF2',
        borderRadius: '16px',
        padding: '16px 18px',
      },
    },
    h(
      Text,
      {
        style: {
          margin: '0 0 10px 0',
          fontSize: '10.5px',
          fontWeight: '700',
          letterSpacing: '0.09em',
          textTransform: 'uppercase',
          color: '#64748B',
        },
      },
      section.title,
    ),
    ...(section.paragraphs ?? []).map((p, pIdx) =>
      h(
        Text,
        {
          key: `p-${pIdx}`,
          style: {
            margin: pIdx === 0 ? '0' : '8px 0 0 0',
            fontSize: '13.5px',
            lineHeight: '1.6',
            color: '#334155',
          },
        },
        p,
      ),
    ),
    ...(section.bullets ?? []).map((b, bIdx) =>
      h(
        'div',
        { key: `b-${bIdx}`, style: { marginTop: bIdx === 0 ? '2px' : '7px' } },
        h(
          Row,
          null,
          h(
            Column,
            { style: { width: '16px', verticalAlign: 'top', paddingTop: '6px' } },
            h('div', {
              style: {
                width: '5px',
                height: '5px',
                borderRadius: '999px',
                backgroundColor: tone.accent,
              },
            }),
          ),
          h(
            Column,
            null,
            h(
              Text,
              {
                style: {
                  margin: '0',
                  fontSize: '13.5px',
                  lineHeight: '1.55',
                  color: '#1E293B',
                },
              },
              b,
            ),
          ),
        ),
      ),
    ),
    ...(section.rows ?? []).map((row, rIdx) => {
      const markerColor =
        row.status === 'done'
          ? '#059669'
          : row.status === 'skipped'
            ? '#DC2626'
            : row.status === 'highlight'
              ? tone.accent
              : '#94A3B8';
      const markerChar =
        row.status === 'done'
          ? '✓'
          : row.status === 'skipped'
            ? '×'
            : row.status === 'open'
              ? '○'
              : null;

      return h(
        'div',
        {
          key: `r-${rIdx}`,
          style: {
            paddingTop: rIdx === 0 ? '2px' : '11px',
            paddingBottom: rIdx === (section.rows?.length ?? 1) - 1 ? '0' : '11px',
            borderTop: rIdx === 0 ? 'none' : '1px solid #EAEEF4',
          },
        },
        h(
          Row,
          null,
          markerChar
            ? h(
                Column,
                {
                  style: {
                    width: '20px',
                    verticalAlign: 'top',
                    fontSize: '13px',
                    fontWeight: '700',
                    color: markerColor,
                  },
                },
                markerChar,
              )
            : null,
          h(
            Column,
            { style: { verticalAlign: 'top' } },
            h(
              Text,
              {
                style: {
                  margin: '0',
                  fontSize: '13.5px',
                  fontWeight: '600',
                  color: row.status === 'done' ? '#64748B' : '#0F172A',
                  textDecoration: row.status === 'done' ? 'line-through' : 'none',
                  lineHeight: '1.4',
                },
              },
              row.label,
            ),
            row.detail
              ? h(
                  Text,
                  {
                    style: {
                      margin: '3px 0 0 0',
                      fontSize: '12px',
                      color: '#64748B',
                      lineHeight: '1.45',
                    },
                  },
                  row.detail,
                )
              : null,
            row.accentText
              ? h(
                  Text,
                  {
                    style: {
                      margin: '4px 0 0 0',
                      fontSize: '12px',
                      fontWeight: '600',
                      color: tone.pillText,
                      lineHeight: '1.45',
                    },
                  },
                  row.accentText,
                )
              : null,
          ),
          row.right
            ? h(
                Column,
                { align: 'right', style: { verticalAlign: 'top', paddingLeft: '10px' } },
                h(
                  Text,
                  {
                    style: {
                      margin: '0',
                      fontSize: '12.5px',
                      fontWeight: '600',
                      color: '#334155',
                      whiteSpace: 'nowrap',
                    },
                  },
                  row.right,
                ),
              )
            : null,
        ),
      );
    }),
  );
}

/**
 * Renders VIRA's canonical Apple Light Frosted email card + clean plain-text companion.
 */
export async function renderViraEmail(input: ViraEmailInput): Promise<RenderedViraEmail> {
  const mood = input.mood ?? null;
  const moodToneOverride: ViraMailTone | null =
    mood?.state === 'fierce_push'
      ? 'rose'
      : mood?.state === 'pleading_comeback' || mood?.state === 'worried_care'
        ? 'amber'
        : mood?.state === 'thriving_reward'
          ? 'emerald'
          : null;

  const toneKey = moodToneOverride ?? input.tone ?? 'blue';
  const tone = TONE_MAP[toneKey];

  const canvasBg =
    mood?.state === 'fierce_push'
      ? '#FAF2F4'
      : mood?.state === 'pleading_comeback'
        ? '#FDF7F2'
        : mood?.state === 'worried_care'
          ? '#FBF9F2'
          : mood?.state === 'thriving_reward'
            ? '#F1F8F5'
            : '#F2F4F7';

  const cardBorderColor =
    mood?.state === 'fierce_push'
      ? '#FECDD3'
      : mood?.state === 'pleading_comeback'
        ? '#FED7AA'
        : mood?.state === 'thriving_reward'
          ? '#BBF7D0'
          : '#E3E8EF';

  const ctaBg =
    mood?.state === 'fierce_push'
      ? '#E11D48'
      : mood?.state === 'pleading_comeback'
        ? '#EA580C'
        : mood?.state === 'thriving_reward'
          ? '#059669'
          : '#0F172A';

  const moodBannerStyles =
    mood?.state === 'fierce_push'
      ? { bg: '#FFF1F2', border: '#FDA4AF', eyebrow: '#BE123C' }
      : mood?.state === 'pleading_comeback'
        ? { bg: '#FFF7ED', border: '#FDBA74', eyebrow: '#C2410C' }
        : mood?.state === 'worried_care'
          ? { bg: '#FFFBEB', border: '#FDE68A', eyebrow: '#B45309' }
          : mood?.state === 'thriving_reward'
            ? { bg: '#ECFDF5', border: '#A7F3D0', eyebrow: '#047857' }
            : null;

  const rewardSection: ViraMailSection | null =
    mood?.state === 'thriving_reward' && mood.rewardDrops.length > 0
      ? {
          title: `Discipline Reward · ${mood.rewardDrops.length} Insider Research Drops Unlocked`,
          rows: mood.rewardDrops.map((drop) => ({
            label: `[${drop.category}] ${drop.title}`,
            detail: drop.insight,
            accentText: drop.url ? `Source: ${drop.url}` : undefined,
            status: 'highlight',
          })),
        }
      : null;

  const allSections = [
    ...(input.sections ?? []),
    ...(rewardSection ? [rewardSection] : []),
  ];

  const effectiveInput: ViraEmailInput = {
    ...input,
    sections: allSections,
    butlerNote:
      mood && mood.state !== 'steady'
        ? `${mood.emailBanner}${input.butlerNote ? ` ${input.butlerNote}` : ''}`
        : input.butlerNote,
  };

  const doc = h(
    Html,
    { lang: 'en' },
    h(
      Head,
      null,
      h('meta', { name: 'color-scheme', content: 'light' }),
      h('meta', { name: 'supported-color-schemes', content: 'light' }),
    ),
    h(Preview, null, input.previewText),
    h(
      Body,
      {
        style: {
          margin: '0',
          padding: '28px 12px',
          backgroundColor: canvasBg,
          fontFamily: FONT_STACK,
          color: '#0F172A',
        },
      },
      h(
        Container,
        {
          style: {
            maxWidth: '600px',
            margin: '0 auto',
            backgroundColor: '#FFFFFF',
            border: `1px solid ${cardBorderColor}`,
            borderRadius: '22px',
            boxShadow: '0 14px 36px -14px rgba(15, 23, 42, 0.09), 0 2px 6px rgba(15, 23, 42, 0.04)',
            overflow: 'hidden',
          },
        },
        h('div', {
          style: {
            height: '5px',
            width: '100%',
            backgroundColor: mood?.accentHex ?? tone.accent,
          },
        }),
        h(
          Section,
          { style: { padding: '24px 26px 26px 26px' } },
          h(
            Row,
            null,
            h(
              Column,
              { align: 'left', style: { verticalAlign: 'middle' } },
              h(
                Text,
                {
                  style: {
                    margin: '0',
                    fontSize: '14px',
                    fontWeight: '800',
                    letterSpacing: '0.18em',
                    color: '#0F172A',
                  },
                },
                h('span', {
                  style: {
                    display: 'inline-block',
                    width: '8px',
                    height: '8px',
                    borderRadius: '999px',
                    backgroundColor: mood?.accentHex ?? tone.accent,
                    marginRight: '9px',
                    verticalAlign: 'middle',
                  },
                }),
                'VIRA',
              ),
            ),
            h(
              Column,
              { align: 'right', style: { verticalAlign: 'middle' } },
              h(
                'span',
                {
                  style: {
                    display: 'inline-block',
                    backgroundColor: tone.pillBg,
                    color: tone.pillText,
                    border: `1px solid ${tone.pillBorder}`,
                    borderRadius: '999px',
                    padding: '4px 11px',
                    fontSize: '10.5px',
                    fontWeight: '700',
                    letterSpacing: '0.07em',
                    textTransform: 'uppercase',
                  },
                },
                mood && mood.state !== 'steady' ? `${input.badge} · ${mood.label}` : input.badge,
              ),
              input.timestampLabel
                ? h(
                    Text,
                    {
                      style: {
                        margin: '5px 0 0 0',
                        fontSize: '11px',
                        color: '#64748B',
                      },
                    },
                    input.timestampLabel,
                  )
                : null,
            ),
          ),
          mood && moodBannerStyles
            ? h(
                Section,
                {
                  style: {
                    marginTop: '16px',
                    backgroundColor: moodBannerStyles.bg,
                    border: `1px solid ${moodBannerStyles.border}`,
                    borderRadius: '14px',
                    padding: '13px 16px',
                  },
                },
                h(
                  Text,
                  {
                    style: {
                      margin: '0 0 4px 0',
                      fontSize: '10px',
                      fontWeight: '700',
                      letterSpacing: '0.09em',
                      textTransform: 'uppercase',
                      color: moodBannerStyles.eyebrow,
                    },
                  },
                  mood.label,
                ),
                h(
                  Text,
                  {
                    style: {
                      margin: '0',
                      fontSize: '13.5px',
                      lineHeight: '1.58',
                      color: '#0F172A',
                      fontWeight: '500',
                    },
                  },
                  mood.message,
                ),
              )
            : null,
          h(
            Heading,
            {
              as: 'h1',
              style: {
                margin: '18px 0 8px 0',
                fontSize: '23px',
                lineHeight: '1.25',
                fontWeight: '700',
                letterSpacing: '-0.02em',
                color: '#0F172A',
              },
            },
            input.headline,
          ),
          h(
            Text,
            {
              style: {
                margin: '0',
                fontSize: '15px',
                lineHeight: '1.65',
                color: '#334155',
              },
            },
            input.lead,
          ),
          input.metrics?.length ? renderMetricsRow(input.metrics) : null,
          input.progress ? renderProgressCard(input.progress, toneKey) : null,
          ...allSections.map((sec, idx) => renderContentSection(sec, idx, tone)),
          effectiveInput.butlerNote
            ? h(
                Section,
                {
                  style: {
                    marginTop: '18px',
                    backgroundColor: tone.noteBg,
                    border: `1px solid ${tone.noteBorder}`,
                    borderRadius: '14px',
                    padding: '14px 16px',
                  },
                },
                h(
                  Text,
                  {
                    style: {
                      margin: '0 0 4px 0',
                      fontSize: '10px',
                      fontWeight: '700',
                      letterSpacing: '0.09em',
                      textTransform: 'uppercase',
                      color: tone.noteEyebrow,
                    },
                  },
                  "VIRA's Note",
                ),
                h(
                  Text,
                  {
                    style: {
                      margin: '0',
                      fontSize: '13.5px',
                      lineHeight: '1.58',
                      color: '#1E293B',
                    },
                  },
                  effectiveInput.butlerNote,
                ),
              )
            : null,
          input.primaryCta || input.secondaryCta
            ? h(
                Section,
                { style: { marginTop: '22px' } },
                input.primaryCta
                  ? h(
                      Button,
                      {
                        href: input.primaryCta.href,
                        style: {
                          backgroundColor: ctaBg,
                          color: '#FFFFFF',
                          borderRadius: '999px',
                          padding: '11px 22px',
                          fontSize: '13.5px',
                          fontWeight: '600',
                          textDecoration: 'none',
                          display: 'inline-block',
                          marginRight: input.secondaryCta ? '12px' : '0',
                        },
                      },
                      mood?.state === 'fierce_push' || mood?.state === 'pleading_comeback'
                        ? input.primaryCta.preserveLabel
                          ? input.primaryCta.label
                          : mood.actionLabel
                        : input.primaryCta.label,
                    )
                  : null,
                input.secondaryCta
                  ? h(
                      Link,
                      {
                        href: input.secondaryCta.href,
                        style: {
                          color: tone.accent,
                          fontSize: '13.5px',
                          fontWeight: '600',
                          textDecoration: 'none',
                          display: 'inline-block',
                          padding: '10px 6px',
                        },
                      },
                      input.secondaryCta.label,
                    )
                  : null,
              )
            : null,
          h(Hr, {
            style: {
              borderColor: '#E8EDF4',
              margin: '24px 0 14px 0',
            },
          }),
          h(
            Text,
            {
              style: {
                margin: '0',
                fontSize: '11px',
                lineHeight: '1.55',
                color: '#94A3B8',
              },
            },
            input.footerNote ?? 'VIRA · Personal Chief of Staff · Asia/Kolkata',
          ),
        ),
      ),
    ),
  );

  const html = await render(doc);
  return {
    html,
    text: buildPlainText({
      ...effectiveInput,
      lead: mood && mood.state !== 'steady' ? `[${mood.label}] ${mood.message}\n\n${input.lead}` : input.lead,
    }),
  };
}

/**
 * Tailors an email subject line cleanly to VIRA's current emotional & discipline state.
 */
export function adaptSubjectToMood(subject: string, mood?: ViraMoodReport | null): string {
  if (!mood || mood.state === 'steady') return subject;
  if (mood.state === 'worried_care') return `${subject} · Gentle Check-In`;
  if (mood.state === 'pleading_comeback') return `Please Come Back — ${subject}`;
  if (mood.state === 'fierce_push') return `Action Needed Now — ${subject}`;
  if (mood.state === 'thriving_reward') return `${subject} + Research Drops`;
  return subject;
}

/**
 * Renders clean Apple stationery for human-facing outbound emails drafted via VIRA
 * (without exposing internal dashboard chrome to external recipients).
 */
export async function renderViraLetterEmail(input: {
  subject: string;
  body: string;
}): Promise<RenderedViraEmail> {
  const paragraphs = input.body
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);

  const doc = h(
    Html,
    { lang: 'en' },
    h(
      Head,
      null,
      h('meta', { name: 'color-scheme', content: 'light' }),
    ),
    h(Preview, null, paragraphs[0]?.slice(0, 120) ?? input.subject),
    h(
      Body,
      {
        style: {
          margin: '0',
          padding: '28px 12px',
          backgroundColor: '#F6F7F9',
          fontFamily: FONT_STACK,
          color: '#111827',
        },
      },
      h(
        Container,
        {
          style: {
            maxWidth: '600px',
            margin: '0 auto',
            backgroundColor: '#FFFFFF',
            border: '1px solid #E5E7EB',
            borderRadius: '18px',
            padding: '28px 28px',
          },
        },
        ...(paragraphs.length ? paragraphs : [input.body]).map((para, idx) =>
          h(
            Text,
            {
              key: `lp-${idx}`,
              style: {
                margin: idx === 0 ? '0' : '14px 0 0 0',
                fontSize: '15px',
                lineHeight: '1.7',
                color: '#1F2937',
                whiteSpace: 'pre-line',
              },
            },
            para,
          ),
        ),
      ),
    ),
  );

  const html = await render(doc);
  return { html, text: input.body };
}
