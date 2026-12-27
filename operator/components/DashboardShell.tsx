'use client';
import { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import type { GymData, FinanceData, MemoryEntry } from '@/lib/types';
import type { CommitmentsSummary, EnrichedCommitment } from '@/lib/finance/commitmentKinds';
import type { FamilyVaultSnapshot } from '@/lib/family/types';
import type { WarRoomSnapshot } from '@/lib/planner/types';
import type { MonitoringAlert, MonitoringSnapshot } from '@/lib/monitoring/monitor';
import GymPanel from './GymPanel';
import FinancePanel from './FinancePanel';
import MoneySnapshotPanel from './MoneySnapshotPanel';
import GuidePanel from './GuidePanel';
import FamilyPanel from './FamilyPanel';
import PlannerPanel from './PlannerPanel';
import GlassCustomizer from './GlassCustomizer';
import ViraMoodBar from './ViraMoodBar';
import {
  applyGlassConfig,
  DEFAULT_GLASS_CONFIG,
  isGlassMode,
  loadGlassConfig,
  saveGlassConfig,
  type GlassConfig,
} from '@/lib/glass-config';

export default function DashboardShell() {
  const [gym, setGym] = useState<GymData | null>(null);
  const [gymError, setGymError] = useState<string | null>(null);
  const [finance, setFinance] = useState<FinanceData | null>(null);
  const [commitments, setCommitments] = useState<{ items: EnrichedCommitment[]; summary: CommitmentsSummary } | null>(null);
  const [memory, setMemory] = useState<MemoryEntry[]>([]);
  const [family, setFamily] = useState<FamilyVaultSnapshot | null>(null);
  const [planner, setPlanner] = useState<WarRoomSnapshot | null>(null);

  const [loadingInitial, setLoadingInitial] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [dispatchingMail, setDispatchingMail] = useState(false);
  const [dispatchNotice, setDispatchNotice] = useState<string | null>(null);
  const [lastSynced, setLastSynced] = useState<Date | null>(null);
  const [cmdText, setCmdText] = useState('');
  const [cmdBusy, setCmdBusy] = useState(false);
  const [cmdResult, setCmdResult] = useState<string | null>(null);
  const [dueReminders, setDueReminders] = useState<Array<{ id: string; title: string; startTime: string }>>([]);
  const [monitoring, setMonitoring] = useState<MonitoringSnapshot | null>(null);
  const [dismissingAlertIds, setDismissingAlertIds] = useState<string[]>([]);
  const [dismissingAll, setDismissingAll] = useState(false);
  const [alertError, setAlertError] = useState<string | null>(null);
  const dismissedAlertIdsRef = useRef<Set<string>>(new Set());
  const [sseConnected, setSseConnected] = useState(false);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>('default');
  const [glassConfig, setGlassConfig] = useState<GlassConfig>(DEFAULT_GLASS_CONFIG);

  useEffect(() => {
    const loaded = loadGlassConfig();
    setGlassConfig(loaded);
    applyGlassConfig(loaded);
  }, []);

  const handleGlassChange = (next: GlassConfig) => {
    setGlassConfig(next);
    applyGlassConfig(next);
    saveGlassConfig(next);
  };

  const fetchData = async () => {
    const [gRes, fRes, commitRes, mRes, famRes, planRes] = await Promise.all([
      fetch('/api/gym').catch(() => null),
      fetch('/api/finance').catch(() => null),
      fetch('/api/finance/commitments').catch(() => null),
      fetch('/api/guide').catch(() => null),
      fetch('/api/family').catch(() => null),
      fetch('/api/planner').catch(() => null),
    ]);

    if (gRes?.ok) {
      setGym(await gRes.json());
      setGymError(null);
    } else {
      const detail = gRes ? await gRes.json().catch(() => ({})) : {};
      setGymError(detail?.detail ?? 'Failed to load gym data from Excel.');
    }

    if (fRes?.ok) setFinance(await fRes.json());
    if (commitRes?.ok) setCommitments(await commitRes.json());
    if (mRes?.ok) setMemory(await mRes.json());
    if (famRes?.ok) setFamily(await famRes.json());
    if (planRes?.ok) setPlanner(await planRes.json());

    setLastSynced(new Date());
  };

  useEffect(() => {
    fetchData().finally(() => setLoadingInitial(false));
  }, []);

  const applyFilteredSnapshot = useCallback((snapshot: MonitoringSnapshot) => {
    const suppressed = dismissedAlertIdsRef.current;
    const filteredAlerts = suppressed.size
      ? snapshot.alerts.filter((a) => !suppressed.has(a.id))
      : snapshot.alerts;
    setMonitoring({ ...snapshot, alerts: filteredAlerts });
  }, []);

  // Real-time SSE stream for due reminders, proactive alerts, and 24/7 heartbeat
  useEffect(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setNotifPermission(Notification.permission);
    } else {
      setNotifPermission('unsupported');
    }

    const getDismissed = (): Set<string> => {
      try {
        return new Set(JSON.parse(window.localStorage.getItem('vira-dismissed-reminders') || '[]'));
      } catch {
        return new Set();
      }
    };

    const getNotified = (): Set<string> => {
      try {
        return new Set(JSON.parse(window.localStorage.getItem('vira-browser-notified') || '[]'));
      } catch {
        return new Set();
      }
    };

    const applyState = (json: {
      monitoring?: MonitoringSnapshot;
      tasks?: Array<{
        id: string;
        title: string;
        startTime: string;
        scheduledAt: string;
        status: string;
        reminderMinutes: number;
      }>;
    }) => {
      if (json.monitoring) {
        applyFilteredSnapshot(json.monitoring);
        if (json.monitoring.mood?.state) {
          document.documentElement.dataset.viraMood = json.monitoring.mood.state;
        }
        const tickMs = json.monitoring.lastTickAt ? Date.parse(json.monitoring.lastTickAt) : 0;
        const isStale = !tickMs || !Number.isFinite(tickMs) || Date.now() - tickMs > 25 * 60_000;
        if (isStale && typeof window !== 'undefined') {
          try {
            const lastAuto = Number(window.localStorage.getItem('vira-auto-tick-at') || '0');
            if (Date.now() - lastAuto > 10 * 60_000) {
              window.localStorage.setItem('vira-auto-tick-at', String(Date.now()));
              void fetch('/api/monitoring', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'run_tick_now' }),
              })
                .then((r) => (r.ok ? r.json() : null))
                .then((resJson: { snapshot?: MonitoringSnapshot } | null) => {
                  if (resJson?.snapshot) applyFilteredSnapshot(resJson.snapshot);
                })
                .catch(() => null);
            }
          } catch {
            // ignore storage errors
          }
        }
      }
      const now = Date.now();
      const dismissed = getDismissed();
      const notified = getNotified();
      const active = (json.tasks ?? []).filter((t) => {
        if (t.status !== 'planned' || dismissed.has(t.id) || t.id.startsWith('gym-os:')) return false;
        const sched = new Date(t.scheduledAt).getTime();
        const trigger = sched - (t.reminderMinutes ?? 0) * 60_000;
        return now >= trigger && now <= sched + 30 * 60_000;
      });

      setDueReminders(active.map((t) => ({ id: t.id, title: t.title, startTime: t.startTime })));

      if ('Notification' in window && Notification.permission === 'granted') {
        let changed = false;
        for (const t of active) {
          if (!notified.has(t.id)) {
            new Notification(`VIRA Reminder · ${t.startTime}`, { body: t.title });
            notified.add(t.id);
            changed = true;
          }
        }
        if (changed) {
          window.localStorage.setItem('vira-browser-notified', JSON.stringify([...notified].slice(-50)));
        }
      }
    };

    const source = new EventSource('/api/monitoring/stream');
    source.onopen = () => setSseConnected(true);
    source.onerror = () => setSseConnected(false);
    source.addEventListener('state', (event) => {
      try {
        const parsed = JSON.parse((event as MessageEvent<string>).data);
        applyState(parsed);
        setSseConnected(true);
      } catch {
        // ignore malformed SSE frame
      }
    });

    return () => {
      source.close();
      setSseConnected(false);
    };
  }, [applyFilteredSnapshot]);

  const dismissReminder = (id: string) => {
    try {
      const prev = JSON.parse(window.localStorage.getItem('vira-dismissed-reminders') || '[]') as string[];
      window.localStorage.setItem('vira-dismissed-reminders', JSON.stringify([...new Set([...prev, id])].slice(-100)));
    } catch {
      // ignore
    }
    setDueReminders((prev) => prev.filter((r) => r.id !== id));
  };

  const completeReminder = async (id: string) => {
    dismissReminder(id);
    await fetch(`/api/scheduler/tasks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed' }),
    }).catch(() => null);
  };

  const dismissAlert = async (alertId: string) => {
    if (dismissingAlertIds.includes(alertId) || dismissingAll) return;
    const previousAlerts = monitoring?.alerts ?? [];
    setAlertError(null);
    dismissedAlertIdsRef.current.add(alertId);
    setDismissingAlertIds((prev) => [...prev, alertId]);
    setMonitoring((prev) =>
      prev ? { ...prev, alerts: prev.alerts.filter((a) => a.id !== alertId) } : prev,
    );
    try {
      const res = await fetch('/api/monitoring', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'dismiss', alertId }),
      });
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || `Dismiss failed (${res.status})`);
      }
      const json = (await res.json()) as { snapshot?: MonitoringSnapshot };
      if (json.snapshot) applyFilteredSnapshot(json.snapshot);
    } catch (err) {
      dismissedAlertIdsRef.current.delete(alertId);
      setMonitoring((prev) => (prev ? { ...prev, alerts: previousAlerts } : prev));
      setAlertError(err instanceof Error ? err.message : 'Failed to dismiss alert.');
    } finally {
      setDismissingAlertIds((prev) => prev.filter((id) => id !== alertId));
    }
  };

  const dismissAllAlerts = async () => {
    const currentAlerts = monitoring?.alerts ?? [];
    if (currentAlerts.length === 0 || dismissingAll) return;
    const ids = currentAlerts.map((a) => a.id);
    setAlertError(null);
    setDismissingAll(true);
    for (const id of ids) dismissedAlertIdsRef.current.add(id);
    setMonitoring((prev) => (prev ? { ...prev, alerts: [] } : prev));
    try {
      const res = await fetch('/api/monitoring', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'dismiss_all' }),
      });
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || `Dismiss all failed (${res.status})`);
      }
      const json = (await res.json()) as { snapshot?: MonitoringSnapshot };
      if (json.snapshot) applyFilteredSnapshot(json.snapshot);
    } catch (err) {
      for (const id of ids) dismissedAlertIdsRef.current.delete(id);
      setMonitoring((prev) => (prev ? { ...prev, alerts: currentAlerts } : prev));
      setAlertError(err instanceof Error ? err.message : 'Failed to dismiss all alerts.');
    } finally {
      setDismissingAll(false);
    }
  };

  const triggerFullMailTick = async () => {
    if (dispatchingMail) return;
    setDispatchingMail(true);
    setDispatchNotice(null);
    try {
      const res = await fetch('/api/monitoring', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run_tick_now' }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        snapshot?: MonitoringSnapshot;
        results?: {
          scheduler?: { sent?: number; failed?: number };
          gym?: { sent?: number; failed?: number; status?: string };
          finance?: { status?: string };
          family?: { emailed?: number };
          monitoring?: { briefingGenerated?: boolean };
        };
      };
      if (json.snapshot) applyFilteredSnapshot(json.snapshot);
      if (!res.ok || !json.ok) {
        setDispatchNotice('Mail dispatch check failed — see server logs.');
      } else {
        const sentCount =
          Number(json.results?.scheduler?.sent ?? 0) +
          Number(json.results?.gym?.sent ?? 0) +
          (json.results?.finance?.status === 'sent' ? 1 : 0) +
          Number(json.results?.family?.emailed ?? 0) +
          (json.results?.monitoring?.briefingGenerated ? 1 : 0);
        setDispatchNotice(
          sentCount > 0
            ? `Dispatched ${sentCount} due email${sentCount === 1 ? '' : 's'} and updated cron heartbeat.`
            : 'Checked all queues — no pending email slots due right now (heartbeat updated).',
        );
      }
    } catch {
      setDispatchNotice('Network error while running mail dispatch.');
    } finally {
      setDispatchingMail(false);
    }
  };

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await fetchData();
      const [guideRes, monRes] = await Promise.all([
        fetch('/api/guide', { method: 'POST' }),
        fetch('/api/monitoring', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'run_tick_now' }),
        }).catch(() => null),
      ]);
      if (guideRes.ok) {
        const newEntry = await guideRes.json();
        setMemory((prev) => [newEntry, ...prev]);
        setLastSynced(new Date());
      }
      if (monRes?.ok) {
        const json = (await monRes.json()) as { snapshot?: MonitoringSnapshot };
        if (json.snapshot) applyFilteredSnapshot(json.snapshot);
      }
    } catch (err) {
      console.error('Refresh failed', err);
    } finally {
      setRefreshing(false);
    }
  };

  const handleCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = cmdText.trim();
    if (!trimmed || cmdBusy) return;
    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().then((perm) => setNotifPermission(perm)).catch(() => null);
    }
    setCmdBusy(true);
    setCmdResult(null);
    try {
      const res = await fetch('/api/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: trimmed }),
      });
      const json = await res.json();
      setCmdResult(json.message || json.error || 'Done');
      if (json.ok && json.action !== 'answer') {
        setCmdText('');
        await fetchData();
      }
    } catch {
      setCmdResult('Command failed. Try again.');
    } finally {
      setCmdBusy(false);
    }
  };

  const todayStr = new Date().toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });

  const lastTickMs = monitoring?.lastTickAt ? Date.parse(monitoring.lastTickAt) : 0;
  const tickAgeMinutes =
    lastTickMs > 0 && Number.isFinite(lastTickMs)
      ? Math.max(0, Math.floor((Date.now() - lastTickMs) / 60_000))
      : null;
  const cronStale = monitoring !== null && (tickAgeMinutes === null || tickAgeMinutes > 25);
  const cronAgeLabel =
    tickAgeMinutes === null
      ? 'never'
      : tickAgeMinutes < 60
        ? `${tickAgeMinutes}m ago`
        : tickAgeMinutes < 1440
          ? `${Math.floor(tickAgeMinutes / 60)}h ago`
          : `${Math.floor(tickAgeMinutes / 1440)}d ago`;

  const glassActive = isGlassMode(glassConfig.mode);

  return (
    <div
      className="glass-stage"
      data-glass-wallpaper={glassConfig.wallpaper}
      style={{ minHeight: '100vh', maxWidth: '100%', overflowX: 'clip' }}
    >
      {/* Top Navigation Bar */}
      <header
        className={glassActive ? 'glass-surface' : undefined}
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 40,
          background: glassActive ? 'var(--bg-header)' : 'var(--bg-panel)',
          backdropFilter: glassActive
            ? 'blur(var(--glass-blur)) saturate(var(--glass-saturate))'
            : 'blur(12px)',
          WebkitBackdropFilter: glassActive
            ? 'blur(var(--glass-blur)) saturate(var(--glass-saturate))'
            : 'blur(12px)',
          borderBottom: '1px solid var(--border-default)',
          boxShadow: glassActive ? 'inset 0 -1px 0 rgba(255,255,255,0.2)' : undefined,
        }}
      >
        <div
          style={{
            maxWidth: '1440px',
            margin: '0 auto',
            padding: '0.85rem 1.5rem',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem 1rem',
          }}
        >
          {/* Brand & Nav Pills */}
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.75rem 1.5rem', minWidth: 0 }}>
            <Link
              href="/"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                textDecoration: 'none',
              }}
            >
              <div
                style={{
                  width: '10px',
                  height: '10px',
                  borderRadius: '3px',
                  background: 'var(--lime)',
                }}
              />
              <span
                style={{
                  fontFamily: 'var(--font-display)',
                  fontSize: '18px',
                  fontWeight: 800,
                  letterSpacing: '0.08em',
                  color: 'var(--text-primary)',
                }}
              >
                OPERATOR
              </span>
              <span
                style={{
                  fontSize: '10px',
                  fontWeight: 600,
                  letterSpacing: '0.06em',
                  color: 'var(--text-muted)',
                  background: 'var(--bg-inset)',
                  padding: '2px 6px',
                  borderRadius: '4px',
                  border: '1px solid var(--border-default)',
                }}
              >
                VIRA
              </span>
            </Link>

            {/* Navigation links */}
            <nav style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px', minWidth: 0 }}>
              <Link
                href="/"
                style={{
                  padding: '6px 12px',
                  borderRadius: '6px',
                  fontSize: '13px',
                  fontWeight: 600,
                  color: 'var(--text-primary)',
                  background: 'var(--bg-panel-hover)',
                  textDecoration: 'none',
                }}
              >
                Dashboard
              </Link>
              <Link
                href="/vira"
                style={{
                  padding: '6px 12px',
                  borderRadius: '6px',
                  fontSize: '13px',
                  fontWeight: 700,
                  color: 'var(--lime)',
                  textDecoration: 'none',
                  transition: 'color 0.15s ease',
                }}
              >
                VIRA
              </Link>
              <Link
                href="/planner"
                style={{
                  padding: '6px 12px',
                  borderRadius: '6px',
                  fontSize: '13px',
                  fontWeight: 600,
                  color: 'var(--text-muted)',
                  textDecoration: 'none',
                  transition: 'color 0.15s ease',
                }}
              >
                War Room
              </Link>
              <Link
                href="/gym"
                style={{
                  padding: '6px 12px',
                  borderRadius: '6px',
                  fontSize: '13px',
                  fontWeight: 500,
                  color: 'var(--text-muted)',
                  textDecoration: 'none',
                  transition: 'color 0.15s ease',
                }}
              >
                Gym OS
              </Link>
              <Link
                href="/finance"
                style={{
                  padding: '6px 12px',
                  borderRadius: '6px',
                  fontSize: '13px',
                  fontWeight: 500,
                  color: 'var(--text-muted)',
                  textDecoration: 'none',
                  transition: 'color 0.15s ease',
                }}
              >
                Finance
              </Link>
              <Link
                href="/family"
                style={{
                  padding: '6px 12px',
                  borderRadius: '6px',
                  fontSize: '13px',
                  fontWeight: 500,
                  color: 'var(--text-muted)',
                  textDecoration: 'none',
                  transition: 'color 0.15s ease',
                }}
              >
                Family Vault
              </Link>
              <Link
                href="/career"
                style={{
                  padding: '6px 12px',
                  borderRadius: '6px',
                  fontSize: '13px',
                  fontWeight: 500,
                  color: 'var(--text-muted)',
                  textDecoration: 'none',
                  transition: 'color 0.15s ease',
                }}
              >
                Career
              </Link>
              <Link
                href="/radar"
                style={{
                  padding: '6px 12px',
                  borderRadius: '6px',
                  fontSize: '13px',
                  fontWeight: 500,
                  color: 'var(--text-muted)',
                  textDecoration: 'none',
                  transition: 'color 0.15s ease',
                }}
              >
                Tech Radar
              </Link>
            </nav>
          </div>

          {/* Right Status Actions */}
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.65rem', minWidth: 0 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                fontSize: '12px',
                color: 'var(--text-muted)',
                background: 'var(--bg-control, var(--bg-panel))',
                padding: '4px 10px',
                borderRadius: '10px',
                border: '1px solid var(--border-default)',
              }}
            >
              <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{todayStr}</span>
              <span style={{ color: 'var(--border-default)' }}>|</span>
              <span
                title={
                  monitoring?.lastTickAt
                    ? `Last 24/7 cron tick: ${new Date(monitoring.lastTickAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}`
                    : sseConnected
                      ? 'SSE stream connected, waiting for first cron tick'
                      : 'Connecting to 24/7 Live Stream'
                }
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  fontFamily: 'var(--font-mono)',
                  fontSize: '11px',
                  color: cronStale
                    ? 'var(--amber)'
                    : sseConnected
                      ? 'var(--lime)'
                      : 'var(--text-muted)',
                }}
              >
                <span
                  style={{
                    width: '6px',
                    height: '6px',
                    borderRadius: '999px',
                    background: cronStale
                      ? '#ef4444'
                      : sseConnected
                        ? 'var(--lime)'
                        : 'var(--text-muted)',
                  }}
                />
                {!sseConnected
                  ? 'CONNECTING'
                  : cronStale
                    ? `CRON IDLE · ${cronAgeLabel}`
                    : `LIVE · ${cronAgeLabel}`}
              </span>
              {monitoring && monitoring.careerStreak.currentStreak > 0 && (
                <>
                  <span style={{ color: 'var(--border-default)' }}>|</span>
                  <span
                    title="Career daily proof streak"
                    style={{ fontFamily: 'var(--font-mono)', fontSize: '11px', color: 'var(--amber)', fontWeight: 600 }}
                  >
                    {monitoring.careerStreak.currentStreak}d streak
                  </span>
                </>
              )}
              <span style={{ color: 'var(--border-default)' }}>|</span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: '11px' }}>
                {lastSynced ? `Synced ${lastSynced.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}` : 'Syncing...'}
              </span>
            </div>

            <GlassCustomizer config={glassConfig} onChange={handleGlassChange} />

            <button
              className="btn"
              onClick={handleRefresh}
              disabled={loadingInitial || refreshing}
              style={{ height: '34px', padding: '0 14px' }}
            >
              {refreshing ? 'Syncing...' : 'Sync Now'}
            </button>
          </div>
        </div>
      </header>

      {/* Main Workspace */}
      <main
        style={{
          width: '100%',
          maxWidth: '1440px',
          margin: '0 auto',
          padding: '2rem 1.5rem 3rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '1.75rem',
          boxSizing: 'border-box',
        }}
      >
        {/* Minimal One-Line AI Command Bar */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0 }}>
          <form
            onSubmit={handleCommand}
            className={glassActive ? 'glass-surface' : undefined}
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: '8px',
              background: 'var(--bg-panel)',
              border: '1px solid var(--border-default)',
              borderRadius: glassActive ? '16px' : '10px',
              padding: '6px 8px 6px 14px',
              boxShadow: glassActive ? 'var(--panel-shadow)' : '0 1px 2px rgba(0,0,0,0.03)',
            }}
          >
            <span style={{ color: 'var(--lime)', fontWeight: 700, fontSize: '13px' }}>✦</span>
            <input
              value={cmdText}
              onChange={(e) => setCmdText(e.target.value)}
              placeholder='Ask VIRA or run a command (e.g. "Remind me to pay WiFi bill tomorrow 10am", "Log weight 78.5kg", "How much did I spend on food?")'
              style={{
                flex: '1 1 220px',
                minWidth: 0,
                border: 'none',
                outline: 'none',
                background: 'transparent',
                fontSize: '13px',
                color: 'var(--text-primary)',
              }}
            />
            <button
              type="submit"
              className="btn"
              disabled={cmdBusy || !cmdText.trim()}
              style={{ height: '30px', padding: '0 12px', fontSize: '12px' }}
            >
              {cmdBusy ? 'Running...' : 'Run'}
            </button>
            <Link
              href="/vira"
              className="btn active"
              style={{ height: '30px', padding: '0 12px', fontSize: '11px', textDecoration: 'none' }}
            >
              VIRA Brain →
            </Link>
          </form>
          {cmdResult && (
            <div style={{ fontSize: '12px', color: 'var(--lime)', fontWeight: 500, paddingLeft: '6px' }}>
              {cmdResult}
            </div>
          )}
          <ViraMoodBar
            externalMood={monitoring?.mood}
            onMoodUpdated={(nextMood) =>
              setMonitoring((prev) => (prev ? { ...prev, mood: nextMood } : prev))
            }
          />
          {notifPermission === 'default' && (
            <div style={{ fontSize: '11px', color: 'var(--text-muted)', paddingLeft: '6px' }}>
              Want popup desktop notifications for reminders?{' '}
              <button
                type="button"
                onClick={() => Notification.requestPermission().then(setNotifPermission)}
                style={{ color: 'var(--lime)', fontWeight: 600, background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}
              >
                Enable browser alerts
              </button>
            </div>
          )}
          {cronStale && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                background: 'var(--amber-dim)',
                border: '1px solid var(--amber)',
                borderRadius: '10px',
                padding: '10px 14px',
                fontSize: '12.5px',
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <div style={{ fontWeight: 700, color: 'var(--amber)', fontSize: '11.5px', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                  Background Mail Cron Idle · Last Tick {cronAgeLabel}
                </div>
                <div style={{ color: 'var(--text-primary)' }}>
                  No external 5-min pinger is hitting `/api/cron/tick` (Vercel Hobby runs only 1x/day at ~07:30 IST). Point cron-job.org (`Authorization: Bearer &lt;SCHEDULER_SECRET&gt;`) or connect Inngest for 5-min emails.
                </div>
              </div>
              <button
                type="button"
                className="btn"
                disabled={dispatchingMail}
                onClick={() => void triggerFullMailTick()}
                style={{ height: '30px', padding: '0 12px', fontSize: '11.5px', flexShrink: 0 }}
              >
                {dispatchingMail ? 'Dispatching...' : 'Dispatch Pending Mail'}
              </button>
            </div>
          )}
          {dispatchNotice && (
            <div style={{ fontSize: '12px', color: 'var(--lime)', fontWeight: 500, paddingLeft: '6px' }}>
              {dispatchNotice}
            </div>
          )}
          {alertError && (
            <div style={{ fontSize: '12px', color: '#ef4444', fontWeight: 500, paddingLeft: '6px' }}>
              Alert action error: {alertError}
            </div>
          )}
          {(monitoring?.alerts?.length ?? 0) > 1 && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                padding: '2px 4px',
                fontSize: '11.5px',
                color: 'var(--text-muted)',
              }}
            >
              <span>{monitoring?.alerts.length} active alerts</span>
              <button
                type="button"
                onClick={() => void dismissAllAlerts()}
                disabled={dismissingAll}
                className="btn"
                style={{ height: '24px', padding: '0 10px', fontSize: '11px', flexShrink: 0 }}
              >
                {dismissingAll ? 'Dismissing...' : 'Dismiss All'}
              </button>
            </div>
          )}
          {(monitoring?.alerts ?? []).map((alert: MonitoringAlert) => {
            const isPriority = alert.severity === 'priority';
            const isWarning = alert.severity === 'warning';
            const accent = isPriority ? '#ef4444' : isWarning ? 'var(--amber)' : 'var(--lime)';
            const bg = isPriority ? 'rgba(239, 68, 68, 0.1)' : isWarning ? 'var(--amber-dim)' : 'rgba(163, 198, 57, 0.08)';
            const isDismissing = dismissingAlertIds.includes(alert.id);
            return (
              <div
                key={alert.id}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  gap: '12px',
                  width: '100%',
                  minWidth: 0,
                  boxSizing: 'border-box',
                  background: bg,
                  border: `1px solid ${accent}`,
                  borderRadius: '10px',
                  padding: '10px 14px',
                  fontSize: '13px',
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', flex: '1 1 auto', minWidth: 0, overflowWrap: 'anywhere' }}>
                  <div style={{ fontWeight: 700, color: accent, fontSize: '12px', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                    {alert.kind} · {alert.title}
                  </div>
                  <div style={{ color: 'var(--text-primary)', whiteSpace: 'pre-line', lineHeight: 1.5, fontSize: '12.5px' }}>
                    {alert.body}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void dismissAlert(alert.id)}
                  disabled={isDismissing || dismissingAll}
                  className="btn"
                  style={{ height: '26px', padding: '0 10px', fontSize: '11px', flexShrink: 0 }}
                >
                  {isDismissing ? 'Dismissing...' : 'Dismiss'}
                </button>
              </div>
            );
          })}
          {dueReminders.map((rem) => (
            <div
              key={rem.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                width: '100%',
                minWidth: 0,
                boxSizing: 'border-box',
                background: 'var(--amber-dim)',
                border: '1px solid var(--amber)',
                borderRadius: '10px',
                padding: '10px 14px',
              }}
            >
              <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)', flex: '1 1 auto', minWidth: 0, overflowWrap: 'anywhere' }}>
                🔔 Reminder ({rem.startTime}): {rem.title}
              </div>
              <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => void completeReminder(rem.id)}
                  style={{ fontSize: '11px', padding: '4px 10px', background: 'var(--lime)', color: '#fff', borderColor: 'var(--lime)' }}
                >
                  Done
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => dismissReminder(rem.id)}
                  style={{ fontSize: '11px', padding: '4px 10px' }}
                >
                  Dismiss
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Main Grid */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))',
            gap: '1.5rem',
            alignItems: 'start',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
            <PlannerPanel data={planner} loading={loadingInitial} />
            <GymPanel data={gym} loading={loadingInitial} error={gymError} />
            <MoneySnapshotPanel finance={finance} commitments={commitments} loading={loadingInitial} />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
            <FinancePanel data={finance} loading={loadingInitial} onRefresh={fetchData} />
            <FamilyPanel data={family} loading={loadingInitial} />
            <GuidePanel entries={memory} loading={refreshing} />
          </div>
        </div>
      </main>
    </div>
  );
}
