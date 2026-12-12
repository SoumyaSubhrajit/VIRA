import type { LanguageTrend, RadarCategory, RadarRegion, SignalStage } from './types';

export interface RawSignal {
  title: string;
  url: string;
  source: string;
  region: RadarRegion;
  stage: SignalStage;
  metric: string;
  description: string;
  hintCategory?: RadarCategory;
  language?: string | null;
  scoreHint?: number;
}

const USER_AGENT = 'VIRA-Personal-OS/1.0 soumyasubhrajit@gmail.com';

interface FeedSourceConfig {
  source: string;
  url: string;
  region: RadarRegion;
  stage: SignalStage;
  hintCategory: RadarCategory;
  limit: number;
  requireStartupKeyword?: boolean;
}

const COUNTRY_AND_NICHE_RSS: FeedSourceConfig[] = [
  // First-to-know research & early hubs
  {
    source: 'arXiv cs.AI',
    url: 'https://rss.arxiv.org/rss/cs.AI',
    region: 'Global',
    stage: 'early_signal',
    hintCategory: 'AI & Agents',
    limit: 5,
  },
  {
    source: 'Maria 01 (Helsinki)',
    url: 'https://maria.io/feed/',
    region: 'Finland / Nordics',
    stage: 'early_signal',
    hintCategory: 'Startup Ideas',
    limit: 5,
  },
  {
    source: 'Startup100 Finland',
    url: 'https://news.startup100.net/feed/',
    region: 'Finland / Nordics',
    stage: 'early_signal',
    hintCategory: 'Startup Ideas',
    limit: 5,
  },
  {
    source: 'Munich Startup',
    url: 'https://www.munich-startup.de/feed/',
    region: 'Germany / EU',
    stage: 'early_signal',
    hintCategory: 'Startup Ideas',
    limit: 5,
  },
  {
    source: 'TechUkraine',
    url: 'https://techukraine.org/feed/',
    region: 'Ukraine',
    stage: 'early_signal',
    hintCategory: 'Startup Ideas',
    limit: 5,
  },

  // Launches & community aggregators
  {
    source: 'Product Hunt',
    url: 'https://www.producthunt.com/feed',
    region: 'USA / YC',
    stage: 'early_signal',
    hintCategory: 'Startup Ideas',
    limit: 6,
  },
  {
    source: 'X / Startup Pulse',
    url: 'https://news.google.com/rss/search?q=site:x.com+(startup+OR+YC+OR+SaaS+OR+%22AI+agent%22+OR+devtools)+when:7d&hl=en-US&gl=US&ceid=US:en',
    region: 'USA / YC',
    stage: 'community',
    hintCategory: 'Startup Ideas',
    limit: 6,
    requireStartupKeyword: true,
  },
  {
    source: 'DOU.ua (Ukraine)',
    url: 'https://dou.ua/feed/',
    region: 'Ukraine',
    stage: 'community',
    hintCategory: 'Dev Tools',
    limit: 4,
  },

  // Regional & global startup press
  {
    source: 'TechCrunch Startups',
    url: 'https://techcrunch.com/category/startups/feed/',
    region: 'USA / YC',
    stage: 'media',
    hintCategory: 'Startup Ideas',
    limit: 5,
  },
  {
    source: 'Techmeme',
    url: 'https://www.techmeme.com/feed.xml',
    region: 'USA / YC',
    stage: 'media',
    hintCategory: 'AI & Agents',
    limit: 5,
  },
  {
    source: 'Pandaily (China)',
    url: 'https://pandaily.com/feed/',
    region: 'China',
    stage: 'media',
    hintCategory: 'Startup Ideas',
    limit: 5,
  },
  {
    source: 'SCMP Tech (China)',
    url: 'https://www.scmp.com/rss/36/feed',
    region: 'China',
    stage: 'media',
    hintCategory: 'AI & Agents',
    limit: 5,
  },
  {
    source: 'Gründerszene (DE)',
    url: 'https://www.gruenderszene.de/feed',
    region: 'Germany / EU',
    stage: 'media',
    hintCategory: 'Startup Ideas',
    limit: 4,
  },
  {
    source: 'Deutsche Startups',
    url: 'https://www.deutsche-startups.de/feed/',
    region: 'Germany / EU',
    stage: 'media',
    hintCategory: 'Startup Ideas',
    limit: 4,
  },
  {
    source: 'EU-Startups Germany',
    url: 'https://www.eu-startups.com/tag/germany/feed/',
    region: 'Germany / EU',
    stage: 'media',
    hintCategory: 'Startup Ideas',
    limit: 4,
  },
  {
    source: 'Sifted (EU)',
    url: 'https://sifted.eu/feed',
    region: 'Germany / EU',
    stage: 'media',
    hintCategory: 'Startup Ideas',
    limit: 4,
  },
  {
    source: 'Tech.eu',
    url: 'https://tech.eu/feed/',
    region: 'Germany / EU',
    stage: 'media',
    hintCategory: 'Startup Ideas',
    limit: 4,
  },
  {
    source: 'EU-Startups Finland',
    url: 'https://www.eu-startups.com/tag/finland/feed/',
    region: 'Finland / Nordics',
    stage: 'media',
    hintCategory: 'Startup Ideas',
    limit: 4,
  },
  {
    source: 'Tech.eu Finland',
    url: 'https://tech.eu/tag/finland/feed/',
    region: 'Finland / Nordics',
    stage: 'media',
    hintCategory: 'Startup Ideas',
    limit: 4,
  },
  {
    source: 'AIN.Capital (Ukraine)',
    url: 'https://en.ain.ua/feed/',
    region: 'Ukraine',
    stage: 'media',
    hintCategory: 'Startup Ideas',
    limit: 4,
  },
  {
    source: 'EU-Startups Ukraine',
    url: 'https://www.eu-startups.com/tag/ukraine/feed/',
    region: 'Ukraine',
    stage: 'media',
    hintCategory: 'Startup Ideas',
    limit: 4,
  },
];

const REDDIT_FEEDS = [
  { subreddit: 'r/SaaS', rssUrl: 'https://www.reddit.com/r/SaaS/top/.rss?t=day', hintCategory: 'Startup Ideas' as RadarCategory },
  { subreddit: 'r/startups', rssUrl: 'https://www.reddit.com/r/startups/top/.rss?t=day', hintCategory: 'Startup Ideas' as RadarCategory },
  { subreddit: 'r/LocalLLaMA', rssUrl: 'https://www.reddit.com/r/LocalLLaMA/top/.rss?t=day', hintCategory: 'AI & Agents' as RadarCategory },
  { subreddit: 'r/SideProject', rssUrl: 'https://www.reddit.com/r/SideProject/top/.rss?t=day', hintCategory: 'Startup Ideas' as RadarCategory },
];

const TECH_STARTUP_FILTER_RE =
  /\b(startup|yc|y combinator|saas|ai|agent|llm|model|open[- ]source|developer|devtool|api|sdk|cloud|infra|automation|founder|seed|series [abc]|funding|launch|b2b|workflow|coding|typescript|rust|python|c#|\.net)\b/i;

function decodeEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function cleanText(raw: string): string {
  return decodeEntities(raw)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(block: string, tag: string): string {
  const match = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return match ? cleanText(match[1]) : '';
}

function extractLink(block: string): string {
  const altAttr = block.match(/<link[^>]+rel=["']alternate["'][^>]+href=["']([^"']+)["']/i);
  if (altAttr?.[1]) return decodeEntities(altAttr[1].trim());
  const hrefAttr = block.match(/<link[^>]+href=["']([^"']+)["']/i);
  if (hrefAttr?.[1]) return decodeEntities(hrefAttr[1].trim());
  const tagText = extractTag(block, 'link');
  return tagText.startsWith('http') ? tagText : '';
}

/** Parses standard RSS <item> or Atom <entry> payloads with zero external XML parser dependencies. */
export function parseFeedXml(xml: string, limit = 6): Array<{ title: string; url: string; description: string; pubDate: string }> {
  const capped = xml.slice(0, 450_000);
  const blocks = [
    ...capped.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi),
    ...capped.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi),
  ].slice(0, limit * 2);

  const items: Array<{ title: string; url: string; description: string; pubDate: string }> = [];
  for (const match of blocks) {
    const block = match[1];
    const title = extractTag(block, 'title');
    const url = extractLink(block);
    const description =
      extractTag(block, 'description') ||
      extractTag(block, 'summary') ||
      extractTag(block, 'content') ||
      title;
    const pubDate = extractTag(block, 'pubDate') || extractTag(block, 'updated') || extractTag(block, 'published');
    if (title && url) {
      items.push({ title, url, description, pubDate });
    }
    if (items.length >= limit) break;
  }
  return items;
}

function daysAgoIso(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

async function fetchSingleRss(cfg: FeedSourceConfig): Promise<RawSignal[]> {
  try {
    const res = await fetch(cfg.url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9',
      },
      signal: AbortSignal.timeout(6500),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const parsed = parseFeedXml(xml, cfg.limit * 2);
    const results: RawSignal[] = [];

    for (const entry of parsed) {
      if (cfg.requireStartupKeyword && !TECH_STARTUP_FILTER_RE.test(`${entry.title} ${entry.description}`)) {
        continue;
      }
      results.push({
        title: entry.title.replace(/\s+-\s+X$/i, '').slice(0, 180),
        url: entry.url,
        source: cfg.source,
        region: cfg.region,
        stage: cfg.stage,
        metric: cfg.region,
        description: entry.description.slice(0, 320),
        hintCategory: cfg.hintCategory,
        scoreHint: cfg.stage === 'early_signal' ? 75 : 50,
      });
      if (results.length >= cfg.limit) break;
    }
    return results;
  } catch {
    return [];
  }
}

export interface YcCompanyRecord {
  name: string;
  oneLiner: string;
  url: string;
  industries: string[];
  batch: string;
}

/** Leading indicator: SEC EDGAR Form D private seed/angel filings before media coverage. */
export async function fetchSecFormDStartups(): Promise<RawSignal[]> {
  const start = daysAgoIso(14);
  const end = daysAgoIso(-1);
  const queries = ['AI', 'Labs', 'Robotics', 'Health'];
  const results: RawSignal[] = [];
  const seenCiks = new Set<string>();

  await Promise.all(
    queries.map(async (entity) => {
      try {
        const url = `https://efts.sec.gov/LATEST/search-index?forms=D&dateRange=custom&startdt=${start}&enddt=${end}&entityName=${encodeURIComponent(entity)}`;
        const res = await fetch(url, {
          headers: { 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(6500),
        });
        if (!res.ok) return;
        const json = (await res.json()) as {
          hits?: {
            hits?: Array<{
              _source?: {
                ciks?: string[];
                display_names?: string[];
                file_date?: string;
                biz_locations?: string[];
                adsh?: string;
              };
            }>;
          };
        };

        for (const hit of json.hits?.hits ?? []) {
          const src = hit._source;
          const rawName = src?.display_names?.[0] ?? '';
          const cik = src?.ciks?.[0] ?? '';
          const adsh = src?.adsh ?? '';
          if (!rawName || !cik || !adsh || seenCiks.has(cik)) continue;
          // Exclude passive VC/SPV funds so only operating tech startups surface
          if (/\b(Fund|LP|Ventures|Partners|Capital|Series of|Trust)\b/i.test(rawName)) continue;

          seenCiks.add(cik);
          const cleanName = rawName.replace(/\s*\(CIK\s+\d+\)\s*$/i, '').trim();
          const cikInt = String(Number(cik));
          const filingUrl = `https://www.sec.gov/Archives/edgar/data/${cikInt}/${adsh.replace(/-/g, '')}/${adsh}-index.htm`;
          const loc = src?.biz_locations?.[0] || 'USA';
          results.push({
            title: `SEC Form D Filing: ${cleanName}`,
            url: filingUrl,
            source: 'SEC EDGAR Form D',
            region: 'USA / YC',
            stage: 'early_signal',
            metric: `Form D · ${src?.file_date || start}`,
            description: `Private Reg-D capital raise filed with the SEC from ${loc} — pre-press seed/venture signal.`,
            hintCategory: 'Startup Ideas',
            scoreHint: 90,
          });
        }
      } catch {
        // ignore partial SEC query error
      }
    }),
  );

  return results.slice(0, 6);
}

/** Leading indicator: China developer & indie builder community (V2EX). */
export async function fetchV2exChinaSignals(): Promise<RawSignal[]> {
  try {
    const res = await fetch('https://www.v2ex.com/api/topics/latest.json', {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(6500),
    });
    if (!res.ok) return [];
    const topics = (await res.json()) as Array<{
      title?: string;
      url?: string;
      content?: string;
      replies?: number;
      node?: { name?: string; title?: string };
    }>;

    const builderNodes = new Set(['create', 'programmer', 'agent', 'ai', 'gemini', 'cloud', 'share', 'python', 'rust', 'jobs']);
    return topics
      .filter((t) => t.title && t.url && builderNodes.has((t.node?.name || '').toLowerCase()))
      .slice(0, 6)
      .map((t) => ({
        title: t.title!,
        url: t.url!,
        source: `V2EX (${t.node?.title || t.node?.name || 'Tech'})`,
        region: 'China' as RadarRegion,
        stage: 'early_signal' as SignalStage,
        metric: `💬 ${t.replies ?? 0}`,
        description: cleanText(t.content || t.title!).slice(0, 260),
        hintCategory: t.node?.name === 'create' ? ('Startup Ideas' as RadarCategory) : ('Dev Tools' as RadarCategory),
        scoreHint: 65 + (t.replies ?? 0),
      }));
  } catch {
    return [];
  }
}

export async function fetchHackerNewsSignals(): Promise<RawSignal[]> {
  try {
    const [topRes, showRes] = await Promise.all([
      fetch('https://hacker-news.firebaseio.com/v0/topstories.json', { signal: AbortSignal.timeout(6500) }),
      fetch('https://hacker-news.firebaseio.com/v0/showstories.json', { signal: AbortSignal.timeout(6500) }),
    ]);
    const topIds = topRes.ok ? ((await topRes.json()) as number[]).slice(0, 10) : [];
    const showIds = showRes.ok ? ((await showRes.json()) as number[]).slice(0, 8) : [];
    const allIds = [...new Set([...showIds, ...topIds])];

    const stories = await Promise.all(
      allIds.map(async (id) => {
        try {
          const r = await fetch(`https://hacker-news.firebaseio.com/v0/item/${id}.json`, {
            signal: AbortSignal.timeout(4500),
          });
          if (!r.ok) return null;
          return (await r.json()) as { id: number; title?: string; url?: string; score?: number };
        } catch {
          return null;
        }
      }),
    );

    const showSet = new Set(showIds);
    return stories
      .filter((s): s is { id: number; title: string; url?: string; score?: number } => Boolean(s?.title))
      .map((s) => {
        const isShow = showSet.has(s.id) || /^(show|launch)\s+hn\b/i.test(s.title);
        return {
          title: s.title,
          url: s.url || `https://news.ycombinator.com/item?id=${s.id}`,
          source: isShow ? 'Launch / Show HN' : 'Hacker News',
          region: 'USA / YC' as RadarRegion,
          stage: (isShow ? 'early_signal' : 'community') as SignalStage,
          metric: `▲ ${s.score ?? 0}`,
          description: s.title,
          hintCategory: isShow ? ('Startup Ideas' as RadarCategory) : undefined,
          scoreHint: s.score ?? 10,
        };
      });
  } catch {
    return [];
  }
}

export async function fetchYCombinatorBatches(): Promise<{
  signals: RawSignal[];
  companies: YcCompanyRecord[];
}> {
  try {
    const metaRes = await fetch('https://yc-oss.github.io/api/meta.json', { signal: AbortSignal.timeout(6500) });
    if (!metaRes.ok) return { signals: [], companies: [] };
    const meta = (await metaRes.json()) as {
      batches?: Record<string, { name: string; count: number; api: string }>;
    };
    const batches = Object.values(meta.batches ?? {})
      .filter((b) => b.count >= 5 && b.api)
      .slice(0, 2);

    const signals: RawSignal[] = [];
    const allCompanies: YcCompanyRecord[] = [];
    for (const batch of batches) {
      try {
        const res = await fetch(batch.api, { signal: AbortSignal.timeout(6500) });
        if (!res.ok) continue;
        const rows = (await res.json()) as Array<{
          name: string;
          one_liner?: string;
          url?: string;
          website?: string;
          industries?: string[];
          regions?: string[];
          batch?: string;
        }>;
        for (const c of rows) {
          if (!c.name) continue;
          const url = c.url || c.website || 'https://www.ycombinator.com/companies';
          const oneLiner = c.one_liner || `${c.name} — ${batch.name} YC batch company.`;
          allCompanies.push({
            name: c.name,
            oneLiner,
            url,
            industries: c.industries ?? [],
            batch: c.batch || batch.name,
          });

          if (signals.length < 12) {
            const regionStr = (c.regions ?? []).join(' ');
            const region: RadarRegion = /germany|europe/i.test(regionStr)
              ? 'Germany / EU'
              : /china/i.test(regionStr)
                ? 'China'
                : /finland/i.test(regionStr)
                  ? 'Finland / Nordics'
                  : /ukraine/i.test(regionStr)
                    ? 'Ukraine'
                    : 'USA / YC';
            signals.push({
              title: `YC ${c.batch || batch.name}: ${c.name}`,
              url,
              source: 'Y Combinator',
              region,
              stage: 'early_signal',
              metric: (c.industries ?? []).slice(0, 2).join(' · ') || batch.name,
              description: oneLiner,
              hintCategory: 'Startup Ideas',
              scoreHint: 85,
            });
          }
        }
      } catch {
        // ignore partial batch failure
      }
    }
    return { signals, companies: allCompanies };
  } catch {
    return { signals: [], companies: [] };
  }
}

export async function fetchRedditSignals(): Promise<RawSignal[]> {
  const results: RawSignal[] = [];
  await Promise.all(
    REDDIT_FEEDS.map(async (feed) => {
      try {
        const proxyUrl = `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(feed.rssUrl)}`;
        const res = await fetch(proxyUrl, { signal: AbortSignal.timeout(6500) });
        if (!res.ok) return;
        const json = (await res.json()) as {
          status?: string;
          items?: Array<{ title?: string; link?: string; description?: string; pubDate?: string }>;
        };
        if (json.status !== 'ok' || !Array.isArray(json.items)) return;

        for (const item of json.items.slice(0, 4)) {
          if (!item.title || !item.link) continue;
          const cleaned = cleanText(item.description || '')
            .replace(/submitted by\s+\/u\/\S+/gi, '')
            .replace(/\[link\]|\[comments\]/gi, '')
            .trim();
          const description = cleaned.length >= 20 ? cleaned.slice(0, 300) : item.title.slice(0, 300);
          results.push({
            title: item.title.slice(0, 180),
            url: item.link,
            source: `Reddit ${feed.subreddit}`,
            region: 'Global',
            stage: 'community',
            metric: feed.subreddit,
            description,
            hintCategory: feed.hintCategory,
            scoreHint: 55,
          });
        }
      } catch {
        // ignore partial reddit proxy failure
      }
    }),
  );
  return results;
}

export async function fetchLobstersSignals(): Promise<RawSignal[]> {
  try {
    const res = await fetch('https://lobste.rs/hottest.json', {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(6500),
    });
    if (!res.ok) return [];
    const stories = (await res.json()) as Array<{
      title?: string;
      url?: string;
      short_id_url?: string;
      score?: number;
      tags?: string[];
    }>;
    return stories.slice(0, 6).flatMap((s) =>
      s.title
        ? [
            {
              title: s.title,
              url: s.url || s.short_id_url || 'https://lobste.rs',
              source: 'Lobsters',
              region: 'Global' as RadarRegion,
              stage: 'community' as SignalStage,
              metric: `▲ ${s.score ?? 0}`,
              description: `${(s.tags ?? []).length ? `[${s.tags!.join(', ')}] ` : ''}${s.title}`,
              scoreHint: s.score ?? 20,
            },
          ]
        : [],
    );
  } catch {
    return [];
  }
}

export async function fetchHuggingFaceSignals(): Promise<RawSignal[]> {
  const results: RawSignal[] = [];
  const [modelsRes, papersRes, spacesRes] = await Promise.all([
    fetch('https://huggingface.co/api/models?sort=trendingScore&limit=6', { signal: AbortSignal.timeout(6500) }).catch(() => null),
    fetch('https://huggingface.co/api/daily_papers?limit=5', { signal: AbortSignal.timeout(6500) }).catch(() => null),
    fetch('https://huggingface.co/api/spaces?sort=trendingScore&limit=6', { signal: AbortSignal.timeout(6500) }).catch(() => null),
  ]);

  if (modelsRes?.ok) {
    try {
      const models = (await modelsRes.json()) as Array<{
        id: string;
        likes?: number;
        downloads?: number;
        pipeline_tag?: string;
      }>;
      for (const m of models) {
        const isChinaOrg = /^(Qwen|deepseek-ai|THUDM|baichuan-inc|01-ai|MiniMaxAI|stepfun-ai|InternLM)\b/i.test(m.id);
        results.push({
          title: `HF Trending Model: ${m.id}`,
          url: `https://huggingface.co/${m.id}`,
          source: 'Hugging Face',
          region: isChinaOrg ? 'China' : 'Global',
          stage: 'early_signal',
          metric: `♥ ${(m.likes ?? 0).toLocaleString('en-US')}`,
          description: `${m.pipeline_tag || 'AI model'} — ${(m.downloads ?? 0).toLocaleString('en-US')} downloads.`,
          hintCategory: 'AI & Agents',
          scoreHint: m.likes ?? 40,
        });
      }
    } catch {
      // ignore
    }
  }

  if (spacesRes?.ok) {
    try {
      const spaces = (await spacesRes.json()) as Array<{
        id: string;
        likes?: number;
        sdk?: string;
      }>;
      for (const sp of spaces.slice(0, 4)) {
        const isChinaOrg = /^(Qwen|deepseek-ai|baidu|alibaba|tencent|ByteDance|THUDM)\b/i.test(sp.id);
        results.push({
          title: `HF Live Space: ${sp.id}`,
          url: `https://huggingface.co/spaces/${sp.id}`,
          source: 'HF Spaces',
          region: isChinaOrg ? 'China' : 'Global',
          stage: 'early_signal',
          metric: `♥ ${(sp.likes ?? 0).toLocaleString('en-US')}`,
          description: `Interactive live AI demo (${sp.sdk || 'gradio'}) — early product prototype.`,
          hintCategory: 'Startup Ideas',
          scoreHint: (sp.likes ?? 30) + 20,
        });
      }
    } catch {
      // ignore
    }
  }

  if (papersRes?.ok) {
    try {
      const papers = (await papersRes.json()) as Array<{
        paper?: { id?: string; title?: string; summary?: string; upvotes?: number };
      }>;
      for (const entry of papers.slice(0, 4)) {
        const p = entry.paper;
        if (!p?.id || !p.title) continue;
        results.push({
          title: p.title,
          url: `https://huggingface.co/papers/${p.id}`,
          source: 'HF Daily Papers',
          region: 'Global',
          stage: 'early_signal',
          metric: `▲ ${p.upvotes ?? 0}`,
          description: (p.summary || p.title).slice(0, 280),
          hintCategory: 'AI & Agents',
          scoreHint: p.upvotes ?? 30,
        });
      }
    } catch {
      // ignore
    }
  }

  return results;
}

/** Fetches recent GitHub repos in <= 2 requests and computes 7-day rising language velocity. */
export async function fetchGithubAndLanguageTrends(): Promise<{
  signals: RawSignal[];
  languageTrends: LanguageTrend[];
}> {
  const since7 = daysAgoIso(7);
  const since14 = daysAgoIso(14);
  const since30 = daysAgoIso(30);
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': USER_AGENT,
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  const signals: RawSignal[] = [];
  const languageTrends: LanguageTrend[] = [];

  try {
    const hotUrl = `https://api.github.com/search/repositories?q=${encodeURIComponent(`created:>${since7} stars:>15`)}&sort=stars&order=desc&per_page=100`;
    const hotRes = await fetch(hotUrl, { headers, signal: AbortSignal.timeout(8000) });
    if (hotRes.ok) {
      const json = (await hotRes.json()) as {
        items?: Array<{
          full_name: string;
          html_url: string;
          description: string | null;
          stargazers_count: number;
          language: string | null;
        }>;
      };
      const items = json.items ?? [];
      const langStats = new Map<
        string,
        { repoCount7d: number; totalStars7d: number; topRepo: string; topRepoUrl: string; topRepoStars: number }
      >();

      let totalTaggedRepos = 0;
      for (const repo of items) {
        if (repo.language) {
          totalTaggedRepos += 1;
          const prev = langStats.get(repo.language);
          if (!prev) {
            langStats.set(repo.language, {
              repoCount7d: 1,
              totalStars7d: repo.stargazers_count,
              topRepo: repo.full_name,
              topRepoUrl: repo.html_url,
              topRepoStars: repo.stargazers_count,
            });
          } else {
            prev.repoCount7d += 1;
            prev.totalStars7d += repo.stargazers_count;
            if (repo.stargazers_count > prev.topRepoStars) {
              prev.topRepo = repo.full_name;
              prev.topRepoUrl = repo.html_url;
              prev.topRepoStars = repo.stargazers_count;
            }
          }
        }
      }

      const sortedLangs = [...langStats.entries()]
        .sort((a, b) => b[1].totalStars7d - a[1].totalStars7d || b[1].repoCount7d - a[1].repoCount7d)
        .slice(0, 8);

      for (const [language, stats] of sortedLangs) {
        const sharePct = totalTaggedRepos ? Math.round((stats.repoCount7d / totalTaggedRepos) * 100) : 0;
        languageTrends.push({
          language,
          repoCount7d: stats.repoCount7d,
          totalStars7d: stats.totalStars7d,
          sharePct,
          topRepo: stats.topRepo,
          topRepoUrl: stats.topRepoUrl,
          topRepoStars: stats.topRepoStars,
        });
      }

      for (const trend of languageTrends.slice(0, 4)) {
        signals.push({
          title: `Rising Stack: ${trend.language} (${trend.repoCount7d} hot repos, ${trend.totalStars7d.toLocaleString('en-US')}★ in 7d)`,
          url: trend.topRepoUrl,
          source: 'GitHub Velocity',
          region: 'Global',
          stage: 'early_signal',
          metric: `${trend.sharePct}% share · ★ ${trend.totalStars7d.toLocaleString('en-US')}`,
          description: `Leading new ${trend.language} project this week: ${trend.topRepo} (★ ${trend.topRepoStars}).`,
          hintCategory: 'Rising Languages',
          language: trend.language,
          scoreHint: trend.totalStars7d,
        });
      }

      for (const repo of items.slice(0, 8)) {
        signals.push({
          title: repo.full_name,
          url: repo.html_url,
          source: 'GitHub',
          region: 'Global',
          stage: 'early_signal',
          metric: `★ ${repo.stargazers_count.toLocaleString('en-US')}`,
          description: `${repo.language ? `[${repo.language}] ` : ''}${repo.description || repo.full_name}`,
          hintCategory: 'GitHub Repos',
          language: repo.language,
          scoreHint: repo.stargazers_count,
        });
      }
    }
  } catch {
    // ignore partial GitHub failure
  }

  try {
    const stackQuery = `(topic:dotnet OR topic:csharp OR topic:playwright OR topic:security OR topic:ai-agent) pushed:>${since14} stars:>150`;
    const stackUrl = `https://api.github.com/search/repositories?q=${encodeURIComponent(stackQuery)}&sort=stars&order=desc&per_page=8`;
    const res = await fetch(stackUrl, { headers, signal: AbortSignal.timeout(7000) });
    if (res.ok) {
      const json = (await res.json()) as {
        items?: Array<{
          full_name: string;
          html_url: string;
          description: string | null;
          stargazers_count: number;
          language: string | null;
        }>;
      };
      for (const repo of json.items ?? []) {
        signals.push({
          title: repo.full_name,
          url: repo.html_url,
          source: 'GitHub',
          region: 'Global',
          stage: 'early_signal',
          metric: `★ ${repo.stargazers_count.toLocaleString('en-US')}`,
          description: `${repo.language ? `[${repo.language}] ` : ''}${repo.description || repo.full_name}`,
          language: repo.language,
          scoreHint: Math.min(repo.stargazers_count, 500),
        });
      }
    }
  } catch {
    // ignore
  }

  try {
    const localLlmQuery = `(ollama OR llama.cpp OR vllm OR gguf) created:>${since30} stars:>20`;
    const localUrl = `https://api.github.com/search/repositories?q=${encodeURIComponent(localLlmQuery)}&sort=stars&order=desc&per_page=10`;
    const res = await fetch(localUrl, { headers, signal: AbortSignal.timeout(7000) });
    if (res.ok) {
      const json = (await res.json()) as {
        items?: Array<{
          full_name: string;
          html_url: string;
          description: string | null;
          stargazers_count: number;
          language: string | null;
        }>;
      };
      for (const repo of json.items ?? []) {
        signals.push({
          title: repo.full_name,
          url: repo.html_url,
          source: 'GitHub Local LLM',
          region: 'Global',
          stage: 'early_signal',
          metric: `★ ${repo.stargazers_count.toLocaleString('en-US')}`,
          description: `${repo.language ? `[${repo.language}] ` : ''}${repo.description || repo.full_name}`,
          hintCategory: 'Local LLM Builds',
          language: repo.language,
          scoreHint: Math.min(repo.stargazers_count, 650) + 40,
        });
      }
    }
  } catch {
    // ignore
  }

  return { signals, languageTrends };
}

export async function fetchDevToSignals(): Promise<RawSignal[]> {
  const endpoints = [
    { url: 'https://dev.to/api/articles?top=7&per_page=6', cat: 'Dev Tools' as RadarCategory },
    { url: 'https://dev.to/api/articles?tag=startup&top=7&per_page=4', cat: 'Startup Ideas' as RadarCategory },
    { url: 'https://dev.to/api/articles?tag=security&top=14&per_page=4', cat: 'Security' as RadarCategory },
    { url: 'https://dev.to/api/articles?tag=dotnet&top=14&per_page=4', cat: '.NET / Automation' as RadarCategory },
  ];
  const results: RawSignal[] = [];
  await Promise.all(
    endpoints.map(async (ep) => {
      try {
        const res = await fetch(ep.url, { signal: AbortSignal.timeout(6500) });
        if (!res.ok) return;
        const articles = (await res.json()) as Array<{
          title: string;
          url: string;
          description: string;
          positive_reactions_count: number;
        }>;
        for (const a of articles) {
          results.push({
            title: a.title,
            url: a.url,
            source: 'DEV.to',
            region: 'Global',
            stage: 'community',
            metric: `♥ ${a.positive_reactions_count}`,
            description: a.description || a.title,
            hintCategory: ep.cat,
            scoreHint: a.positive_reactions_count,
          });
        }
      } catch {
        // ignore partial
      }
    }),
  );
  return results;
}

async function fetchExtraEnvRss(): Promise<RawSignal[]> {
  const raw = process.env.RADAR_EXTRA_RSS_URLS?.trim();
  if (!raw) return [];
  const urls = raw
    .split(',')
    .map((u) => u.trim())
    .filter((u) => u.startsWith('http://') || u.startsWith('https://'))
    .slice(0, 8);
  const batches = await Promise.all(
    urls.map((url, idx) =>
      fetchSingleRss({
        source: `Custom Feed #${idx + 1}`,
        url,
        region: 'Global',
        stage: 'early_signal',
        hintCategory: 'Startup Ideas',
        limit: 4,
      }),
    ),
  );
  return batches.flat();
}

export async function gatherAllRadarSignals(): Promise<{
  signals: RawSignal[];
  ycCompanies: YcCompanyRecord[];
  languageTrends: LanguageTrend[];
  activeSourceCount: number;
}> {
  const [secFormD, yc, hn, v2ex, reddit, lobsters, hf, gh, devto, extra, ...rssGroups] = await Promise.all([
    fetchSecFormDStartups(),
    fetchYCombinatorBatches(),
    fetchHackerNewsSignals(),
    fetchV2exChinaSignals(),
    fetchRedditSignals(),
    fetchLobstersSignals(),
    fetchHuggingFaceSignals(),
    fetchGithubAndLanguageTrends(),
    fetchDevToSignals(),
    fetchExtraEnvRss(),
    ...COUNTRY_AND_NICHE_RSS.map((cfg) => fetchSingleRss(cfg)),
  ]);

  const signals = [
    ...secFormD,
    ...yc.signals,
    ...hn,
    ...v2ex,
    ...reddit,
    ...lobsters,
    ...hf,
    ...gh.signals,
    ...devto,
    ...extra,
    ...rssGroups.flat(),
  ];

  const activeSources = new Set(signals.map((s) => s.source));
  return {
    signals,
    ycCompanies: yc.companies,
    languageTrends: gh.languageTrends,
    activeSourceCount: activeSources.size,
  };
}
