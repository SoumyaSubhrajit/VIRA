'use client';

import Link from 'next/link';
import type { WarRoomSnapshot } from '@/lib/planner/types';

interface PlannerPanelProps {
  data: WarRoomSnapshot | null;
  loading: boolean;
}

export default function PlannerPanel({ data, loading }: PlannerPanelProps) {
  if (loading) {
    return (
      <div className="panel fade-in" style={{ minHeight: '210px', justifyContent: 'center', alignItems: 'center' }}>
        <div style={{ color: 'var(--text-muted)', fontSize: '13px' }}>Loading daily war room...</div>
      </div>
    );
  }

  const day = data?.day;
  const metrics = data?.metrics;
  const completedCount =
    (day?.block1Done ? 1 : 0) + (day?.block2Done ? 1 : 0) + (day?.block3Done ? 1 : 0);

  return (
    <div className="panel fade-in">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
        <span className="label">Daily War Room · 2.5h Sprint</span>
        <Link
          href="/planner"
          style={{
            fontSize: '11px',
            fontWeight: 700,
            color: 'var(--lime)',
            textDecoration: 'none',
          }}
        >
          Open War Room →
        </Link>
      </div>

      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '12px' }}>
        <div>
          <div className="big-number">{day?.loggedMinutes ?? 0} / 150m</div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
            {completedCount}/3 sprint blocks ·{' '}
            <strong style={{ color: 'var(--lime)' }}>
              {metrics?.doomscrollFreeStreak ?? 0}d streak
            </strong>
            {' · '}
            <strong style={{ color: (data?.lifePulse.truthScore ?? 100) >= 80 ? 'var(--lime)' : 'var(--amber)' }}>
              Truth {data?.lifePulse.truthScore ?? 100}%
            </strong>
          </div>
          {data?.lifePulse && (
            <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '3px' }}>
              Gym today: <strong>{data.lifePulse.gymToday.workingSetsLogged}/{data.lifePulse.gymToday.targetSetsTotal} sets</strong> ({data.lifePulse.gymToday.volumeKg} kg)
            </div>
          )}
        </div>
      </div>

      {day && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          {[
            { label: '60m SysDesign', title: day.block1Title, done: day.block1Done },
            { label: '60m Code/Build', title: day.block2Title, done: day.block2Done },
            { label: '30m Switch/YC', title: day.block3Title, done: day.block3Done },
          ].map((b) => (
            <div
              key={b.label}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
                padding: '7px 10px',
                borderRadius: '10px',
                background: b.done ? 'var(--lime-dim)' : 'var(--bg-inset)',
                border: `1px solid ${b.done ? 'var(--lime)' : 'var(--border-subtle)'}`,
                fontSize: '12px',
              }}
            >
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                <strong style={{ color: 'var(--text-muted)', marginRight: '6px' }}>{b.label}:</strong>
                {b.title}
              </span>
              <span style={{ fontWeight: 700, color: b.done ? 'var(--lime)' : 'var(--text-dim)', fontSize: '11px' }}>
                {b.done ? '✓' : '○'}
              </span>
            </div>
          ))}
        </div>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
          gap: '0.75rem',
          padding: '0.7rem',
          borderRadius: '12px',
          background: 'var(--bg-inset)',
          border: '1px solid var(--border-subtle)',
        }}
      >
        <div>
          <div style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700 }}>
            Sys Design
          </div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: '13px', fontWeight: 700, marginTop: '2px' }}>
            {metrics?.systemDesignReadyCount ?? 0}/{metrics?.systemDesignTotalCount ?? 14}
          </div>
        </div>
        <div>
          <div style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700 }}>
            Jobs Active
          </div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: '13px', fontWeight: 700, marginTop: '2px' }}>
            {metrics?.activeJobApplicationsCount ?? 0}
          </div>
        </div>
        <div>
          <div style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700 }}>
            Week Hrs
          </div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: '13px', fontWeight: 700, marginTop: '2px', color: 'var(--lime)' }}>
            {((metrics?.weeklyFocusMinutes ?? 0) / 60).toFixed(1)}h
          </div>
        </div>
      </div>
    </div>
  );
}
