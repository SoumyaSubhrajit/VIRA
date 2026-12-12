'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Briefcase,
  Building2,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Plus,
  RefreshCw,
  Send,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type {
  CareerJobListing,
  CareerJobRadarPayload,
  JobTrack,
} from '@/lib/career/jobRadar';
import type { JobApplication, JobApplicationStatus } from '@/lib/planner/types';

type JobsApiResponse = CareerJobRadarPayload & {
  applications?: JobApplication[];
};

const TRACK_LABELS: Record<'all' | JobTrack, string> = {
  all: 'All Matches',
  dotnet_fullstack: '.NET / Full-Stack',
  automation_sdet: 'Automation / SDET',
  backend_ai: 'Backend / AI',
};

const LOCATION_FILTERS = ['All Locations', 'India / Hybrid', 'APAC / Remote', 'Global Remote'] as const;

const STATUS_OPTIONS: JobApplicationStatus[] = ['target', 'applied', 'interview', 'offer', 'rejected'];

export function JobRadarTab({
  onAddPrepToRoadmap,
  initialView = 'jobs',
}: {
  onAddPrepToRoadmap?: (title: string, criteria: string) => Promise<void>;
  initialView?: 'jobs' | 'prep';
}) {
  const [payload, setPayload] = useState<JobsApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [bgSyncing, setBgSyncing] = useState(false);
  const [trackFilter, setTrackFilter] = useState<'all' | JobTrack>('all');
  const [locFilter, setLocFilter] = useState<string>('All Locations');
  const [notice, setNotice] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Quick manual external application logger (LinkedIn / Naukri / Referral)
  const [manualCompany, setManualCompany] = useState('');
  const [manualRole, setManualRole] = useState('');
  const [manualSource, setManualSource] = useState('Naukri / LinkedIn');
  const [manualUrl, setManualUrl] = useState('');
  const [loggingBusy, setLoggingBusy] = useState(false);

  const loadJobs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/career/jobs', { cache: 'no-store' });
      const json = (await res.json()) as JobsApiResponse;
      if (res.ok && Array.isArray(json.jobs)) {
        setPayload(json);
        if (json.refreshingInBackground) {
          setBgSyncing(true);
          window.setTimeout(async () => {
            try {
              const follow = await fetch('/api/career/jobs', { cache: 'no-store' });
              const followJson = (await follow.json()) as JobsApiResponse;
              if (follow.ok && Array.isArray(followJson.jobs)) setPayload(followJson);
            } finally {
              setBgSyncing(false);
            }
          }, 5000);
        } else {
          setBgSyncing(false);
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadJobs();
  }, [loadJobs]);

  async function handleRefresh() {
    setRefreshing(true);
    setNotice('');
    try {
      const res = await fetch('/api/career/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'refresh' }),
      });
      const json = (await res.json()) as JobsApiResponse;
      if (res.ok && Array.isArray(json.jobs)) {
        setPayload(json);
        setBgSyncing(false);
        setNotice(`Synced ${json.jobs.length} matched roles across ${json.sourceCount} live ATS & remote boards.`);
      }
    } finally {
      setRefreshing(false);
    }
  }

  async function handleMarkApplied(job: CareerJobListing) {
    setNotice('');
    const res = await fetch('/api/career/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'log_apply',
        company: job.company,
        role: job.title,
        source: job.source,
        stack: job.matchedSkills.join(', ') || '.NET / Playwright',
        compensation: job.salaryHint || '12+ LPA Target',
        url: job.url,
        status: 'applied',
        notes: job.whyGoodFit,
      }),
    });
    const json = (await res.json()) as { ok?: boolean; applications?: JobApplication[] };
    if (res.ok && json.ok && json.applications) {
      setPayload((prev) => (prev ? { ...prev, applications: json.applications } : prev));
      setNotice(`Logged application to ${job.company} (${job.title}).`);
    }
  }

  async function handleManualLog(e: React.FormEvent) {
    e.preventDefault();
    if (!manualCompany.trim() || !manualRole.trim() || loggingBusy) return;
    setLoggingBusy(true);
    setNotice('');
    try {
      const res = await fetch('/api/career/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'log_apply',
          company: manualCompany.trim(),
          role: manualRole.trim(),
          source: manualSource.trim() || 'External',
          url: manualUrl.trim(),
          status: 'applied',
        }),
      });
      const json = (await res.json()) as { ok?: boolean; applications?: JobApplication[] };
      if (res.ok && json.applications) {
        setPayload((prev) => (prev ? { ...prev, applications: json.applications } : prev));
        setNotice(`Logged ${manualCompany.trim()} — ${manualRole.trim()}.`);
        setManualCompany('');
        setManualRole('');
        setManualUrl('');
      }
    } finally {
      setLoggingBusy(false);
    }
  }

  async function handleStatusChange(id: string, status: JobApplicationStatus) {
    const res = await fetch('/api/career/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_status', id, status }),
    });
    const json = (await res.json()) as { applications?: JobApplication[] };
    if (res.ok && json.applications) {
      setPayload((prev) => (prev ? { ...prev, applications: json.applications } : prev));
    }
  }

  async function handleCopyDm(job: CareerJobListing) {
    try {
      await navigator.clipboard.writeText(job.outreachDm);
      setCopiedId(job.id);
      window.setTimeout(() => setCopiedId(null), 2000);
    } catch {
      setNotice(job.outreachDm);
    }
  }

  const jobs = payload?.jobs ?? [];
  const applications = payload?.applications ?? [];
  const appliedUrls = new Set(applications.map((a) => a.url.toLowerCase()).filter(Boolean));
  const freshCount = jobs.filter((j) => j.isFresh48h).length;
  const activeCount = applications.filter((a) => a.status !== 'rejected').length;

  const visibleJobs = jobs.filter((job) => {
    const tOk = trackFilter === 'all' || job.track === trackFilter;
    const lOk = locFilter === 'All Locations' || job.remoteType === locFilter;
    return tOk && lOk;
  });

  if (initialView === 'prep') {
    return (
      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Clock className="h-4 w-4 text-emerald-600" />
              Realistic Weeknight Machine (Zero Weekend Guilt)
            </CardTitle>
            <CardDescription>
              Office 11:30 AM – 8:30 PM, weekends dedicated to your mother. Do 75 min total on Mon–Fri nights: 45–60 min focused prep + 20–30 min applying to 3–5 surgical roles.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-2">
            {(payload?.prepPlan ?? []).map((mod) => (
              <div key={mod.id} className="rounded-lg border border-border bg-muted/25 p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <Badge variant="default">{mod.round}</Badge>
                  <span className="text-[11px] font-medium text-muted-foreground">{mod.minutesPerNight}m</span>
                </div>
                <div className="text-sm font-semibold">{mod.title}</div>
                <ul className="space-y-1 text-xs text-muted-foreground list-disc pl-4">
                  {mod.mustKnowTopics.map((topic) => (
                    <li key={topic}>{topic}</li>
                  ))}
                </ul>
                <p className="rounded bg-background/60 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                  <strong>Skip:</strong> {mod.skipList}
                </p>
                {onAddPrepToRoadmap && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      onAddPrepToRoadmap(
                        mod.title,
                        `Cover: ${mod.mustKnowTopics.slice(0, 2).join('; ')}`,
                      )
                    }
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add to Roadmap
                  </Button>
                )}
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Building2 className="h-4 w-4 text-emerald-600" />
              Target Companies Paying 12–18+ LPA for .NET + Automation (2.7 YOE)
            </CardTitle>
            <CardDescription>
              Skip Google/Microsoft DSA traps for this jump. Target these 4 buckets where your exact C#/.NET + Playwright stack gets interviews fast.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-2">
            {(payload?.targetCompanies ?? []).map((co) => (
              <div key={co.name} className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Badge variant="muted">{co.segment}</Badge>
                  <span className="text-xs font-semibold text-emerald-600">{co.typicalBandLpa}</span>
                </div>
                <div className="text-xs font-semibold">{co.name}</div>
                <p className="text-[11px] text-muted-foreground">{co.whyTheyHireYourStack}</p>
                <a
                  href={co.careersUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 hover:underline"
                >
                  Open Live Search <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Summary & Action Header */}
      <Card>
        <CardContent className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Briefcase className="h-4 w-4 text-emerald-600" />
                <span className="text-sm font-semibold">
                  12+ LPA Surgical Job Radar (.NET / Full-Stack / Playwright Automation)
                </span>
                {bgSyncing && <Badge variant="muted">Syncing in background...</Badge>}
              </div>
              <p className="text-xs text-muted-foreground">
                Instead of 100 spam clicks/day, target 3–5 high-fit, fresh roles per night + send a short referral DM.
                {!payload?.resumeUploaded && ' Tip: upload your resume under VIRA Profile for tighter keyword scoring.'}
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={handleRefresh} disabled={refreshing}>
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? 'Syncing...' : 'Sync Jobs'}
            </Button>
          </div>

          <div className="grid grid-cols-3 gap-3 text-center">
            <div className="rounded-lg border border-border bg-muted/30 p-3">
              <div className="text-lg font-bold tabular-nums">{visibleJobs.length}</div>
              <div className="text-[11px] text-muted-foreground">Matched Roles</div>
            </div>
            <div className="rounded-lg border border-border bg-muted/30 p-3">
              <div className="text-lg font-bold tabular-nums text-emerald-600">{freshCount}</div>
              <div className="text-[11px] text-muted-foreground">Posted &lt;48h</div>
            </div>
            <div className="rounded-lg border border-border bg-muted/30 p-3">
              <div className="text-lg font-bold tabular-nums">{activeCount}</div>
              <div className="text-[11px] text-muted-foreground">Active Applications</div>
            </div>
          </div>
        </CardContent>
      </Card>

      {notice && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs font-medium text-emerald-600">
          {notice}
        </div>
      )}

      {/* Filters */}
      <div className="space-y-2">
        <div className="flex flex-wrap gap-1.5">
          {(Object.entries(TRACK_LABELS) as Array<['all' | JobTrack, string]>).map(([k, label]) => (
            <Button
              key={k}
              size="sm"
              variant={trackFilter === k ? 'default' : 'outline'}
              onClick={() => setTrackFilter(k)}
            >
              {label}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {LOCATION_FILTERS.map((loc) => (
            <Button
              key={loc}
              size="sm"
              variant={locFilter === loc ? 'default' : 'outline'}
              onClick={() => setLocFilter(loc)}
            >
              {loc}
            </Button>
          ))}
        </div>
      </div>

      {/* Live Job Feed */}
      {loading && jobs.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-xs text-muted-foreground">
            Scanning Greenhouse, Lever, Remotive, Jobicy APAC, Himalayas, RemoteOK &amp; WWR...
          </CardContent>
        </Card>
      ) : visibleJobs.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-xs text-muted-foreground">
            No matching jobs in this filter. Try &ldquo;All Matches&rdquo; or click Sync Jobs.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {visibleJobs.slice(0, 25).map((job) => {
            const alreadyApplied = appliedUrls.has(job.url.toLowerCase());
            return (
              <Card key={job.id}>
                <CardContent className="p-4 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="default">{job.matchScore}% Fit</Badge>
                        {job.isFresh48h && <Badge variant="success">Fresh &lt;48h</Badge>}
                        <Badge variant="muted">{job.remoteType}</Badge>
                        <span className="text-[11px] text-muted-foreground">
                          {job.company} · {job.location} · {job.source}
                        </span>
                      </div>
                      <a
                        href={job.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-sm font-semibold hover:underline"
                      >
                        {job.title}
                        <ExternalLink className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                      </a>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleCopyDm(job)}
                        title="Copy short referral/hiring manager DM"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        {copiedId === job.id ? 'Copied DM!' : 'Copy DM'}
                      </Button>
                      <Button
                        size="sm"
                        variant={alreadyApplied ? 'outline' : 'default'}
                        disabled={alreadyApplied}
                        onClick={() => handleMarkApplied(job)}
                      >
                        {alreadyApplied ? (
                          <>
                            <CheckCircle2 className="h-3.5 w-3.5" /> Applied
                          </>
                        ) : (
                          <>
                            <Send className="h-3.5 w-3.5" /> Log Applied
                          </>
                        )}
                      </Button>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {job.matchedSkills.map((sk) => (
                      <span
                        key={sk}
                        className="rounded border border-border bg-muted/40 px-1.5 py-0.5 text-[10px] text-foreground"
                      >
                        {sk}
                      </span>
                    ))}
                    {job.salaryHint && (
                      <span className="rounded border border-emerald-500/30 bg-emerald-500/5 px-1.5 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-400">
                        {job.salaryHint}
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-muted-foreground">{job.whyGoodFit}</p>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Manual External Application Logger + Pipeline */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Your Application Tracker (LinkedIn / Naukri / Direct)</CardTitle>
          <CardDescription>
            Log any role you apply to externally so VIRA tracks your real callback rate.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={handleManualLog} className="grid gap-2 sm:grid-cols-4">
            <input
              value={manualCompany}
              onChange={(e) => setManualCompany(e.target.value)}
              placeholder="Company (e.g. Zurich, EPAM)"
              className="h-9 rounded-lg border border-border bg-background px-3 text-xs"
            />
            <input
              value={manualRole}
              onChange={(e) => setManualRole(e.target.value)}
              placeholder="Role (e.g. .NET + Playwright)"
              className="h-9 rounded-lg border border-border bg-background px-3 text-xs"
            />
            <input
              value={manualUrl}
              onChange={(e) => setManualUrl(e.target.value)}
              placeholder="Job URL (optional)"
              className="h-9 rounded-lg border border-border bg-background px-3 text-xs"
            />
            <Button type="submit" size="sm" disabled={loggingBusy || !manualCompany.trim() || !manualRole.trim()}>
              <Plus className="h-3.5 w-3.5" />
              Log Applied
            </Button>
          </form>

          {applications.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              0 applications logged yet. Start with 3 high-fit applications tonight.
            </p>
          ) : (
            <div className="space-y-2">
              {applications.slice(0, 12).map((app) => (
                <div
                  key={app.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-semibold">{app.company}</span> — {app.role}{' '}
                    <span className="text-muted-foreground">({app.source} · {app.appliedDate || 'target'})</span>
                  </div>
                  <select
                    aria-label={`Status for ${app.company}`}
                    value={app.status}
                    onChange={(e) => handleStatusChange(app.id, e.target.value as JobApplicationStatus)}
                    className="h-7 rounded border border-border bg-card px-2 text-[11px]"
                  >
                    {STATUS_OPTIONS.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
