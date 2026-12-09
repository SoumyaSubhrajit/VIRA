'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import {
  COMMITMENT_KINDS,
  KIND_LABEL,
  type CommitmentKind,
  type CommitmentsSummary,
  type EnrichedCommitment,
} from '@/lib/finance/commitmentKinds';

interface Props {
  formatInr: (amount: number) => string;
}

interface FormState {
  kind: CommitmentKind;
  label: string;
  counterparty: string;
  amount: string;
  principal: string;
  paidAmount: string;
  dueDay: string;
  startDate: string;
  months: string;
  notes: string;
  active: boolean;
}

const GROUP_ORDER: CommitmentKind[] = ['emi', 'monthly_expense', 'loan_taken', 'loan_given', 'one_time'];

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function blankForm(kind: CommitmentKind = 'emi'): FormState {
  return {
    kind,
    label: '',
    counterparty: '',
    amount: '',
    principal: '',
    paidAmount: '',
    dueDay: '5',
    startDate: todayIso(),
    months: '',
    notes: '',
    active: true,
  };
}

function formFromItem(item: EnrichedCommitment): FormState {
  return {
    kind: item.kind,
    label: item.label,
    counterparty: item.counterparty,
    amount: String(item.amount),
    principal: item.principal == null ? '' : String(item.principal),
    paidAmount: item.paidAmount ? String(item.paidAmount) : '',
    dueDay: item.dueDay == null ? '' : String(item.dueDay),
    startDate: item.startDate,
    months: item.months == null ? '' : String(item.months),
    notes: item.notes,
    active: item.active,
  };
}

export default function FinanceCommitments({ formatInr }: Props) {
  const [items, setItems] = useState<EnrichedCommitment[]>([]);
  const [summary, setSummary] = useState<CommitmentsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(blankForm);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/finance/commitments', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load commitments');
      setItems(json.items ?? []);
      setSummary(json.summary ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load commitments');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function openCreate() {
    setEditingId(null);
    setForm(blankForm());
    setFormOpen(true);
    setError('');
    setNotice('');
  }

  function openEdit(item: EnrichedCommitment) {
    setEditingId(item.id);
    setForm(formFromItem(item));
    setFormOpen(true);
    setError('');
    setNotice('');
  }

  function closeForm() {
    setFormOpen(false);
    setEditingId(null);
    setForm(blankForm());
  }

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const payload = {
        action: editingId ? 'update' : 'create',
        id: editingId ?? undefined,
        kind: form.kind,
        label: form.label,
        counterparty: form.counterparty,
        amount: Number(form.amount || 0),
        principal: form.principal === '' ? null : Number(form.principal),
        paidAmount: Number(form.paidAmount || 0),
        dueDay: form.dueDay === '' ? null : Number(form.dueDay),
        startDate: form.startDate,
        months: form.months === '' ? null : Number(form.months),
        notes: form.notes,
        active: form.active,
      };
      const res = await fetch('/api/finance/commitments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not save commitment');
      setNotice(editingId ? 'Commitment updated' : 'Commitment added');
      closeForm();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save commitment');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(item: EnrichedCommitment) {
    if (!window.confirm(`Delete "${item.label}"?`)) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/finance/commitments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', id: item.id }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not delete commitment');
      setNotice('Commitment deleted');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete commitment');
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(item: EnrichedCommitment) {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/finance/commitments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update',
          id: item.id,
          kind: item.kind,
          label: item.label,
          counterparty: item.counterparty,
          amount: item.amount,
          principal: item.principal,
          paidAmount: item.paidAmount,
          dueDay: item.dueDay,
          startDate: item.startDate,
          months: item.months,
          notes: item.notes,
          active: !item.active,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not update commitment');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update commitment');
    } finally {
      setBusy(false);
    }
  }

  const grouped = useMemo(() => {
    const map = new Map<CommitmentKind, EnrichedCommitment[]>();
    for (const kind of GROUP_ORDER) map.set(kind, []);
    for (const item of items) {
      if (!map.has(item.kind)) map.set(item.kind, []);
      map.get(item.kind)!.push(item);
    }
    return GROUP_ORDER.map((kind) => ({ kind, rows: map.get(kind) ?? [] })).filter((group) => group.rows.length > 0);
  }, [items]);

  const isLoan = form.kind === 'loan_given' || form.kind === 'loan_taken';
  const recurring = form.kind !== 'one_time';

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Monthly outflow</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-red-600">
              {summary ? formatInr(summary.monthlyOutflow) : '—'}
            </p>
            <p className="text-[11px] text-muted-foreground">EMIs + living + loans</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Monthly inflow</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-emerald-600">
              {summary ? formatInr(summary.monthlyInflow) : '—'}
            </p>
            <p className="text-[11px] text-muted-foreground">Repayments coming in</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Net / month</p>
            <p className={`mt-1 text-xl font-bold tabular-nums ${(summary?.netMonthly ?? 0) >= 0 ? 'text-emerald-600' : 'text-amber-600'}`}>
              {summary ? formatInr(summary.netMonthly) : '—'}
            </p>
            <p className="text-[11px] text-muted-foreground">Inflow minus outflow</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Outstanding</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-amber-600">
              {summary ? formatInr(summary.payableOutstanding) : '—'}
            </p>
            <p className="text-[11px] text-muted-foreground">
              {summary && summary.receivableOutstanding > 0
                ? `${formatInr(summary.receivableOutstanding)} receivable`
                : 'What you still owe'}
            </p>
          </CardContent>
        </Card>
      </div>

      {error && <p className="text-xs font-medium text-red-600">{error}</p>}
      {notice && <p className="text-xs font-medium text-emerald-600">{notice}</p>}

      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle>Commitments</CardTitle>
            <CardDescription>Fixed money movement that never shows up neatly in bank data</CardDescription>
          </div>
          <Button onClick={formOpen ? closeForm : openCreate} variant={formOpen ? 'ghost' : 'default'}>
            {formOpen ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            {formOpen ? 'Close' : 'Add'}
          </Button>
        </CardHeader>

        {formOpen && (
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-3 rounded-lg border border-border bg-muted/30 p-4">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <label className="col-span-2 flex flex-col gap-1 text-[11px] font-medium text-muted-foreground sm:col-span-1">
                  Type
                  <select
                    value={form.kind}
                    onChange={(e) => set('kind', e.target.value as CommitmentKind)}
                    className="h-9 rounded-lg border border-border bg-card px-2 text-xs text-foreground focus:outline-none"
                  >
                    {COMMITMENT_KINDS.map((kind) => (
                      <option key={kind.id} value={kind.id}>
                        {kind.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="col-span-2 flex flex-col gap-1 text-[11px] font-medium text-muted-foreground sm:col-span-2">
                  Name
                  <input
                    value={form.label}
                    onChange={(e) => set('label', e.target.value)}
                    placeholder="PC EMI, loan to friend, room + food..."
                    className="h-9 rounded-lg border border-border bg-card px-2 text-xs text-foreground focus:outline-none"
                    required
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground">
                  {recurring ? 'Amount / month' : 'Amount'}
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.amount}
                    onChange={(e) => set('amount', e.target.value)}
                    placeholder="5000"
                    className="h-9 rounded-lg border border-border bg-card px-2 text-xs text-foreground focus:outline-none"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <label className="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground">
                  {isLoan ? 'Principal / total' : 'Total (optional)'}
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.principal}
                    onChange={(e) => set('principal', e.target.value)}
                    placeholder={isLoan ? '80000' : ''}
                    className="h-9 rounded-lg border border-border bg-card px-2 text-xs text-foreground focus:outline-none"
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground">
                  Already paid / received
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.paidAmount}
                    onChange={(e) => set('paidAmount', e.target.value)}
                    placeholder="10000"
                    className="h-9 rounded-lg border border-border bg-card px-2 text-xs text-foreground focus:outline-none"
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground">
                  Start date
                  <input
                    type="date"
                    value={form.startDate}
                    onChange={(e) => set('startDate', e.target.value)}
                    className="h-9 rounded-lg border border-border bg-card px-2 text-xs text-foreground focus:outline-none"
                    required
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground">
                  Tenure (months)
                  <input
                    type="number"
                    min="1"
                    max="600"
                    value={form.months}
                    onChange={(e) => set('months', e.target.value)}
                    placeholder="16"
                    className="h-9 rounded-lg border border-border bg-card px-2 text-xs text-foreground focus:outline-none"
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground">
                  Due day
                  <input
                    type="number"
                    min="1"
                    max="31"
                    value={form.dueDay}
                    onChange={(e) => set('dueDay', e.target.value)}
                    placeholder="5"
                    className="h-9 rounded-lg border border-border bg-card px-2 text-xs text-foreground focus:outline-none"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <label className="col-span-2 flex flex-col gap-1 text-[11px] font-medium text-muted-foreground">
                  Counterparty
                  <input
                    value={form.counterparty}
                    onChange={(e) => set('counterparty', e.target.value)}
                    placeholder="Bank, friend, landlord..."
                    className="h-9 rounded-lg border border-border bg-card px-2 text-xs text-foreground focus:outline-none"
                  />
                </label>
                <label className="col-span-2 flex flex-col gap-1 text-[11px] font-medium text-muted-foreground">
                  Notes
                  <input
                    value={form.notes}
                    onChange={(e) => set('notes', e.target.value)}
                    placeholder="Anything worth remembering"
                    className="h-9 rounded-lg border border-border bg-card px-2 text-xs text-foreground focus:outline-none"
                  />
                </label>
              </div>

              <div className="flex items-center justify-between pt-1">
                <label className="flex items-center gap-2 text-[11px] font-medium text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={form.active}
                    onChange={(e) => set('active', e.target.checked)}
                    className="h-3.5 w-3.5 accent-emerald-600"
                  />
                  Active
                </label>
                <div className="flex items-center gap-2">
                  {editingId && (
                    <Button type="button" variant="ghost" onClick={closeForm} disabled={busy}>
                      Cancel
                    </Button>
                  )}
                  <Button type="submit" variant="default" disabled={busy}>
                    {busy ? 'Saving...' : editingId ? 'Save changes' : 'Add commitment'}
                  </Button>
                </div>
              </div>
            </form>
          </CardContent>
        )}
      </Card>

      {loading && <p className="text-xs text-muted-foreground">Loading commitments...</p>}

      {!loading && grouped.length === 0 && (
        <Card>
          <CardContent className="py-8 text-center text-xs text-muted-foreground">
            No commitments yet. Add your EMIs, loans and monthly living costs to see the full picture.
          </CardContent>
        </Card>
      )}

      {grouped.map((group) => (
        <Card key={group.kind}>
          <CardHeader className="pb-2">
            <CardTitle>{KIND_LABEL[group.kind]}</CardTitle>
            <CardDescription>
              {COMMITMENT_KINDS.find((kind) => kind.id === group.kind)?.hint}
            </CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-border">
            {group.rows.map((item) => (
              <div key={item.id} className={`py-3 ${item.active ? '' : 'opacity-55'}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="truncate text-sm font-medium text-foreground">{item.label}</p>
                      {item.counterparty && <Badge variant="muted">{item.counterparty}</Badge>}
                      {!item.active && <Badge variant="warning">Paused</Badge>}
                      {item.amount === 0 && <Badge variant="warning">Set amount</Badge>}
                      {item.progress != null && item.remainingMonths === 0 && <Badge variant="success">Done</Badge>}
                    </div>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {item.kind === 'one_time'
                        ? `One-time on ${item.startDate}`
                        : item.nextDueDate
                          ? `Next due ${item.nextDueDate}${item.dueDay ? ` · day ${item.dueDay}` : ''}`
                          : `Started ${item.startDate}`}
                      {item.months != null ? ` · ${item.paidInstallments}/${item.months} paid` : ''}
                      {item.paidAmount > 0 ? ` · ${formatInr(item.paidAmount)} settled` : ''}
                      {item.outstanding != null ? ` · ${formatInr(item.outstanding)} left` : ''}
                      {item.notes ? ` · ${item.notes}` : ''}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-sm font-semibold tabular-nums">
                      {formatInr(item.amount)}
                      {item.kind !== 'one_time' && <span className="text-[11px] font-normal text-muted-foreground">/mo</span>}
                    </p>
                    <div className="mt-1 flex items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => openEdit(item)}
                        className="rounded px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleActive(item)}
                        disabled={busy}
                        className="rounded px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
                      >
                        {item.active ? 'Pause' : 'Resume'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(item)}
                        disabled={busy}
                        className="inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium text-red-600 hover:bg-red-500/10 disabled:opacity-50"
                        title="Delete"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
                {item.progress != null && (
                  <div className="mt-2">
                    <Progress value={Math.round((item.progress ?? 0) * 100)} className="h-1.5" />
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
