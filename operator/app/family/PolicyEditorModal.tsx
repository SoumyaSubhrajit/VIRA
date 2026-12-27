'use client';

import { useState, type ChangeEvent } from 'react';
import { CheckCircle2, ExternalLink, FileText, Paperclip, Sparkles, Trash2, X } from 'lucide-react';
import {
  FAMILY_CATEGORY_LABELS,
  type ExtractedBondDraft,
  type FamilyDocument,
  type FamilyHolder,
  type FamilyInstrumentCategory,
  type FamilyPolicy,
  type FamilyPolicyInput,
  type PolicyStatus,
  type PremiumFrequency,
} from '@/lib/family/types';
import styles from './family.module.css';

interface PolicyEditorModalProps {
  mode: 'draft' | 'manual' | 'inspect';
  draft?: ExtractedBondDraft | null;
  policy?: FamilyPolicy | null;
  month: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

const HOLDERS: FamilyHolder[] = ['Mom', 'Dad', 'Joint'];
const FREQUENCIES: Array<{ id: PremiumFrequency; label: string }> = [
  { id: 'monthly', label: 'Monthly' },
  { id: 'quarterly', label: 'Quarterly' },
  { id: 'half_yearly', label: 'Half-Yearly' },
  { id: 'yearly', label: 'Yearly' },
  { id: 'one_time', label: 'One-Time / Single' },
  { id: 'none', label: 'None / Matured' },
];
const STATUSES: PolicyStatus[] = ['active', 'matured', 'paid_up', 'closed'];

export default function PolicyEditorModal({
  mode,
  draft,
  policy,
  month,
  onClose,
  onSaved,
}: PolicyEditorModalProps) {
  const initial = mode === 'inspect' && policy
    ? policy
    : mode === 'draft' && draft
      ? draft
      : null;

  const [holder, setHolder] = useState<FamilyHolder>(initial?.holder ?? 'Mom');
  const [category, setCategory] = useState<FamilyInstrumentCategory>(initial?.category ?? 'govt_bond');
  const [title, setTitle] = useState(initial?.title ?? '');
  const [issuer, setIssuer] = useState(initial?.issuer ?? '');
  const [policyNumber, setPolicyNumber] = useState(initial?.policyNumber ?? '');
  const [nominee, setNominee] = useState(initial?.nominee ?? '');
  const [principalAmount, setPrincipalAmount] = useState(String(initial?.principalAmount ?? 0));
  const [currentValue, setCurrentValue] = useState(String(initial?.currentValue ?? 0));
  const [sumAssured, setSumAssured] = useState(String(initial?.sumAssured ?? 0));
  const [maturityAmount, setMaturityAmount] = useState(String(initial?.maturityAmount ?? 0));
  const [premiumAmount, setPremiumAmount] = useState(String(initial?.premiumAmount ?? 0));
  const [premiumFrequency, setPremiumFrequency] = useState<PremiumFrequency>(
    initial?.premiumFrequency ?? 'yearly',
  );
  const [interestRate, setInterestRate] = useState(
    initial?.interestRate !== null && initial?.interestRate !== undefined ? String(initial.interestRate) : '',
  );
  const [startDate, setStartDate] = useState(initial?.startDate ?? '');
  const [nextDueDate, setNextDueDate] = useState(initial?.nextDueDate ?? '');
  const [maturityDate, setMaturityDate] = useState(initial?.maturityDate ?? '');
  const [status, setStatus] = useState<PolicyStatus>(initial?.status ?? 'active');
  const [plainSummary, setPlainSummary] = useState(initial?.plainSummary ?? '');
  const [earlyExitRules, setEarlyExitRules] = useState(initial?.earlyExitRules ?? '');
  const [claimChecklist, setClaimChecklist] = useState(initial?.claimChecklist ?? '');
  const [notes, setNotes] = useState((mode === 'inspect' && policy ? policy.notes : '') || '');
  const [docs, setDocs] = useState<FamilyDocument[]>(
    mode === 'inspect' && policy
      ? policy.documents
      : mode === 'draft' && draft
        ? draft.uploadedDocuments
        : [],
  );

  const [busy, setBusy] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [error, setError] = useState('');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('Enter a name for this bond, policy, or asset.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const payload: FamilyPolicyInput = {
        holder,
        category,
        title: title.trim(),
        issuer: issuer.trim(),
        policyNumber: policyNumber.trim(),
        nominee: nominee.trim(),
        principalAmount: Number(principalAmount) || 0,
        currentValue: Number(currentValue) || 0,
        sumAssured: Number(sumAssured) || 0,
        maturityAmount: Number(maturityAmount) || 0,
        premiumAmount: Number(premiumAmount) || 0,
        premiumFrequency,
        interestRate: interestRate.trim() ? Number(interestRate) : null,
        startDate,
        nextDueDate,
        maturityDate,
        status,
        plainSummary: plainSummary.trim(),
        earlyExitRules: earlyExitRules.trim(),
        claimChecklist: claimChecklist.trim(),
        rawExtractedText: mode === 'draft' && draft ? draft.rawExtractedText : policy?.rawExtractedText ?? '',
        notes: notes.trim(),
        attachDocumentIds: docs.map((d) => d.id),
      };

      const res = await fetch('/api/family', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          mode === 'inspect' && policy
            ? { action: 'update_policy', id: policy.id, patch: payload }
            : { action: 'create_policy', policy: payload },
        ),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Could not save record.');
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleMarkPaid = async () => {
    if (!policy || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/family', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'mark_paid', id: policy.id, month }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Failed to mark paid.');
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!policy || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/family', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete_policy', id: policy.id }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Failed to delete.');
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleAttachMore = async (e: ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files;
    if (!selected || selected.length === 0 || !policy) return;
    setAttaching(true);
    setError('');
    try {
      const form = new FormData();
      for (const file of Array.from(selected)) {
        form.append('files', file);
      }
      form.append('attachToPolicyId', policy.id);
      const res = await fetch('/api/family/ingest', { method: 'POST', body: form });
      const json = (await res.json()) as { ok?: boolean; attachedDocuments?: FamilyDocument[]; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Upload failed.');
      setDocs((prev) => [...(json.attachedDocuments ?? []), ...prev]);
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not attach document.');
    } finally {
      setAttaching(false);
      e.target.value = '';
    }
  };

  return (
    <div className={styles.modalBackdrop} onClick={onClose}>
      <div className={styles.modalCard} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Sparkles size={16} style={{ color: 'var(--lime)' }} />
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '17px', fontWeight: 800 }}>
              {mode === 'draft'
                ? 'Review AI-Extracted Bond / Policy'
                : mode === 'manual'
                  ? 'Add Bond, Policy, or Pension Record'
                  : title || 'Policy Inspector'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
          >
            <X size={18} />
          </button>
        </div>

        {mode === 'draft' && draft?.confidenceNote && (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: '10px',
              border: '1px solid var(--amber)',
              background: 'var(--amber-dim)',
              fontSize: '12px',
              color: 'var(--text-primary)',
            }}
          >
            <strong>AI Check Note:</strong> {draft.confidenceNote}
          </div>
        )}

        {error && (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: '10px',
              border: '1px solid var(--danger)',
              background: 'var(--danger-dim)',
              fontSize: '12px',
              color: 'var(--danger)',
            }}
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div className={styles.formGrid}>
            <div className={styles.field}>
              <label>Holder</label>
              <select
                className={styles.select}
                value={holder}
                onChange={(e) => setHolder(e.target.value as FamilyHolder)}
              >
                {HOLDERS.map((h) => (
                  <option key={h} value={h}>{h}</option>
                ))}
              </select>
            </div>
            <div className={styles.field}>
              <label>Instrument Type</label>
              <select
                className={styles.select}
                value={category}
                onChange={(e) => setCategory(e.target.value as FamilyInstrumentCategory)}
              >
                {Object.entries(FAMILY_CATEGORY_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>{label}</option>
                ))}
              </select>
            </div>

            <div className={styles.field}>
              <label>Policy / Bond Name *</label>
              <input
                className={styles.input}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. LIC Jeevan Anand / RBI Floating Bond"
                required
              />
            </div>
            <div className={styles.field}>
              <label>Issuer / Institution</label>
              <input
                className={styles.input}
                value={issuer}
                onChange={(e) => setIssuer(e.target.value)}
                placeholder="e.g. LIC of India, Star Health, Post Office, SBI"
              />
            </div>

            <div className={styles.field}>
              <label>Policy / Certificate / PPO Number</label>
              <input
                className={styles.input}
                value={policyNumber}
                onChange={(e) => setPolicyNumber(e.target.value)}
                placeholder="Exact policy or bond number"
              />
            </div>
            <div className={styles.field}>
              <label>Nominee</label>
              <input
                className={styles.input}
                value={nominee}
                onChange={(e) => setNominee(e.target.value)}
                placeholder="Who receives payout / claim?"
              />
            </div>

            <div className={styles.field}>
              <label>Invested / Principal (₹)</label>
              <input
                type="number"
                className={styles.input}
                value={principalAmount}
                onChange={(e) => setPrincipalAmount(e.target.value)}
              />
            </div>
            <div className={styles.field}>
              <label>Current Value (₹)</label>
              <input
                type="number"
                className={styles.input}
                value={currentValue}
                onChange={(e) => setCurrentValue(e.target.value)}
              />
            </div>

            <div className={styles.field}>
              <label>Coverage / Sum Assured (₹)</label>
              <input
                type="number"
                className={styles.input}
                value={sumAssured}
                onChange={(e) => setSumAssured(e.target.value)}
              />
            </div>
            <div className={styles.field}>
              <label>Expected Maturity Payout (₹)</label>
              <input
                type="number"
                className={styles.input}
                value={maturityAmount}
                onChange={(e) => setMaturityAmount(e.target.value)}
              />
            </div>

            <div className={styles.field}>
              <label>Premium / Installment (₹)</label>
              <input
                type="number"
                className={styles.input}
                value={premiumAmount}
                onChange={(e) => setPremiumAmount(e.target.value)}
              />
            </div>
            <div className={styles.field}>
              <label>Frequency &amp; Interest Rate (%)</label>
              <div style={{ display: 'flex', gap: '6px' }}>
                <select
                  className={styles.select}
                  style={{ flex: 1 }}
                  value={premiumFrequency}
                  onChange={(e) => setPremiumFrequency(e.target.value as PremiumFrequency)}
                >
                  {FREQUENCIES.map((f) => (
                    <option key={f.id} value={f.id}>{f.label}</option>
                  ))}
                </select>
                <input
                  type="number"
                  step="0.01"
                  className={styles.input}
                  style={{ width: '80px' }}
                  placeholder="Rate %"
                  value={interestRate}
                  onChange={(e) => setInterestRate(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.field}>
              <label>Start Date</label>
              <input
                type="date"
                className={styles.input}
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>
            <div className={styles.field}>
              <label>Next Premium / Renewal Due Date</label>
              <input
                type="date"
                className={styles.input}
                value={nextDueDate}
                onChange={(e) => setNextDueDate(e.target.value)}
              />
            </div>

            <div className={styles.field}>
              <label>Maturity / End Date</label>
              <input
                type="date"
                className={styles.input}
                value={maturityDate}
                onChange={(e) => setMaturityDate(e.target.value)}
              />
            </div>
            <div className={styles.field}>
              <label>Status</label>
              <select
                className={styles.select}
                value={status}
                onChange={(e) => setStatus(e.target.value as PolicyStatus)}
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>{s.replace('_', ' ').toUpperCase()}</option>
                ))}
              </select>
            </div>
          </div>

          <div className={styles.field}>
            <label>Plain-English Breakdown (What Is This &amp; How It Works)</label>
            <textarea
              rows={3}
              className={styles.textarea}
              value={plainSummary}
              onChange={(e) => setPlainSummary(e.target.value)}
              placeholder="Simple explanation of what this bond/insurance does, coverage, and payout."
            />
          </div>

          <div className={styles.formGrid}>
            <div className={styles.field}>
              <label>Early Exit / Lock-in Rules</label>
              <textarea
                rows={2}
                className={styles.textarea}
                value={earlyExitRules}
                onChange={(e) => setEarlyExitRules(e.target.value)}
              />
            </div>
            <div className={styles.field}>
              <label>Claim / Tax / Maturity Checklist</label>
              <textarea
                rows={2}
                className={styles.textarea}
                value={claimChecklist}
                onChange={(e) => setClaimChecklist(e.target.value)}
              />
            </div>
          </div>

          <div className={styles.field}>
            <label>Your Personal Notes</label>
            <input
              className={styles.input}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Where the physical paper is kept, agent phone number, bank mandate, etc."
            />
          </div>

          {/* Attached Original Documents */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', paddingTop: '8px', borderTop: '1px solid var(--border-default)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-muted)' }}>
                Original Bond Photos &amp; PDFs ({docs.length})
              </span>
              {mode === 'inspect' && policy && (
                <label className="btn" style={{ padding: '4px 10px', fontSize: '11px' }}>
                  <Paperclip size={12} />
                  <span>{attaching ? 'Uploading...' : 'Attach More Files'}</span>
                  <input
                    type="file"
                    multiple
                    accept=".pdf,image/jpeg,image/png,image/webp"
                    onChange={handleAttachMore}
                    style={{ display: 'none' }}
                    disabled={attaching}
                  />
                </label>
              )}
            </div>

            {docs.length === 0 ? (
              <p style={{ fontSize: '12px', color: 'var(--text-dim)' }}>No files attached yet.</p>
            ) : (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
                {docs.map((doc) => {
                  const isImage = doc.mimeType.startsWith('image/');
                  const href = `/api/family/doc/${encodeURIComponent(doc.id)}`;
                  return (
                    <a
                      key={doc.id}
                      href={href}
                      target="_blank"
                      rel="noreferrer"
                      style={{
                        textDecoration: 'none',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '4px',
                        padding: '6px',
                        borderRadius: '8px',
                        border: '1px solid var(--border-default)',
                        background: 'var(--bg-inset)',
                        width: isImage ? '132px' : 'auto',
                        color: 'var(--text-primary)',
                      }}
                    >
                      {isImage && (
                        <img
                          src={href}
                          alt={doc.originalName}
                          style={{
                            width: '100%',
                            height: '86px',
                            objectFit: 'cover',
                            borderRadius: '6px',
                            background: '#fff',
                          }}
                        />
                      )}
                      <span style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '11px' }}>
                        <FileText size={12} style={{ flexShrink: 0 }} />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {doc.originalName}
                        </span>
                        <ExternalLink size={11} style={{ flexShrink: 0 }} />
                      </span>
                    </a>
                  );
                })}
              </div>
            )}
          </div>

          {/* Actions */}
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px', paddingTop: '10px', borderTop: '1px solid var(--border-default)' }}>
            <div style={{ display: 'flex', gap: '8px' }}>
              {mode === 'inspect' && policy && (
                <>
                  <button
                    type="button"
                    className="btn"
                    onClick={handleMarkPaid}
                    disabled={busy}
                    style={{ borderColor: 'var(--lime)', color: 'var(--lime)' }}
                  >
                    <CheckCircle2 size={14} />
                    <span>Mark Premium Paid</span>
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={handleDelete}
                    disabled={busy}
                    style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}
                  >
                    <Trash2 size={14} />
                    <span>Delete</span>
                  </button>
                </>
              )}
            </div>

            <div style={{ display: 'flex', gap: '8px' }}>
              <button type="button" className="btn" onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button
                type="submit"
                className="btn active"
                disabled={busy}
              >
                {busy ? 'Saving...' : mode === 'inspect' ? 'Save Changes' : 'Save to Family Vault'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
