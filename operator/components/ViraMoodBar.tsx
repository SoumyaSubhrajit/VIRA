'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Flame, HeartHandshake, Mail, MessageCircle, Send, ShieldAlert, Sparkles } from 'lucide-react';
import type { AppActivityPulse } from '@/lib/monitoring/inactivity';
import type { MonitoringAlert } from '@/lib/monitoring/monitor';
import type { ViraMoodReport, ViraMoodState } from '@/lib/vira/types';

interface ViraMoodBarProps {
  externalMood?: ViraMoodReport | null;
  onMoodUpdated?: (mood: ViraMoodReport) => void;
  compact?: boolean;
}

const QUICK_CHECKIN_REPLIES = [
  'Long office day — back tonight',
  'Taking care of Mom today',
  'Give me 1 quick 5-min reset',
];

const MODE_OPTIONS: Array<{ value: ViraMoodState | 'auto'; label: string }> = [
  { value: 'auto', label: 'Live Auto (Real Data)' },
  { value: 'worried_care', label: '1–2 Skips · Worried Care' },
  { value: 'pleading_comeback', label: '3–4 Skips · Come Back Plea' },
  { value: 'fierce_push', label: '5+ Skips · Fierce Push' },
  { value: 'thriving_reward', label: 'Peak Discipline · Rewards' },
  { value: 'steady', label: 'Steady · Calm Butler' },
];

export default function ViraMoodBar({ externalMood, onMoodUpdated, compact = false }: ViraMoodBarProps) {
  const [mood, setMood] = useState<ViraMoodReport | null>(externalMood ?? null);
  const [switching, setSwitching] = useState(false);
  const [activityPulse, setActivityPulse] = useState<AppActivityPulse | null>(null);
  const [inactivityAlert, setInactivityAlert] = useState<MonitoringAlert | null>(null);
  const [replyInput, setReplyInput] = useState('');
  const [replying, setReplying] = useState(false);
  const [assistantFollowUp, setAssistantFollowUp] = useState('');

  useEffect(() => {
    if (externalMood) {
      setMood(externalMood);
      document.documentElement.dataset.viraMood = externalMood.state;
    }
  }, [externalMood]);

  const loadMood = useCallback(async () => {
    try {
      const res = await fetch('/api/monitoring', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        mood?: ViraMoodReport;
        activityPulse?: AppActivityPulse;
        alerts?: MonitoringAlert[];
      };
      if (data.activityPulse) setActivityPulse(data.activityPulse);
      const alertHit = (data.alerts ?? []).find((a) => a.kind === 'inactivity' && !a.dismissed) ?? null;
      setInactivityAlert(alertHit);
      if (data.mood) {
        setMood(data.mood);
        document.documentElement.dataset.viraMood = data.mood.state;
        onMoodUpdated?.(data.mood);
      }
    } catch {
      // ignore offline or unauthenticated
    }
  }, [onMoodUpdated]);

  useEffect(() => {
    void loadMood();
  }, [loadMood]);

  const handleCheckInReply = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || replying) return;
    setReplying(true);
    try {
      const res = await fetch('/api/monitoring', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reply_checkin', replyText: trimmed }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          assistantReply?: string;
          snapshot?: { activityPulse?: AppActivityPulse; alerts?: MonitoringAlert[] };
        };
        if (data.assistantReply) setAssistantFollowUp(data.assistantReply);
        setReplyInput('');
        setInactivityAlert(null);
        if (data.snapshot?.activityPulse) setActivityPulse(data.snapshot.activityPulse);
      }
    } finally {
      setReplying(false);
    }
  };

  const handleModeChange = async (value: ViraMoodState | 'auto') => {
    setSwitching(true);
    try {
      const res = await fetch('/api/monitoring', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set_mood', state: value }),
      });
      if (res.ok) {
        const data = (await res.json()) as { mood?: ViraMoodReport };
        if (data.mood) {
          setMood(data.mood);
          document.documentElement.dataset.viraMood = data.mood.state;
          onMoodUpdated?.(data.mood);
        }
      }
    } finally {
      setSwitching(false);
    }
  };

  if (!mood) return null;

  const isFierce = mood.state === 'fierce_push';
  const isPlead = mood.state === 'pleading_comeback';
  const isWorry = mood.state === 'worried_care';
  const isReward = mood.state === 'thriving_reward';

  const cardBg = isFierce
    ? 'rgba(255, 241, 242, 0.82)'
    : isPlead
      ? 'rgba(255, 247, 237, 0.84)'
      : isWorry
        ? 'rgba(255, 251, 235, 0.84)'
        : isReward
          ? 'rgba(236, 253, 245, 0.82)'
          : 'var(--bg-panel)';

  const cardBorder = isFierce
    ? 'rgba(225, 29, 72, 0.35)'
    : isPlead
      ? 'rgba(234, 88, 12, 0.34)'
      : isWorry
        ? 'rgba(217, 119, 6, 0.32)'
        : isReward
          ? 'rgba(5, 150, 105, 0.32)'
          : 'var(--border-default)';

  const Icon = isFierce
    ? ShieldAlert
    : isPlead || isWorry
      ? HeartHandshake
      : isReward
        ? Sparkles
        : Flame;

  return (
    <section
      className="glass-surface fade-in"
      style={{
        background: cardBg,
        border: `1px solid ${cardBorder}`,
        borderLeft: `4px solid ${mood.accentHex}`,
        borderRadius: '18px',
        padding: compact ? '0.85rem 1.05rem' : '1.05rem 1.25rem',
        boxShadow: 'var(--panel-shadow)',
        display: 'flex',
        flexDirection: 'column',
        gap: '0.85rem',
      }}
    >
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: '0.9rem',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', flex: '1 1 420px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                fontSize: '10.5px',
                fontWeight: 700,
                letterSpacing: '0.08em',
                textTransform: 'uppercase',
                color: mood.accentHex,
                background: 'rgba(255,255,255,0.72)',
                border: `1px solid ${cardBorder}`,
                borderRadius: '999px',
                padding: '3px 10px',
              }}
            >
              <Icon size={12} />
              <span>{mood.label}</span>
            </span>
            <span style={{ fontSize: '11.5px', fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>
              {mood.signalsSummary}
            </span>
            {mood.overrideActive && (
              <span
                style={{
                  fontSize: '10px',
                  fontWeight: 700,
                  color: '#475569',
                  background: '#FFFFFF',
                  border: '1px solid #CBD5E1',
                  borderRadius: '999px',
                  padding: '2px 8px',
                }}
              >
                PREVIEW OVERRIDE
              </span>
            )}
          </div>

          <div
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: compact ? '15.5px' : '17px',
              fontWeight: 700,
              color: '#0F172A',
              letterSpacing: '-0.01em',
            }}
          >
            {mood.headline}
          </div>

          <p style={{ margin: 0, fontSize: '13.5px', lineHeight: 1.55, color: '#1E293B' }}>
            {mood.message}
          </p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
          <select
            aria-label="VIRA Adaptive Mode"
            disabled={switching}
            value={mood.overrideActive ? mood.state : 'auto'}
            onChange={(e) => void handleModeChange(e.target.value as ViraMoodState | 'auto')}
            style={{
              height: '32px',
              padding: '0 10px',
              borderRadius: '999px',
              border: '1px solid rgba(15, 23, 42, 0.14)',
              background: 'rgba(255,255,255,0.82)',
              color: '#0F172A',
              fontSize: '11.5px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {MODE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <Link
            href={`/api/mail/preview?kind=briefing&mood=${mood.state}`}
            target="_blank"
            className="btn"
            style={{
              height: '32px',
              padding: '0 12px',
              fontSize: '11px',
              borderRadius: '999px',
              textDecoration: 'none',
            }}
          >
            <Mail size={12} />
            <span>Mail Preview</span>
          </Link>

          <Link
            href={mood.actionHref}
            className="btn active"
            style={{
              height: '32px',
              padding: '0 14px',
              fontSize: '11.5px',
              borderRadius: '999px',
              background: mood.accentHex,
              borderColor: mood.accentHex,
              color: '#FFFFFF',
              textDecoration: 'none',
            }}
          >
            {mood.actionLabel}
          </Link>
        </div>
      </div>

      {isReward && mood.rewardDrops.length > 0 && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
            gap: '0.75rem',
            paddingTop: '0.35rem',
            borderTop: '1px solid rgba(5, 150, 105, 0.18)',
          }}
        >
          {mood.rewardDrops.map((drop) => (
            <div
              key={drop.id}
              style={{
                background: 'rgba(255, 255, 255, 0.78)',
                border: '1px solid rgba(5, 150, 105, 0.22)',
                borderRadius: '13px',
                padding: '0.75rem 0.9rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '4px',
              }}
            >
              <div
                style={{
                  fontSize: '10px',
                  fontWeight: 700,
                  letterSpacing: '0.08em',
                  textTransform: 'uppercase',
                  color: '#047857',
                }}
              >
                Reward · {drop.category}
              </div>
              <div style={{ fontSize: '13px', fontWeight: 700, color: '#0F172A', lineHeight: 1.35 }}>
                {drop.title}
              </div>
              <div style={{ fontSize: '12px', lineHeight: 1.5, color: '#334155' }}>
                {drop.insight}
              </div>
              {drop.url && (
                <a
                  href={drop.url}
                  target="_blank"
                  rel="noreferrer"
                  style={{ fontSize: '11.5px', fontWeight: 600, color: '#007AFF', textDecoration: 'none', marginTop: '2px' }}
                >
                  Open Source ↗
                </a>
              )}
            </div>
          ))}
        </div>
      )}

      {(inactivityAlert || assistantFollowUp || (activityPulse && activityPulse.tier !== 'active')) && (
        <div
          style={{
            borderTop: '1px solid rgba(15, 23, 42, 0.08)',
            paddingTop: '0.65rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, color: '#0F172A' }}>
              <MessageCircle size={14} color={mood.accentHex} />
              <span>
                {inactivityAlert?.title ||
                  (activityPulse?.hoursSilent != null
                    ? `Quiet for ${Math.round(activityPulse.hoursSilent)}h — VERA Check-In`
                    : 'Quiet Today — VERA Check-In')}
              </span>
            </div>
            {activityPulse && (
              <span style={{ fontSize: '11px', color: '#475569' }}>{activityPulse.summaryLine}</span>
            )}
          </div>

          <div style={{ fontSize: '12.5px', lineHeight: 1.5, color: '#1E293B' }}>
            {assistantFollowUp ||
              inactivityAlert?.body ||
              "Hey — haven't seen any activity logged in the app yet. Long day at office or busy with Mom? Reply here so I adjust tonight's plan."}
          </div>

          {!assistantFollowUp && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
              {QUICK_CHECKIN_REPLIES.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={replying}
                  onClick={() => void handleCheckInReply(preset)}
                  className="btn"
                  style={{
                    height: '28px',
                    padding: '0 10px',
                    fontSize: '11px',
                    borderRadius: '999px',
                    background: 'rgba(255,255,255,0.78)',
                    borderColor: 'rgba(15,23,42,0.14)',
                    color: '#0F172A',
                  }}
                >
                  {preset}
                </button>
              ))}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleCheckInReply(replyInput);
                }}
                style={{ display: 'inline-flex', gap: '4px', alignItems: 'center', flex: '1 1 200px' }}
              >
                <input
                  value={replyInput}
                  onChange={(e) => setReplyInput(e.target.value)}
                  placeholder="Tell VERA what's going on..."
                  style={{
                    height: '28px',
                    flex: 1,
                    minWidth: '140px',
                    borderRadius: '999px',
                    border: '1px solid rgba(15,23,42,0.15)',
                    background: 'rgba(255,255,255,0.9)',
                    padding: '0 10px',
                    fontSize: '11.5px',
                    color: '#0F172A',
                  }}
                />
                <button
                  type="submit"
                  disabled={replying || !replyInput.trim()}
                  className="btn"
                  style={{
                    height: '28px',
                    padding: '0 10px',
                    fontSize: '11px',
                    borderRadius: '999px',
                    background: mood.accentHex,
                    borderColor: mood.accentHex,
                    color: '#FFFFFF',
                  }}
                >
                  <Send size={11} />
                </button>
              </form>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
