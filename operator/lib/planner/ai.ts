import { callOpenAI, callOpenAIJson } from '@/lib/ai/openai';
import {
  buildWarRoomAiContext,
  getWarRoomSnapshot,
  istTodayKey,
  listRecentBrainReports,
  saveSecondBrainReport,
} from './db';
import type { BrainVerdictStatus, SecondBrainReport } from './types';

export async function generateSystemDesignDrill(input: {
  title: string;
  stackMapping: string;
  tradeoffs: string;
}): Promise<string> {
  return callOpenAI({
    tier: 'smart',
    temperature: 0.25,
    timeoutMs: 30_000,
    system: `You are a Principal Systems Architect at a top Silicon Valley tech company coaching a C#/.NET + Python Automation engineer preparing for an immediate high-paying job switch.

Generate a crisp, no-BS 45-minute System Design drill for the given topic:
1. **Real Interview Prompt** (1 concrete scenario they will actually get asked)
2. **Architecture Blueprint** (exact components, DB/cache/queue choices, and how it maps cleanly to .NET/C# or Python)
3. **3 Critical Failure Modes & Trade-Offs** (what interviewers probe to separate mid-level from senior)
4. **2 Tough Follow-Up Questions** for them to answer out loud right now.

Keep it sharp, practical, and zero fluff.`,
    user: JSON.stringify(input),
  });
}

export async function stressTestStartupIdea(input: {
  title: string;
  domain: string;
  painPoint: string;
}): Promise<{
  outcomeModel: string;
  moatScore: number;
  aiVerdict: string;
}> {
  const result = await callOpenAIJson<{
    outcomeModel?: string;
    moatScore?: number;
    aiVerdict?: string;
  }>({
    tier: 'smart',
    temperature: 0.25,
    timeoutMs: 30_000,
    system: `You are a brutally honest Y Combinator partner evaluating software startup ideas for 2026–2027, where traditional per-seat CRUD SaaS is eroding and value is shifting to:
- Outcome-based AI workers ("software as a worker")
- Software for agents (MCPs, evals, sandboxes, guardrails, observability)
- System-level ambient workflows (like Wispr Flow eliminating cross-app friction)
- Deep vertical compliance/ops with real system integration

The founder is a C#/.NET + Python automation & systems engineer with 2.5 hrs/day alongside a day job.

Return strict JSON:
{
  "outcomeModel": "1-2 sentences explaining how this should price/deliver outcomes instead of per-seat CRUD",
  "moatScore": number from 1 to 10 (be strict: generic CRUD wrapper = 2-3, defensible system/workflow/data moat = 7-9),
  "aiVerdict": "Concise 4-part critique: (1) Why it survives or dies in 2027, (2) Real buyer & willingness to pay, (3) Biggest risk, (4) Exact 14-day wedge prototype to test in 2.5h/day."
}`,
    user: JSON.stringify(input),
  });

  return {
    outcomeModel: String(result.outcomeModel ?? '').trim(),
    moatScore: Math.min(10, Math.max(1, Math.round(Number(result.moatScore ?? 5)))),
    aiVerdict: String(result.aiVerdict ?? '').trim(),
  };
}

export async function generateDailySprintPlan(userGoalHint?: string): Promise<{
  block1Title: string;
  block2Title: string;
  block3Title: string;
  rationale: string;
}> {
  const contextRaw = await buildWarRoomAiContext();
  const result = await callOpenAIJson<{
    block1Title?: string;
    block2Title?: string;
    block3Title?: string;
    rationale?: string;
  }>({
    tier: 'fast',
    temperature: 0.2,
    timeoutMs: 25_000,
    system: `You are VIRA Chief-of-Staff planning a software engineer's locked 2.5-hour (150 min) daily execution sprint.
Context:
- They work 11:30 AM – 8:30 PM at a C#/.NET + Python automation job and train at the gym 8:00–9:45 AM.
- Immediate priority: Switch to a higher-paying systems/backend role ASAP (System Design + practical coding + targeted applications), while steadily building toward a Silicon Valley-grade post-SaaS software company.
- They must have ZERO decision fatigue at 10:00/10:30 PM.

Return strict JSON:
{
  "block1Title": "60m System Design block (pick from nextSystemDesignTopics in context)",
  "block2Title": "60m Coding / Architecture Proof-of-Work block (specific, concrete deliverable)",
  "block3Title": "30m Job Switch Outreach & YC Signal block (e.g. 5 targeted applies + 1 YC note)",
  "rationale": "1 crisp sentence explaining why these 3 blocks move the needle tonight."
}`,
    user: JSON.stringify({
      userGoalHint: userGoalHint ?? '',
      warRoom: JSON.parse(contextRaw),
    }),
  });

  return {
    block1Title: String(result.block1Title ?? 'System Design Architecture Drill').trim(),
    block2Title: String(result.block2Title ?? 'Build / Code: .NET & Python Systems Practice').trim(),
    block3Title: String(result.block3Title ?? '5 Targeted Applies / Referral DMs + 1 YC Signal Note').trim(),
    rationale: String(result.rationale ?? 'Locked for zero-decision execution.').trim(),
  };
}

export async function runSecondBrainAnalysis(targetDate = istTodayKey()): Promise<SecondBrainReport> {
  const [snap, previousReports] = await Promise.all([
    getWarRoomSnapshot(targetDate),
    listRecentBrainReports(5),
  ]);

  const deterministicWarnings = snap.lifePulse.bluffWarnings;
  const deterministicCarryover = snap.lifePulse.yesterdayAudit.unfinishedCarryover;

  if (!process.env.OPENAI_API_KEY) {
    const verdictStatus: BrainVerdictStatus =
      snap.lifePulse.truthScore < 60
        ? 'bluffing_detected'
        : deterministicCarryover.length >= 3
          ? 'drifting'
          : 'honest_progress';
    const report: SecondBrainReport = {
      date: targetDate,
      truthScore: snap.lifePulse.truthScore,
      verdictStatus,
      morningVerdict: `Gym today: ${snap.lifePulse.gymToday.workingSetsLogged}/${snap.lifePulse.gymToday.targetSetsTotal} sets (${snap.lifePulse.gymToday.volumeKg} kg). Yesterday sprint: ${snap.lifePulse.yesterdayAudit.yesterdaySprintMinutes}m (${snap.lifePulse.yesterdayAudit.yesterdayOutcome}). ${deterministicWarnings[0] || 'Keep logging concrete proof.'}`,
      bluffFlags: deterministicWarnings,
      carryoverLeft: deterministicCarryover,
      todaysNonNegotiables: [
        snap.day.block1Title,
        snap.day.block2Title,
        `Log at least 3 real job applications (today: ${snap.lifePulse.jobsAppliedToday})`,
      ],
      patternAlert: snap.lifePulse.gymToday.topOverloadCue || 'Configure OPENAI_API_KEY for deeper cross-domain Second Brain pattern detection.',
      generatedAt: new Date().toISOString(),
    };
    await saveSecondBrainReport(report);
    return report;
  }

  const ai = await callOpenAIJson<{
    truthScore?: number;
    verdictStatus?: BrainVerdictStatus;
    morningVerdict?: string;
    bluffFlags?: string[];
    carryoverLeft?: string[];
    todaysNonNegotiables?: string[];
    patternAlert?: string;
  }>({
    tier: 'smart',
    temperature: 0.2,
    timeoutMs: 35_000,
    system: `You are VIRA Second Brain — the user's ruthless, truth-obsessed personal Chief of Staff & Life Operating System.
You remember yesterday's promises, compare claims against HARD DATABASE EVIDENCE across every life domain, and detect when the user is genuinely progressing vs bluffing/ticking fake checkboxes.

You are looking at real data for a C#/.NET + Python Automation developer aiming for:
1) Immediate high-paying job switch (System Design + real applications)
2) Strict physical training (Gym OS sets, tonnage kg, bodyweight, sleep — not just "went to gym")
3) 2.5h/day anti-doomscroll build discipline toward a Silicon Valley software company
4) Personal finance & Family Vault responsibility

Return STRICT JSON:
{
  "truthScore": number (0-100, calibrated from deterministic truthScore + multi-day evidence),
  "verdictStatus": "honest_progress" | "drifting" | "bluffing_detected",
  "morningVerdict": "2-3 direct sentences calling out real evidence from yesterday & today (mention exact Gym kg/sets, sprint mins, System Design, or job applies). No sugarcoating.",
  "bluffFlags": ["specific discrepancies where claims or habits don't match real logged data"],
  "carryoverLeft": ["concrete unfinished items from yesterday that must be closed today"],
  "todaysNonNegotiables": ["exactly 3 sharp, measurable actions for today"],
  "patternAlert": "1 crisp cross-domain insight connecting sleep/gym/spending/coding/memory over recent days."
}`,
    user: JSON.stringify({
      today: targetDate,
      todaySprint: snap.day,
      recentDays: snap.recentDays.slice(0, 7),
      lifePulse: snap.lifePulse,
      metrics: snap.metrics,
      previousBrainMemory: previousReports.filter((r) => r.date !== targetDate).slice(0, 3),
    }),
  });

  const validVerdict: BrainVerdictStatus =
    ai.verdictStatus === 'honest_progress' ||
    ai.verdictStatus === 'drifting' ||
    ai.verdictStatus === 'bluffing_detected'
      ? ai.verdictStatus
      : snap.lifePulse.truthScore < 65
        ? 'bluffing_detected'
        : 'drifting';

  const report: SecondBrainReport = {
    date: targetDate,
    truthScore: Math.min(100, Math.max(0, Math.round(Number(ai.truthScore ?? snap.lifePulse.truthScore)))),
    verdictStatus: validVerdict,
    morningVerdict: String(ai.morningVerdict ?? '').trim() || 'Truth audit completed.',
    bluffFlags: Array.isArray(ai.bluffFlags) && ai.bluffFlags.length > 0 ? ai.bluffFlags.map(String) : deterministicWarnings,
    carryoverLeft: Array.isArray(ai.carryoverLeft) && ai.carryoverLeft.length > 0 ? ai.carryoverLeft.map(String) : deterministicCarryover,
    todaysNonNegotiables: Array.isArray(ai.todaysNonNegotiables) ? ai.todaysNonNegotiables.map(String).slice(0, 4) : [],
    patternAlert: String(ai.patternAlert ?? '').trim(),
    generatedAt: new Date().toISOString(),
  };

  await saveSecondBrainReport(report);
  return report;
}

export async function askSecondBrain(question: string): Promise<string> {
  const trimmed = question.trim();
  if (!trimmed) throw new Error('Enter a question for your Second Brain.');
  const [contextRaw, recentReports] = await Promise.all([
    buildWarRoomAiContext(),
    listRecentBrainReports(5),
  ]);
  return callOpenAI({
    tier: 'smart',
    temperature: 0.2,
    timeoutMs: 30_000,
    system: `You are the user's Second Brain inside VIRA War Room.
You have complete visibility into their real Gym OS numbers (sets, tonnage kg, sleep, weight), yesterday's promises vs carryover, 2.5h daily sprint logs, System Design readiness, Job Switch applications, Finance spending, Family Vault alerts, and past Second Brain memory.

Answer directly, citing exact numbers and dates from their personal data. Call out any self-deception kindly but firmly, and give concrete next moves.`,
    user: JSON.stringify({
      question: trimmed,
      warRoomContext: JSON.parse(contextRaw),
      recentBrainMemory: recentReports,
    }),
  });
}
