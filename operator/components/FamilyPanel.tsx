'use client';

import Link from 'next/link';
import type { FamilyVaultSnapshot } from '@/lib/family/types';

interface FamilyPanelProps {
  data: FamilyVaultSnapshot | null;
  loading: boolean;
}

const INR = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

function fmtInr(n: number): string {
  return INR.format(Math.round(n || 0));
}

export default function FamilyPanel({ data, loading }: FamilyPanelProps) {
  if (loading) {
    return (
      <div className="panel fade-in" style={{ minHeight: '210px', justifyContent: 'center', alignItems: 'center' }}>
        <div style={{ color: 'var(--text-muted)', fontSize: '13px' }}>Loading family vault...</div>
      </div>
    );
  }

  const summary = data?.summary;
  const nextEv = summary?.nextUpcomingEvent;

  return (
    <div className="panel fade-in">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
        <span className="label">Family Wealth &amp; Bonds</span>
        <Link
          href="/family"
          style={{
            fontSize: '11px',
            fontWeight: 700,
            color: 'var(--lime)',
            textDecoration: 'none',
          }}
        >
          Open Vault →
        </Link>
      </div>

      <div>
        <div className="big-number">{fmtInr(summary?.totalInvestedOrCurrent ?? 0)}</div>
        <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
          {summary?.activePoliciesCount ?? 0} active bonds &amp; policies · Projected maturity{' '}
          <strong style={{ color: 'var(--text-primary)' }}>
            {fmtInr(summary?.totalProjectedMaturity ?? 0)}
          </strong>
        </div>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
          gap: '0.75rem',
          padding: '0.75rem',
          borderRadius: '12px',
          background: 'var(--bg-inset)',
          border: '1px solid var(--border-subtle)',
        }}
      >
        <div>
          <div style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700 }}>
            Health Shield
          </div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: '13px', fontWeight: 700, marginTop: '2px' }}>
            {fmtInr(summary?.healthCoverTotal ?? 0)}
          </div>
        </div>
        <div>
          <div style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700 }}>
            Life / LIC
          </div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: '13px', fontWeight: 700, marginTop: '2px' }}>
            {fmtInr(summary?.lifeCoverTotal ?? 0)}
          </div>
        </div>
        <div>
          <div style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700 }}>
            Month Surplus
          </div>
          <div
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: '13px',
              fontWeight: 700,
              marginTop: '2px',
              color: (summary?.monthNetSurplus ?? 0) >= 0 ? 'var(--lime)' : 'var(--danger)',
            }}
          >
            {fmtInr(summary?.monthNetSurplus ?? 0)}
          </div>
        </div>
      </div>

      {nextEv ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            padding: '8px 12px',
            borderRadius: '10px',
            background: 'var(--amber-dim)',
            border: '1px solid var(--amber)',
            fontSize: '12px',
          }}
        >
          <span>
            <strong>{nextEv.holder}</strong> · {nextEv.title} (
            {nextEv.kind === 'maturity' ? 'Maturity' : 'Due'} {nextEv.dueDate})
          </span>
          <span style={{ fontWeight: 700, color: 'var(--amber)', whiteSpace: 'nowrap' }}>
            {nextEv.daysUntil === 0 ? 'Today' : `${nextEv.daysUntil}d`}
          </span>
        </div>
      ) : (
        <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
          Upload Mom &amp; Dad&apos;s bond photos or PDFs inside Family Vault — AI reads clauses &amp; reminds before due dates.
        </div>
      )}
    </div>
  );
}
