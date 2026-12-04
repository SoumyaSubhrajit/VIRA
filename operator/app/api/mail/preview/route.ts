import { NextRequest, NextResponse } from 'next/server';
import { bearerMatches } from '@/lib/security/safeEqual';
import { getCareerRoadmap } from '@/lib/careerRoadmap';
import { getFinanceData } from '@/lib/financeData';
import { getGymOsSnapshot } from '@/lib/gym/db';
import { buildGymEmailPayload } from '@/lib/gym/reminders';
import {
  composeBudgetThresholdEmail,
  composeCareerStreakEmail,
  composeDailyFinanceEmail,
  composeFamilyVaultEmail,
  composeMorningBriefingEmail,
} from '@/lib/mail/composers';
import { sendViraMail } from '@/lib/mail/deliver';
import { adaptSubjectToMood, renderViraEmail } from '@/lib/mail/template';
import { getIstCalendarContext } from '@/lib/mail/voice';
import { getWarRoomSnapshot } from '@/lib/planner/db';
import { renderMissionEmail } from '@/lib/scheduler/emailTemplate';
import { getViraMoodReport } from '@/lib/vira/mood';
import type { ViraMoodState } from '@/lib/vira/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type PreviewKind =
  | 'budget'
  | 'briefing'
  | 'daily_finance'
  | 'gym'
  | 'warroom'
  | 'career'
  | 'family';

type PreviewMood = 'auto' | ViraMoodState;

const ALL_KINDS: Array<{ id: PreviewKind; label: string }> = [
  { id: 'budget', label: 'Finance Watch (80%)' },
  { id: 'briefing', label: 'Morning Briefing' },
  { id: 'daily_finance', label: 'Daily Ledger' },
  { id: 'gym', label: 'Gym OS Briefing' },
  { id: 'warroom', label: 'War Room Check-In' },
  { id: 'career', label: 'Career Streak' },
  { id: 'family', label: 'Family Vault' },
];

const ALL_MOODS: Array<{ id: PreviewMood; label: string }> = [
  { id: 'auto', label: 'Live Auto' },
  { id: 'worried_care', label: '1–2 Skips (Worried Care)' },
  { id: 'pleading_comeback', label: '3–4 Skips (Come Back Plea)' },
  { id: 'fierce_push', label: '5+ Skips (Fierce Push)' },
  { id: 'thriving_reward', label: 'Peak Discipline (Rewards)' },
  { id: 'steady', label: 'Steady Butler' },
];

async function renderPreviewForKind(kind: PreviewKind, moodParam: PreviewMood = 'auto') {
  const now = new Date();
  const ist = getIstCalendarContext(now);
  const mood = await getViraMoodReport({
    forceState: moodParam === 'auto' ? undefined : moodParam,
    generateRewards: true,
    now,
  });

  if (kind === 'budget') {
    const finance = await getFinanceData('default-user').catch(() => null);
    const totalSpent = finance && finance.totalSpent > 0 ? finance.totalSpent : 50673;
    const totalBudget = finance && finance.totalBudget > 0 ? finance.totalBudget : 63000;
    const categories = finance?.categories?.length
      ? finance.categories
      : [
          { name: 'Food & Drinks', spent: 18420, budget: 15000 },
          { name: 'Transfers & P2P', spent: 14200, budget: 10000 },
          { name: 'Bill', spent: 11250, budget: 15000 },
        ];
    const composed = composeBudgetThresholdEmail({
      month: finance?.month ?? 'November 2026',
      totalSpent,
      totalBudget,
      categories,
      liquidBalance: finance?.liquidBalance,
      now,
    });
    const rendered = await renderViraEmail({ ...composed.email, mood });
    return { subject: adaptSubjectToMood(composed.subject, mood), mood, ...rendered };
  }

  if (kind === 'daily_finance') {
    const composed = composeDailyFinanceEmail({
      day: ist.dateKey,
      spentToday: 1480,
      txCount: 4,
      dailyLimit: 2000,
      latestAt: now.toISOString(),
      monthSpent: 50673,
      monthBudget: 63000,
      monthLabel: 'November 2026',
      unreviewedCount: 2,
      now,
    });
    const rendered = await renderViraEmail({ ...composed.email, mood });
    return { subject: adaptSubjectToMood(composed.subject, mood), mood, ...rendered };
  }

  if (kind === 'briefing') {
    const [gym, roadmap, finance, warRoom] = await Promise.all([
      getGymOsSnapshot(ist.dateKey).catch(() => null),
      getCareerRoadmap().catch(() => null),
      getFinanceData('default-user').catch(() => null),
      getWarRoomSnapshot(ist.dateKey).catch(() => null),
    ]);
    const todayGym = gym?.week.find((w) => w.date === ist.dateKey);
    const composed = composeMorningBriefingEmail({
      dateKey: ist.dateKey,
      briefBullets: [
        `Movement: ${todayGym ? `${todayGym.template.name} queued at ${gym?.profile.trainingStartTime}` : 'Legs & Core queued — keep knees warm.'}`,
        'War Room: 60m System Design + 60m .NET Concurrency sprint locked in tonight.',
        `Career: ${roadmap ? `${roadmap.overallProgressPct}% roadmap progress` : 'Senior .NET + AI Systems sprint'} — keep daily proof unbroken.`,
        `Money: ${finance ? `₹${finance.totalSpent.toLocaleString('en-IN')} / ₹${finance.totalBudget.toLocaleString('en-IN')} this month` : '₹50,673 / ₹63,000 spent'} — steady discretionary taps today.`,
      ],
      gymLabel: todayGym ? `${todayGym.template.name} (${todayGym.weekday})` : 'Legs (Lower Power)',
      plannedTasks: [
        { startTime: '21:40', title: 'System Design: Rate Limiter & Back-of-Envelope' },
        { startTime: '22:40', title: '.NET & Python Concurrency Lab' },
        { startTime: '23:40', title: '5 Targeted Referral DMs' },
      ],
      careerStreak: 6,
      careerStage: roadmap?.stages.find((s) => s.id === roadmap.activeStageId)?.title ?? 'Distributed Systems',
      warRoomScore: warRoom
        ? `Truth Score ${warRoom.brainReport?.truthScore ?? warRoom.lifePulse.truthScore}%`
        : '7d streak building',
      financeSummary: finance
        ? { spent: finance.totalSpent, budget: finance.totalBudget, liquidBalance: finance.liquidBalance }
        : { spent: 50673, budget: 63000 },
      marketSignal: {
        title: 'AI Infrastructure Hiring Wave',
        note: 'Backend + agent-orchestration roles in Bengaluru & remote are indexing heavily on real telemetry projects.',
      },
      now,
    });
    const rendered = await renderViraEmail({ ...composed.email, mood });
    return { subject: adaptSubjectToMood(composed.subject, mood), mood, ...rendered };
  }

  if (kind === 'gym') {
    const gym = await getGymOsSnapshot(ist.dateKey);
    const { subject, emailInput } = await buildGymEmailPayload('briefing', gym, now, mood);
    const rendered = await renderViraEmail(emailInput);
    return { subject, mood, ...rendered };
  }

  if (kind === 'warroom') {
    const rendered = await renderMissionEmail({
      kind: 'check-in',
      eyebrow: 'Hourly Pulse',
      headline: 'Quick check-in on the hour.',
      objective: 'System Design: Distributed Rate Limiter + Write-Up',
      timeLabel: '9:40 PM — 10:40 PM',
      modeLabel: 'Builder',
      priorityLabel: 'P1',
      directive:
        'Checking in quietly: your primary deep-work block is live. Protect focus for 45 clean minutes before checking messages.',
      progress: {
        completed: 1,
        total: 3,
        percent: 33,
        items: [
          { title: 'Warm-up + Mobility & Legs Session', timeLabel: '7:15 AM — 8:45 AM', status: 'completed', modeLabel: 'Free Self' },
          { title: 'System Design: Rate Limiter Write-Up', timeLabel: '9:40 PM — 10:40 PM', status: 'planned', modeLabel: 'Builder' },
          { title: '5 Targeted Referral Outreaches', timeLabel: '11:10 PM — 11:40 PM', status: 'planned', modeLabel: 'Builder' },
        ],
      },
      questions: [
        'What actually moved forward in the last 60 minutes?',
        'What single deliverable finishes this next hour cleanly?',
      ],
      mood,
      scheduleLabel: `Locked plan ${ist.dateKey} · Asia/Kolkata`,
    });
    return {
      subject: adaptSubjectToMood('VIRA · 10:00 PM Check-In (33% complete)', mood),
      mood,
      ...rendered,
    };
  }

  if (kind === 'career') {
    const composed = composeCareerStreakEmail({
      streakDays: 8,
      activeStageTitle: 'Backend Scale & Resilience',
      nextTaskTitle: 'Document idempotent webhook retry pattern from Operator',
      goalTitle: 'Senior Systems Engineer',
      now,
    });
    const rendered = await renderViraEmail({ ...composed.email, mood });
    return { subject: adaptSubjectToMood(composed.subject, mood), mood, ...rendered };
  }

  const composed = composeFamilyVaultEmail({
    holder: 'Mummy',
    title: 'LIC Jeevan Anand Maturity Bond',
    kindLabel: 'Bond / Policy Maturity',
    dueDate: ist.dateKey,
    daysUntil: 7,
    amount: 250000,
    now,
  });
  const rendered = await renderViraEmail({ ...composed.email, mood });
  return { subject: adaptSubjectToMood(composed.subject, mood), mood, ...rendered };
}

function escapeAttr(val: string): string {
  return val
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export async function GET(request: NextRequest) {
  const rawKind = request.nextUrl.searchParams.get('kind') ?? 'budget';
  const rawMood = request.nextUrl.searchParams.get('mood') ?? 'auto';
  const kind: PreviewKind = ALL_KINDS.some((k) => k.id === rawKind)
    ? (rawKind as PreviewKind)
    : 'budget';
  const moodParam: PreviewMood = ALL_MOODS.some((m) => m.id === rawMood)
    ? (rawMood as PreviewMood)
    : 'auto';
  const format = request.nextUrl.searchParams.get('format');

  const rendered = await renderPreviewForKind(kind, moodParam);

  if (format === 'raw') {
    return new NextResponse(rendered.html, {
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }

  const tabs = ALL_KINDS.map((item) => {
    const active = item.id === kind;
    return `<a href="/api/mail/preview?kind=${item.id}&mood=${moodParam}" style="padding:7px 13px;border-radius:999px;font-size:12px;font-weight:600;text-decoration:none;border:1px solid ${active ? '#0F172A' : '#E2E8F0'};background:${active ? '#0F172A' : '#FFFFFF'};color:${active ? '#FFFFFF' : '#334155'};">${escapeAttr(item.label)}</a>`;
  }).join('');

  const moodTabs = ALL_MOODS.map((m) => {
    const active = m.id === moodParam;
    return `<a href="/api/mail/preview?kind=${kind}&mood=${m.id}" style="padding:6px 12px;border-radius:999px;font-size:11.5px;font-weight:600;text-decoration:none;border:1px solid ${active ? rendered.mood.accentHex : '#E2E8F0'};background:${active ? rendered.mood.accentHex : '#FFFFFF'};color:${active ? '#FFFFFF' : '#334155'};">${escapeAttr(m.label)}</a>`;
  }).join('');

  const page = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>VIRA Mail Studio · Preview</title>
  </head>
  <body style="margin:0;background:#EEF2F6;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Display','Segoe UI',sans-serif;color:#0F172A;">
    <div style="max-width:880px;margin:0 auto;padding:24px 16px;">
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px;">
        <div>
          <div style="font-size:11px;font-weight:700;letter-spacing:0.14em;color:#64748B;">VIRA MAIL STUDIO · ${escapeAttr(rendered.mood.label.toUpperCase())}</div>
          <h1 style="margin:4px 0 0;font-size:19px;font-weight:700;">Subject: ${escapeAttr(rendered.subject)}</h1>
        </div>
        <button id="sendTestBtn" style="padding:10px 18px;border-radius:999px;border:none;background:${rendered.mood.accentHex};color:#FFFFFF;font-size:13px;font-weight:600;cursor:pointer;">
          Send Sample to My Gmail
        </button>
      </div>
      <div id="statusMsg" style="margin-bottom:12px;font-size:13px;color:#047857;display:none;"></div>
      <div style="display:flex;flex-wrap:wrap;gap:7px;margin-bottom:10px;">${tabs}</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:16px;align-items:center;"><span style="font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;letter-spacing:0.06em;margin-right:4px;">VIRA Mood:</span>${moodTabs}</div>
      <iframe title="VIRA Email Preview" src="/api/mail/preview?kind=${kind}&mood=${moodParam}&format=raw" style="width:100%;height:820px;border:1px solid #DDE3EC;border-radius:20px;background:#F2F4F7;"></iframe>
    </div>
    <script>
      const btn = document.getElementById('sendTestBtn');
      const status = document.getElementById('statusMsg');
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        btn.textContent = 'Sending...';
        status.style.display = 'none';
        try {
          const res = await fetch('/api/mail/preview', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ kind: '${kind}', mood: '${moodParam}' })
          });
          const data = await res.json();
          status.style.display = 'block';
          status.style.color = res.ok && data.sent ? '#047857' : '#BE123C';
          status.textContent = res.ok && data.sent
            ? 'Sent "' + data.subject + '" via ' + (data.provider || 'mail') + ' to ' + data.recipient + '.'
            : (data.error || 'Could not deliver sample email.');
        } catch (err) {
          status.style.display = 'block';
          status.style.color = '#BE123C';
          status.textContent = 'Network error sending test email.';
        } finally {
          btn.disabled = false;
          btn.textContent = 'Send Sample to My Gmail';
        }
      });
    </script>
  </body>
</html>`;

  return new NextResponse(page, {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

export async function POST(request: NextRequest) {
  const secret = process.env.SCHEDULER_SECRET || process.env.CRON_SECRET;
  const authHeader = request.headers.get('authorization');
  if (process.env.NODE_ENV === 'production' && (!secret || !bearerMatches(authHeader, secret))) {
    return NextResponse.json({ error: 'Unauthorized in production.' }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as { kind?: string; mood?: string };
  const kind: PreviewKind = ALL_KINDS.some((k) => k.id === body.kind)
    ? (body.kind as PreviewKind)
    : 'budget';
  const moodParam: PreviewMood = ALL_MOODS.some((m) => m.id === body.mood)
    ? (body.mood as PreviewMood)
    : 'auto';

  const rendered = await renderPreviewForKind(kind, moodParam);
  const result = await sendViraMail({
    subject: `[SAMPLE] ${rendered.subject}`,
    html: rendered.html,
    text: rendered.text,
  });

  return NextResponse.json({
    ok: result.sent,
    kind,
    mood: rendered.mood.state,
    subject: rendered.subject,
    ...result,
  }, { status: result.sent ? 200 : 400 });
}
