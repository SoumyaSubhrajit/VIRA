'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  Bookmark,
  Compass,
  Cpu,
  ExternalLink,
  Flame,
  Globe,
  Palette,
  Radar,
  RefreshCw,
  Send,
  TrendingUp,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { applyUiTheme, getSavedUiTheme, UI_THEMES, type UiTheme } from '@/lib/theme';
import {
  RADAR_CATEGORIES,
  RADAR_REGIONS,
  type GlobalStartupReport,
  type LanguageTrend,
  type SignalStage,
  type TechRadarItem,
  type TechRadarPayload,
} from '@/lib/radar/types';

const CATEGORY_FILTERS = ['All', ...RADAR_CATEGORIES, 'Saved'] as const;
const REGION_FILTERS = ['All Regions', ...RADAR_REGIONS] as const;
const STAGE_FILTERS: Array<{ id: 'all' | SignalStage; label: string }> = [
  { id: 'all', label: 'All Stages' },
  { id: 'early_signal', label: 'First-to-Know' },
  { id: 'community', label: 'Community' },
  { id: 'media', label: 'Media' },
];

const STAGE_LABEL: Record<SignalStage, string> = {
  early_signal: 'First-to-Know',
  community: 'Community',
  media: 'Media',
};

function formatSyncTime(iso: string | null): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(dt);
}

export default function TechRadarPage() {
  const [items, setItems] = useState<TechRadarItem[]>([]);
  const [languageTrends, setLanguageTrends] = useState<LanguageTrend[]>([]);
  const [report, setReport] = useState<GlobalStartupReport | null>(null);
  const [fetchedDate, setFetchedDate] = useState('');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [sourceCount, setSourceCount] = useState(0);
  const [filter, setFilter] = useState<string>('All');
  const [regionFilter, setRegionFilter] = useState<string>('All Regions');
  const [stageFilter, setStageFilter] = useState<'all' | SignalStage>('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [bgSyncing, setBgSyncing] = useState(false);
  const [notice, setNotice] = useState('');
  const [theme, setTheme] = useState<UiTheme>('light');

  useEffect(() => {
    const saved = getSavedUiTheme();
    setTheme(saved);
    applyUiTheme(saved);
  }, []);

  const applyPayload = useCallback((json: Partial<TechRadarPayload>) => {
    if (json.items) setItems(json.items);
    if (json.fetchedDate) setFetchedDate(json.fetchedDate);
    if (json.lastSyncedAt !== undefined) setLastSyncedAt(json.lastSyncedAt);
    if (json.languageTrends) setLanguageTrends(json.languageTrends);
    if (json.report !== undefined) setReport(json.report ?? null);
    if (typeof json.sourceCount === 'number') setSourceCount(json.sourceCount);
  }, []);

  const loadRadar = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/radar', { cache: 'no-store' });
      const json = (await res.json()) as Partial<TechRadarPayload>;
      if (res.ok && json.items) {
        applyPayload(json);
        if (json.refreshingInBackground) {
          setBgSyncing(true);
          window.setTimeout(async () => {
            try {
              const follow = await fetch('/api/radar', { cache: 'no-store' });
              const followJson = (await follow.json()) as Partial<TechRadarPayload>;
              if (follow.ok && followJson.items) applyPayload(followJson);
            } finally {
              setBgSyncing(false);
            }
          }, 5500);
        } else {
          setBgSyncing(false);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [applyPayload]);

  useEffect(() => {
    loadRadar();
  }, [loadRadar]);

  async function handleRefresh() {
    setRefreshing(true);
    setNotice('');
    try {
      const res = await fetch('/api/radar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'refresh' }),
      });
      const json = (await res.json()) as Partial<TechRadarPayload>;
      if (res.ok && json.items) {
        applyPayload(json);
        setBgSyncing(false);
        setNotice(
          `Global report & feeds synced across ${json.sourceCount ?? 'live'} sources (SEC Form D, YC, arXiv, HF Spaces, V2EX, HN, Reddit, X, EU/China/Finland/Ukraine).`,
        );
      }
    } finally {
      setRefreshing(false);
    }
  }

  async function handleToggleSave(id: string) {
    const res = await fetch('/api/radar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'toggle_save', id }),
    });
    const json = (await res.json()) as Partial<TechRadarPayload>;
    if (res.ok && json.items) applyPayload(json);
  }

  async function handleSendToCareer(item: TechRadarItem) {
    setNotice('');
    const res = await fetch('/api/radar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'send_to_career',
        title: item.title,
        howToUse: item.howToUse,
      }),
    });
    const json = (await res.json()) as { message?: string };
    if (res.ok && json.message) setNotice(json.message);
  }

  function handleThemeChange(nextTheme: UiTheme) {
    setTheme(nextTheme);
    applyUiTheme(nextTheme);
  }

  const visibleItems = items.filter((item) => {
    const catOk =
      filter === 'All' ? true : filter === 'Saved' ? item.saved : item.category === filter;
    const regionOk = regionFilter === 'All Regions' || (item.region || 'Global') === regionFilter;
    const stageOk = stageFilter === 'all' || (item.stage || 'community') === stageFilter;
    return catOk && regionOk && stageOk;
  });

  const syncLabel = formatSyncTime(lastSyncedAt);

  return (
    <div className="min-h-screen text-foreground">
      {/* Header */}
      <header className="glass-surface sticky top-0 z-20 border-b border-border bg-card/75 backdrop-blur-xl">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-5 py-3.5">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Operator
            </Link>
            <span className="text-border">/</span>
            <h1 className="text-sm font-semibold tracking-tight">Global Startup &amp; Tech Radar</h1>
            {fetchedDate && <Badge variant="muted">{syncLabel ? `${syncLabel} IST` : fetchedDate}</Badge>}
            {bgSyncing && <Badge variant="muted">Updating in background...</Badge>}
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/career"
              className="text-xs font-medium text-muted-foreground hover:text-foreground px-2"
            >
              Career →
            </Link>
            <Button onClick={handleRefresh} disabled={refreshing} variant="outline" size="sm">
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? 'Syncing...' : 'Sync Now'}
            </Button>
            <div className="relative flex items-center">
              <Palette className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <select
                aria-label="UI Style"
                value={theme}
                onChange={(e) => handleThemeChange(e.target.value as UiTheme)}
                className="h-8 rounded-lg border border-border bg-card pl-8 pr-2.5 text-xs font-medium text-foreground focus:outline-none"
              >
                {UI_THEMES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-5 py-8 space-y-6">
        <div className="space-y-1">
          <h2 className="text-2xl font-bold tracking-tight">Global Niche Startup Intelligence</h2>
          <p className="text-xs text-muted-foreground">
            First-to-know signals (SEC Form D, YC, arXiv, HF Spaces, GitHub 7d, V2EX, Show HN, Maria 01, Munich Startup, TechUkraine) + regional ecosystems across {sourceCount || '30+'} free sources. Auto-syncs every 4 hours.
          </p>
        </div>

        {notice && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs font-medium text-emerald-600">
            {notice}
          </div>
        )}

        {/* Global Niche Startup Report */}
        {report && (
          <div className="space-y-4">
            {/* Where You Stand + Signal Funnel */}
            <Card>
              <CardContent className="p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Compass className="h-4 w-4 text-emerald-600" />
                    <span className="text-sm font-semibold tracking-tight">
                      Global Report · Where You Stand
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    <Badge variant="default">
                      {report.earlySignalCount} First-to-Know
                    </Badge>
                    <Badge variant="muted">
                      {report.communityCount} Community
                    </Badge>
                    <Badge variant="muted">
                      {report.mediaCount} Media · {report.totalSignalsAnalyzed} analyzed
                    </Badge>
                  </div>
                </div>

                {report.siliconValleyShift && (
                  <div className="rounded-lg border border-border bg-muted/20 px-3.5 py-2.5 text-xs text-foreground">
                    <strong className="text-emerald-600 dark:text-emerald-400">Silicon Valley Pulse:</strong>{' '}
                    {report.siliconValleyShift}
                  </div>
                )}

                <div className="grid gap-3 md:grid-cols-3">
                  <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-1">
                    <div className="text-[11px] font-medium text-muted-foreground">Your Stack Overlap</div>
                    <div className="text-sm font-semibold">
                      {report.whereYouStand.matchingSignalsCount} live signals match your toolkit
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      Strongest fit: <span className="text-foreground font-medium">{report.whereYouStand.strongestFitVertical}</span>
                    </div>
                  </div>

                  <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-1">
                    <div className="text-[11px] font-medium text-muted-foreground">Market &amp; Language Shift</div>
                    <div className="text-xs text-foreground leading-relaxed">
                      {report.whereYouStand.gapToWatch}
                    </div>
                  </div>

                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-1">
                    <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                      Next Leverage Move
                    </div>
                    <div className="text-xs text-foreground leading-relaxed">
                      {report.whereYouStand.recommendedAction}
                    </div>
                  </div>
                </div>

                {/* Regional Briefs */}
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                  {report.regionalBriefs.map((rb) => (
                    <button
                      key={rb.region}
                      type="button"
                      onClick={() => setRegionFilter(rb.region)}
                      className="text-left rounded-lg border border-border bg-card/60 p-2.5 transition-colors hover:bg-muted/50"
                    >
                      <div className="flex items-center justify-between text-xs font-semibold">
                        <span>{rb.region}</span>
                        <span className="text-[10px] text-emerald-600">{rb.earlyCount} early</span>
                      </div>
                      <div className="mt-1 text-[10px] font-medium text-muted-foreground truncate">
                        {rb.dominantVertical}
                      </div>
                      <div className="mt-1 text-[11px] text-foreground line-clamp-2">
                        {rb.topSignalTitle}
                      </div>
                    </button>
                  ))}
                </div>
              </CardContent>
            </Card>

            {/* Sector Boom Scoreboard + Exact Startups */}
            {report.industryBoom && report.industryBoom.length > 0 && (
              <Card>
                <CardContent className="p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <BarChart3 className="h-4 w-4 text-emerald-600" />
                      <span className="text-xs font-semibold tracking-tight">
                        Sector Boom Scoreboard (Real YC Batch Counts + Live Launches)
                      </span>
                    </div>
                    <span className="text-[11px] text-muted-foreground">
                      Shows who is crowding vs where boring niches sit
                    </span>
                  </div>

                  <div className="grid gap-3 md:grid-cols-2">
                    {report.industryBoom.map((sector) => {
                      const deltaText =
                        sector.delta === null
                          ? null
                          : sector.delta > 0
                            ? `+${sector.delta}`
                            : `${sector.delta}`;
                      return (
                        <div
                          key={sector.industry}
                          className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold">{sector.industry}</span>
                            <div className="flex items-center gap-1.5">
                              <Badge
                                variant={
                                  sector.heatLevel === 'Booming' || sector.heatLevel === 'Niche'
                                    ? 'default'
                                    : 'muted'
                                }
                              >
                                {sector.heatLevel}
                              </Badge>
                              <span className="text-[11px] text-muted-foreground">
                                YC: {sector.ycBatchCount} ({sector.ycSharePct}%) · Live: {sector.liveSignalCount}
                                {deltaText ? ` (${deltaText})` : ''}
                              </span>
                            </div>
                          </div>

                          <p className="text-[11px] text-muted-foreground">{sector.boringWedgeHint}</p>

                          {sector.samples.length > 0 && (
                            <div className="space-y-1.5 border-t border-border/60 pt-2">
                              <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                                What startups are building right now
                              </div>
                              {sector.samples.map((st) => (
                                <a
                                  key={st.url}
                                  href={st.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="block rounded-md border border-border/60 bg-background/50 px-2.5 py-1.5 transition-colors hover:bg-muted/60"
                                >
                                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-foreground">
                                    <span className="truncate">{st.name}</span>
                                    <span className="shrink-0 text-[10px] font-normal text-muted-foreground">
                                      {st.source}
                                    </span>
                                  </div>
                                  <div className="mt-0.5 text-[11px] text-muted-foreground line-clamp-1">
                                    {st.whatTheyBuild}
                                  </div>
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            )}

            {/* What People Are Building With Local LLMs */}
            {report.localLlmBuilds && report.localLlmBuilds.builds.length > 0 && (
              <Card>
                <CardContent className="p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Cpu className="h-4 w-4 text-emerald-600" />
                      <span className="text-xs font-semibold tracking-tight">
                        What People Are Building With Local LLMs (Ollama / llama.cpp / vLLM / r/LocalLLaMA)
                      </span>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setFilter('Local LLM Builds')}
                    >
                      Filter Local LLM Builds
                    </Button>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {report.localLlmBuilds.topUseCases.map((uc) => (
                      <Badge key={uc} variant="muted">
                        Shift: {uc}
                      </Badge>
                    ))}
                  </div>

                  <div className="grid gap-2 md:grid-cols-2">
                    {report.localLlmBuilds.builds.map((b) => (
                      <a
                        key={b.url}
                        href={b.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-lg border border-border bg-muted/25 p-3 transition-colors hover:bg-muted/50 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-foreground">{b.title}</span>
                          <span className="shrink-0 text-[10px] text-muted-foreground">
                            {b.source} · {b.metric}
                          </span>
                        </div>
                        <p className="text-[11px] text-muted-foreground line-clamp-2">{b.whatItDoes}</p>
                      </a>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Cross-Region Vertical Convergence */}
            {report.hotVerticals.length > 0 && (
              <Card>
                <CardContent className="p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Flame className="h-4 w-4 text-amber-500" />
                      <span className="text-xs font-semibold tracking-tight">
                        Cross-Region Startup Convergence (Themes Spiking Across Countries)
                      </span>
                    </div>
                    <span className="text-[11px] text-muted-foreground">Ranked by multi-country + early signals</span>
                  </div>
                  <div className="grid gap-2.5 md:grid-cols-2">
                    {report.hotVerticals.slice(0, 4).map((v) => (
                      <div key={v.vertical} className="rounded-lg border border-border bg-muted/25 p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold">{v.vertical}</span>
                          <Badge variant="muted">
                            {v.signalCount} signals · {v.earlyCount} early
                          </Badge>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {v.regions.map((r) => (
                            <span
                              key={r}
                              className="rounded border border-border bg-background/60 px-1.5 py-0.5 text-[10px] text-muted-foreground"
                            >
                              {r}
                            </span>
                          ))}
                        </div>
                        <p className="text-[11px] text-muted-foreground">{v.opportunity}</p>
                        <div className="space-y-1 pt-0.5">
                          {v.topExamples.slice(0, 2).map((ex) => (
                            <a
                              key={ex.url}
                              href={ex.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="block truncate text-[11px] font-medium text-foreground hover:underline"
                            >
                              ↗ [{ex.region}] {ex.title}
                            </a>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        )}

        {/* Rising Languages (7-day GitHub velocity) */}
        {languageTrends.length > 0 && (
          <Card>
            <CardContent className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <TrendingUp className="h-4 w-4 text-emerald-600" />
                  <span className="text-xs font-semibold tracking-tight">
                    Rising Languages (7-Day GitHub Star Velocity)
                  </span>
                </div>
                <span className="text-[11px] text-muted-foreground">Top new repos created in last 7 days</span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {languageTrends.slice(0, 8).map((lang, idx) => (
                  <a
                    key={lang.language}
                    href={lang.topRepoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-lg border border-border bg-muted/30 p-2.5 transition-colors hover:bg-muted/60"
                  >
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span>
                        #{idx + 1} {lang.language}
                      </span>
                      <span className="text-[11px] text-emerald-600">{lang.sharePct}%</span>
                    </div>
                    <div className="mt-1 text-[11px] text-muted-foreground">
                      {lang.repoCount7d} repos · ★ {lang.totalStars7d.toLocaleString('en-US')}
                    </div>
                    <div className="mt-0.5 truncate text-[10px] text-muted-foreground">
                      Top: {lang.topRepo}
                    </div>
                  </a>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Filters: Stage, Region, Category */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 pr-1 text-[11px] font-medium text-muted-foreground">
              <Radar className="h-3.5 w-3.5" />
              Stage:
            </span>
            {STAGE_FILTERS.map((st) => (
              <Button
                key={st.id}
                size="sm"
                variant={stageFilter === st.id ? 'default' : 'outline'}
                onClick={() => setStageFilter(st.id)}
              >
                {st.label}
              </Button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 pr-1 text-[11px] font-medium text-muted-foreground">
              <Globe className="h-3.5 w-3.5" />
              Region:
            </span>
            {REGION_FILTERS.map((reg) => (
              <Button
                key={reg}
                size="sm"
                variant={regionFilter === reg ? 'default' : 'outline'}
                onClick={() => setRegionFilter(reg)}
              >
                {reg}
              </Button>
            ))}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {CATEGORY_FILTERS.map((cat) => (
              <Button
                key={cat}
                size="sm"
                variant={filter === cat ? 'default' : 'outline'}
                onClick={() => setFilter(cat)}
              >
                {cat}
              </Button>
            ))}
          </div>
        </div>

        {/* Feed */}
        {loading && items.length === 0 ? (
          <Card>
            <CardContent className="py-12 text-center text-xs text-muted-foreground">
              Fetching global startup ideas, rising languages, and first-to-know signals...
            </CardContent>
          </Card>
        ) : visibleItems.length === 0 ? (
          <Card>
            <CardContent className="py-12 text-center text-xs text-muted-foreground">
              No items matching &ldquo;{filter}&rdquo; in &ldquo;{regionFilter}&rdquo; ({STAGE_FILTERS.find((s) => s.id === stageFilter)?.label}).
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-3">
            {visibleItems.map((item) => (
              <Card key={item.id}>
                <CardContent className="p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="default">{item.category}</Badge>
                        <Badge variant={item.stage === 'early_signal' ? 'default' : 'muted'}>
                          {STAGE_LABEL[item.stage || 'community']}
                        </Badge>
                        {item.region && <Badge variant="muted">{item.region}</Badge>}
                        {item.language && <Badge variant="muted">{item.language}</Badge>}
                        <span className="text-[11px] font-medium text-muted-foreground">
                          {item.source} · {item.metric}
                        </span>
                      </div>
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground hover:underline"
                      >
                        {item.title}
                        <ExternalLink className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                      </a>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        size="sm"
                        variant={item.saved ? 'default' : 'outline'}
                        onClick={() => handleToggleSave(item.id)}
                        title="Bookmark item"
                      >
                        <Bookmark className="h-3.5 w-3.5" />
                        {item.saved ? 'Saved' : 'Save'}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleSendToCareer(item)}
                        title="Add as practical task in Career Roadmap"
                      >
                        <Send className="h-3.5 w-3.5" />
                        Try in Career
                      </Button>
                    </div>
                  </div>

                  <p className="text-xs text-foreground">{item.tldr}</p>
                  <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                    <strong className="text-foreground">Action / Startup Angle:</strong> {item.howToUse}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
