import { callOpenAIJson } from '@/lib/ai/openai';
import { istTodayKey } from '@/lib/planner/db';
import {
  fetchHackerNewsSignals,
  fetchRedditSignals,
  fetchYCombinatorBatches,
} from '@/lib/radar/sources';
import { getViraProfile, listMarketIntel, replaceMarketIntelForDate } from './memory';
import type { MarketIntelItem, MarketIntelKind } from './types';

interface RawMarketSignal {
  hintKind: MarketIntelKind;
  title: string;
  companyOrSource: string;
  url: string;
  snippet: string;
}

const GREENHOUSE_WATCHLIST = [
  { slug: 'gitlab', company: 'GitLab' },
  { slug: 'vercel', company: 'Vercel' },
  { slug: 'cloudflare', company: 'Cloudflare' },
  { slug: 'stripe', company: 'Stripe' },
  { slug: 'databricks', company: 'Databricks' },
  { slug: 'posthog', company: 'PostHog' },
];

const ROLE_MATCH_RE = /\b(\.net|c#|python|backend|systems?|platform|automation|ai|agent|distributed|staff|senior|engineer)\b/i;

async function fetchRemotiveJobs(): Promise<RawMarketSignal[]> {
  try {
    const res = await fetch('https://remotive.com/api/remote-jobs?category=software-dev&limit=24', {
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      jobs?: Array<{
        title: string;
        company_name: string;
        url: string;
        candidate_required_location?: string;
        salary?: string;
        tags?: string[];
      }>;
    };
    return (data.jobs ?? [])
      .filter((j) => ROLE_MATCH_RE.test(`${j.title} ${(j.tags ?? []).join(' ')}`))
      .slice(0, 8)
      .map((j) => ({
        hintKind: 'hiring' as const,
        title: `${j.company_name}: ${j.title}`,
        companyOrSource: j.company_name,
        url: j.url,
        snippet: `Location: ${j.candidate_required_location || 'Remote'}${j.salary ? ` | Salary: ${j.salary}` : ''} | Tags: ${(j.tags ?? []).slice(0, 4).join(', ')}`,
      }));
  } catch {
    return [];
  }
}

async function fetchGreenhouseHiring(): Promise<RawMarketSignal[]> {
  const results: RawMarketSignal[] = [];
  await Promise.all(
    GREENHOUSE_WATCHLIST.map(async ({ slug, company }) => {
      try {
        const res = await fetch(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`, {
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) return;
        const json = (await res.json()) as {
          jobs?: Array<{
            title: string;
            absolute_url: string;
            location?: { name?: string };
          }>;
        };
        const matches = (json.jobs ?? [])
          .filter((j) =>
            ROLE_MATCH_RE.test(j.title) &&
            /remote|india|apac|anywhere|distributed|backend|systems|python|ai/i.test(
              `${j.title} ${j.location?.name ?? ''}`,
            ),
          )
          .slice(0, 2);
        for (const m of matches) {
          results.push({
            hintKind: 'hiring',
            title: `${company}: ${m.title}`,
            companyOrSource: company,
            url: m.absolute_url,
            snippet: `Direct ATS opening (${m.location?.name || 'Check location'}).`,
          });
        }
      } catch {
        // ignore partial company error
      }
    }),
  );
  return results;
}

const MARKET_STALE_HOURS = 4;

async function fetchStartupAndCommunitySignals(): Promise<RawMarketSignal[]> {
  const [hn, yc, reddit] = await Promise.all([
    fetchHackerNewsSignals(),
    fetchYCombinatorBatches(),
    fetchRedditSignals(),
  ]);

  const toKind = (title: string, source: string): MarketIntelKind => {
    const lower = title.toLowerCase();
    if (/ipo|public|acqui|valuation|funding|billion|series|layoff|hiring/i.test(lower)) {
      return 'public_market';
    }
    if (source === 'Y Combinator' || source.startsWith('Launch') || source.startsWith('Reddit r/S') || /show hn|yc|launch|agent|workflow|startup/i.test(lower)) {
      return 'startup_idea';
    }
    return 'blind_spot';
  };

  return [...yc.signals.slice(0, 6), ...reddit.slice(0, 6), ...hn.slice(0, 10)].map((s) => ({
    hintKind: toKind(s.title, s.source),
    title: s.title,
    companyOrSource: s.source,
    url: s.url,
    snippet: `${s.metric} · ${s.description}`.slice(0, 220),
  }));
}

export async function refreshMarketIntel(force = false): Promise<MarketIntelItem[]> {
  const today = istTodayKey();
  if (!force) {
    const existing = await listMarketIntel(20);
    const todayItems = existing.filter((i) => i.fetchedDate === today);
    const latestMs = Math.max(0, ...todayItems.map((i) => new Date(i.createdAt).getTime() || 0));
    const freshEnough = todayItems.length > 0 && Date.now() - latestMs < MARKET_STALE_HOURS * 3_600_000;
    if (freshEnough) return todayItems;
  }

  const [profile, remotive, greenhouse, startupCommunity] = await Promise.all([
    getViraProfile(),
    fetchRemotiveJobs(),
    fetchGreenhouseHiring(),
    fetchStartupAndCommunitySignals(),
  ]);

  const rawSignals = [...greenhouse.slice(0, 6), ...remotive.slice(0, 6), ...startupCommunity].slice(0, 34);
  if (rawSignals.length === 0) {
    return listMarketIntel(20);
  }

  if (!process.env.OPENAI_API_KEY) {
    const byKind = new Map<MarketIntelKind, RawMarketSignal[]>();
    for (const s of rawSignals) {
      const arr = byKind.get(s.hintKind) ?? [];
      arr.push(s);
      byKind.set(s.hintKind, arr);
    }
    const balanced: RawMarketSignal[] = [];
    const kinds: MarketIntelKind[] = ['startup_idea', 'hiring', 'public_market', 'blind_spot'];
    for (let i = 0; balanced.length < 14 && i < 6; i++) {
      for (const k of kinds) {
        const pick = byKind.get(k)?.[i];
        if (pick) balanced.push(pick);
      }
    }
    const fallback = balanced.slice(0, 14).map((s) => ({
      kind: s.hintKind,
      title: s.title,
      companyOrSource: s.companyOrSource,
      url: s.url,
      summary: s.snippet,
      whyItMattersForYou:
        s.hintKind === 'startup_idea'
          ? `Startup signal from ${s.companyOrSource} — evaluate the wedge or tech stack.`
          : `Matches your ${profile.targetRoles} trajectory.`,
    }));
    await replaceMarketIntelForDate(today, fallback);
    return listMarketIntel(20);
  }

  try {
    const curated = await callOpenAIJson<{
      items?: Array<{
        index: number;
        kind: MarketIntelKind;
        summary: string;
        whyItMattersForYou: string;
      }>;
    }>({
      tier: 'smart',
      temperature: 0.2,
      timeoutMs: 30_000,
      system: `You are VIRA's autonomous background Market & Career Intelligence engine.
Analyze the raw live signals (direct hiring boards, remote tech openings, Hacker News, launches) and pick the 8–10 highest-leverage signals for this user:
- Target Roles: ${profile.targetRoles}
- Stack & Resume Snippet: ${profile.resumeText ? profile.resumeText.slice(0, 1200) : 'C# / .NET, Python automation, System Design, AI workflows'}
- Ambition: Fast high-pay job switch + long-term Silicon Valley post-SaaS software company.

Classify each selected signal into ONE of:
- "hiring": Specific company hiring relevant backend/systems/AI/remote talent right now
- "public_market": IPOs, acquisitions, valuations, major tech company shifts
- "startup_idea": High-signal startup launches, YC-style post-SaaS/agent/system-level products
- "blind_spot": Crucial engineering/market shifts the user likely hasn't noticed yet

Return STRICT JSON:
{
  "items": [
    {
      "index": 0,
      "kind": "hiring" | "public_market" | "startup_idea" | "blind_spot",
      "summary": "1 crisp factual sentence",
      "whyItMattersForYou": "1 sharp sentence connecting this directly to their resume, interview prep, or startup goal"
    }
  ]
}`,
      user: JSON.stringify(
        rawSignals.map((s, index) => ({
          index,
          hintKind: s.hintKind,
          title: s.title,
          source: s.companyOrSource,
          snippet: s.snippet,
        })),
      ),
    });

    const mapped = (curated.items ?? [])
      .map((entry) => {
        const src = rawSignals[entry.index];
        if (!src) return null;
        const kind: MarketIntelKind =
          entry.kind === 'hiring' ||
          entry.kind === 'public_market' ||
          entry.kind === 'startup_idea' ||
          entry.kind === 'blind_spot'
            ? entry.kind
            : src.hintKind;
        return {
          kind,
          title: src.title,
          companyOrSource: src.companyOrSource,
          url: src.url,
          summary: String(entry.summary || src.snippet).trim(),
          whyItMattersForYou: String(entry.whyItMattersForYou || '').trim(),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (mapped.length > 0) {
      await replaceMarketIntelForDate(today, mapped);
    }
  } catch (err) {
    console.warn('[vira/market] AI curation fallback:', err);
    const fallback = rawSignals.slice(0, 8).map((s) => ({
      kind: s.hintKind,
      title: s.title,
      companyOrSource: s.companyOrSource,
      url: s.url,
      summary: s.snippet,
      whyItMattersForYou: 'Flagged by VIRA background market scan.',
    }));
    await replaceMarketIntelForDate(today, fallback);
  }

  return listMarketIntel(20);
}
