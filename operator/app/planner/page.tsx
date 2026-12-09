'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Brain,
  Briefcase,
  CheckCircle2,
  Clock,
  Cpu,
  Dumbbell,
  Flame,
  Pause,
  Play,
  Plus,
  Rocket,
  RotateCcw,
  Sparkles,
  Target,
  Trash2,
} from 'lucide-react';
import type {
  GoalStatus,
  JobApplicationStatus,
  KeyResultStatus,
  PlannerGoal,
  PlannerKeyResult,
  SprintOutcome,
  SystemDesignStatus,
  SystemDesignTopic,
  WarRoomSnapshot,
} from '@/lib/planner/types';
import ViraMoodBar from '@/components/ViraMoodBar';
import styles from './planner.module.css';

type WarRoomTab = 'sprint' | 'sysdesign' | 'jobs' | 'yc';

function formatTimer(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function goalProgressPercent(goal: PlannerGoal): number {
  return clampPercent((goal.currentValue / Math.max(1, goal.targetValue)) * 100);
}

function keyResultProgressPercent(kr: PlannerKeyResult): number {
  const span = kr.target - kr.baseline;
  if (Math.abs(span) < 0.0001) return kr.current >= kr.target ? 100 : 0;
  return clampPercent(((kr.current - kr.baseline) / span) * 100);
}

function addDaysToDateKey(dateKey: string, days: number): string {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : new Date().toISOString().slice(0, 10);
  return new Date(new Date(`${base}T00:00:00Z`).getTime() + days * 86_400_000).toISOString().slice(0, 10);
}


export default function PlannerWarRoomPage() {
  const [snap, setSnap] = useState<WarRoomSnapshot | null>(null);
  const [tab, setTab] = useState<WarRoomTab>('sprint');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');

  // Sprint Focus Timer
  const [timerSeconds, setTimerSeconds] = useState(150 * 60);
  const [timerRunning, setTimerRunning] = useState(false);

  // Editable day sprint state
  const [b1Title, setB1Title] = useState('');
  const [b1Proof, setB1Proof] = useState('');
  const [b2Title, setB2Title] = useState('');
  const [b2Proof, setB2Proof] = useState('');
  const [b3Title, setB3Title] = useState('');
  const [b3Proof, setB3Proof] = useState('');
  const [shippedNote, setShippedNote] = useState('');
  const [tomorrowLock, setTomorrowLock] = useState('');
  const [aiPlanning, setAiPlanning] = useState(false);

  // Second Brain Truth Audit & Q&A state
  const [brainBusy, setBrainBusy] = useState(false);
  const [brainQuestion, setBrainQuestion] = useState('');
  const [brainAnswer, setBrainAnswer] = useState('');
  const [brainAsking, setBrainAsking] = useState(false);

  // Quick Task add
  const [taskTitle, setTaskTitle] = useState('');
  const [taskTime, setTaskTime] = useState('22:00');

  // Goal / Key Result system
  const [goalFormOpen, setGoalFormOpen] = useState(false);
  const [goalDraft, setGoalDraft] = useState({
    title: '',
    why: '',
    deadline: '',
    priority: '2',
    successMetric: '',
    targetValue: '100',
    currentValue: '0',
    confidence: '60',
  });
  const [goalBusy, setGoalBusy] = useState(false);
  const [autoBusy, setAutoBusy] = useState(false);
  const [krFormGoalId, setKrFormGoalId] = useState<string | null>(null);
  const [krDraft, setKrDraft] = useState({
    title: '',
    target: '10',
    current: '0',
    estimatedMinutes: '60',
    energy: 'medium',
    taskTemplate: '',
  });
  const [krBusy, setKrBusy] = useState(false);

  // System Design Drill state
  const [activeDrillTopic, setActiveDrillTopic] = useState<SystemDesignTopic | null>(null);
  const [drillOutput, setDrillOutput] = useState('');
  const [drillBusy, setDrillBusy] = useState(false);

  // Job Switch Add state
  const [jobCompany, setJobCompany] = useState('');
  const [jobRole, setJobRole] = useState('');
  const [jobSource, setJobSource] = useState('LinkedIn');
  const [jobComp, setJobComp] = useState('');
  const [jobUrl, setJobUrl] = useState('');
  const [jobBusy, setJobBusy] = useState(false);

  // YC / Post-SaaS Idea Validator state
  const [ideaTitle, setIdeaTitle] = useState('');
  const [ideaDomain, setIdeaDomain] = useState('AI-Native Services ("Software as a Worker")');
  const [ideaPain, setIdeaPain] = useState('');
  const [ideaBusy, setIdeaBusy] = useState(false);

  const loadSnapshot = useCallback(async () => {
    try {
      const res = await fetch('/api/planner', { cache: 'no-store' });
      const json = (await res.json()) as WarRoomSnapshot & { error?: string };
      if (!res.ok) throw new Error(json.error || 'Failed to load War Room.');
      setSnap(json);
      setB1Title(json.day.block1Title);
      setB1Proof(json.day.block1Proof ?? '');
      setB2Title(json.day.block2Title);
      setB2Proof(json.day.block2Proof ?? '');
      setB3Title(json.day.block3Title);
      setB3Proof(json.day.block3Proof ?? '');
      setShippedNote(json.day.shippedNote);
      setTomorrowLock(json.day.tomorrowLock);
      setErrorMsg('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Load failed.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const action = params.get('mailAction');
    if (!action) return;
    const taskTitle = params.get('task');
    if (action === 'done' || action === 'skip' || action === 'reopen') {
      const label = action === 'done' ? 'Marked done' : action === 'skip' ? 'Skipped' : 'Reopened';
      setNoticeMsg(`${label} from email${taskTitle ? `: ${taskTitle}` : ''}`);
    } else if (action === 'missing') {
      setErrorMsg('That task no longer exists — it may have been deleted.');
    } else {
      setErrorMsg('That email action link was invalid.');
    }
    params.delete('mailAction');
    params.delete('task');
    const query = params.toString();
    window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
  }, []);

  useEffect(() => {
    if (!timerRunning) return;
    const id = setInterval(() => {
      setTimerSeconds((prev) => {
        if (prev <= 1) {
          setTimerRunning(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [timerRunning]);

  const patchDay = async (patch: Record<string, unknown>, message?: string) => {
    if (!snap) return;
    setErrorMsg('');
    try {
      const res = await fetch('/api/planner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update_day', date: snap.today, patch }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Could not update sprint.');
      if (message) setNoticeMsg(message);
      await loadSnapshot();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Update failed.');
    }
  };

  const postPlanner = async (payload: Record<string, unknown>) => {
    const res = await fetch('/api/planner', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = (await res.json()) as { ok?: boolean; error?: string } & Record<string, unknown>;
    if (!res.ok || !json.ok) throw new Error(json.error || 'Planner action failed.');
    return json;
  };

  const openGoalForm = () => {
    setGoalDraft({
      title: '',
      why: '',
      deadline: addDaysToDateKey(snap?.today ?? '', 30),
      priority: '2',
      successMetric: '',
      targetValue: '100',
      currentValue: '0',
      confidence: '60',
    });
    setGoalFormOpen(true);
  };

  const handleCreateGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goalDraft.title.trim() || !goalDraft.deadline || goalBusy) return;
    setGoalBusy(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      await postPlanner({
        action: 'create_goal',
        title: goalDraft.title.trim(),
        why: goalDraft.why.trim(),
        deadline: goalDraft.deadline,
        priority: Number(goalDraft.priority),
        successMetric: goalDraft.successMetric.trim(),
        targetValue: Number(goalDraft.targetValue || 100),
        currentValue: Number(goalDraft.currentValue || 0),
        confidence: clampPercent(Number(goalDraft.confidence || 60)) / 100,
      });
      setGoalFormOpen(false);
      setNoticeMsg('Goal created. Add at least one key result, then plan tonight’s sprint.');
      await loadSnapshot();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not create goal.');
    } finally {
      setGoalBusy(false);
    }
  };

  const handleUpdateGoal = async (id: string, patch: Record<string, unknown>, message?: string) => {
    setErrorMsg('');
    try {
      await postPlanner({ action: 'update_goal', id, ...patch });
      if (message) setNoticeMsg(message);
      await loadSnapshot();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update goal.');
    }
  };

  const handleDeleteGoal = async (goal: PlannerGoal) => {
    if (!window.confirm(`Delete “${goal.title}” and all of its key results?`)) return;
    setErrorMsg('');
    try {
      await postPlanner({ action: 'delete_goal', id: goal.id });
      setKrFormGoalId(null);
      setNoticeMsg('Goal deleted.');
      await loadSnapshot();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not delete goal.');
    }
  };

  const handleCreateKr = async (e: React.FormEvent, goalId: string) => {
    e.preventDefault();
    if (!krDraft.title.trim() || krBusy) return;
    setKrBusy(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      await postPlanner({
        action: 'create_kr',
        goalId,
        title: krDraft.title.trim(),
        metricType: 'count',
        target: Number(krDraft.target || 1),
        current: Number(krDraft.current || 0),
        estimatedMinutes: Number(krDraft.estimatedMinutes || 60),
        energy: krDraft.energy,
        taskTemplate: krDraft.taskTemplate.trim() || krDraft.title.trim(),
      });
      setKrFormGoalId(null);
      setNoticeMsg('Key result added.');
      await loadSnapshot();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not add key result.');
    } finally {
      setKrBusy(false);
    }
  };

  const handleUpdateKr = async (id: string, patch: Record<string, unknown>, message?: string) => {
    setErrorMsg('');
    try {
      await postPlanner({ action: 'update_kr', id, ...patch });
      if (message) setNoticeMsg(message);
      await loadSnapshot();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update key result.');
    }
  };

  const handleDeleteKr = async (kr: PlannerKeyResult) => {
    if (!window.confirm(`Delete key result “${kr.title}”?`)) return;
    setErrorMsg('');
    try {
      await postPlanner({ action: 'delete_kr', id: kr.id });
      setNoticeMsg('Key result deleted.');
      await loadSnapshot();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not delete key result.');
    }
  };

  const handleAutoSchedule = async () => {
    if (!snap || autoBusy) return;
    setAutoBusy(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const json = await postPlanner({ action: 'auto_schedule_goals', date: snap.today });
      const created = Number(json.tasksCreated ?? 0);
      setNoticeMsg(
        `Tonight’s sprint locked: ${created} goal task${created === 1 ? '' : 's'} placed into the 21:45 / 22:45 / 23:45 slots.`,
      );
      await loadSnapshot();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not auto-schedule goals.');
    } finally {
      setAutoBusy(false);
    }
  };

  const handleAiPlanToday = async () => {
    if (!snap || aiPlanning) return;
    setAiPlanning(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const res = await fetch('/api/planner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ai_plan_day', date: snap.today }),
      });
      const json = (await res.json()) as { ok?: boolean; rationale?: string; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'AI planner failed.');
      setNoticeMsg(json.rationale || 'Locked today’s 2.5h sprint blocks.');
      await loadSnapshot();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI plan failed.');
    } finally {
      setAiPlanning(false);
    }
  };

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim() || !snap) return;
    await fetch('/api/planner', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create_task',
        date: snap.today,
        title: taskTitle.trim(),
        startTime: taskTime,
      }),
    });
    setTaskTitle('');
    await loadSnapshot();
  };

  const handleToggleTask = async (id: string) => {
    await fetch('/api/planner', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'toggle_task', id }),
    });
    await loadSnapshot();
  };

  const handleDeleteTask = async (id: string) => {
    await fetch('/api/planner', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete_task', id }),
    });
    await loadSnapshot();
  };

  const handleTopicUpdate = async (id: string, patch: { status?: SystemDesignStatus; notes?: string }) => {
    await fetch('/api/planner', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_topic', id, ...patch }),
    });
    await loadSnapshot();
  };

  const handleRunDrill = async (topic: SystemDesignTopic) => {
    setActiveDrillTopic(topic);
    setDrillBusy(true);
    setDrillOutput('');
    setErrorMsg('');
    try {
      const res = await fetch('/api/planner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'drill_topic',
          title: topic.title,
          stackMapping: topic.stackMapping,
          tradeoffs: topic.tradeoffs,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; drill?: string; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Could not generate drill.');
      setDrillOutput(json.drill ?? '');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Drill failed.');
    } finally {
      setDrillBusy(false);
    }
  };

  const handleAddJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!jobCompany.trim() || !jobRole.trim() || jobBusy) return;
    setJobBusy(true);
    try {
      const res = await fetch('/api/planner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_job',
          company: jobCompany.trim(),
          role: jobRole.trim(),
          source: jobSource,
          compensation: jobComp.trim(),
          url: jobUrl.trim(),
          status: 'applied',
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Could not save job.');
      setJobCompany('');
      setJobRole('');
      setJobComp('');
      setJobUrl('');
      await loadSnapshot();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Add job failed.');
    } finally {
      setJobBusy(false);
    }
  };

  const handleJobStatus = async (id: string, status: JobApplicationStatus) => {
    await fetch('/api/planner', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_job', id, status }),
    });
    await loadSnapshot();
  };

  const handleDeleteJob = async (id: string) => {
    await fetch('/api/planner', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete_job', id }),
    });
    await loadSnapshot();
  };

  const handleStressTestIdea = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ideaTitle.trim() || !ideaPain.trim() || ideaBusy) return;
    setIdeaBusy(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/planner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'stress_test_idea',
          title: ideaTitle.trim(),
          domain: ideaDomain,
          painPoint: ideaPain.trim(),
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Idea test failed.');
      setIdeaTitle('');
      setIdeaPain('');
      await loadSnapshot();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Idea test failed.');
    } finally {
      setIdeaBusy(false);
    }
  };

  const handleDeleteIdea = async (id: string) => {
    await fetch('/api/planner', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete_idea', id }),
    });
    await loadSnapshot();
  };

  const handleRunBrainAudit = async () => {
    if (!snap || brainBusy) return;
    setBrainBusy(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/planner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run_brain_audit', date: snap.today }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Second Brain audit failed.');
      await loadSnapshot();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Second Brain audit failed.');
    } finally {
      setBrainBusy(false);
    }
  };

  const handleAskBrain = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!brainQuestion.trim() || brainAsking) return;
    setBrainAsking(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/planner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ask_brain', question: brainQuestion.trim() }),
      });
      const json = (await res.json()) as { ok?: boolean; answer?: string; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Second Brain query failed.');
      setBrainAnswer(json.answer ?? '');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Second Brain query failed.');
    } finally {
      setBrainAsking(false);
    }
  };

  const day = snap?.day;
  const metrics = snap?.metrics;
  const weeklyHours = ((metrics?.weeklyFocusMinutes ?? 0) / 60).toFixed(1);
  const weeklyTargetHours = ((metrics?.weeklyTargetMinutes ?? 1050) / 60).toFixed(1);
  const goals = snap?.goals ?? [];
  const activeGoals = goals.filter((goal) => goal.status === 'active');
  const labelStyle: React.CSSProperties = {
    display: 'grid',
    gap: '3px',
    fontSize: '10.5px',
    fontWeight: 600,
    color: 'var(--text-muted)',
  };
  const progressTrackStyle: React.CSSProperties = {
    height: '6px',
    borderRadius: '999px',
    background: 'var(--bg-control, var(--bg-inset))',
    overflow: 'hidden',
  };

  return (
    <div className={styles.page}>
      <header className={styles.topbar}>
        <div className={styles.topbarInner}>
          <div className={styles.brandGroup}>
            <Link href="/" className={styles.backLink}>
              <ArrowLeft size={14} />
              <span>Operator</span>
            </Link>
            <div className={styles.titleWrap}>
              <span>2.5h Daily Execution · Job Switch + Silicon Valley Track</span>
              <h1>Daily War Room</h1>
            </div>
          </div>

          <div className={styles.tabBar} role="tablist" aria-label="War Room Sections">
            <button
              type="button"
              onClick={() => setTab('sprint')}
              className={`${styles.tabBtn} ${tab === 'sprint' ? styles.tabBtnActive : ''}`}
            >
              Today&apos;s 2.5h Sprint
            </button>
            <button
              type="button"
              onClick={() => setTab('sysdesign')}
              className={`${styles.tabBtn} ${tab === 'sysdesign' ? styles.tabBtnActive : ''}`}
            >
              System Design ({metrics?.systemDesignReadyCount ?? 0}/{metrics?.systemDesignTotalCount ?? 14})
            </button>
            <button
              type="button"
              onClick={() => setTab('jobs')}
              className={`${styles.tabBtn} ${tab === 'jobs' ? styles.tabBtnActive : ''}`}
            >
              Job Switch ({metrics?.activeJobApplicationsCount ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setTab('yc')}
              className={`${styles.tabBtn} ${tab === 'yc' ? styles.tabBtnActive : ''}`}
            >
              YC &amp; Post-SaaS Lab
            </button>
          </div>
        </div>
      </header>

      <main className={styles.content}>
        <ViraMoodBar compact />
        {errorMsg && (
          <div
            className={styles.glassCard}
            style={{ padding: '0.85rem 1rem', borderColor: 'var(--danger)', color: 'var(--danger)', fontSize: '13px' }}
          >
            {errorMsg}
          </div>
        )}
        {noticeMsg && (
          <div
            className={styles.glassCard}
            style={{ padding: '0.85rem 1rem', borderColor: 'var(--lime)', color: 'var(--lime)', fontSize: '13px' }}
          >
            {noticeMsg}
          </div>
        )}

        {/* Top Scoreboard */}
        <section className={styles.statsGrid}>
          <article className={styles.glassCard}>
            <div className={styles.statLabel}>Doomscroll-Free Streak</div>
            <div className={styles.statValue} style={{ color: 'var(--lime)', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Flame size={22} />
              <span>{metrics?.doomscrollFreeStreak ?? 0} days</span>
            </div>
            <div className={styles.statMeta}>
              Today: <strong>{day?.outcome.toUpperCase() ?? 'PENDING'}</strong> · {day?.loggedMinutes ?? 0}/150m logged
            </div>
          </article>

          <article className={styles.glassCard}>
            <div className={styles.statLabel}>Weekly Deep Work</div>
            <div className={styles.statValue}>{weeklyHours}h</div>
            <div className={styles.statMeta}>
              Target: <strong>{weeklyTargetHours}h / week</strong> (2.5h daily alongside job)
            </div>
          </article>

          <article className={styles.glassCard}>
            <div className={styles.statLabel}>System Design Readiness</div>
            <div className={styles.statValue}>
              {metrics?.systemDesignReadyCount ?? 0} / {metrics?.systemDesignTotalCount ?? 14}
            </div>
            <div className={styles.statMeta}>C# / .NET + Python + Agent Systems</div>
          </article>

          <article className={styles.glassCard}>
            <div className={styles.statLabel}>Fast Job-Switch Velocity</div>
            <div className={styles.statValue}>{metrics?.appliedThisWeekCount ?? 0}</div>
            <div className={styles.statMeta}>
              Applied last 7d · <strong>{metrics?.activeJobApplicationsCount ?? 0}</strong> active pipeline
            </div>
          </article>
        </section>

        {loading ? (
          <div className={styles.glassCard}>Loading Daily War Room...</div>
        ) : tab === 'sprint' && day ? (
          <div className={styles.stack}>
            {/* 3 Active Goals + KR autoscheduler */}
            <section className={styles.glassCard} style={{ borderLeft: '4px solid var(--lime)' }}>
              <div className={styles.sectionHeader}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <Target size={17} style={{ color: 'var(--lime)' }} />
                    <h2 className={styles.sectionTitle}>3 Active Goals</h2>
                    <span
                      className={styles.badge}
                      style={{
                        color: activeGoals.length >= 3 ? 'var(--amber)' : 'var(--lime)',
                        borderColor: activeGoals.length >= 3 ? 'var(--amber)' : 'var(--lime)',
                      }}
                    >
                      {activeGoals.length}/3 active
                    </span>
                    <span className={styles.badge}>
                      {goals.reduce((sum, goal) => sum + goal.keyResults.length, 0)} key results
                    </span>
                  </div>
                  <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px', maxWidth: '720px' }}>
                    Max 3 active goals. The auto-scheduler scores every key result by priority, deadline urgency, progress gap
                    and energy, then locks the top 3 into tonight’s 21:45 / 22:45 / 23:45 sprint.
                  </p>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => (goalFormOpen ? setGoalFormOpen(false) : openGoalForm())}
                    disabled={activeGoals.length >= 3 && !goalFormOpen}
                  >
                    <Plus size={14} />
                    <span>{goalFormOpen ? 'Close Goal Form' : 'New Goal'}</span>
                  </button>
                  <button
                    type="button"
                    className="btn active"
                    onClick={() => void handleAutoSchedule()}
                    disabled={autoBusy || activeGoals.length === 0}
                  >
                    <Sparkles size={14} />
                    <span>{autoBusy ? 'Planning…' : 'Plan Tonight’s Sprint'}</span>
                  </button>
                </div>
              </div>

              {goalFormOpen && (
                <form
                  onSubmit={handleCreateGoal}
                  style={{
                    display: 'grid',
                    gap: '8px',
                    border: '1px dashed var(--border-default)',
                    borderRadius: '12px',
                    padding: '0.85rem',
                    marginBottom: '0.9rem',
                  }}
                >
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '8px' }}>
                    <input
                      className={styles.input}
                      style={{ gridColumn: '1 / -1', fontWeight: 700 }}
                      placeholder="Goal title * (e.g. Land a senior systems role by March)"
                      value={goalDraft.title}
                      onChange={(e) => setGoalDraft((d) => ({ ...d, title: e.target.value }))}
                      required
                    />
                    <input
                      className={styles.input}
                      style={{ gridColumn: '1 / -1' }}
                      placeholder="Why this goal matters — the sentence you need to read at 22:45"
                      value={goalDraft.why}
                      onChange={(e) => setGoalDraft((d) => ({ ...d, why: e.target.value }))}
                    />
                    <label style={labelStyle}>
                      Deadline *
                      <input
                        type="date"
                        className={styles.input}
                        value={goalDraft.deadline}
                        onChange={(e) => setGoalDraft((d) => ({ ...d, deadline: e.target.value }))}
                        required
                      />
                    </label>
                    <label style={labelStyle}>
                      Priority
                      <select
                        className={styles.select}
                        value={goalDraft.priority}
                        onChange={(e) => setGoalDraft((d) => ({ ...d, priority: e.target.value }))}
                      >
                        <option value="1">P1 · Must win</option>
                        <option value="2">P2 · Important</option>
                        <option value="3">P3 · Maintenance</option>
                      </select>
                    </label>
                    <label style={labelStyle}>
                      Success metric
                      <input
                        className={styles.input}
                        placeholder="e.g. interview-ready system designs"
                        value={goalDraft.successMetric}
                        onChange={(e) => setGoalDraft((d) => ({ ...d, successMetric: e.target.value }))}
                      />
                    </label>
                    <label style={labelStyle}>
                      Current value
                      <input
                        type="number"
                        className={styles.input}
                        value={goalDraft.currentValue}
                        onChange={(e) => setGoalDraft((d) => ({ ...d, currentValue: e.target.value }))}
                      />
                    </label>
                    <label style={labelStyle}>
                      Target value
                      <input
                        type="number"
                        className={styles.input}
                        value={goalDraft.targetValue}
                        onChange={(e) => setGoalDraft((d) => ({ ...d, targetValue: e.target.value }))}
                      />
                    </label>
                    <label style={labelStyle}>
                      Confidence %
                      <input
                        type="number"
                        min={5}
                        max={100}
                        className={styles.input}
                        value={goalDraft.confidence}
                        onChange={(e) => setGoalDraft((d) => ({ ...d, confidence: e.target.value }))}
                      />
                    </label>
                  </div>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    <button type="submit" className="btn active" disabled={goalBusy || !goalDraft.title.trim()}>
                      {goalBusy ? 'Creating…' : 'Create Goal'}
                    </button>
                    <button type="button" className="btn" onClick={() => setGoalFormOpen(false)}>
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              {goals.length === 0 ? (
                <div className={styles.blockCard} style={{ borderStyle: 'dashed' }}>
                  <strong style={{ fontSize: '13px' }}>No goals locked yet.</strong>
                  <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                    Write 3 outcomes that would actually change your quarter. For each, add 2–4 measurable key results. The
                    scheduler turns them into tonight’s tasks — no morning re-planning required.
                  </p>
                  <button
                    type="button"
                    className="btn active"
                    style={{ alignSelf: 'flex-start' }}
                    onClick={openGoalForm}
                  >
                    <Plus size={14} />
                    <span>Create your first goal</span>
                  </button>
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(330px, 1fr))', gap: '0.85rem' }}>
                  {goals.map((goal) => {
                    const progress = goalProgressPercent(goal);
                    const priorityColor =
                      goal.priority === 1 ? 'var(--lime)' : goal.priority === 2 ? 'var(--amber)' : 'var(--text-muted)';
                    return (
                      <article
                        key={goal.id}
                        className={styles.blockCard}
                        style={{
                          borderColor: goal.status === 'active' ? 'var(--lime)' : 'var(--border-default)',
                          opacity: goal.status === 'done' ? 0.72 : 1,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                            <span className={styles.badge} style={{ color: priorityColor, borderColor: priorityColor }}>
                              P{goal.priority}
                            </span>
                            <span className={styles.badge}>{goal.keyResults.length} KR</span>
                            <span
                              className={styles.badge}
                              style={{ color: progress >= 70 ? 'var(--lime)' : 'var(--text-muted)' }}
                            >
                              {Math.round(progress)}%
                            </span>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                            <select
                              className={styles.select}
                              value={goal.priority}
                              aria-label="Goal priority"
                              onChange={(e) => void handleUpdateGoal(goal.id, { priority: Number(e.target.value) })}
                            >
                              <option value="1">P1</option>
                              <option value="2">P2</option>
                              <option value="3">P3</option>
                            </select>
                            <select
                              className={styles.select}
                              value={goal.status}
                              aria-label="Goal status"
                              onChange={(e) => void handleUpdateGoal(goal.id, { status: e.target.value as GoalStatus })}
                            >
                              <option value="active">Active</option>
                              <option value="paused">Paused</option>
                              <option value="done">Done</option>
                            </select>
                            <button
                              type="button"
                              onClick={() => void handleDeleteGoal(goal)}
                              aria-label={`Delete goal ${goal.title}`}
                              style={{ background: 'transparent', border: 'none', color: 'var(--text-dim)', cursor: 'pointer' }}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>

                        <input
                          className={styles.input}
                          style={{ fontFamily: 'var(--font-display)', fontSize: '13.5px', fontWeight: 700 }}
                          defaultValue={goal.title}
                          aria-label="Goal title"
                          onBlur={(e) => {
                            const value = e.target.value.trim();
                            if (value && value !== goal.title) void handleUpdateGoal(goal.id, { title: value });
                          }}
                        />
                        <input
                          className={styles.input}
                          defaultValue={goal.why}
                          placeholder="Why this matters…"
                          aria-label="Goal rationale"
                          onBlur={(e) => {
                            const value = e.target.value.trim();
                            if (value !== goal.why) void handleUpdateGoal(goal.id, { why: value });
                          }}
                        />

                        <div style={{ display: 'grid', gap: '3px' }}>
                          <div style={progressTrackStyle}>
                            <div
                              style={{
                                height: '100%',
                                width: `${progress}%`,
                                borderRadius: '999px',
                                background: priorityColor,
                                transition: 'width 0.25s ease',
                              }}
                            />
                          </div>
                          <div
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              gap: '8px',
                              fontSize: '10.5px',
                              color: 'var(--text-muted)',
                            }}
                          >
                            <span>
                              {goal.currentValue} / {goal.targetValue || 1} {goal.successMetric || 'units'}
                            </span>
                            <span>Deadline {goal.deadline}</span>
                          </div>
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(96px, 1fr))', gap: '6px' }}>
                          <label style={labelStyle}>
                            Deadline
                            <input
                              type="date"
                              className={styles.input}
                              defaultValue={goal.deadline}
                              onChange={(e) => {
                                if (e.target.value && e.target.value !== goal.deadline) {
                                  void handleUpdateGoal(goal.id, { deadline: e.target.value });
                                }
                              }}
                            />
                          </label>
                          <label style={labelStyle}>
                            Current
                            <input
                              type="number"
                              className={styles.input}
                              defaultValue={goal.currentValue}
                              onBlur={(e) => {
                                const value = Number(e.target.value);
                                if (Number.isFinite(value) && value !== goal.currentValue) {
                                  void handleUpdateGoal(goal.id, { currentValue: value });
                                }
                              }}
                            />
                          </label>
                          <label style={labelStyle}>
                            Target
                            <input
                              type="number"
                              className={styles.input}
                              defaultValue={goal.targetValue}
                              onBlur={(e) => {
                                const value = Number(e.target.value);
                                if (Number.isFinite(value) && value !== goal.targetValue) {
                                  void handleUpdateGoal(goal.id, { targetValue: value });
                                }
                              }}
                            />
                          </label>
                          <label style={labelStyle}>
                            Confidence %
                            <input
                              type="number"
                              min={5}
                              max={100}
                              className={styles.input}
                              defaultValue={Math.round(goal.confidence * 100)}
                              onBlur={(e) => {
                                const value = clampPercent(Number(e.target.value));
                                if (Math.abs(value / 100 - goal.confidence) > 0.0001) {
                                  void handleUpdateGoal(goal.id, { confidence: value / 100 });
                                }
                              }}
                            />
                          </label>
                        </div>

                        <input
                          className={styles.input}
                          defaultValue={goal.successMetric}
                          placeholder="Success metric (e.g. 12 interview-ready system designs)"
                          aria-label="Goal success metric"
                          onBlur={(e) => {
                            const value = e.target.value.trim();
                            if (value !== goal.successMetric) void handleUpdateGoal(goal.id, { successMetric: value });
                          }}
                        />

                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                          <span className={styles.statLabel}>Key Results</span>
                          <button
                            type="button"
                            className="btn"
                            style={{ padding: '3px 9px', fontSize: '11px' }}
                            onClick={() => {
                              if (krFormGoalId === goal.id) {
                                setKrFormGoalId(null);
                                return;
                              }
                              setKrFormGoalId(goal.id);
                              setKrDraft({
                                title: '',
                                target: '10',
                                current: '0',
                                estimatedMinutes: '60',
                                energy: 'medium',
                                taskTemplate: '',
                              });
                            }}
                          >
                            <Plus size={12} />
                            <span>{krFormGoalId === goal.id ? 'Cancel' : 'Add KR'}</span>
                          </button>
                        </div>

                        {goal.keyResults.length === 0 ? (
                          <p style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                            No key results yet. Add one measurable outcome the scheduler can turn into a task.
                          </p>
                        ) : (
                          goal.keyResults.map((kr) => {
                            const krProgress = keyResultProgressPercent(kr);
                            return (
                              <div
                                key={kr.id}
                                className={styles.clockRow}
                                style={{
                                  flexDirection: 'column',
                                  alignItems: 'stretch',
                                  gap: '5px',
                                  background: 'var(--bg-control, var(--bg-inset))',
                                }}
                              >
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                                  <span
                                    className={styles.badge}
                                    style={{ color: krProgress >= 70 ? 'var(--lime)' : 'var(--text-muted)' }}
                                  >
                                    {Math.round(krProgress)}%
                                  </span>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                    <select
                                      className={styles.select}
                                      value={kr.status}
                                      aria-label="Key result status"
                                      onChange={(e) =>
                                        void handleUpdateKr(kr.id, { status: e.target.value as KeyResultStatus })
                                      }
                                    >
                                      <option value="active">Active</option>
                                      <option value="paused">Paused</option>
                                      <option value="done">Done</option>
                                    </select>
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteKr(kr)}
                                      aria-label={`Delete key result ${kr.title}`}
                                      style={{
                                        background: 'transparent',
                                        border: 'none',
                                        color: 'var(--text-dim)',
                                        cursor: 'pointer',
                                      }}
                                    >
                                      <Trash2 size={12} />
                                    </button>
                                  </div>
                                </div>

                                <input
                                  className={styles.input}
                                  defaultValue={kr.title}
                                  aria-label="Key result title"
                                  onBlur={(e) => {
                                    const value = e.target.value.trim();
                                    if (value && value !== kr.title) void handleUpdateKr(kr.id, { title: value });
                                  }}
                                />

                                <div style={progressTrackStyle}>
                                  <div
                                    style={{
                                      height: '100%',
                                      width: `${krProgress}%`,
                                      borderRadius: '999px',
                                      background: krProgress >= 70 ? 'var(--lime)' : 'var(--amber)',
                                      transition: 'width 0.25s ease',
                                    }}
                                  />
                                </div>

                                <div
                                  style={{
                                    display: 'grid',
                                    gridTemplateColumns: 'repeat(auto-fit, minmax(82px, 1fr))',
                                    gap: '5px',
                                  }}
                                >
                                  <label style={labelStyle}>
                                    Current
                                    <input
                                      type="number"
                                      className={styles.input}
                                      defaultValue={kr.current}
                                      onBlur={(e) => {
                                        const value = Number(e.target.value);
                                        if (Number.isFinite(value) && value !== kr.current) {
                                          void handleUpdateKr(kr.id, { current: value });
                                        }
                                      }}
                                    />
                                  </label>
                                  <label style={labelStyle}>
                                    Target
                                    <input
                                      type="number"
                                      className={styles.input}
                                      defaultValue={kr.target}
                                      onBlur={(e) => {
                                        const value = Number(e.target.value);
                                        if (Number.isFinite(value) && value !== kr.target) {
                                          void handleUpdateKr(kr.id, { target: value });
                                        }
                                      }}
                                    />
                                  </label>
                                  <label style={labelStyle}>
                                    Minutes
                                    <input
                                      type="number"
                                      min={15}
                                      max={180}
                                      className={styles.input}
                                      defaultValue={kr.estimatedMinutes}
                                      onBlur={(e) => {
                                        const value = Number(e.target.value);
                                        if (Number.isFinite(value) && value !== kr.estimatedMinutes) {
                                          void handleUpdateKr(kr.id, { estimatedMinutes: value });
                                        }
                                      }}
                                    />
                                  </label>
                                  <label style={labelStyle}>
                                    Energy
                                    <select
                                      className={styles.select}
                                      value={kr.energy}
                                      onChange={(e) => void handleUpdateKr(kr.id, { energy: e.target.value })}
                                    >
                                      <option value="low">Low</option>
                                      <option value="medium">Medium</option>
                                      <option value="high">High</option>
                                    </select>
                                  </label>
                                </div>

                                <input
                                  className={styles.input}
                                  defaultValue={kr.taskTemplate}
                                  placeholder="Auto-scheduled task text (defaults to KR title)"
                                  aria-label="Key result task template"
                                  onBlur={(e) => {
                                    const value = e.target.value.trim();
                                    if (value !== kr.taskTemplate) void handleUpdateKr(kr.id, { taskTemplate: value });
                                  }}
                                />
                              </div>
                            );
                          })
                        )}

                        {krFormGoalId === goal.id && (
                          <form
                            onSubmit={(e) => void handleCreateKr(e, goal.id)}
                            style={{
                              display: 'grid',
                              gap: '6px',
                              border: '1px dashed var(--border-default)',
                              borderRadius: '10px',
                              padding: '0.6rem',
                            }}
                          >
                            <input
                              className={styles.input}
                              placeholder="Key result title * (e.g. Ship 3 production-grade agents)"
                              value={krDraft.title}
                              onChange={(e) => setKrDraft((d) => ({ ...d, title: e.target.value }))}
                              required
                              autoFocus
                            />
                            <div
                              style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(auto-fit, minmax(80px, 1fr))',
                                gap: '5px',
                              }}
                            >
                              <label style={labelStyle}>
                                Current
                                <input
                                  type="number"
                                  className={styles.input}
                                  value={krDraft.current}
                                  onChange={(e) => setKrDraft((d) => ({ ...d, current: e.target.value }))}
                                />
                              </label>
                              <label style={labelStyle}>
                                Target
                                <input
                                  type="number"
                                  className={styles.input}
                                  value={krDraft.target}
                                  onChange={(e) => setKrDraft((d) => ({ ...d, target: e.target.value }))}
                                />
                              </label>
                              <label style={labelStyle}>
                                Minutes
                                <input
                                  type="number"
                                  min={15}
                                  max={180}
                                  className={styles.input}
                                  value={krDraft.estimatedMinutes}
                                  onChange={(e) => setKrDraft((d) => ({ ...d, estimatedMinutes: e.target.value }))}
                                />
                              </label>
                              <label style={labelStyle}>
                                Energy
                                <select
                                  className={styles.select}
                                  value={krDraft.energy}
                                  onChange={(e) => setKrDraft((d) => ({ ...d, energy: e.target.value }))}
                                >
                                  <option value="low">Low</option>
                                  <option value="medium">Medium</option>
                                  <option value="high">High</option>
                                </select>
                              </label>
                            </div>
                            <input
                              className={styles.input}
                              placeholder="Task text the scheduler creates (defaults to KR title)"
                              value={krDraft.taskTemplate}
                              onChange={(e) => setKrDraft((d) => ({ ...d, taskTemplate: e.target.value }))}
                            />
                            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                              <button type="submit" className="btn active" disabled={krBusy || !krDraft.title.trim()}>
                                {krBusy ? 'Adding…' : 'Add Key Result'}
                              </button>
                              <button type="button" className="btn" onClick={() => setKrFormGoalId(null)}>
                                Cancel
                              </button>
                            </div>
                          </form>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Second Brain Morning Brief & Anti-Bluffing Truth Engine */}
            <section
              className={styles.glassCard}
              style={{
                borderLeft: `4px solid ${
                  (snap?.lifePulse.truthScore ?? 100) < 70 || (snap?.brainReport?.verdictStatus === 'bluffing_detected')
                    ? 'var(--danger)'
                    : 'var(--lime)'
                }`,
              }}
            >
              <div className={styles.sectionHeader} style={{ marginBottom: '0.75rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <Brain size={17} style={{ color: 'var(--lime)' }} />
                  <h2 className={styles.sectionTitle}>Second Brain · Morning Truth Audit</h2>
                  <span
                    className={styles.badge}
                    style={{
                      color: (snap?.lifePulse.truthScore ?? 100) >= 80 ? 'var(--lime)' : 'var(--amber)',
                      borderColor: (snap?.lifePulse.truthScore ?? 100) >= 80 ? 'var(--lime)' : 'var(--amber)',
                    }}
                  >
                    Integrity: {snap?.brainReport?.truthScore ?? snap?.lifePulse.truthScore ?? 100}%
                  </span>
                  {snap?.brainReport && (
                    <span className={styles.badge}>
                      {snap.brainReport.verdictStatus.replace('_', ' ')}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  className="btn active"
                  onClick={() => void handleRunBrainAudit()}
                  disabled={brainBusy}
                >
                  <Sparkles size={14} />
                  <span>{brainBusy ? 'Auditing Real Data...' : 'Run Second Brain Audit'}</span>
                </button>
              </div>

              {snap?.lifePulse.bluffWarnings && snap.lifePulse.bluffWarnings.length > 0 && (
                <div
                  style={{
                    padding: '0.75rem 0.9rem',
                    borderRadius: '12px',
                    border: '1px solid var(--amber)',
                    background: 'var(--amber-dim)',
                    marginBottom: '0.85rem',
                    fontSize: '12px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 700, color: 'var(--amber)', marginBottom: '4px' }}>
                    <AlertTriangle size={14} />
                    <span>Bluff / Unverified Claim Detected</span>
                  </div>
                  <ul style={{ paddingLeft: '18px', display: 'grid', gap: '2px' }}>
                    {snap.lifePulse.bluffWarnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {snap?.brainReport ? (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '0.9rem', marginBottom: '0.85rem' }}>
                  <div className={styles.blockCard}>
                    <span className={styles.badge}>Honest Verdict</span>
                    <p style={{ fontSize: '12.5px', lineHeight: 1.5 }}>{snap.brainReport.morningVerdict}</p>
                    {snap.brainReport.patternAlert && (
                      <p style={{ fontSize: '11.5px', color: 'var(--amber)' }}>
                        <strong>Pattern:</strong> {snap.brainReport.patternAlert}
                      </p>
                    )}
                  </div>

                  <div className={styles.blockCard}>
                    <span className={styles.badge}>Carryover Left From Yesterday</span>
                    {snap.brainReport.carryoverLeft.length === 0 ? (
                      <p style={{ fontSize: '12px', color: 'var(--lime)' }}>No unfinished carryover.</p>
                    ) : (
                      <ul style={{ paddingLeft: '16px', fontSize: '12px', display: 'grid', gap: '3px' }}>
                        {snap.brainReport.carryoverLeft.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className={styles.blockCard}>
                    <span className={styles.badge}>Today&apos;s Non-Negotiables</span>
                    <ul style={{ paddingLeft: '16px', fontSize: '12px', display: 'grid', gap: '3px' }}>
                      {snap.brainReport.todaysNonNegotiables.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              ) : (
                <p style={{ fontSize: '12.5px', color: 'var(--text-muted)', marginBottom: '0.85rem' }}>
                  Click <strong>Run Second Brain Audit</strong> every morning to verify yesterday&apos;s Gym sets/kg, sprint proof,
                  job applications, sleep, and promises against real database records.
                </p>
              )}

              <form onSubmit={handleAskBrain} style={{ display: 'flex', gap: '8px' }}>
                <input
                  className={styles.input}
                  style={{ flex: 1 }}
                  value={brainQuestion}
                  onChange={(e) => setBrainQuestion(e.target.value)}
                  placeholder='Ask your Second Brain (e.g. "Am I actually progressing this week or bluffing?", "How is my Gym volume vs System Design?")'
                />
                <button type="submit" className="btn" disabled={brainAsking || !brainQuestion.trim()}>
                  {brainAsking ? 'Thinking...' : 'Ask Brain'}
                </button>
              </form>

              {brainAnswer && (
                <div className={styles.drillBox} style={{ marginTop: '0.75rem' }}>
                  {brainAnswer}
                </div>
              )}
            </section>

            <div className={styles.workspace}>
            {/* Left: 2.5h Sprint Launcher + 3 Locked Blocks + Night Closeout */}
            <div className={styles.stack}>
              <section className={styles.glassCard}>
                <div className={styles.sectionHeader}>
                  <div>
                    <h2 className={styles.sectionTitle}>Locked 2.5-Hour Daily Sprint ({snap?.today})</h2>
                    <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                      Zero decision fatigue: lock the 3 blocks before your night window starts, then execute.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn"
                    onClick={handleAiPlanToday}
                    disabled={aiPlanning}
                  >
                    <Sparkles size={14} />
                    <span>{aiPlanning ? 'Planning...' : 'AI Lock Today'}</span>
                  </button>
                </div>

                {/* Live Countdown Timer */}
                <div className={styles.sprintTimerBox}>
                  <div>
                    <div className={styles.statLabel}>Focus Timer (2.5h = 150 Min)</div>
                    <div className={styles.timerDigits}>{formatTimer(timerSeconds)}</div>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                    <button
                      type="button"
                      className="btn active"
                      onClick={() => setTimerRunning((v) => !v)}
                    >
                      {timerRunning ? <Pause size={14} /> : <Play size={14} />}
                      <span>{timerRunning ? 'Pause' : 'Start Sprint'}</span>
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        setTimerRunning(false);
                        setTimerSeconds(60 * 60);
                      }}
                    >
                      60m
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        setTimerRunning(false);
                        setTimerSeconds(30 * 60);
                      }}
                    >
                      30m
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        setTimerRunning(false);
                        setTimerSeconds(150 * 60);
                      }}
                    >
                      <RotateCcw size={13} />
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() =>
                        void patchDay({ loggedMinutes: day.loggedMinutes + 30 }, '+30m logged.')
                      }
                    >
                      +30m Logged
                    </button>
                  </div>
                </div>

                {/* 3 Blocks */}
                <div className={styles.stack} style={{ gap: '0.75rem' }}>
                  <div className={`${styles.blockCard} ${day.block1Done ? styles.blockCardDone : ''}`}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span className={styles.badge}>Block 1 · {day.block1Minutes}m · System Design</span>
                        <span className={styles.badge}>Topics updated today: {snap?.lifePulse.topicsUpdatedToday ?? 0}</span>
                      </div>
                      <button
                        type="button"
                        className="btn"
                        style={{ padding: '4px 10px', fontSize: '11px' }}
                        onClick={() => void patchDay({ block1Done: !day.block1Done, block1Proof: b1Proof })}
                      >
                        <CheckCircle2 size={13} />
                        <span>{day.block1Done ? 'Verified ✓' : 'Verify & Done'}</span>
                      </button>
                    </div>
                    <input
                      className={styles.input}
                      value={b1Title}
                      onChange={(e) => setB1Title(e.target.value)}
                      onBlur={() => {
                        if (b1Title !== day.block1Title) void patchDay({ block1Title: b1Title });
                      }}
                    />
                    <input
                      className={styles.input}
                      placeholder="Proof (required): What architecture / bottleneck / trade-off did you solve?"
                      value={b1Proof}
                      onChange={(e) => setB1Proof(e.target.value)}
                      onBlur={() => {
                        if (b1Proof !== day.block1Proof) void patchDay({ block1Proof: b1Proof });
                      }}
                    />
                  </div>

                  <div className={`${styles.blockCard} ${day.block2Done ? styles.blockCardDone : ''}`}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <span className={styles.badge}>Block 2 · {day.block2Minutes}m · Build / Backend Coding</span>
                      <button
                        type="button"
                        className="btn"
                        style={{ padding: '4px 10px', fontSize: '11px' }}
                        onClick={() => void patchDay({ block2Done: !day.block2Done, block2Proof: b2Proof })}
                      >
                        <CheckCircle2 size={13} />
                        <span>{day.block2Done ? 'Verified ✓' : 'Verify & Done'}</span>
                      </button>
                    </div>
                    <input
                      className={styles.input}
                      value={b2Title}
                      onChange={(e) => setB2Title(e.target.value)}
                      onBlur={() => {
                        if (b2Title !== day.block2Title) void patchDay({ block2Title: b2Title });
                      }}
                    />
                    <input
                      className={styles.input}
                      placeholder="Proof (required): Exact code, PR, benchmark, or problem solved..."
                      value={b2Proof}
                      onChange={(e) => setB2Proof(e.target.value)}
                      onBlur={() => {
                        if (b2Proof !== day.block2Proof) void patchDay({ block2Proof: b2Proof });
                      }}
                    />
                  </div>

                  <div className={`${styles.blockCard} ${day.block3Done ? styles.blockCardDone : ''}`}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span className={styles.badge}>Block 3 · {day.block3Minutes}m · Fast Job Switch + YC Note</span>
                        <span className={styles.badge}>Applies logged today: {snap?.lifePulse.jobsAppliedToday ?? 0}</span>
                      </div>
                      <button
                        type="button"
                        className="btn"
                        style={{ padding: '4px 10px', fontSize: '11px' }}
                        onClick={() => void patchDay({ block3Done: !day.block3Done, block3Proof: b3Proof })}
                      >
                        <CheckCircle2 size={13} />
                        <span>{day.block3Done ? 'Verified ✓' : 'Verify & Done'}</span>
                      </button>
                    </div>
                    <input
                      className={styles.input}
                      value={b3Title}
                      onChange={(e) => setB3Title(e.target.value)}
                      onBlur={() => {
                        if (b3Title !== day.block3Title) void patchDay({ block3Title: b3Title });
                      }}
                    />
                    <input
                      className={styles.input}
                      placeholder="Proof (or log real applies in Job Switch tab): Companies applied / YC note..."
                      value={b3Proof}
                      onChange={(e) => setB3Proof(e.target.value)}
                      onBlur={() => {
                        if (b3Proof !== day.block3Proof) void patchDay({ block3Proof: b3Proof });
                      }}
                    />
                  </div>
                </div>
              </section>

              {/* Night Closeout & Tomorrow Lock */}
              <section className={styles.glassCard}>
                <div className={styles.sectionHeader} style={{ marginBottom: '0.75rem' }}>
                  <div>
                    <h2 className={styles.sectionTitle}>End-of-Night Audit &amp; Tomorrow Lock</h2>
                    <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                      Be brutally honest. Locking tomorrow&apos;s Block 2 now stops tomorrow&apos;s doomscrolling.
                    </p>
                  </div>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '0.85rem' }}>
                  {(['shipped', 'partial', 'doomscrolled'] as SprintOutcome[]).map((o) => (
                    <button
                      key={o}
                      type="button"
                      className={`btn ${day.outcome === o ? 'active' : ''}`}
                      onClick={() =>
                        void patchDay({ outcome: o, shippedNote, tomorrowLock }, `Logged outcome: ${o}.`)
                      }
                    >
                      {o === 'shipped'
                        ? 'Shipped (2.5h Clean)'
                        : o === 'partial'
                          ? 'Partial Win'
                          : 'Slipped / Doomscrolled'}
                    </button>
                  ))}
                </div>

                <div className={styles.stack} style={{ gap: '0.65rem' }}>
                  <input
                    className={styles.input}
                    placeholder="What concrete proof shipped tonight? (e.g. 'Designed Redis rate limiter + 5 backend applies')"
                    value={shippedNote}
                    onChange={(e) => setShippedNote(e.target.value)}
                  />
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <input
                      className={styles.input}
                      style={{ flex: 1 }}
                      placeholder="Lock Tomorrow's Block 2 right now (zero thinking tomorrow)..."
                      value={tomorrowLock}
                      onChange={(e) => setTomorrowLock(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn active"
                      onClick={() =>
                        void patchDay({ shippedNote, tomorrowLock }, 'Saved audit & locked tomorrow!')
                      }
                    >
                      Save Closeout
                    </button>
                  </div>
                </div>
              </section>
            </div>

            {/* Right: Live Gym Proof + Yesterday Carryover + Fixed Clock + Tasks + WhatsApp */}
            <div className={styles.stack}>
              {/* Real Gym OS Proof Card */}
              <section className={styles.glassCard}>
                <div className={styles.sectionHeader} style={{ marginBottom: '0.65rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Dumbbell size={15} style={{ color: 'var(--lime)' }} />
                    <h2 className={styles.sectionTitle}>Gym OS Real Proof ({snap?.lifePulse.gymToday.workoutName})</h2>
                  </div>
                  <Link href="/gym" className={styles.badge} style={{ textDecoration: 'none', color: 'var(--lime)' }}>
                    Log Sets →
                  </Link>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '0.6rem', marginBottom: '0.65rem' }}>
                  <div className={styles.blockCard} style={{ padding: '0.6rem 0.75rem' }}>
                    <span className={styles.statLabel}>Working Sets</span>
                    <strong style={{ fontFamily: 'var(--font-mono)', fontSize: '15px', color: snap?.lifePulse.gymToday.verifiedTrained ? 'var(--lime)' : 'var(--amber)' }}>
                      {snap?.lifePulse.gymToday.workingSetsLogged ?? 0} / {snap?.lifePulse.gymToday.targetSetsTotal ?? 0}
                    </strong>
                  </div>
                  <div className={styles.blockCard} style={{ padding: '0.6rem 0.75rem' }}>
                    <span className={styles.statLabel}>Volume</span>
                    <strong style={{ fontFamily: 'var(--font-mono)', fontSize: '15px' }}>
                      {snap?.lifePulse.gymToday.volumeKg ?? 0} kg
                    </strong>
                  </div>
                  <div className={styles.blockCard} style={{ padding: '0.6rem 0.75rem' }}>
                    <span className={styles.statLabel}>Sleep / Wt</span>
                    <strong style={{ fontFamily: 'var(--font-mono)', fontSize: '13px' }}>
                      {snap?.lifePulse.gymToday.sleepHours ?? '—'}h · {snap?.lifePulse.gymToday.weightKg ?? '—'}kg
                    </strong>
                  </div>
                </div>

                {snap?.lifePulse.gymToday.topOverloadCue && (
                  <div style={{ fontSize: '11.5px', color: 'var(--lime)', fontWeight: 600 }}>
                    Next Overload Target: {snap.lifePulse.gymToday.topOverloadCue}
                  </div>
                )}
              </section>

              {/* Yesterday Truth & Cross-Domain Pulse */}
              <section className={styles.glassCard}>
                <div className={styles.sectionHeader} style={{ marginBottom: '0.65rem' }}>
                  <h2 className={styles.sectionTitle}>Yesterday Proof vs Today&apos;s Radar</h2>
                  <span className={styles.badge}>{snap?.lifePulse.yesterdayAudit.yesterdayDate}</span>
                </div>
                <div className={styles.stack} style={{ gap: '0.45rem', fontSize: '12px' }}>
                  <div className={styles.clockRow}>
                    <span>Yesterday Gym ({snap?.lifePulse.yesterdayAudit.yesterdayWorkoutName})</span>
                    <strong>
                      {snap?.lifePulse.yesterdayAudit.yesterdayGymSets ?? 0} sets ·{' '}
                      {snap?.lifePulse.yesterdayAudit.yesterdayGymVolumeKg ?? 0} kg
                    </strong>
                  </div>
                  <div className={styles.clockRow}>
                    <span>Yesterday Sprint &amp; Applies</span>
                    <strong>
                      {snap?.lifePulse.yesterdayAudit.yesterdaySprintMinutes ?? 0}m ({snap?.lifePulse.yesterdayAudit.yesterdayOutcome}) ·{' '}
                      {snap?.lifePulse.yesterdayAudit.yesterdayAppliesCount ?? 0} applies
                    </strong>
                  </div>
                  {snap?.lifePulse.yesterdayAudit.yesterdayPromisedLock && (
                    <div className={styles.clockRow}>
                      <span>Yesterday&apos;s Promise</span>
                      <strong>{snap.lifePulse.yesterdayAudit.yesterdayPromisedLock}</strong>
                    </div>
                  )}
                  <div className={styles.clockRow}>
                    <span>Career Roadmap &amp; Finance Today</span>
                    <strong>
                      {snap?.lifePulse.careerProgressPct ?? 0}% · Spent ₹{Math.round(snap?.lifePulse.financeTodaySpent ?? 0)}
                    </strong>
                  </div>
                  {snap?.lifePulse.familyNextAlert && (
                    <div className={styles.clockRow} style={{ borderColor: 'var(--amber)' }}>
                      <span>Family Vault Alert</span>
                      <strong style={{ color: 'var(--amber)' }}>{snap.lifePulse.familyNextAlert}</strong>
                    </div>
                  )}
                </div>
              </section>
              <section className={styles.glassCard}>
                <div className={styles.sectionHeader} style={{ marginBottom: '0.75rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Clock size={15} style={{ color: 'var(--lime)' }} />
                    <h2 className={styles.sectionTitle}>Your Fixed Daily Clock (2.5h Alongside Job)</h2>
                  </div>
                </div>

                <div className={styles.stack} style={{ gap: '0.5rem' }}>
                  {snap?.clockBlocks.map((b) => (
                    <div
                      key={b.id}
                      className={`${styles.clockRow} ${b.isFocusWindow ? styles.clockRowFocus : ''}`}
                    >
                      <div>
                        <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                          <span style={{ fontFamily: 'var(--font-mono)', marginRight: '8px', color: b.isFocusWindow ? 'var(--lime)' : 'var(--text-muted)' }}>
                            {b.timeRange}
                          </span>
                          {b.label}
                        </div>
                        <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                          {b.note}
                        </div>
                      </div>
                      <span className={styles.badge}>{b.mode}</span>
                    </div>
                  ))}
                </div>
              </section>

              {/* Today's Extra Tasks */}
              <section className={styles.glassCard}>
                <div className={styles.sectionHeader} style={{ marginBottom: '0.75rem' }}>
                  <h2 className={styles.sectionTitle}>Today&apos;s Checklist &amp; Reminders ({snap?.tasks.length ?? 0})</h2>
                </div>

                <form onSubmit={handleAddTask} style={{ display: 'flex', gap: '6px', marginBottom: '0.75rem' }}>
                  <input
                    className={styles.input}
                    style={{ flex: 1 }}
                    placeholder="Add quick task or reminder for today..."
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                  />
                  <input
                    type="time"
                    className={styles.input}
                    value={taskTime}
                    onChange={(e) => setTaskTime(e.target.value)}
                  />
                  <button type="submit" className="btn active">
                    <Plus size={14} />
                  </button>
                </form>

                {snap?.tasks.length === 0 ? (
                  <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>No extra tasks for today.</p>
                ) : (
                  <div className={styles.stack} style={{ gap: '0.45rem' }}>
                    {snap?.tasks.map((t) => {
                      const linkedGoal = (snap?.goals ?? []).find((goal) => goal.id === t.goalId);
                      const isAuto = t.sourceKind === 'auto_goal';
                      return (
                        <div
                          key={t.id}
                          className={`${styles.clockRow} ${isAuto ? styles.clockRowFocus : ''}`}
                          style={{ alignItems: 'center' }}
                        >
                          <div
                            onClick={() => void handleToggleTask(t.id)}
                            style={{
                              cursor: 'pointer',
                              flex: 1,
                              textDecoration: t.status === 'completed' ? 'line-through' : 'none',
                              opacity: t.status === 'completed' ? 0.6 : t.status === 'skipped' ? 0.45 : 1,
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                              <strong style={{ fontFamily: 'var(--font-mono)' }}>
                                {t.startTime}
                                {t.endTime ? `–${t.endTime}` : ''}
                              </strong>
                              <span>{t.title}</span>
                              {isAuto && (
                                <span
                                  className={styles.badge}
                                  style={{ color: 'var(--lime)', borderColor: 'var(--lime)' }}
                                >
                                  Goal sprint
                                </span>
                              )}
                              {t.status === 'skipped' && (
                                <span
                                  className={styles.badge}
                                  style={{ color: 'var(--amber)', borderColor: 'var(--amber)' }}
                                >
                                  Skipped
                                </span>
                              )}
                            </div>
                            {isAuto && linkedGoal && (
                              <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                                ↳ {linkedGoal.title}
                                {t.estimatedMinutes ? ` · ${t.estimatedMinutes}m` : ''}
                                {t.energy ? ` · ${t.energy} energy` : ''}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleDeleteTask(t.id)}
                            aria-label="Delete task"
                            style={{ background: 'transparent', border: 'none', color: 'var(--text-dim)', cursor: 'pointer' }}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          </div>
          </div>
        ) : tab === 'sysdesign' ? (
          /* Tab 2: System Design Curriculum + AI Drill */
          <div className={styles.stack}>
            {activeDrillTopic && (
              <section className={styles.glassCard} style={{ borderLeft: '4px solid var(--lime)' }}>
                <div className={styles.sectionHeader} style={{ marginBottom: '0.65rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Cpu size={16} style={{ color: 'var(--lime)' }} />
                    <h2 className={styles.sectionTitle}>AI Whiteboard Drill: {activeDrillTopic.title}</h2>
                  </div>
                  <button type="button" className="btn" onClick={() => setActiveDrillTopic(null)}>
                    Close
                  </button>
                </div>
                {drillBusy ? (
                  <p style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
                    Generating Principal-level .NET &amp; Python System Design drill...
                  </p>
                ) : (
                  <div className={styles.drillBox}>{drillOutput}</div>
                )}
              </section>
            )}

            <section className={styles.topicGrid}>
              {(snap?.systemDesignTopics ?? []).map((topic) => (
                <article key={topic.id} className={styles.glassCard}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                    <div>
                      <span className={styles.badge}>
                        #{topic.sortOrder} · {topic.category}
                      </span>
                      <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '15px', fontWeight: 700, marginTop: '6px' }}>
                        {topic.title}
                      </h3>
                    </div>
                    <select
                      className={styles.select}
                      value={topic.status}
                      onChange={(e) =>
                        void handleTopicUpdate(topic.id, { status: e.target.value as SystemDesignStatus })
                      }
                    >
                      <option value="not_started">Not Started</option>
                      <option value="studying">Studying</option>
                      <option value="practiced">Practiced</option>
                      <option value="interview_ready">Interview Ready</option>
                    </select>
                  </div>

                  <p style={{ fontSize: '12px', color: 'var(--text-primary)', marginTop: '8px' }}>
                    <strong>.NET / Python Mapping:</strong> {topic.stackMapping}
                  </p>
                  <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
                    <strong>Key Trade-Offs:</strong> {topic.tradeoffs}
                  </p>

                  <div style={{ display: 'flex', gap: '8px', marginTop: '10px' }}>
                    <input
                      className={styles.input}
                      style={{ flex: 1 }}
                      defaultValue={topic.notes}
                      placeholder="Your quick architecture notes / bottlenecks..."
                      onBlur={(e) => {
                        if (e.target.value !== topic.notes) {
                          void handleTopicUpdate(topic.id, { notes: e.target.value });
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="btn active"
                      onClick={() => void handleRunDrill(topic)}
                    >
                      <Sparkles size={13} />
                      <span>AI Drill</span>
                    </button>
                  </div>
                </article>
              ))}
            </section>
          </div>
        ) : tab === 'jobs' ? (
          /* Tab 3: Fast Job Switch Pipeline */
          <div className={styles.stack}>
            <section className={styles.glassCard}>
              <div className={styles.sectionHeader}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Briefcase size={16} style={{ color: 'var(--lime)' }} />
                  <h2 className={styles.sectionTitle}>Fast Job-Switch Tracker (Target: High-Pay .NET / Python / Systems)</h2>
                </div>
              </div>

              <form
                onSubmit={handleAddJob}
                style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '8px', marginBottom: '1rem' }}
              >
                <input
                  className={styles.input}
                  placeholder="Company *"
                  value={jobCompany}
                  onChange={(e) => setJobCompany(e.target.value)}
                  required
                />
                <input
                  className={styles.input}
                  placeholder="Role (e.g. Senior .NET / Systems) *"
                  value={jobRole}
                  onChange={(e) => setJobRole(e.target.value)}
                  required
                />
                <select className={styles.select} value={jobSource} onChange={(e) => setJobSource(e.target.value)}>
                  <option value="LinkedIn">LinkedIn</option>
                  <option value="Remote Company Direct">Remote Company Direct</option>
                  <option value="Referral">Referral</option>
                  <option value="Naukri">Naukri</option>
                  <option value="Indeed / Wellfound">Indeed / Wellfound</option>
                </select>
                <input
                  className={styles.input}
                  placeholder="CTC / USD Range"
                  value={jobComp}
                  onChange={(e) => setJobComp(e.target.value)}
                />
                <input
                  className={styles.input}
                  placeholder="Job URL (optional)"
                  value={jobUrl}
                  onChange={(e) => setJobUrl(e.target.value)}
                />
                <button type="submit" className="btn active" disabled={jobBusy}>
                  <Plus size={14} />
                  <span>Log Apply</span>
                </button>
              </form>

              {(snap?.jobApplications ?? []).length === 0 ? (
                <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  No applications logged yet. Target 5 high-signal applications or referral DMs inside Block 3 every night!
                </p>
              ) : (
                <div className={styles.stack} style={{ gap: '0.55rem' }}>
                  {(snap?.jobApplications ?? []).map((job) => (
                    <div key={job.id} className={styles.clockRow} style={{ alignItems: 'center' }}>
                      <div>
                        <div style={{ fontWeight: 700 }}>
                          {job.company} — {job.role}
                        </div>
                        <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                          {job.source}
                          {job.compensation ? ` · ${job.compensation}` : ''}
                          {job.appliedDate ? ` · Applied ${job.appliedDate}` : ''}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        {job.url && (
                          <a href={job.url} target="_blank" rel="noreferrer" className={styles.badge} style={{ textDecoration: 'none' }}>
                            Link ↗
                          </a>
                        )}
                        <select
                          className={styles.select}
                          value={job.status}
                          onChange={(e) =>
                            void handleJobStatus(job.id, e.target.value as JobApplicationStatus)
                          }
                        >
                          <option value="target">Target</option>
                          <option value="applied">Applied</option>
                          <option value="screening">Screening</option>
                          <option value="interview">Interview</option>
                          <option value="offer">Offer</option>
                          <option value="rejected">Rejected</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => void handleDeleteJob(job.id)}
                          aria-label="Delete application"
                          style={{ background: 'transparent', border: 'none', color: 'var(--text-dim)', cursor: 'pointer' }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        ) : (
          /* Tab 4: YC & Post-SaaS Startup Lab */
          <div className={styles.workspace}>
            <section className={styles.glassCard}>
              <div className={styles.sectionHeader}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Rocket size={16} style={{ color: 'var(--lime)' }} />
                  <h2 className={styles.sectionTitle}>YC 2026–2027 Post-SaaS Domain Radar</h2>
                </div>
              </div>

              <div className={styles.stack} style={{ gap: '0.85rem' }}>
                {(snap?.ycDomains ?? []).map((d) => (
                  <div key={d.id} className={styles.blockCard}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <strong style={{ fontFamily: 'var(--font-display)', fontSize: '14px' }}>{d.name}</strong>
                      <span className={styles.badge}>{d.fitWithYourStack.split('—')[0]}</span>
                    </div>
                    <p style={{ fontSize: '12px', color: 'var(--text-primary)' }}>{d.shift}</p>
                    <p style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                      <strong>Why Post-SaaS:</strong> {d.whyPostSaas}
                    </p>
                    <p style={{ fontSize: '11.5px', color: 'var(--lime)' }}>
                      <strong>Example Wedge:</strong> {d.examplePlay}
                    </p>
                  </div>
                ))}
              </div>
            </section>

            <section className={styles.glassCard}>
              <div className={styles.sectionHeader}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Sparkles size={16} style={{ color: 'var(--lime)' }} />
                  <h2 className={styles.sectionTitle}>Post-SaaS Idea Stress Test</h2>
                </div>
              </div>

              <form onSubmit={handleStressTestIdea} className={styles.stack} style={{ gap: '0.65rem', marginBottom: '1rem' }}>
                <input
                  className={styles.input}
                  placeholder="Idea / Product Name"
                  value={ideaTitle}
                  onChange={(e) => setIdeaTitle(e.target.value)}
                  required
                />
                <select
                  className={styles.select}
                  value={ideaDomain}
                  onChange={(e) => setIdeaDomain(e.target.value)}
                >
                  {(snap?.ycDomains ?? []).map((d) => (
                    <option key={d.id} value={d.name}>{d.name}</option>
                  ))}
                </select>
                <textarea
                  rows={3}
                  className={styles.textarea}
                  placeholder="What manual workflow / industry bottleneck did you notice? Why would buyers pay for the outcome?"
                  value={ideaPain}
                  onChange={(e) => setIdeaPain(e.target.value)}
                  required
                />
                <button type="submit" className="btn active" disabled={ideaBusy}>
                  <Sparkles size={14} />
                  <span>{ideaBusy ? 'Stress-Testing vs 2027...' : 'Run YC Post-SaaS Stress Test'}</span>
                </button>
              </form>

              <div className={styles.stack} style={{ gap: '0.75rem' }}>
                {(snap?.startupIdeas ?? []).map((idea) => (
                  <div key={idea.id} className={styles.blockCard}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <div>
                        <span className={styles.badge}>Moat Score: {idea.moatScore}/10</span>
                        <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '14px', fontWeight: 700, marginTop: '4px' }}>
                          {idea.title}
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteIdea(idea.id)}
                        style={{ background: 'transparent', border: 'none', color: 'var(--text-dim)', cursor: 'pointer' }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                    <p style={{ fontSize: '11.5px', color: 'var(--lime)' }}>
                      <strong>Outcome Model:</strong> {idea.outcomeModel}
                    </p>
                    <p style={{ fontSize: '12px', color: 'var(--text-muted)', whiteSpace: 'pre-wrap' }}>
                      {idea.aiVerdict}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
