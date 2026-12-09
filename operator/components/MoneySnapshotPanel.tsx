'use client';

import Link from 'next/link';
import type { FinanceData } from '@/lib/types';
import {
  KIND_LABEL,
  type CommitmentsSummary,
  type EnrichedCommitment,
} from '@/lib/finance/commitmentKinds';
import ProgressBar from './ProgressBar';

interface MoneySnapshotPanelProps {
  finance: FinanceData | null;
  commitments: { items: EnrichedCommitment[]; summary: CommitmentsSummary } | null;
  loading: boolean;
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

function shortDate(iso: string | null): string | null {
  if (!iso) return null;
  const [year, month, day] = iso.split('-').map(Number);
  if (!year || !month || !day) return null;
  return new Date(year, month - 1, day).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function rowDetail(item: EnrichedCommitment): string {
  const parts: string[] = [];

  if (item.kind === 'one_time') {
    const date = shortDate(item.startDate);
    if (date) parts.push(`One-time · ${date}`);
  } else if (item.nextDueDate) {
    const date = shortDate(item.nextDueDate);
    if (date) parts.push(`Next due ${date}`);
  }

  if (item.months != null) parts.push(`${item.paidInstallments}/${item.months} paid`);
  if (item.paidAmount > 0) parts.push(`${inr(item.paidAmount)} settled`);
  if (item.outstanding != null && item.outstanding > 0) parts.push(`${inr(item.outstanding)} left`);
  if (item.amount === 0) parts.push('Set amount in Finance');
  if (item.notes && item.amount > 0) parts.push(item.notes);

  return parts.join(' · ');
}

export default function MoneySnapshotPanel({ finance, commitments, loading }: MoneySnapshotPanelProps) {
  if (loading && !commitments && !finance) {
    return (
      <div className="panel fade-in" style={{ minHeight: '280px', justifyContent: 'center', alignItems: 'center' }}>
        <div style={{ color: 'var(--text-muted)', fontSize: '13px' }}>Loading money snapshot...</div>
      </div>
    );
  }

  const items = commitments?.items ?? [];
  const summary = commitments?.summary ?? null;
  const active = items.filter((item) => item.active);
  const outflowItems = active.filter(
    (item) => item.amount > 0 && (item.kind === 'emi' || item.kind === 'monthly_expense' || item.kind === 'loan_taken'),
  );
  const oneTimeItems = active.filter((item) => item.kind === 'one_time' && item.amount > 0);
  const oneTimeTotal = oneTimeItems.reduce((sum, item) => sum + item.amount, 0);
  const unsetEmis = active.filter((item) => item.kind === 'emi' && item.amount === 0);

  const monthlyOutflow = summary?.monthlyOutflow ?? outflowItems.reduce((sum, item) => sum + item.amount, 0);
  const monthlyInflow = summary?.monthlyInflow ?? 0;
  const payable = summary?.payableOutstanding ?? 0;
  const receivable = summary?.receivableOutstanding ?? 0;

  const outflowBreakdown =
    outflowItems.length > 0
      ? outflowItems.map((item) => `${item.label} ${inr(item.amount)}`).join(' + ')
      : 'No fixed monthly costs added yet';

  const topCategories = [...(finance?.categories ?? [])]
    .filter((cat) => cat.spent > 0)
    .sort((a, b) => b.spent - a.spent)
    .slice(0, 3);
  const foldPct = finance && finance.totalBudget > 0 ? Math.round((finance.totalSpent / finance.totalBudget) * 100) : 0;
  const foldColor = foldPct > 90 ? 'danger' : foldPct > 75 ? 'amber' : 'lime';

  return (
    <div className="panel fade-in">
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
        <span className="label">Money Snapshot</span>
        <Link
          href="/finance"
          style={{
            color: 'var(--lime)',
            textDecoration: 'none',
            fontFamily: 'var(--font-display)',
            fontSize: '11px',
            fontWeight: 700,
            letterSpacing: '0.04em',
            textTransform: 'uppercase',
          }}
        >
          Manage →
        </Link>
      </div>

      {/* Fixed monthly load */}
      <div
        style={{
          background: 'var(--bg-base)',
          borderRadius: '8px',
          padding: '12px 14px',
          border: '1px solid var(--border-default)',
        }}
      >
        <div
          style={{
            fontFamily: 'var(--font-display)',
            fontSize: '11px',
            fontWeight: 700,
            letterSpacing: '0.04em',
            textTransform: 'uppercase',
            color: 'var(--amber)',
            marginBottom: '4px',
          }}
        >
          Fixed load — every month
        </div>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
          <div style={{ fontSize: '20px', fontWeight: 700, color: 'var(--text-primary)', lineHeight: 1.2 }}>
            {inr(monthlyOutflow)}
            <span style={{ fontSize: '12px', fontWeight: 500, color: 'var(--text-muted)' }}>/mo outflow</span>
          </div>
          {(payable > 0 || receivable > 0) && (
            <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--amber)' }}>
              {payable > 0 ? `${inr(payable)} still owed` : ''}
              {payable > 0 && receivable > 0 ? ' · ' : ''}
              {receivable > 0 ? `${inr(receivable)} receivable` : ''}
            </div>
          )}
        </div>
        <div style={{ marginTop: '6px', fontSize: '12px', color: 'var(--text-muted)', lineHeight: 1.5 }}>
          {outflowBreakdown}
          {monthlyInflow > 0 ? ` · inflow ${inr(monthlyInflow)}/mo` : ''}
        </div>
        {oneTimeTotal > 0 && (
          <div style={{ marginTop: '4px', fontSize: '12px', fontWeight: 600, color: 'var(--text-primary)' }}>
            + {inr(oneTimeTotal)} one-time pending: {oneTimeItems.map((item) => item.label).join(', ')}
          </div>
        )}
        {unsetEmis.length > 0 && (
          <div style={{ marginTop: '4px', fontSize: '12px', color: 'var(--amber)', fontWeight: 600 }}>
            {unsetEmis.map((item) => item.label).join(', ')} — amount not set yet
          </div>
        )}
      </div>

      {/* Active commitments */}
      {commitments ? (
        active.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {active.map((item) => {
              const settledTowardPrincipal =
                item.principal != null && item.principal > 0
                  ? Math.max(0, item.principal - (item.outstanding ?? item.principal))
                  : null;
              return (
                <div key={item.id}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '10px' }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)' }}>{item.label}</span>
                        <span
                          style={{
                            fontSize: '10px',
                            fontWeight: 700,
                            letterSpacing: '0.04em',
                            textTransform: 'uppercase',
                            color: 'var(--text-muted)',
                            background: 'var(--bg-inset)',
                            border: '1px solid var(--border-default)',
                            borderRadius: '999px',
                            padding: '1px 6px',
                          }}
                        >
                          {KIND_LABEL[item.kind]}
                        </span>
                        {item.counterparty && (
                          <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{item.counterparty}</span>
                        )}
                      </div>
                      <div
                        style={{
                          marginTop: '2px',
                          fontSize: '11px',
                          color: item.amount === 0 ? 'var(--amber)' : 'var(--text-muted)',
                          fontWeight: item.amount === 0 ? 600 : 400,
                        }}
                      >
                        {rowDetail(item)}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <span style={{ fontSize: '14px', fontWeight: 700, color: 'var(--text-primary)' }}>{inr(item.amount)}</span>
                      {item.kind !== 'one_time' && (
                        <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>/mo</span>
                      )}
                    </div>
                  </div>
                  {settledTowardPrincipal != null && item.principal != null && (
                    <ProgressBar
                      label={`${item.label} repaid`}
                      value={settledTowardPrincipal}
                      max={item.principal}
                      unit="₹"
                      color={settledTowardPrincipal / item.principal >= 0.4 ? 'lime' : 'amber'}
                    />
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
            No commitments yet. Add your EMIs, loans and living costs in Finance → Commitments.
          </p>
        )
      ) : (
        <p style={{ fontSize: '12px', color: 'var(--amber)', fontWeight: 600 }}>
          Could not load commitments. Open Finance → Commitments to check.
        </p>
      )}

      <div className="divider" />

      {/* Bank / Fold strip */}
      <div>
        <span
          style={{
            fontFamily: 'var(--font-display)',
            fontSize: '11px',
            fontWeight: 700,
            letterSpacing: '0.04em',
            textTransform: 'uppercase',
            color: 'var(--text-muted)',
            marginBottom: '8px',
            display: 'block',
          }}
        >
          On the bank · Fold
        </span>
        {finance ? (
          <>
            <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', fontSize: '12px', color: 'var(--text-muted)', marginBottom: '8px' }}>
              <span>
                Spent <strong style={{ color: 'var(--text-primary)' }}>{inr(finance.totalSpent)}</strong> of {inr(finance.totalBudget)}
              </span>
              {typeof finance.liquidBalance === 'number' && (
                <span>
                  Cash <strong style={{ color: 'var(--text-primary)' }}>{inr(finance.liquidBalance)}</strong>
                </span>
              )}
              <span>
                Saved <strong style={{ color: 'var(--text-primary)' }}>{Math.round(finance.savingsRate * 100)}%</strong>
              </span>
            </div>
            <ProgressBar
              label="Fold spend vs budget"
              value={finance.totalSpent}
              max={Math.max(1, finance.totalBudget)}
              unit="₹"
              color={foldColor as 'lime' | 'amber' | 'danger'}
            />
            {topCategories.length > 0 && (
              <div style={{ marginTop: '6px', fontSize: '11px', color: 'var(--text-muted)' }}>
                Top bills: {topCategories.map((cat) => `${cat.name} ${inr(cat.spent)}`).join(' · ')}
              </div>
            )}
          </>
        ) : (
          <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Bank data unavailable right now.</p>
        )}
      </div>
    </div>
  );
}
