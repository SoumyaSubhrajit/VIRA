import crypto from 'crypto';
import { getSchedulerDb } from '@/lib/scheduler/db';
import { buildGlobalStartupReport } from './report';
import { gatherAllRadarSignals, type RawSignal } from './sources';
import {
  RADAR_CATEGORIES,
  RADAR_REGIONS,
  RADAR_STAGES,
  type GlobalStartupReport,
  type LanguageTrend,
  type RadarCategory,
  type RadarRegion,
  type SignalStage,
  type TechRadarItem,
  type TechRadarPayload,
} from './types';

export {
  RADAR_CATEGORIES,
  RADAR_REGIONS,
  RADAR_STAGES,
  type GlobalStartupReport,
  type LanguageTrend,
  type RadarCategory,
  type RadarRegion,
  type SignalStage,
  type TechRadarItem,
  type TechRadarPayload,
};

const RADAR_STALE_HOURS = 4;

let initialized: Promise<void> | null = null;
let inflightRefresh: Promise<TechRadarPayload> | null = null;

async function ensureTables(): Promise<void> {
  if (initialized) return initialized;
  initialized = (async () => {
    const db = await getSchedulerDb();
    if (process.env.TURSO_DATABASE_URL) {
      try {
        await Promise.all([
          db.prepare('SELECT region, stage, language FROM tech_radar_items LIMIT 1').get(),
          db.prepare('SELECT key FROM tech_radar_meta LIMIT 1').get(),
          db.prepare('SELECT id FROM tech_radar_reports LIMIT 1').get(),
        ]);
        return;
      } catch {
        // Missing table or missing new columns — fall through to DDL/migration
      }
    }
    await db.exec(`
      CREATE TABLE IF NOT EXISTS tech_radar_items (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        source TEXT NOT NULL,
        region TEXT NOT NULL DEFAULT 'Global',
        stage TEXT NOT NULL DEFAULT 'community',
        category TEXT NOT NULL,
        language TEXT,
        metric TEXT NOT NULL,
        tldr TEXT NOT NULL,
        how_to_use TEXT NOT NULL,
        saved INTEGER NOT NULL DEFAULT 0,
        fetched_date TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_tech_radar_date
        ON tech_radar_items(fetched_date DESC, saved DESC);

      CREATE TABLE IF NOT EXISTS tech_radar_meta (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tech_radar_reports (
        id TEXT PRIMARY KEY,
        fetched_date TEXT NOT NULL,
        synced_at TEXT NOT NULL,
        report_json TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_tech_radar_reports_synced
        ON tech_radar_reports(synced_at DESC);
    `);

    // Safely migrate pre-existing tech_radar_items tables lacking region/stage/language columns
    const columns = await db.all<{ name: string }>('PRAGMA table_info(tech_radar_items)').catch(() => []);
    const colNames = new Set(columns.map((c) => c.name));
    if (colNames.size > 0 && !colNames.has('region')) {
      await db.exec("ALTER TABLE tech_radar_items ADD COLUMN region TEXT NOT NULL DEFAULT 'Global'").catch(() => undefined);
    }
    if (colNames.size > 0 && !colNames.has('stage')) {
      await db.exec("ALTER TABLE tech_radar_items ADD COLUMN stage TEXT NOT NULL DEFAULT 'community'").catch(() => undefined);
    }
    if (colNames.size > 0 && !colNames.has('language')) {
      await db.exec('ALTER TABLE tech_radar_items ADD COLUMN language TEXT').catch(() => undefined);
    }
  })();
  return initialized;
}

function istToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function inferCategory(signal: RawSignal): RadarCategory {
  if (signal.hintCategory && (RADAR_CATEGORIES as readonly string[]).includes(signal.hintCategory)) {
    // Allow keyword overrides on generic feeds for sharper routing
    const text = `${signal.title} ${signal.description}`.toLowerCase();
    if (/\b(c#|dotnet|\.net|playwright|selenium|powershell|wpf|blazor)\b/i.test(text)) return '.NET / Automation';
    if (/\b(cve-|vulnerability|zero[- ]day|exploit|ransomware|pentest|appsec|oauth|auth bypass)\b/i.test(text)) return 'Security';
    return signal.hintCategory;
  }

  const text = `${signal.title} ${signal.description}`.toLowerCase();
  if (/\b(c#|dotnet|\.net|playwright|blazor)\b/i.test(text)) return '.NET / Automation';
  if (/\b(cve-|vulnerability|exploit|security|pentest|breach|auth)\b/i.test(text)) return 'Security';
  if (/\b(llm|agent|ai|model|gpt|claude|qwen|deepseek|inference|rag|mcp)\b/i.test(text)) return 'AI & Agents';
  if (/\b(yc|seed|series [abc]|raises|startup|founder|saas|launch|product hunt|b2b|revenue|mrr)\b/i.test(text)) return 'Startup Ideas';
  if (signal.source === 'GitHub') return 'GitHub Repos';
  return 'Dev Tools';
}

function defaultHowToUse(signal: RawSignal, category: RadarCategory): string {
  if (category === 'Startup Ideas') {
    return `Analyze the wedge & monetization from ${signal.region}: could you build a sharper vertical tool or automation around this gap?`;
  }
  if (category === 'Local LLM Builds') {
    return `Study what real workflow this Local LLM tool solves — especially if private businesses will pay to run it on-prem.`;
  }
  if (category === 'Rising Languages') {
    return `Track ${signal.language || 'this stack'} momentum across 7-day GitHub builds and benchmark its ecosystem for your next side project.`;
  }
  if (category === 'AI & Agents') {
    return `Test how this model/agent pattern can plug into VIRA or automate a high-friction workflow.`;
  }
  if (category === '.NET / Automation') {
    return `Evaluate for your .NET / QA / Playwright toolkit or apply the pattern in day-job automation.`;
  }
  if (category === 'Security') {
    return `Review the threat pattern and audit your own auth, APIs, or browser automation against it.`;
  }
  return `Inspect the ${signal.source} build and note one reusable idea for your engineering toolkit.`;
}

/**
 * Selects a balanced, diverse slate across regions & sources so no single feed
 * (e.g. GitHub or HN) crowds out China, Germany, Finland, Ukraine, YC, or Reddit/X.
 */
function selectBalancedSignals(signals: RawSignal[], maxItems = 36): RawSignal[] {
  const uniqueMap = new Map<string, RawSignal>();
  for (const s of signals) {
    const key = s.url.trim().toLowerCase();
    if (!uniqueMap.has(key)) uniqueMap.set(key, s);
  }
  const unique = [...uniqueMap.values()];

  // Group by source so every region/feed contributes top picks round-robin
  const byBucket = new Map<string, RawSignal[]>();
  for (const s of unique) {
    const bucketKey = `${s.region}::${s.source}`;
    const list = byBucket.get(bucketKey) ?? [];
    list.push(s);
    byBucket.set(bucketKey, list);
  }

  for (const list of byBucket.values()) {
    const stageRank = (st: SignalStage) => (st === 'early_signal' ? 2 : st === 'community' ? 1 : 0);
    list.sort((a, b) => stageRank(b.stage) - stageRank(a.stage) || (b.scoreHint ?? 0) - (a.scoreHint ?? 0));
  }

  const picked: RawSignal[] = [];
  const pickedUrls = new Set<string>();
  // Prioritize early-signal buckets first on round 0
  const buckets = [...byBucket.values()].sort((a, b) => {
    const sw = (st?: SignalStage) => (st === 'early_signal' ? 2 : st === 'community' ? 1 : 0);
    return sw(b[0]?.stage) - sw(a[0]?.stage);
  });
  let round = 0;

  while (picked.length < maxItems && buckets.some((b) => round < b.length)) {
    for (const b of buckets) {
      if (picked.length >= maxItems) break;
      const candidate = b[round];
      if (!candidate) continue;
      const key = candidate.url.trim().toLowerCase();
      if (pickedUrls.has(key)) continue;
      pickedUrls.add(key);
      picked.push(candidate);
    }
    round += 1;
  }

  return picked;
}

function curateDeterministically(signals: RawSignal[], today: string): TechRadarItem[] {
  const balanced = selectBalancedSignals(signals, 42);
  return balanced.map((s) => {
    const category = inferCategory(s);
    const tldr = (s.description && s.description !== s.title ? s.description : s.title).slice(0, 210);
    return {
      id: crypto.createHash('md5').update(s.url).digest('hex').slice(0, 12),
      title: s.title,
      url: s.url,
      source: s.source,
      region: s.region,
      stage: s.stage,
      category,
      language: s.language ?? null,
      metric: s.metric,
      tldr,
      howToUse: defaultHowToUse(s, category),
      saved: false,
      fetchedDate: today,
    };
  });
}

async function curateWithAi(signals: RawSignal[], today: string): Promise<TechRadarItem[]> {
  const pool = selectBalancedSignals(signals, 42);
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey || pool.length === 0) {
    return curateDeterministically(pool, today);
  }

  try {
    const model = process.env.OPENAI_FINANCE_MODEL || 'gpt-4o-mini';
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(25_000),
      body: JSON.stringify({
        model,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: `You curate a calm, high-signal multi-country Startup & Tech Radar for a software/AI builder.
Keep strong diversity across USA/YC, China, Germany/EU, Finland/Nordics, Ukraine, Reddit, X, GitHub Rising Languages, and Hugging Face.
Pick the best 24–28 items (skip politics, fluff, or clickbait).
For each item choose ONE category strictly from: ${RADAR_CATEGORIES.join(', ')}.
Write:
- tldr: 1 crisp English sentence explaining the startup idea, trend, or language shift (translate if non-English).
- howToUse: 1 practical sentence explaining the startup opportunity, build angle, or developer takeaway.
Return strict JSON: { "items": [ { "index": 0, "category": "...", "tldr": "...", "howToUse": "..." } ] }`,
          },
          {
            role: 'user',
            content: JSON.stringify(
              pool.map((u, index) => ({
                index,
                region: u.region,
                source: u.source,
                title: u.title,
                metric: u.metric,
                description: u.description.slice(0, 180),
              })),
            ),
          },
        ],
      }),
    });

    if (!res.ok) throw new Error(`OpenAI radar failed (${res.status})`);
    const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const raw = json.choices?.[0]?.message?.content;
    if (!raw) throw new Error('Empty radar AI payload');

    const parsed = JSON.parse(raw) as {
      items?: Array<{ index: number; category: string; tldr: string; howToUse: string }>;
    };
    const allowed = new Set<string>(RADAR_CATEGORIES);
    const curated: TechRadarItem[] = [];

    for (const pick of parsed.items ?? []) {
      const orig = pool[pick.index];
      if (!orig) continue;
      const cat: RadarCategory = allowed.has(pick.category)
        ? (pick.category as RadarCategory)
        : inferCategory(orig);

      curated.push({
        id: crypto.createHash('md5').update(orig.url).digest('hex').slice(0, 12),
        title: orig.title,
        url: orig.url,
        source: orig.source,
        region: orig.region,
        stage: orig.stage,
        category: cat,
        language: orig.language ?? null,
        metric: orig.metric,
        tldr: String(pick.tldr || orig.description).slice(0, 220),
        howToUse: String(pick.howToUse || defaultHowToUse(orig, cat)).slice(0, 240),
        saved: false,
        fetchedDate: today,
      });
    }

    if (curated.length > 0) return curated;
  } catch (err) {
    console.warn('[techRadar] AI curation fallback:', err);
  }

  return curateDeterministically(pool, today);
}

async function saveMetaOn(db: Awaited<ReturnType<typeof getSchedulerDb>>, key: string, value: unknown, nowIso: string): Promise<void> {
  await db
    .prepare(`
      INSERT INTO tech_radar_meta (key, value_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        value_json = excluded.value_json,
        updated_at = excluded.updated_at
    `)
    .run(key, JSON.stringify(value), nowIso);
}

async function readMeta<T>(key: string, fallback: T): Promise<{ value: T; updatedAt: string | null }> {
  const db = await getSchedulerDb();
  const row = await db
    .prepare('SELECT value_json, updated_at FROM tech_radar_meta WHERE key = ?')
    .get<{ value_json: string; updated_at: string }>(key)
    .catch(() => undefined);
  if (!row) return { value: fallback, updatedAt: null };
  try {
    return { value: JSON.parse(row.value_json) as T, updatedAt: row.updated_at };
  } catch {
    return { value: fallback, updatedAt: row.updated_at };
  }
}

export async function isTechRadarStale(maxAgeHours = RADAR_STALE_HOURS): Promise<boolean> {
  await ensureTables();
  const meta = await readMeta<{ lastSyncedAt?: string }>('sync_status', {});
  const lastAt = meta.value.lastSyncedAt || meta.updatedAt;
  if (!lastAt) return true;
  const ageMs = Date.now() - new Date(lastAt).getTime();
  return !Number.isFinite(ageMs) || ageMs >= maxAgeHours * 3_600_000;
}

export async function refreshTechRadar(): Promise<TechRadarPayload> {
  if (inflightRefresh) return inflightRefresh;
  inflightRefresh = (async () => {
    await ensureTables();
    const today = istToday();
    const db = await getSchedulerDb();

    const [{ signals, ycCompanies, languageTrends, activeSourceCount }, prevReportRow] = await Promise.all([
      gatherAllRadarSignals(),
      db
        .prepare('SELECT report_json FROM tech_radar_reports ORDER BY synced_at DESC LIMIT 1')
        .get<{ report_json: string }>()
        .catch(() => undefined),
    ]);

    let previousReport: GlobalStartupReport | null = null;
    if (prevReportRow?.report_json) {
      try {
        previousReport = JSON.parse(prevReportRow.report_json) as GlobalStartupReport;
      } catch {
        previousReport = null;
      }
    }

    const curated = await curateWithAi(signals, today);
    const now = new Date().toISOString();
    const report = buildGlobalStartupReport(signals, languageTrends, today, now, ycCompanies, previousReport);

    const writeTx = db.transaction(async (tx) => {
      // Keep saved items; replace non-saved items so multi-times-a-day refreshes stay crisp
      await tx.prepare('DELETE FROM tech_radar_items WHERE saved = 0').run();

      const stmt = tx.prepare(`
        INSERT INTO tech_radar_items (
          id, title, url, source, region, stage, category, language, metric, tldr, how_to_use, saved, fetched_date, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          region = excluded.region,
          stage = excluded.stage,
          category = excluded.category,
          language = excluded.language,
          metric = excluded.metric,
          tldr = excluded.tldr,
          how_to_use = excluded.how_to_use,
          fetched_date = excluded.fetched_date
      `);

      for (const item of curated) {
        await stmt.run(
          item.id,
          item.title,
          item.url,
          item.source,
          item.region,
          item.stage,
          item.category,
          item.language ?? null,
          item.metric,
          item.tldr,
          item.howToUse,
          today,
          now,
        );
      }

      await tx
        .prepare(`
          INSERT INTO tech_radar_reports (id, fetched_date, synced_at, report_json)
          VALUES (?, ?, ?, ?)
        `)
        .run(crypto.randomUUID(), today, now, JSON.stringify(report));

      await saveMetaOn(tx, 'language_trends', languageTrends, now);
      await saveMetaOn(tx, 'sync_status', { lastSyncedAt: now, activeSourceCount }, now);
    });

    await writeTx();
    return getTechRadar(false);
  })().finally(() => {
    inflightRefresh = null;
  });
  return inflightRefresh;
}

export async function getTechRadar(autoFetchIfStale = true): Promise<TechRadarPayload> {
  await ensureTables();
  const today = istToday();
  const db = await getSchedulerDb();

  const [rows, trendsMeta, syncMeta, reportRow] = await Promise.all([
    db
      .prepare(`
        SELECT id, title, url, source, region, stage, category, language, metric, tldr, how_to_use AS howToUse,
               saved, fetched_date AS fetchedDate
        FROM tech_radar_items
        ORDER BY fetched_date DESC, saved DESC, created_at DESC
      `)
      .all<Omit<TechRadarItem, 'saved'> & { saved: number }>(),
    readMeta<LanguageTrend[]>('language_trends', []),
    readMeta<{ lastSyncedAt?: string; activeSourceCount?: number }>('sync_status', {}),
    db
      .prepare('SELECT report_json FROM tech_radar_reports ORDER BY synced_at DESC LIMIT 1')
      .get<{ report_json: string }>()
      .catch(() => undefined),
  ]);

  let report: GlobalStartupReport | null = null;
  if (reportRow?.report_json) {
    try {
      report = JSON.parse(reportRow.report_json) as GlobalStartupReport;
    } catch {
      report = null;
    }
  }

  const lastSyncedAt = syncMeta.value.lastSyncedAt ?? syncMeta.updatedAt;
  const ageHours = lastSyncedAt ? (Date.now() - new Date(lastSyncedAt).getTime()) / 3_600_000 : Infinity;
  const isStale =
    rows.length === 0 ||
    !rows.some((r) => r.fetchedDate === today) ||
    ageHours >= RADAR_STALE_HOURS ||
    !report?.industryBoom;

  if (autoFetchIfStale && isStale) {
    return refreshTechRadar();
  }

  return {
    items: rows.map((r) => ({
      ...r,
      region: (r.region || 'Global') as RadarRegion,
      stage: (r.stage || 'community') as SignalStage,
      saved: r.saved === 1,
    })),
    fetchedDate: rows[0]?.fetchedDate ?? today,
    lastSyncedAt,
    languageTrends: trendsMeta.value,
    sourceCount: syncMeta.value.activeSourceCount ?? new Set(rows.map((r) => r.source)).size,
    report,
    stale: isStale,
  };
}

export async function getLatestRadarReport(): Promise<GlobalStartupReport | null> {
  await ensureTables();
  const db = await getSchedulerDb();
  const row = await db
    .prepare('SELECT report_json FROM tech_radar_reports ORDER BY synced_at DESC LIMIT 1')
    .get<{ report_json: string }>()
    .catch(() => undefined);
  if (!row?.report_json) return null;
  try {
    return JSON.parse(row.report_json) as GlobalStartupReport;
  } catch {
    return null;
  }
}

export async function toggleSaveRadarItem(id: string): Promise<TechRadarItem | null> {
  await ensureTables();
  const db = await getSchedulerDb();
  await db
    .prepare('UPDATE tech_radar_items SET saved = CASE WHEN saved = 1 THEN 0 ELSE 1 END WHERE id = ?')
    .run(id);
  const row = await db
    .prepare(`
      SELECT id, title, url, source, region, stage, category, language, metric, tldr, how_to_use AS howToUse,
             saved, fetched_date AS fetchedDate
      FROM tech_radar_items
      WHERE id = ?
    `)
    .get<Omit<TechRadarItem, 'saved'> & { saved: number }>(id);
  return row
    ? {
        ...row,
        region: (row.region || 'Global') as RadarRegion,
        stage: (row.stage || 'community') as SignalStage,
        saved: row.saved === 1,
      }
    : null;
}
