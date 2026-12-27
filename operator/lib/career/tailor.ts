import crypto from 'crypto';
import { callOpenAIJson } from '@/lib/ai/openai';
import { sendViraMail, viraAppUrl, type ViraMailDispatchResult } from '@/lib/mail/deliver';
import {
  createJobApplication,
  istTodayKey,
  listJobApplications,
  updateJobApplicationStatus,
} from '@/lib/planner/db';
import type { JobApplicationStatus } from '@/lib/planner/types';
import { getSchedulerDb } from '@/lib/scheduler/db';
import {
  analyzeBestStrategy,
  computePostingTiming,
  getCareerJobRadar,
  isCareerJobRadarStale,
  refreshCareerJobRadar,
  type CareerJobListing,
  type JobTrack,
} from './jobRadar';
import { buildLinkedInTargets, type LinkedInTargetLinks } from './linkedin';
import { TRACK_TEMPLATES, VERIFIED_RESUME } from './resumeCore';

export type PacketStatus = 'ready_to_submit' | 'applied' | 'interview' | 'offer' | 'rejected';

export interface TailoredQaItem {
  question: string;
  answer: string;
}

export interface TailoredResumePacket {
  id: string;
  jobId: string;
  company: string;
  role: string;
  location: string;
  source: string;
  url: string;
  track: JobTrack;
  atsScore: number;
  matchedKeywords: string[];
  missingKeywords: string[];
  tailoredHeadline: string;
  tailoredSummary: string;
  tailoredSkills: Array<{ label: string; items: string[] }>;
  leadBullets: string[];
  assocBullets: string[];
  qa: TailoredQaItem[];
  outreachDm: string;
  jdSnippet: string;
  postingTiming: string;
  bestStrategy: string;
  linkedinRequested: boolean;
  linkedinRequestedAt: string;
  linkedin: LinkedInTargetLinks;
  usedAi: boolean;
  status: PacketStatus;
  applicationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CareerMilestone {
  id: string;
  label: string;
  current: number;
  target: number;
  pct: number;
  done: boolean;
  detail: string;
}

export interface CareerDailySummary {
  dateKey: string;
  appsToday: number;
  appsTarget: number;
  linkedinToday: number;
  linkedinTarget: number;
  readyPacketsCount: number;
  autoBatchSentToday: boolean;
  submittedTotal: number;
  linkedinTotal: number;
  interviewsTotal: number;
  offersTotal: number;
  milestones: CareerMilestone[];
}

export interface TailorJobInput {
  jobId?: string;
  company?: string;
  role?: string;
  location?: string;
  source?: string;
  url?: string;
  jdText?: string;
  track?: JobTrack;
  postedAt?: string;
  postingTiming?: string;
  bestStrategy?: string;
  salaryHint?: string;
  allowAi?: boolean;
}

export interface BatchPrepareResult {
  preparedCount: number;
  aiTailoredCount: number;
  distinctCompanies: number;
  packets: TailoredResumePacket[];
  emailResult?: ViraMailDispatchResult;
}

interface PacketRow {
  id: string;
  job_id: string;
  company: string;
  role: string;
  location: string;
  source: string;
  url: string;
  normalized_url: string;
  track: JobTrack;
  ats_score: number;
  matched_keywords_json: string;
  missing_keywords_json: string;
  tailored_headline: string;
  tailored_summary: string;
  tailored_skills_json: string;
  lead_bullets_json: string;
  assoc_bullets_json: string;
  tailored_qa_json: string;
  outreach_dm: string;
  jd_snippet: string;
  posting_timing?: string;
  best_strategy?: string;
  linkedin_requested?: number;
  linkedin_requested_at?: string;
  used_ai: number;
  status: PacketStatus;
  application_id: string | null;
  created_at: string;
  updated_at: string;
}

const TRACK_LABELS: Record<JobTrack, string> = {
  dotnet_fullstack: '.NET / Full-Stack',
  automation_sdet: 'Automation / SDET',
  backend_ai: 'Backend / AI',
};

const KNOWN_INDUSTRY_KEYWORDS: Array<{ label: string; pattern: RegExp; verified: boolean }> = [
  { label: 'C#', pattern: /(?:^|[^a-z0-9])c#(?=$|[^a-z0-9])/i, verified: true },
  { label: '.NET Core', pattern: /(?:^|[^a-z0-9])(?:\.net|asp\.net|ef core)(?=$|[^a-z0-9])/i, verified: true },
  { label: 'Python', pattern: /\bpython\b/i, verified: true },
  { label: 'React.js', pattern: /\breact(?:\.?js)?\b/i, verified: true },
  { label: 'Node.js', pattern: /\bnode(?:\.?js)?\b/i, verified: true },
  { label: 'JavaScript', pattern: /\bjavascript\b/i, verified: true },
  { label: 'TypeScript', pattern: /\btypescript\b/i, verified: false },
  { label: 'RESTful APIs', pattern: /\b(?:rest(?:ful)?\s*apis?|microservices?)\b/i, verified: true },
  { label: 'MongoDB', pattern: /\bmongodb\b/i, verified: true },
  { label: 'Redis', pattern: /\bredis\b/i, verified: true },
  { label: 'SQL / MySQL', pattern: /\b(?:sql|mysql|mssql|postgres)\b/i, verified: true },
  { label: 'Playwright', pattern: /\bplaywright\b/i, verified: true },
  { label: 'Selenium', pattern: /\bselenium\b/i, verified: true },
  { label: 'Cucumber / BDD', pattern: /\b(?:cucumber|bdd)\b/i, verified: true },
  { label: 'CI/CD', pattern: /\b(?:ci\/cd|github actions|jenkins)\b/i, verified: true },
  { label: 'Docker', pattern: /\bdocker\b/i, verified: true },
  { label: 'LLM / AI Agents', pattern: /\b(?:llm|gpt|openai|agentic|rag|ai)\b/i, verified: true },
  { label: 'Java', pattern: /\bjava\b/i, verified: true },
  { label: 'AWS', pattern: /\baws\b/i, verified: false },
  { label: 'Azure', pattern: /\bazure\b/i, verified: false },
  { label: 'Kubernetes', pattern: /\bkubernetes|k8s\b/i, verified: false },
  { label: 'Go / Golang', pattern: /\b(?:golang|go developer)\b/i, verified: false },
  { label: 'Kafka', pattern: /\bkafka\b/i, verified: false },
  { label: 'GraphQL', pattern: /\bgraphql\b/i, verified: false },
];

let initialized: Promise<void> | null = null;

export async function ensureTailorTables(): Promise<void> {
  if (initialized) return initialized;
  initialized = (async () => {
    const db = await getSchedulerDb();
    if (process.env.TURSO_DATABASE_URL) {
      try {
        await db
          .prepare('SELECT id, posting_timing, best_strategy, linkedin_requested, linkedin_requested_at FROM career_tailored_packets LIMIT 1')
          .get();
        return;
      } catch {
        // fall through to DDL / migration
      }
    }
    await db.exec(`
      CREATE TABLE IF NOT EXISTS career_tailored_packets (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL DEFAULT '',
        company TEXT NOT NULL,
        role TEXT NOT NULL,
        location TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT 'Direct JD',
        url TEXT NOT NULL DEFAULT '',
        normalized_url TEXT NOT NULL DEFAULT '',
        track TEXT NOT NULL,
        ats_score INTEGER NOT NULL DEFAULT 0,
        matched_keywords_json TEXT NOT NULL DEFAULT '[]',
        missing_keywords_json TEXT NOT NULL DEFAULT '[]',
        tailored_headline TEXT NOT NULL,
        tailored_summary TEXT NOT NULL,
        tailored_skills_json TEXT NOT NULL DEFAULT '[]',
        lead_bullets_json TEXT NOT NULL DEFAULT '[]',
        assoc_bullets_json TEXT NOT NULL DEFAULT '[]',
        tailored_qa_json TEXT NOT NULL DEFAULT '[]',
        outreach_dm TEXT NOT NULL DEFAULT '',
        jd_snippet TEXT NOT NULL DEFAULT '',
        posting_timing TEXT NOT NULL DEFAULT '',
        best_strategy TEXT NOT NULL DEFAULT '',
        linkedin_requested INTEGER NOT NULL DEFAULT 0,
        linkedin_requested_at TEXT NOT NULL DEFAULT '',
        used_ai INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'ready_to_submit',
        application_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_tailor_norm_url
        ON career_tailored_packets(normalized_url);

      CREATE INDEX IF NOT EXISTS idx_tailor_updated
        ON career_tailored_packets(updated_at DESC);
    `);
    for (const colSql of [
      "ALTER TABLE career_tailored_packets ADD COLUMN posting_timing TEXT NOT NULL DEFAULT ''",
      "ALTER TABLE career_tailored_packets ADD COLUMN best_strategy TEXT NOT NULL DEFAULT ''",
      "ALTER TABLE career_tailored_packets ADD COLUMN linkedin_requested INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE career_tailored_packets ADD COLUMN linkedin_requested_at TEXT NOT NULL DEFAULT ''",
    ]) {
      await db.exec(colSql).catch(() => null);
    }
  })();
  return initialized;
}

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function inferRemoteBucket(location: string): CareerJobListing['remoteType'] {
  if (/\b(india|bengaluru|bangalore|pune|hyderabad|chennai|gurgaon|gurugram|noida|delhi|mumbai|odisha|bhubaneswar)\b/i.test(location)) {
    return 'India / Hybrid';
  }
  if (/\b(apac|asia)\b/i.test(location)) {
    return 'APAC / Remote';
  }
  return 'Global Remote';
}

function mapPacket(row: PacketRow): TailoredResumePacket {
  const atsScore = Number(row.ats_score ?? 0);
  const remoteType = inferRemoteBucket(row.location);
  const fallbackStrategy = analyzeBestStrategy({
    remoteType,
    track: row.track,
    timingBucket: 'this_week',
    matchScore: atsScore,
  });
  return {
    id: row.id,
    jobId: row.job_id,
    company: row.company,
    role: row.role,
    location: row.location,
    source: row.source,
    url: row.url,
    track: row.track,
    atsScore,
    matchedKeywords: safeJson<string[]>(row.matched_keywords_json, []),
    missingKeywords: safeJson<string[]>(row.missing_keywords_json, []),
    tailoredHeadline: row.tailored_headline,
    tailoredSummary: row.tailored_summary,
    tailoredSkills: safeJson<Array<{ label: string; items: string[] }>>(row.tailored_skills_json, []),
    leadBullets: safeJson<string[]>(row.lead_bullets_json, []),
    assocBullets: safeJson<string[]>(row.assoc_bullets_json, []),
    qa: safeJson<TailoredQaItem[]>(row.tailored_qa_json, []),
    outreachDm: row.outreach_dm,
    jdSnippet: row.jd_snippet,
    postingTiming: row.posting_timing?.trim() || 'Active posting',
    bestStrategy: row.best_strategy?.trim() || fallbackStrategy,
    linkedinRequested: Number(row.linkedin_requested ?? 0) === 1,
    linkedinRequestedAt: row.linkedin_requested_at?.trim() || '',
    linkedin: buildLinkedInTargets({
      company: row.company,
      role: row.role,
      track: row.track,
      location: row.location,
    }),
    usedAi: Number(row.used_ai) === 1,
    status: row.status,
    applicationId: row.application_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function normalizeJobKey(url: string, company: string, role: string): string {
  const trimmedUrl = url.trim().toLowerCase().replace(/\/+$/, '');
  if (trimmedUrl && /^https?:\/\//i.test(trimmedUrl)) {
    return trimmedUrl;
  }
  const slug = `${company.trim().toLowerCase()}::${role.trim().toLowerCase()}`.replace(/\s+/g, ' ');
  return `manual:${crypto.createHash('md5').update(slug).digest('hex').slice(0, 16)}`;
}

function stripHtml(raw: string): string {
  return raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host.startsWith('192.168.') ||
      host.startsWith('10.') ||
      host.endsWith('.local')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Best-effort public JD extractor: uses Greenhouse/Lever JSON endpoints when URL matches,
 * otherwise parses schema.org JobPosting JSON-LD or readable page text.
 */
export async function extractJdFromUrl(rawUrl: string): Promise<{
  title?: string;
  company?: string;
  location?: string;
  jdText: string;
}> {
  if (!isSafeExternalUrl(rawUrl)) return { jdText: '' };

  try {
    const parsed = new URL(rawUrl);

    // Greenhouse direct JSON fetch: https://boards.greenhouse.io/<slug>/jobs/<id> or job-boards.greenhouse.io/<slug>/jobs/<id>
    const ghMatch = rawUrl.match(/greenhouse\.io\/([a-z0-9_-]+)\/jobs\/(\d+)/i);
    if (ghMatch) {
      const apiRes = await fetch(
        `https://boards-api.greenhouse.io/v1/boards/${ghMatch[1]}/jobs/${ghMatch[2]}`,
        { signal: AbortSignal.timeout(5000) },
      );
      if (apiRes.ok) {
        const data = (await apiRes.json()) as {
          title?: string;
          content?: string;
          location?: { name?: string };
        };
        const text = stripHtml(data.content || '').slice(0, 3500);
        if (text.length > 40) {
          return {
            title: data.title,
            location: data.location?.name,
            jdText: text,
          };
        }
      }
    }

    // Lever direct JSON fetch: https://jobs.lever.co/<slug>/<uuid>
    const leverMatch = rawUrl.match(/jobs\.lever\.co\/([a-z0-9_-]+)\/([a-f0-9-]{8,})/i);
    if (leverMatch) {
      const apiRes = await fetch(
        `https://api.lever.co/v0/postings/${leverMatch[1]}/${leverMatch[2]}`,
        { signal: AbortSignal.timeout(5000) },
      );
      if (apiRes.ok) {
        const data = (await apiRes.json()) as {
          text?: string;
          descriptionPlain?: string;
          lists?: Array<{ text?: string; content?: string }>;
          categories?: { location?: string };
        };
        const listText = (data.lists ?? [])
          .map((l) => `${l.text ?? ''}: ${stripHtml(l.content ?? '')}`)
          .join(' ');
        const combined = `${data.descriptionPlain ?? ''} ${listText}`.trim().slice(0, 3500);
        if (combined.length > 40) {
          return {
            title: data.text,
            location: data.categories?.location,
            jdText: combined,
          };
        }
      }
    }

    // Fallback: HTML page + JSON-LD JobPosting
    const res = await fetch(parsed.toString(), {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; VIRA-Career-Studio/1.0)',
        Accept: 'text/html,application/xhtml+xml',
      },
      signal: AbortSignal.timeout(5500),
    });
    if (!res.ok) return { jdText: '' };
    const html = await res.text();

    const ldMatches = [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
    for (const m of ldMatches) {
      try {
        const json = JSON.parse(m[1]) as Record<string, unknown>;
        const items = Array.isArray(json) ? json : [json];
        for (const item of items) {
          if (item && item['@type'] === 'JobPosting') {
            const desc = stripHtml(String(item.description ?? '')).slice(0, 3500);
            const org = item.hiringOrganization as { name?: string } | undefined;
            return {
              title: typeof item.title === 'string' ? item.title : undefined,
              company: org?.name,
              jdText: desc,
            };
          }
        }
      } catch {
        // ignore invalid JSON-LD
      }
    }

    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    return {
      title: titleMatch ? stripHtml(titleMatch[1]).slice(0, 120) : undefined,
      jdText: stripHtml(html).slice(0, 2800),
    };
  } catch {
    return { jdText: '' };
  }
}

export function inferTrackFromText(text: string): JobTrack {
  if (/(?:^|[^a-z0-9])(?:\.net|c#|csharp|asp\.net|ef core)(?=$|[^a-z0-9])/i.test(text)) {
    return 'dotnet_fullstack';
  }
  if (/\b(playwright|selenium|sdet|qa automation|test automation|cucumber)\b/i.test(text)) {
    return 'automation_sdet';
  }
  return 'backend_ai';
}

export function analyzeAtsKeywords(
  jdText: string,
  roleTitle: string,
  track: JobTrack,
): { matchedKeywords: string[]; missingKeywords: string[]; atsScore: number } {
  const hay = `${roleTitle} ${jdText}`;
  const matched: string[] = [];
  const missing: string[] = [];

  for (const kw of KNOWN_INDUSTRY_KEYWORDS) {
    if (kw.pattern.test(hay)) {
      if (kw.verified) matched.push(kw.label);
      else missing.push(kw.label);
    }
  }

  // Ensure baseline track terms appear cleanly even on short ATS stubs
  if (matched.length === 0) {
    if (track === 'dotnet_fullstack') matched.push('C#', '.NET Core', 'React.js', 'RESTful APIs');
    else if (track === 'automation_sdet') matched.push('Playwright', 'Selenium', 'CI/CD', 'Python');
    else matched.push('Python', 'Node.js', 'LLM / AI Agents', 'RESTful APIs');
  }

  const base = 58 + matched.length * 7 - missing.length * 5;
  const atsScore = Math.max(42, Math.min(96, base));

  return {
    matchedKeywords: [...new Set(matched)].slice(0, 12),
    missingKeywords: [...new Set(missing)].slice(0, 8),
    atsScore,
  };
}

function buildFallbackQa(company: string, role: string, track: JobTrack): TailoredQaItem[] {
  const trackText =
    track === 'dotnet_fullstack'
      ? 'C# / ASP.NET Core microservices, React dashboards, and MongoDB/Redis optimization'
      : track === 'automation_sdet'
        ? 'Playwright / Selenium / Cucumber BDD frameworks integrated into CI/CD plus Python/C# API automation'
        : 'agentic GPT decision workflows, Python/Node.js REST microservices, and full-stack delivery';

  return [
    {
      question: `Why are you a strong fit for ${role} at ${company}?`,
      answer: `I bring 2.5+ years of hands-on production experience building ${trackText} at Advance Tech, including automations that cut manual verification workloads by ~80%.`,
    },
    {
      question: 'What is one high-impact system you delivered end-to-end?',
      answer: `As Software Developer (Sole Full-Stack Lead) at Advance Tech, I architected an AI-assisted enterprise platform unifying billing, claims, and policy workflows with sub-second MongoDB/Redis queries.`,
    },
    {
      question: 'Compensation expectations & notice period?',
      answer: 'Current CTC: 6.3 LPA. Target CTC: 12+ LPA (negotiable based on role scope). Location: Bengaluru / Hybrid or Remote.',
    },
  ];
}

function buildFallbackDm(company: string, role: string, track: JobTrack): string {
  const focus =
    track === 'dotnet_fullstack'
      ? 'C# / .NET Core, React, and backend microservices'
      : track === 'automation_sdet'
        ? 'Playwright/Selenium CI/CD frameworks and .NET/Python API automation'
        : 'AI/Agentic Python workflows, Node.js/React, and .NET Core';
  return `Hi - I noticed the ${role} opening at ${company}. I have 2+ yrs building ${focus} at Advance Tech (cut manual QA/ops ~80%). Would love a quick referral or 5-min chat if the team is reviewing profiles.`;
}

function reorderBullets(allBullets: string[], order: number[]): string[] {
  const picked: string[] = [];
  for (const idx of order) {
    if (allBullets[idx]) picked.push(allBullets[idx]);
  }
  for (const b of allBullets) {
    if (!picked.includes(b)) picked.push(b);
  }
  return picked;
}

interface AiTailorPayload {
  headline?: string;
  summary?: string;
  leadBullets?: string[];
  assocBullets?: string[];
  qa?: Array<{ question?: string; answer?: string }>;
  outreachDm?: string;
}

async function runAiTailor(params: {
  company: string;
  role: string;
  location: string;
  track: JobTrack;
  jdText: string;
  matchedKeywords: string[];
  missingKeywords: string[];
}): Promise<{
  headline: string;
  summary: string;
  leadBullets: string[];
  assocBullets: string[];
  qa: TailoredQaItem[];
  outreachDm: string;
  usedAi: boolean;
}> {
  const tmpl = TRACK_TEMPLATES[params.track];
  const fallbackLead = reorderBullets(VERIFIED_RESUME.experiences[0].bullets, tmpl.leadBulletOrder);
  const fallbackAssoc = reorderBullets(VERIFIED_RESUME.experiences[1].bullets, tmpl.assocBulletOrder);
  const fallbackQa = buildFallbackQa(params.company, params.role, params.track);
  const fallbackDm = buildFallbackDm(params.company, params.role, params.track);

  if (!process.env.OPENAI_API_KEY) {
    return {
      headline: tmpl.headline,
      summary: tmpl.summary,
      leadBullets: fallbackLead,
      assocBullets: fallbackAssoc,
      qa: fallbackQa,
      outreachDm: fallbackDm,
      usedAi: false,
    };
  }

  try {
    const system = [
      'You are an ATS resume editor for Soumya Subhrajit Bag.',
      'STRICT FACTUALITY RULES:',
      '1) NEVER invent employers, degrees, dates, projects, or metrics not in the verified profile.',
      '2) NEVER add skills listed in missingKeywords as experience the candidate already has.',
      '3) You MAY reword the headline, summary, and phrasing of the verified Advance Tech bullets so they naturally echo the target JD terminology.',
      '4) Keep summary <= 62 words, leadBullets strictly 4 items, assocBullets strictly 5 items.',
      'Return valid JSON with keys: headline, summary, leadBullets (string[]), assocBullets (string[]), qa ([{question, answer}] 3 items), outreachDm (<= 300 chars).',
    ].join('\n');

    const user = JSON.stringify({
      targetJob: {
        company: params.company,
        role: params.role,
        location: params.location,
        track: TRACK_LABELS[params.track],
        matchedVerifiedKeywords: params.matchedKeywords,
        unverifiedMissingGapsDoNotClaim: params.missingKeywords,
        jdExcerpt: params.jdText.slice(0, 2200),
      },
      verifiedProfile: {
        baseHeadline: tmpl.headline,
        baseSummary: tmpl.summary,
        verifiedSkills: VERIFIED_RESUME.verifiedSkills,
        softwareDeveloperAdvanceTechBullets: VERIFIED_RESUME.experiences[0].bullets,
        associateDeveloperAdvanceTechBullets: VERIFIED_RESUME.experiences[1].bullets,
      },
    });

    const ai = await callOpenAIJson<AiTailorPayload>({
      tier: 'fast',
      system,
      user,
      temperature: 0.25,
      maxTokens: 900,
      timeoutMs: 22_000,
    });

    const leadBullets = Array.isArray(ai.leadBullets)
      ? ai.leadBullets.map(String).filter((s) => s.trim().length > 15).slice(0, 4)
      : [];
    const assocBullets = Array.isArray(ai.assocBullets)
      ? ai.assocBullets.map(String).filter((s) => s.trim().length > 15).slice(0, 5)
      : [];
    const qa = Array.isArray(ai.qa)
      ? ai.qa
          .filter((item) => item?.question && item?.answer)
          .map((item) => ({ question: String(item.question).trim(), answer: String(item.answer).trim() }))
          .slice(0, 3)
      : [];

    return {
      headline: ai.headline?.trim() || tmpl.headline,
      summary: ai.summary?.trim() || tmpl.summary,
      leadBullets: leadBullets.length >= 3 ? leadBullets : fallbackLead,
      assocBullets: assocBullets.length >= 4 ? assocBullets : fallbackAssoc,
      qa: qa.length >= 2 ? qa : fallbackQa,
      outreachDm: ai.outreachDm?.trim().slice(0, 320) || fallbackDm,
      usedAi: true,
    };
  } catch (err) {
    console.warn('[career/tailor] OpenAI fallback triggered:', err instanceof Error ? err.message : err);
    return {
      headline: tmpl.headline,
      summary: tmpl.summary,
      leadBullets: fallbackLead,
      assocBullets: fallbackAssoc,
      qa: fallbackQa,
      outreachDm: fallbackDm,
      usedAi: false,
    };
  }
}

async function syncLinkedApplication(params: {
  company: string;
  role: string;
  source: string;
  url: string;
  track: JobTrack;
  atsScore: number;
  status: PacketStatus;
  existingAppId: string | null;
}): Promise<string> {
  const mappedStatus: JobApplicationStatus =
    params.status === 'ready_to_submit' ? 'target' : params.status;

  if (params.existingAppId) {
    await updateJobApplicationStatus(
      params.existingAppId,
      mappedStatus,
      `Tailored ATS ${params.atsScore}% (${TRACK_LABELS[params.track]})`,
    ).catch(() => null);
    return params.existingAppId;
  }

  const allApps = await listJobApplications().catch(() => []);
  const normUrl = params.url.trim().toLowerCase();
  const match = allApps.find(
    (a) =>
      (normUrl && a.url.trim().toLowerCase() === normUrl) ||
      (a.company.trim().toLowerCase() === params.company.trim().toLowerCase() &&
        a.role.trim().toLowerCase() === params.role.trim().toLowerCase()),
  );

  if (match) {
    await updateJobApplicationStatus(
      match.id,
      mappedStatus,
      match.notes || `Tailored ATS ${params.atsScore}% (${TRACK_LABELS[params.track]})`,
    ).catch(() => null);
    return match.id;
  }

  const created = await createJobApplication({
    company: params.company,
    role: params.role,
    source: params.source,
    stack: TRACK_LABELS[params.track],
    compensation: '12+ LPA Target',
    url: params.url,
    status: mappedStatus,
    notes: `Tailored packet saved (ATS ${params.atsScore}%). Status: ${params.status}.`,
  });
  return created.id;
}

export async function tailorResumeForJob(input: TailorJobInput): Promise<TailoredResumePacket> {
  await ensureTailorTables();
  const db = await getSchedulerDb();

  let url = (input.url ?? '').trim();
  let jdText = (input.jdText ?? '').trim();
  let company = (input.company ?? '').trim();
  let role = (input.role ?? '').trim();
  let location = (input.location ?? '').trim() || 'India / Remote';
  const source = (input.source ?? '').trim() || (url ? 'Direct URL' : 'Pasted JD');

  // If URL supplied without rich JD, best-effort fetch public JD
  if (url && jdText.length < 180) {
    const fetched = await extractJdFromUrl(url);
    if (fetched.jdText.length > jdText.length) {
      jdText = fetched.jdText;
    }
    if (!role && fetched.title) role = fetched.title;
    if (!company && fetched.company) company = fetched.company;
    if (fetched.location && (!input.location || location === 'India / Remote')) {
      location = fetched.location;
    }
  }

  if (!company) company = 'Target Company';
  if (!role) role = 'Software / Automation Engineer';
  if (!jdText) jdText = `${role} at ${company} (${location})`;

  const track = input.track ?? inferTrackFromText(`${role} ${jdText}`);
  const { matchedKeywords, missingKeywords, atsScore } = analyzeAtsKeywords(jdText, role, track);
  const tmpl = TRACK_TEMPLATES[track];
  const timing = input.postedAt
    ? computePostingTiming(input.postedAt)
    : { bucket: 'early_bird_24h' as const, label: input.postingTiming?.trim() || 'Active / Manual JD' };
  const postingTiming = input.postingTiming?.trim() || timing.label;
  const bestStrategy =
    input.bestStrategy?.trim() ||
    analyzeBestStrategy({
      remoteType: inferRemoteBucket(location),
      track,
      timingBucket: timing.bucket,
      matchScore: atsScore,
    });

  const tailored =
    input.allowAi === false
      ? {
          headline: tmpl.headline,
          summary: tmpl.summary,
          leadBullets: reorderBullets(VERIFIED_RESUME.experiences[0].bullets, tmpl.leadBulletOrder),
          assocBullets: reorderBullets(VERIFIED_RESUME.experiences[1].bullets, tmpl.assocBulletOrder),
          qa: buildFallbackQa(company, role, track),
          outreachDm: buildFallbackDm(company, role, track),
          usedAi: false,
        }
      : await runAiTailor({
          company,
          role,
          location,
          track,
          jdText,
          matchedKeywords,
          missingKeywords,
        });

  const normalizedUrl = normalizeJobKey(url, company, role);
  const existing = await db
    .prepare('SELECT * FROM career_tailored_packets WHERE normalized_url = ?')
    .get<PacketRow>(normalizedUrl)
    .catch(() => undefined);

  const id = existing?.id ?? crypto.randomUUID();
  const now = new Date().toISOString();
  const nextStatus: PacketStatus = existing?.status ?? 'ready_to_submit';

  const applicationId = await syncLinkedApplication({
    company,
    role,
    source,
    url,
    track,
    atsScore,
    status: nextStatus,
    existingAppId: existing?.application_id ?? null,
  });

  if (existing) {
    await db
      .prepare(`
        UPDATE career_tailored_packets SET
          job_id = ?, company = ?, role = ?, location = ?, source = ?, url = ?,
          track = ?, ats_score = ?, matched_keywords_json = ?, missing_keywords_json = ?,
          tailored_headline = ?, tailored_summary = ?, tailored_skills_json = ?,
          lead_bullets_json = ?, assoc_bullets_json = ?, tailored_qa_json = ?,
          outreach_dm = ?, jd_snippet = ?, posting_timing = ?, best_strategy = ?,
          used_ai = ?, application_id = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(
        input.jobId ?? existing.job_id,
        company,
        role,
        location,
        source,
        url,
        track,
        atsScore,
        JSON.stringify(matchedKeywords),
        JSON.stringify(missingKeywords),
        tailored.headline,
        tailored.summary,
        JSON.stringify(tmpl.skillCategories),
        JSON.stringify(tailored.leadBullets),
        JSON.stringify(tailored.assocBullets),
        JSON.stringify(tailored.qa),
        tailored.outreachDm,
        jdText.slice(0, 1200),
        postingTiming,
        bestStrategy,
        tailored.usedAi ? 1 : 0,
        applicationId,
        now,
        id,
      );
  } else {
    await db
      .prepare(`
        INSERT INTO career_tailored_packets (
          id, job_id, company, role, location, source, url, normalized_url, track,
          ats_score, matched_keywords_json, missing_keywords_json,
          tailored_headline, tailored_summary, tailored_skills_json,
          lead_bullets_json, assoc_bullets_json, tailored_qa_json,
          outreach_dm, jd_snippet, posting_timing, best_strategy,
          used_ai, status, application_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        input.jobId ?? '',
        company,
        role,
        location,
        source,
        url,
        normalizedUrl,
        track,
        atsScore,
        JSON.stringify(matchedKeywords),
        JSON.stringify(missingKeywords),
        tailored.headline,
        tailored.summary,
        JSON.stringify(tmpl.skillCategories),
        JSON.stringify(tailored.leadBullets),
        JSON.stringify(tailored.assocBullets),
        JSON.stringify(tailored.qa),
        tailored.outreachDm,
        jdText.slice(0, 1200),
        postingTiming,
        bestStrategy,
        tailored.usedAi ? 1 : 0,
        nextStatus,
        applicationId,
        now,
        now,
      );
  }

  const saved = await getTailoredPacketById(id);
  if (!saved) throw new Error('Failed to load saved tailored packet.');
  return saved;
}

export async function getTailoredPacketById(id: string): Promise<TailoredResumePacket | null> {
  await ensureTailorTables();
  const row = await (await getSchedulerDb())
    .prepare('SELECT * FROM career_tailored_packets WHERE id = ?')
    .get<PacketRow>(id)
    .catch(() => undefined);
  return row ? mapPacket(row) : null;
}

export async function listTailoredPackets(limit = 100): Promise<TailoredResumePacket[]> {
  await ensureTailorTables();
  const rows = await (await getSchedulerDb())
    .prepare('SELECT * FROM career_tailored_packets ORDER BY updated_at DESC LIMIT ?')
    .all<PacketRow>(limit);
  return rows.map(mapPacket);
}

export async function updateTailoredPacketStatus(
  id: string,
  status: PacketStatus,
  notes?: string,
): Promise<TailoredResumePacket> {
  await ensureTailorTables();
  const db = await getSchedulerDb();
  const existing = await db
    .prepare('SELECT * FROM career_tailored_packets WHERE id = ?')
    .get<PacketRow>(id);
  if (!existing) throw new Error('Tailored packet not found.');

  const now = new Date().toISOString();
  await db
    .prepare('UPDATE career_tailored_packets SET status = ?, updated_at = ? WHERE id = ?')
    .run(status, now, id);

  if (existing.application_id) {
    const mapped: JobApplicationStatus = status === 'ready_to_submit' ? 'target' : status;
    await updateJobApplicationStatus(existing.application_id, mapped, notes).catch(() => null);
  }

  const updated = await getTailoredPacketById(id);
  if (!updated) throw new Error('Tailored packet missing after update.');
  return updated;
}

export async function markLinkedInRequested(id: string, sent = true): Promise<TailoredResumePacket> {
  await ensureTailorTables();
  const db = await getSchedulerDb();
  const existing = await db
    .prepare('SELECT id FROM career_tailored_packets WHERE id = ?')
    .get<{ id: string }>(id);
  if (!existing) throw new Error('Tailored packet not found.');

  const now = new Date().toISOString();
  const sentDateKey = sent ? istTodayKey() : '';
  await db
    .prepare('UPDATE career_tailored_packets SET linkedin_requested = ?, linkedin_requested_at = ?, updated_at = ? WHERE id = ?')
    .run(sent ? 1 : 0, sentDateKey, now, id);

  const updated = await getTailoredPacketById(id);
  if (!updated) throw new Error('Tailored packet missing after LinkedIn update.');
  return updated;
}

function istTimeMinutes(now = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return h * 60 + m;
}

export async function getCareerDailyChecklistAndMilestones(now = new Date()): Promise<CareerDailySummary> {
  await ensureTailorTables();
  const db = await getSchedulerDb();
  const dateKey = istTodayKey(now);

  const [packets, applications, metaRow] = await Promise.all([
    listTailoredPackets(250),
    listJobApplications().catch(() => []),
    db
      .prepare("SELECT value_json FROM career_job_meta WHERE key = 'daily_digest_last_date'")
      .get<{ value_json: string }>()
      .catch(() => undefined),
  ]);

  const appsToday = applications.filter(
    (a) => a.status !== 'target' && a.status !== 'rejected' && a.appliedDate === dateKey,
  ).length;
  const submittedTotal = applications.filter((a) => a.status !== 'target' && a.status !== 'rejected').length;
  const interviewsTotal = applications.filter((a) => a.status === 'interview' || a.status === 'offer').length;
  const offersTotal = applications.filter((a) => a.status === 'offer').length;

  const linkedinToday = packets.filter(
    (p) => p.linkedinRequested && p.linkedinRequestedAt.startsWith(dateKey),
  ).length;
  const linkedinTotal = packets.filter((p) => p.linkedinRequested).length;
  const readyPacketsCount = packets.filter((p) => p.status === 'ready_to_submit').length;

  let autoBatchSentToday = false;
  if (metaRow?.value_json) {
    try {
      const parsed = JSON.parse(metaRow.value_json) as { dateKey?: string };
      autoBatchSentToday = parsed.dateKey === dateKey;
    } catch {
      autoBatchSentToday = false;
    }
  }

  const pct = (cur: number, tgt: number) => Math.min(100, Math.round((cur / Math.max(1, tgt)) * 100));

  const milestones: CareerMilestone[] = [
    {
      id: 'm1',
      label: 'M1 · Verified Resume & Tailor Engine',
      current: 1,
      target: 1,
      pct: 100,
      done: true,
      detail: 'Sbag_Resume core + ATS PDF + LinkedIn outreach ready',
    },
    {
      id: 'm2',
      label: 'M2 · First 25 Apps & 10 LinkedIn Referrals',
      current: submittedTotal,
      target: 25,
      pct: pct(submittedTotal, 25),
      done: submittedTotal >= 25 && linkedinTotal >= 10,
      detail: `${submittedTotal}/25 apps · ${linkedinTotal}/10 LinkedIn connects`,
    },
    {
      id: 'm3',
      label: 'M3 · 60 Apps & Recruiter Screen Traction',
      current: submittedTotal,
      target: 60,
      pct: pct(submittedTotal, 60),
      done: submittedTotal >= 60 && interviewsTotal >= 2,
      detail: `${submittedTotal}/60 apps · ${interviewsTotal} interview/offer stage`,
    },
    {
      id: 'm4',
      label: 'M4 · 120 Apps -> 12+ LPA Offer',
      current: submittedTotal,
      target: 120,
      pct: offersTotal > 0 ? 100 : pct(submittedTotal, 120),
      done: offersTotal > 0,
      detail: offersTotal > 0 ? `${offersTotal} offer(s) logged!` : `${submittedTotal}/120 apps · ${offersTotal} offers`,
    },
  ];

  return {
    dateKey,
    appsToday,
    appsTarget: 20,
    linkedinToday,
    linkedinTarget: 5,
    readyPacketsCount,
    autoBatchSentToday,
    submittedTotal,
    linkedinTotal,
    interviewsTotal,
    offersTotal,
    milestones,
  };
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await fn(items[idx]);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function sendCareerPacketsEmail(
  packets: TailoredResumePacket[],
  heading = 'VERA Career Engine: 20 Tailored Resume Packets Saved in DB',
): Promise<ViraMailDispatchResult> {
  const careerUrl = viraAppUrl('/career');
  const submittedCount = packets.filter((p) => p.status === 'applied' || p.status === 'interview' || p.status === 'offer').length;
  const readyCount = packets.filter((p) => p.status === 'ready_to_submit').length;
  const distinctCompanies = new Set(packets.map((p) => p.company.trim().toLowerCase())).size;

  const rowsHtml = packets
    .map((p, i) => {
      const pdfUrl = viraAppUrl(`/api/career/resume-pdf?packetId=${encodeURIComponent(p.id)}`);
      const statusBadge =
        p.status === 'ready_to_submit'
          ? 'Ready to Submit'
          : p.status.charAt(0).toUpperCase() + p.status.slice(1);
      return `
        <tr style="border-bottom:1px solid #e5e7eb;">
          <td style="padding:10px 8px;font-size:13px;color:#4b5563;">${i + 1}</td>
          <td style="padding:10px 8px;font-size:13px;">
            <strong style="color:#111827;">${escapeHtml(p.company)}</strong><br/>
            <span style="color:#4b5563;">${escapeHtml(p.role)}</span><br/>
            <span style="font-size:11px;color:#6b7280;">${escapeHtml(p.location)} · ${escapeHtml(TRACK_LABELS[p.track])} · <em>${escapeHtml(p.postingTiming)}</em></span><br/>
            <span style="font-size:11px;color:#0f766e;"><strong>Strategy:</strong> ${escapeHtml(p.bestStrategy)}</span><br/>
            <span style="font-size:11px;color:#475569;"><strong>LinkedIn Note (&lt;300c):</strong> ${escapeHtml(p.linkedin.connectionNote)}</span>
          </td>
          <td style="padding:10px 8px;font-size:13px;white-space:nowrap;">
            <strong>${p.atsScore}% ATS</strong><br/>
            <span style="font-size:11px;color:${p.status === 'ready_to_submit' ? '#b45309' : '#059669'};">${escapeHtml(statusBadge)}</span>
          </td>
          <td style="padding:10px 8px;font-size:12px;">
            <a href="${escapeHtml(pdfUrl)}" style="display:inline-block;margin-bottom:4px;color:#0f766e;font-weight:600;">Download Tailored PDF</a><br/>
            ${p.url ? `<a href="${escapeHtml(p.url)}" style="display:inline-block;margin-bottom:4px;color:#2563eb;">Open Job Posting</a><br/>` : '<span style="color:#9ca3af;">Manual JD</span><br/>'}
            <a href="${escapeHtml(p.linkedin.hiringManagersUrl)}" style="display:inline-block;margin-bottom:2px;color:#0a66c2;">LinkedIn Managers</a> ·
            <a href="${escapeHtml(p.linkedin.recruitersAndPeersUrl)}" style="color:#0a66c2;">Recruiters/Peers</a>
          </td>
        </tr>
      `;
    })
    .join('');

  const html = `
    <div style="font-family:Inter,Arial,sans-serif;max-width:740px;margin:0 auto;color:#111827;line-height:1.5;">
      <h2 style="margin:0 0 8px;color:#0f172a;">${escapeHtml(heading)}</h2>
      <p style="margin:0 0 14px;font-size:14px;color:#374151;">
        <strong>${packets.length}</strong> job packets across <strong>${distinctCompanies}</strong> companies are tailored and saved in your VERA database
        (<strong>${readyCount}</strong> ready for 60s upload + submit, <strong>${submittedCount}</strong> marked submitted).
      </p>
      <p style="margin:0 0 16px;padding:10px 12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:12px;color:#475569;">
        Note: External portals (Greenhouse/Lever/Naukri/LinkedIn) are <strong>not</strong> auto-submitted by bots so your account stays safe. Download each tailored PDF below, submit in 60 seconds, and click <em>Applied</em> inside <a href="${escapeHtml(careerUrl)}">VERA Career</a>.
      </p>
      <table style="width:100%;border-collapse:collapse;border:1px solid #e5e7eb;">
        <thead>
          <tr style="background:#f1f5f9;text-align:left;font-size:12px;color:#334155;">
            <th style="padding:8px;">#</th>
            <th style="padding:8px;">Company &amp; Role</th>
            <th style="padding:8px;">Match &amp; Status</th>
            <th style="padding:8px;">Links</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
      <p style="margin-top:16px;font-size:12px;color:#6b7280;">
        Open full Career Studio &amp; DB History: <a href="${escapeHtml(careerUrl)}">${escapeHtml(careerUrl)}</a>
      </p>
    </div>
  `;

  const textLines = [
    heading,
    `Packets: ${packets.length} | Distinct Companies: ${distinctCompanies} | Ready: ${readyCount} | Submitted: ${submittedCount}`,
    '',
    ...packets.map((p, i) => {
      const pdfUrl = viraAppUrl(`/api/career/resume-pdf?packetId=${encodeURIComponent(p.id)}`);
      return `${i + 1}. ${p.company} - ${p.role} (${p.atsScore}% ATS | ${p.postingTiming} | ${p.status})\n   Strategy: ${p.bestStrategy}\n   Job: ${p.url || 'Manual JD'}\n   PDF: ${pdfUrl}\n   LinkedIn Managers: ${p.linkedin.hiringManagersUrl}\n   LinkedIn Recruiters: ${p.linkedin.recruitersAndPeersUrl}\n   Connect Note: ${p.linkedin.connectionNote}`;
    }),
    '',
    `Career Dashboard: ${careerUrl}`,
  ];

  return sendViraMail({
    subject: `VIRA Career: ${packets.length} Tailored Job Packets (${distinctCompanies} Companies Tracked)`,
    html,
    text: textLines.join('\n'),
  });
}

/**
 * Selects up to `limit` (default 20) high-fit jobs across distinct companies,
 * tailors each resume packet, stores full history in DB, and emails the digest.
 */
export async function prepareBatchPacketsAndEmail(options?: {
  limit?: number;
  sendEmail?: boolean;
  allowAi?: boolean;
}): Promise<BatchPrepareResult> {
  await ensureTailorTables();
  const limit = Math.max(1, Math.min(30, options?.limit ?? 20));
  const shouldEmail = options?.sendEmail !== false;

  let radar = await getCareerJobRadar(true);
  if (radar.jobs.length < limit) {
    radar = await refreshCareerJobRadar().catch(() => radar);
  }

  const existingApps = await listJobApplications().catch(() => []);
  const closedUrls = new Set(
    existingApps
      .filter((a) => a.status === 'applied' || a.status === 'interview' || a.status === 'rejected')
      .map((a) => a.url.trim().toLowerCase())
      .filter(Boolean),
  );

  const rawCandidates = radar.jobs.filter((j) => !closedUrls.has(j.url.trim().toLowerCase()));
  const pool = [...(rawCandidates.length >= limit ? rawCandidates : radar.jobs)].sort(
    (a, b) =>
      (b.isFresh48h ? 1 : 0) - (a.isFresh48h ? 1 : 0) ||
      b.matchScore - a.matchScore ||
      b.postedAt.localeCompare(a.postedAt),
  );

  // Prioritize distinct companies first, then fill up to `limit` if needed
  const selected: CareerJobListing[] = [];
  const seenCompanies = new Set<string>();
  const seenUrls = new Set<string>();

  for (const job of pool) {
    const coKey = job.company.trim().toLowerCase();
    const urlKey = job.url.trim().toLowerCase();
    if (seenCompanies.has(coKey) || seenUrls.has(urlKey)) continue;
    seenCompanies.add(coKey);
    seenUrls.add(urlKey);
    selected.push(job);
    if (selected.length >= limit) break;
  }

  if (selected.length < limit) {
    for (const job of pool) {
      const urlKey = job.url.trim().toLowerCase();
      if (seenUrls.has(urlKey)) continue;
      seenUrls.add(urlKey);
      selected.push(job);
      if (selected.length >= limit) break;
    }
  }

  const packets = await mapWithConcurrency(selected, 4, (job) =>
    tailorResumeForJob({
      jobId: job.id,
      company: job.company,
      role: job.title,
      location: job.location,
      source: job.source,
      url: job.url,
      jdText: `${job.title} at ${job.company}. Skills: ${job.matchedSkills.join(', ')}. ${job.whyGoodFit}`,
      track: job.track,
      postedAt: job.postedAt,
      postingTiming: job.postingTiming,
      bestStrategy: job.bestStrategy,
      salaryHint: job.salaryHint,
      allowAi: options?.allowAi ?? true,
    }),
  );

  const distinctCompanies = new Set(packets.map((p) => p.company.trim().toLowerCase())).size;
  const aiTailoredCount = packets.filter((p) => p.usedAi).length;

  let emailResult: ViraMailDispatchResult | undefined;
  if (shouldEmail && packets.length > 0) {
    emailResult = await sendCareerPacketsEmail(packets);
  }

  return {
    preparedCount: packets.length,
    aiTailoredCount,
    distinctCompanies,
    packets,
    emailResult,
  };
}

/**
 * Automated daily 08:30+ AM IST cron hook: refreshes stale radar, builds 20 fresh
 * tailored packets + LinkedIn targets, saves DB history, and emails once per IST day.
 */
export async function dispatchDailyCareerDigestCron(
  now = new Date(),
  options?: { allowAi?: boolean; limit?: number },
): Promise<{
  skipped: boolean;
  reason?: string;
  dateKey: string;
  preparedCount?: number;
  emailSent?: boolean;
}> {
  const dateKey = istTodayKey(now);
  if (istTimeMinutes(now) < 8 * 60 + 30) {
    return { skipped: true, reason: 'before_0830_ist', dateKey };
  }

  await ensureTailorTables();
  const db = await getSchedulerDb();
  await getCareerJobRadar(false).catch(() => null);

  const metaRow = await db
    .prepare("SELECT value_json FROM career_job_meta WHERE key = 'daily_digest_last_date'")
    .get<{ value_json: string }>()
    .catch(() => undefined);

  if (metaRow?.value_json) {
    try {
      const parsed = JSON.parse(metaRow.value_json) as { dateKey?: string };
      if (parsed.dateKey === dateKey) {
        return { skipped: true, reason: 'already_sent_today', dateKey };
      }
    } catch {
      // ignore invalid JSON
    }
  }

  if (await isCareerJobRadarStale(4).catch(() => true)) {
    await refreshCareerJobRadar().catch(() => null);
  }

  const batch = await prepareBatchPacketsAndEmail({
    limit: options?.limit ?? 20,
    sendEmail: true,
    allowAi: options?.allowAi ?? true,
  });

  if (batch.emailResult?.sent) {
    await db
      .prepare(`
        INSERT INTO career_job_meta (key, value_json, updated_at)
        VALUES ('daily_digest_last_date', ?, ?)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
      `)
      .run(
        JSON.stringify({
          dateKey,
          sentAt: now.toISOString(),
          preparedCount: batch.preparedCount,
          distinctCompanies: batch.distinctCompanies,
        }),
        now.toISOString(),
      );
  }

  return {
    skipped: false,
    dateKey,
    preparedCount: batch.preparedCount,
    emailSent: Boolean(batch.emailResult?.sent),
  };
}
