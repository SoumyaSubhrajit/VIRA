'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Briefcase,
  Building2,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Mail,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Target,
  Users,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import type {
  CareerJobListing,
  CareerJobRadarPayload,
  JobTrack,
} from '@/lib/career/jobRadar';
import { buildLinkedInTargets, VERIFIED_SEARCH_SHORTCUTS } from '@/lib/career/linkedin';
import type { CareerDailySummary, PacketStatus, TailoredResumePacket } from '@/lib/career/tailor';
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
const PACKET_STATUS_OPTIONS: PacketStatus[] = ['ready_to_submit', 'applied', 'interview', 'offer', 'rejected'];

export function JobRadarTab({
  onAddPrepToRoadmap,
  initialView = 'jobs',
}: {
  onAddPrepToRoadmap?: (title: string, criteria: string) => Promise<void>;
  initialView?: 'jobs' | 'prep';
}) {
  const [payload, setPayload] = useState<JobsApiResponse | null>(null);
  const [packets, setPackets] = useState<TailoredResumePacket[]>([]);
  const [summary, setSummary] = useState<CareerDailySummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [bgSyncing, setBgSyncing] = useState(false);
  const [trackFilter, setTrackFilter] = useState<'all' | JobTrack>('all');
  const [locFilter, setLocFilter] = useState<string>('All Locations');
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Tailoring state
  const [tailoringJobId, setTailoringJobId] = useState<string | null>(null);
  const [selectedPacket, setSelectedPacket] = useState<TailoredResumePacket | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [emailBusy, setEmailBusy] = useState(false);
  const packetDrawerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (selectedPacket) {
      packetDrawerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [selectedPacket]);

  // Paste any JD / URL studio
  const [pasteCompany, setPasteCompany] = useState('');
  const [pasteRole, setPasteRole] = useState('');
  const [pasteUrl, setPasteUrl] = useState('');
  const [pasteJd, setPasteJd] = useState('');
  const [pasteBusy, setPasteBusy] = useState(false);

  // Quick manual external application logger (LinkedIn / Naukri / Referral)
  const [manualCompany, setManualCompany] = useState('');
  const [manualRole, setManualRole] = useState('');
  const [manualSource, setManualSource] = useState('Naukri / LinkedIn');
  const [manualUrl, setManualUrl] = useState('');
  const [loggingBusy, setLoggingBusy] = useState(false);

  const loadJobs = useCallback(async () => {
    setLoading(true);
    try {
      const [jobsRes, tailorRes] = await Promise.all([
        fetch('/api/career/jobs', { cache: 'no-store' }),
        fetch('/api/career/tailor', { cache: 'no-store' }),
      ]);
      const json = (await jobsRes.json()) as JobsApiResponse;
      if (jobsRes.ok && Array.isArray(json.jobs)) {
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
      if (tailorRes.ok) {
        const tJson = (await tailorRes.json()) as {
          packets?: TailoredResumePacket[];
          summary?: CareerDailySummary;
        };
        if (Array.isArray(tJson.packets)) setPackets(tJson.packets);
        if (tJson.summary) setSummary(tJson.summary);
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
    setErrorMsg('');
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

  async function handleTailorJob(job: CareerJobListing) {
    setTailoringJobId(job.id);
    setNotice('');
    setErrorMsg('');
    try {
      const res = await fetch('/api/career/tailor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'tailor_one',
          jobId: job.id,
          company: job.company,
          role: job.title,
          location: job.location,
          source: job.source,
          url: job.url,
          track: job.track,
          postedAt: job.postedAt,
          postingTiming: job.postingTiming,
          bestStrategy: job.bestStrategy,
          salaryHint: job.salaryHint,
          jdText: `${job.title} at ${job.company}. Skills: ${job.matchedSkills.join(', ')}. ${job.whyGoodFit}`,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        packet?: TailoredResumePacket;
        packets?: TailoredResumePacket[];
        applications?: JobApplication[];
      };
      if (!res.ok || !json.packet) {
        setErrorMsg(json.error || 'Failed to tailor resume.');
        return;
      }
      if (json.packets) setPackets(json.packets);
      if ((json as { summary?: CareerDailySummary }).summary) {
        setSummary((json as { summary?: CareerDailySummary }).summary!);
      }
      if (json.applications) {
        setPayload((prev) => (prev ? { ...prev, applications: json.applications } : prev));
      }
      setSelectedPacket(json.packet);
      setNotice(
        `Tailored resume packet saved for ${json.packet.company} (${json.packet.atsScore}% ATS${json.packet.usedAi ? ' · AI tuned' : ' · Track tuned'}).`,
      );
    } finally {
      setTailoringJobId(null);
    }
  }

  async function handlePasteTailor(e: React.FormEvent) {
    e.preventDefault();
    if ((!pasteUrl.trim() && !pasteJd.trim() && !pasteRole.trim()) || pasteBusy) return;
    setPasteBusy(true);
    setNotice('');
    setErrorMsg('');
    try {
      const res = await fetch('/api/career/tailor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'tailor_one',
          company: pasteCompany.trim(),
          role: pasteRole.trim(),
          url: pasteUrl.trim(),
          jdText: pasteJd.trim(),
          source: pasteUrl.includes('naukri')
            ? 'Naukri'
            : pasteUrl.includes('linkedin')
              ? 'LinkedIn'
              : 'Pasted JD',
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        packet?: TailoredResumePacket;
        packets?: TailoredResumePacket[];
        applications?: JobApplication[];
      };
      if (!res.ok || !json.packet) {
        setErrorMsg(json.error || 'Could not tailor pasted JD.');
        return;
      }
      if (json.packets) setPackets(json.packets);
      if ((json as { summary?: CareerDailySummary }).summary) {
        setSummary((json as { summary?: CareerDailySummary }).summary!);
      }
      if (json.applications) {
        setPayload((prev) => (prev ? { ...prev, applications: json.applications } : prev));
      }
      setSelectedPacket(json.packet);
      setNotice(`Tailored packet created for ${json.packet.company} — ${json.packet.role} (${json.packet.atsScore}% ATS).`);
      setPasteCompany('');
      setPasteRole('');
      setPasteUrl('');
      setPasteJd('');
    } finally {
      setPasteBusy(false);
    }
  }

  async function handleBatchPrepareAndEmail() {
    if (batchBusy) return;
    setBatchBusy(true);
    setNotice('');
    setErrorMsg('');
    try {
      const res = await fetch('/api/career/tailor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'batch_prepare_and_email',
          limit: 20,
          sendEmail: true,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        preparedCount?: number;
        distinctCompanies?: number;
        aiTailoredCount?: number;
        packets?: TailoredResumePacket[];
        applications?: JobApplication[];
        emailResult?: { sent?: boolean; recipient?: string; provider?: string; error?: string };
      };
      if (!res.ok) {
        setErrorMsg(json.error || 'Batch prepare failed.');
        return;
      }
      if (json.packets) setPackets(json.packets);
      if ((json as { summary?: CareerDailySummary }).summary) {
        setSummary((json as { summary?: CareerDailySummary }).summary!);
      }
      if (json.applications) {
        setPayload((prev) => (prev ? { ...prev, applications: json.applications } : prev));
      }
      const emailNote = json.emailResult?.sent
        ? `Email sent to ${json.emailResult.recipient} (${json.emailResult.provider}).`
        : `Email not sent (${json.emailResult?.error || 'check mail config'}).`;
      setNotice(
        `Saved ${json.preparedCount ?? 0} tailored packets across ${json.distinctCompanies ?? 0} companies (${json.aiTailoredCount ?? 0} AI-tuned) in DB. ${emailNote}`,
      );
    } finally {
      setBatchBusy(false);
    }
  }

  async function handleEmailHistory() {
    if (emailBusy) return;
    setEmailBusy(true);
    setNotice('');
    setErrorMsg('');
    try {
      const res = await fetch('/api/career/tailor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'email_history' }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        emailResult?: { sent?: boolean; recipient?: string; provider?: string; error?: string };
      };
      if (!res.ok || !json.emailResult?.sent) {
        setErrorMsg(json.emailResult?.error || json.error || 'Could not send history email.');
        return;
      }
      setNotice(`DB job history emailed to ${json.emailResult.recipient} via ${json.emailResult.provider}.`);
    } finally {
      setEmailBusy(false);
    }
  }

  async function handlePacketStatusChange(id: string, status: PacketStatus) {
    const res = await fetch('/api/career/tailor', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_status', id, status }),
    });
    const json = (await res.json()) as {
      ok?: boolean;
      updated?: TailoredResumePacket;
      packets?: TailoredResumePacket[];
      applications?: JobApplication[];
    };
    if (res.ok && json.packets) {
      setPackets(json.packets);
      if (selectedPacket?.id === id && json.updated) setSelectedPacket(json.updated);
      if (json.applications) {
        setPayload((prev) => (prev ? { ...prev, applications: json.applications } : prev));
      }
    }
  }

  async function handleToggleLinkedInSent(id: string, sent: boolean) {
    const res = await fetch('/api/career/tailor', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'mark_linkedin_sent', id, sent }),
    });
    const json = (await res.json()) as {
      ok?: boolean;
      updated?: TailoredResumePacket;
      packets?: TailoredResumePacket[];
      summary?: CareerDailySummary;
    };
    if (res.ok && json.packets) {
      setPackets(json.packets);
      if (selectedPacket?.id === id && json.updated) setSelectedPacket(json.updated);
      if (json.summary) setSummary(json.summary);
    }
  }

  async function handleMarkApplied(job: CareerJobListing) {
    setNotice('');
    const existingPacket = packets.find(
      (p) => p.url && p.url.trim().toLowerCase() === job.url.trim().toLowerCase(),
    );
    if (existingPacket) {
      await handlePacketStatusChange(existingPacket.id, 'applied');
      setNotice(`Marked ${job.company} (${job.title}) as applied in DB history.`);
      return;
    }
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

  async function handleCopyText(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 2000);
    } catch {
      setNotice(text);
    }
  }

  const jobs = payload?.jobs ?? [];
  const applications = payload?.applications ?? [];
  const packetByUrl = new Map(
    packets.filter((p) => p.url).map((p) => [p.url.trim().toLowerCase(), p]),
  );
  const appliedUrls = new Set(
    applications
      .filter((a) => a.status !== 'target')
      .map((a) => a.url.toLowerCase())
      .filter(Boolean),
  );
  const freshCount = jobs.filter((j) => j.isFresh48h).length;
  const submittedCount = applications.filter((a) => a.status !== 'rejected' && a.status !== 'target').length;
  const queuedPacketsCount = packets.filter((p) => p.status === 'ready_to_submit').length;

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
              Office 11:30 AM – 8:30 PM, weekends dedicated to your mother. Do 75 min total on Mon–Fri nights: 45–60 min focused prep + 20–30 min applying to high-fit tailored packets.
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
              Skip Google/Microsoft DSA traps for this jump. Target these 4 buckets where your exact C#/.NET + Playwright + AI stack gets interviews fast.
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
                  12+ LPA Surgical Job Radar &amp; Resume Tailor Studio
                </span>
                {bgSyncing && <Badge variant="muted">Syncing in background...</Badge>}
              </div>
              <p className="text-xs text-muted-foreground">
                Tailors your verified resume per JD without hallucinating skills, saves company history in DB, and emails ready-to-submit PDFs.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" onClick={handleRefresh} disabled={refreshing}>
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                {refreshing ? 'Syncing...' : 'Sync Jobs'}
              </Button>
              <Button size="sm" onClick={handleBatchPrepareAndEmail} disabled={batchBusy}>
                <Sparkles className={`h-3.5 w-3.5 ${batchBusy ? 'animate-pulse' : ''}`} />
                {batchBusy ? 'Tailoring 20 Jobs...' : 'Prepare Top 20 Packets & Email Me'}
              </Button>
              <Button size="sm" variant="outline" onClick={handleEmailHistory} disabled={emailBusy || packets.length === 0}>
                <Mail className="h-3.5 w-3.5" />
                {emailBusy ? 'Sending...' : 'Email History'}
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
            <div className="rounded-lg border border-border bg-muted/30 p-3">
              <div className="text-lg font-bold tabular-nums">{visibleJobs.length}</div>
              <div className="text-[11px] text-muted-foreground">Matched Roles</div>
            </div>
            <div className="rounded-lg border border-border bg-muted/30 p-3">
              <div className="text-lg font-bold tabular-nums text-emerald-600">{freshCount}</div>
              <div className="text-[11px] text-muted-foreground">Posted &lt;48h</div>
            </div>
            <div className="rounded-lg border border-border bg-muted/30 p-3">
              <div className="text-lg font-bold tabular-nums text-amber-600">{queuedPacketsCount}</div>
              <div className="text-[11px] text-muted-foreground">Ready PDF Packets</div>
            </div>
            <div className="rounded-lg border border-border bg-muted/30 p-3">
              <div className="text-lg font-bold tabular-nums">{submittedCount}</div>
              <div className="text-[11px] text-muted-foreground">Submitted by You</div>
            </div>
          </div>
        </CardContent>
      </Card>

      {notice && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">
          {notice}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-xs font-medium text-red-600">
          {errorMsg}
        </div>
      )}

      {/* Daily Checklist & 12+ LPA Switch Milestones */}
      {summary && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Target className="h-4 w-4 text-emerald-600" />
                Daily Checklist ({summary.dateKey}) &amp; 12+ LPA Switch Milestones
              </CardTitle>
              <Badge variant={summary.autoBatchSentToday ? 'success' : 'muted'}>
                {summary.autoBatchSentToday ? '08:30 AM Auto-Batch Sent' : '08:30 AM Auto-Batch Armed'}
              </Badge>
            </div>
            <CardDescription>
              Track everyday submissions, LinkedIn referral asks, and overall momentum from DB history.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3 text-xs">
              <div className="rounded-lg border border-border bg-muted/25 p-3 space-y-1.5">
                <div className="flex items-center justify-between font-medium">
                  <span>Apps Submitted Today</span>
                  <span className="tabular-nums font-bold">{summary.appsToday}/{summary.appsTarget}</span>
                </div>
                <Progress value={Math.min(100, Math.round((summary.appsToday / summary.appsTarget) * 100))} />
              </div>
              <div className="rounded-lg border border-border bg-muted/25 p-3 space-y-1.5">
                <div className="flex items-center justify-between font-medium">
                  <span>LinkedIn Referrals Today</span>
                  <span className="tabular-nums font-bold">{summary.linkedinToday}/{summary.linkedinTarget}</span>
                </div>
                <Progress value={Math.min(100, Math.round((summary.linkedinToday / summary.linkedinTarget) * 100))} />
              </div>
              <div className="rounded-lg border border-border bg-muted/25 p-3 space-y-1">
                <div className="flex items-center justify-between font-medium">
                  <span>Total Funnel</span>
                  <span className="tabular-nums font-bold">{summary.submittedTotal} Apps</span>
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {summary.linkedinTotal} LinkedIn sent · {summary.interviewsTotal} interviews · {summary.offersTotal} offers
                </div>
              </div>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              {summary.milestones.map((m) => (
                <div key={m.id} className="rounded-lg border border-border bg-background/60 p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-1 text-[11px] font-semibold">
                    <span className="truncate">{m.label}</span>
                    <Badge variant={m.done ? 'success' : 'muted'}>{m.pct}%</Badge>
                  </div>
                  <Progress value={m.pct} />
                  <p className="text-[10px] text-muted-foreground">{m.detail}</p>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Paste Any JD / URL Tailor Studio */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-sm">
            <FileText className="h-4 w-4 text-emerald-600" />
            Tailor Resume for Any Naukri / LinkedIn / Company JD
          </CardTitle>
          <CardDescription>
            No fragile XPaths: paste a job URL or JD text, generate a JD-matched 1-page ATS PDF + answers, and save to DB history.
          </CardDescription>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {VERIFIED_SEARCH_SHORTCUTS.map((sc) => (
              <a
                key={sc.label}
                href={sc.url}
                target="_blank"
                rel="noopener noreferrer"
                title={sc.note}
                className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/30 px-2.5 py-1 text-[11px] font-medium hover:bg-muted/60"
              >
                {sc.label} <ExternalLink className="h-3 w-3" />
              </a>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={handlePasteTailor} className="space-y-2.5">
            <div className="grid gap-2 sm:grid-cols-3">
              <input
                value={pasteCompany}
                onChange={(e) => setPasteCompany(e.target.value)}
                placeholder="Company (e.g. Razorpay, Zurich)"
                className="h-9 rounded-lg border border-border bg-background px-3 text-xs"
              />
              <input
                value={pasteRole}
                onChange={(e) => setPasteRole(e.target.value)}
                placeholder="Role (e.g. Full-Stack .NET / SDET)"
                className="h-9 rounded-lg border border-border bg-background px-3 text-xs"
              />
              <input
                value={pasteUrl}
                onChange={(e) => setPasteUrl(e.target.value)}
                placeholder="Job Posting URL (optional)"
                className="h-9 rounded-lg border border-border bg-background px-3 text-xs"
              />
            </div>
            <textarea
              value={pasteJd}
              onChange={(e) => setPasteJd(e.target.value)}
              rows={3}
              placeholder="Paste the job description responsibilities & required skills here (or pass a public Greenhouse/Lever/company URL above)..."
              className="w-full rounded-lg border border-border bg-background p-3 text-xs"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2 text-[11px]">
                <a
                  href="/api/career/resume-pdf?track=dotnet_fullstack"
                  className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 hover:bg-muted/40"
                >
                  <Download className="h-3 w-3" /> .NET Track PDF
                </a>
                <a
                  href="/api/career/resume-pdf?track=backend_ai"
                  className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 hover:bg-muted/40"
                >
                  <Download className="h-3 w-3" /> AI/Backend PDF
                </a>
                <a
                  href="/api/career/resume-pdf?track=automation_sdet"
                  className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 hover:bg-muted/40"
                >
                  <Download className="h-3 w-3" /> SDET/Playwright PDF
                </a>
              </div>
              <Button
                type="submit"
                size="sm"
                disabled={pasteBusy || (!pasteUrl.trim() && !pasteJd.trim() && !pasteRole.trim())}
              >
                <Sparkles className="h-3.5 w-3.5" />
                {pasteBusy ? 'Tailoring...' : 'Tailor Resume & PDF'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Active Tailored Packet Preview Drawer */}
      {selectedPacket && (
        <div ref={packetDrawerRef}>
        <Card className="border-emerald-500/40 bg-emerald-500/5">
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm">
                  Tailored Packet: {selectedPacket.company} — {selectedPacket.role}
                </CardTitle>
                <CardDescription>
                  ATS Keyword Match: <strong>{selectedPacket.atsScore}%</strong> · Track: {TRACK_LABELS[selectedPacket.track]} · {selectedPacket.postingTiming} · {selectedPacket.usedAi ? 'AI-reworded' : 'Track-matched'}
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={`/api/career/resume-pdf?packetId=${encodeURIComponent(selectedPacket.id)}`}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-emerald-600 px-3 text-xs font-medium text-white hover:bg-emerald-700"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download Tailored PDF
                </a>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handlePacketStatusChange(selectedPacket.id, 'applied')}
                  disabled={selectedPacket.status === 'applied'}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {selectedPacket.status === 'applied' ? 'Submitted' : 'Mark Submitted'}
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="rounded-lg border border-emerald-500/30 bg-background/80 p-2.5">
              <span className="font-semibold text-emerald-700 dark:text-emerald-400">Best Strategy: </span>
              <span className="text-foreground">{selectedPacket.bestStrategy}</span>
            </div>
            <div>
              <div className="font-semibold text-foreground">Tailored Headline</div>
              <p className="text-muted-foreground">{selectedPacket.tailoredHeadline}</p>
            </div>
            <div>
              <div className="font-semibold text-foreground">Tailored Summary</div>
              <p className="text-muted-foreground">{selectedPacket.tailoredSummary}</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {selectedPacket.matchedKeywords.map((kw) => (
                <Badge key={kw} variant="success">Matched: {kw}</Badge>
              ))}
              {selectedPacket.missingKeywords.map((kw) => (
                <Badge key={kw} variant="muted">Gap (honest): {kw}</Badge>
              ))}
            </div>
            {selectedPacket.qa.length > 0 && (
              <div className="space-y-1.5 rounded-lg border border-border bg-background/70 p-3">
                <div className="font-semibold">Quick Form Answers (Copy-Paste)</div>
                {selectedPacket.qa.map((item) => (
                  <div key={item.question} className="space-y-0.5">
                    <div className="font-medium text-foreground">{item.question}</div>
                    <p className="text-muted-foreground">{item.answer}</p>
                  </div>
                ))}
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/70 p-2.5">
              <span className="text-muted-foreground flex-1 min-w-0 truncate">{selectedPacket.outreachDm}</span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => handleCopyText(`dm-${selectedPacket.id}`, selectedPacket.outreachDm)}
              >
                <Copy className="h-3 w-3" />
                {copiedId === `dm-${selectedPacket.id}` ? 'Copied!' : 'Copy DM'}
              </Button>
            </div>
            <div className="rounded-lg border border-sky-500/30 bg-sky-500/5 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-foreground">
                  <Users className="h-3.5 w-3.5 text-sky-600" />
                  Who to Talk To on LinkedIn ({selectedPacket.linkedin.companyQuery})
                </div>
                <Button
                  size="sm"
                  variant={selectedPacket.linkedinRequested ? 'default' : 'outline'}
                  onClick={() =>
                    handleToggleLinkedInSent(selectedPacket.id, !selectedPacket.linkedinRequested)
                  }
                >
                  <CheckCircle2 className="h-3 w-3" />
                  {selectedPacket.linkedinRequested ? 'LinkedIn Sent ✓' : 'Mark LinkedIn Sent'}
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                <strong>Connect Note ({selectedPacket.linkedin.connectionNote.length}/300 chars):</strong>{' '}
                {selectedPacket.linkedin.connectionNote}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={selectedPacket.linkedin.hiringManagersUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-7 items-center gap-1 rounded border border-border bg-background px-2.5 text-[11px] font-medium hover:bg-muted/40"
                >
                  Find Eng/QA Managers <ExternalLink className="h-3 w-3" />
                </a>
                <a
                  href={selectedPacket.linkedin.recruitersAndPeersUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-7 items-center gap-1 rounded border border-border bg-background px-2.5 text-[11px] font-medium hover:bg-muted/40"
                >
                  Find Recruiters / Peers <ExternalLink className="h-3 w-3" />
                </a>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    handleCopyText(`li-${selectedPacket.id}`, selectedPacket.linkedin.connectionNote)
                  }
                >
                  <Copy className="h-3 w-3" />
                  {copiedId === `li-${selectedPacket.id}` ? 'Copied Note!' : 'Copy Connect Note'}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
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
            Scanning Greenhouse, Lever, Ashby, Remotive, Jobicy APAC, Himalayas, RemoteOK &amp; WWR...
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
          {visibleJobs.slice(0, 30).map((job) => {
            const packet = packetByUrl.get(job.url.trim().toLowerCase());
            const alreadyApplied =
              appliedUrls.has(job.url.toLowerCase()) || packet?.status === 'applied';
            const isBusy = tailoringJobId === job.id;
            return (
              <Card key={job.id}>
                <CardContent className="p-4 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="default">{job.matchScore}% Fit</Badge>
                        {packet && <Badge variant="success">{packet.atsScore}% ATS Ready</Badge>}
                        <Badge variant={job.isFresh48h ? 'success' : 'muted'}>{job.postingTiming}</Badge>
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
                        disabled={isBusy}
                        onClick={() => (packet ? setSelectedPacket(packet) : handleTailorJob(job))}
                      >
                        <Sparkles className={`h-3.5 w-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                        {isBusy ? 'Tailoring...' : packet ? 'View Packet' : 'Tailor & PDF'}
                      </Button>
                      {packet && (
                        <a
                          href={`/api/career/resume-pdf?packetId=${encodeURIComponent(packet.id)}`}
                          className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium hover:bg-muted/40"
                        >
                          <Download className="h-3.5 w-3.5" />
                          PDF
                        </a>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleCopyText(job.id, packet?.outreachDm || job.outreachDm)}
                        title="Copy short referral/hiring manager DM"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        {copiedId === job.id ? 'Copied!' : 'Copy DM'}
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
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                      <strong>Strategy:</strong> {job.bestStrategy}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      {(() => {
                        const li =
                          packet?.linkedin ??
                          buildLinkedInTargets({
                            company: job.company,
                            role: job.title,
                            track: job.track,
                            location: job.location,
                          });
                        return (
                          <>
                            <a
                              href={li.hiringManagersUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-sky-600 hover:underline"
                            >
                              <Users className="h-3 w-3" /> Managers
                            </a>
                            <a
                              href={li.recruitersAndPeersUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-sky-600 hover:underline"
                            >
                              Recruiters <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          </>
                        );
                      })()}
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Tailored Packets DB History */}
      {packets.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Tailored Resume &amp; Company History (Saved in DB)</CardTitle>
            <CardDescription>
              Every tailored company &amp; role is tracked here with its customized ATS PDF and submission status.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {packets.slice(0, 30).map((pkt) => (
              <div
                key={pkt.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 px-3 py-2 text-xs"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold">{pkt.company}</span>
                    <span>— {pkt.role}</span>
                    <Badge variant="default">{pkt.atsScore}% ATS</Badge>
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {pkt.source} · {TRACK_LABELS[pkt.track]} · Updated {pkt.updatedAt.slice(0, 10)}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => setSelectedPacket(pkt)}>
                    Preview
                  </Button>
                  <Button
                    size="sm"
                    variant={pkt.linkedinRequested ? 'default' : 'outline'}
                    onClick={() => handleToggleLinkedInSent(pkt.id, !pkt.linkedinRequested)}
                    title={pkt.linkedin.connectionNote}
                  >
                    <Users className="h-3 w-3" />
                    {pkt.linkedinRequested ? 'LI Sent ✓' : 'Mark LI Sent'}
                  </Button>
                  <a
                    href={`/api/career/resume-pdf?packetId=${encodeURIComponent(pkt.id)}`}
                    className="inline-flex h-7 items-center gap-1 rounded border border-border bg-card px-2 text-[11px] hover:bg-muted/40"
                  >
                    <Download className="h-3 w-3" /> PDF
                  </a>
                  {pkt.url && (
                    <a
                      href={pkt.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-7 items-center gap-1 rounded border border-border bg-card px-2 text-[11px] hover:bg-muted/40"
                    >
                      Job <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  <select
                    aria-label={`Packet status for ${pkt.company}`}
                    value={pkt.status}
                    onChange={(e) => handlePacketStatusChange(pkt.id, e.target.value as PacketStatus)}
                    className="h-7 rounded border border-border bg-card px-2 text-[11px]"
                  >
                    {PACKET_STATUS_OPTIONS.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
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
              0 applications logged yet. Start by downloading tailored PDFs or logging external submissions.
            </p>
          ) : (
            <div className="space-y-2">
              {applications.slice(0, 25).map((app) => (
                <div
                  key={app.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-semibold">{app.company}</span> — {app.role}{' '}
                    <span className="text-muted-foreground">({app.source} · {app.appliedDate || 'queued'})</span>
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
