'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  ArrowLeft,
  Bell,
  Camera,
  CheckCircle2,
  Copy,
  FileText,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Wallet,
} from 'lucide-react';
import {
  FAMILY_CATEGORY_LABELS,
  type ExtractedBondDraft,
  type FamilyHolder,
  type FamilyInstrumentCategory,
  type FamilyPolicy,
  type FamilyVaultSnapshot,
  type MonthlyEntryType,
} from '@/lib/family/types';
import PolicyEditorModal from './PolicyEditorModal';
import styles from './family.module.css';

const INR = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

function fmtInr(value: number): string {
  return INR.format(Math.round(value || 0));
}

/**
 * Shrinks oversized mobile camera photos cleanly to <= 1600px JPEG so
 * multi-file mobile uploads stay well under Vercel 4.5 MB & Turso DB limits.
 */
async function compressImageForUpload(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.size <= 550 * 1024) {
    return file;
  }
  try {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image decode failed'));
        el.src = url;
      });
      const maxDim = 1600;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return file;
      ctx.drawImage(img, 0, 0, w, h);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.84),
      );
      if (!blob) return file;
      const baseName = file.name.replace(/\.[^.]+$/, '') || 'scan';
      return new File([blob], `${baseName}.jpg`, { type: 'image/jpeg' });
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return file;
  }
}

async function parseJsonResponse<T>(res: Response): Promise<T> {
  const raw = await res.text();
  try {
    return JSON.parse(raw) as T;
  } catch {
    if (res.status === 413) {
      throw new Error('Upload exceeded the 4.5 MB request size limit. Upload fewer files per batch or smaller PDFs.');
    }
    throw new Error(raw.trim().slice(0, 160) || `Server returned HTTP ${res.status}`);
  }
}

const HOLDER_FILTERS: Array<'All' | FamilyHolder> = ['All', 'Mom', 'Dad', 'Joint'];

const QUICK_AI_PROMPTS = [
  "Explain all of Mom's bonds and policies in simple words",
  'Are both Mom and Dad covered for health insurance?',
  'Which bonds or policies mature next, and for how much?',
  'Check if any policy is missing a nominee or due date',
];

export default function FamilyVaultPage() {
  const [snapshot, setSnapshot] = useState<FamilyVaultSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [month, setMonth] = useState('');
  const [holderFilter, setHolderFilter] = useState<'All' | FamilyHolder>('All');
  const [categoryFilter, setCategoryFilter] = useState<'all' | FamilyInstrumentCategory>('all');
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');

  // Upload & AI Extraction state
  const [uploadHolderHint, setUploadHolderHint] = useState<FamilyHolder>('Mom');
  const [uploadNote, setUploadNote] = useState('');
  const [separateMode, setSeparateMode] = useState<'auto_split' | 'single'>('auto_split');
  const [autoSaveToVault, setAutoSaveToVault] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState('');
  const [pendingDrafts, setPendingDrafts] = useState<ExtractedBondDraft[]>([]);
  const [pendingCategoryFilter, setPendingCategoryFilter] = useState<'all' | FamilyInstrumentCategory>('all');
  const [savingBatch, setSavingBatch] = useState(false);
  const stopBatchRef = useRef(false);

  // Modal state
  const [modalMode, setModalMode] = useState<'draft' | 'manual' | 'inspect' | null>(null);
  const [draft, setDraft] = useState<ExtractedBondDraft | null>(null);
  const [selectedPolicy, setSelectedPolicy] = useState<FamilyPolicy | null>(null);

  // Monthly Ledger Quick Add
  const [entryHolder, setEntryHolder] = useState<FamilyHolder>('Mom');
  const [entryType, setEntryType] = useState<MonthlyEntryType>('pension');
  const [entryTitle, setEntryTitle] = useState('');
  const [entryCategory, setEntryCategory] = useState('Pension');
  const [entryAmount, setEntryAmount] = useState('');
  const [entryBusy, setEntryBusy] = useState(false);

  // Ask Family AI state
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [aiAnswer, setAiAnswer] = useState('');

  const loadSnapshot = useCallback(async (targetMonth?: string) => {
    try {
      const qs = targetMonth ? `?month=${encodeURIComponent(targetMonth)}` : '';
      const res = await fetch(`/api/family${qs}`, { cache: 'no-store' });
      const json = (await res.json()) as FamilyVaultSnapshot & { error?: string };
      if (!res.ok) throw new Error(json.error || 'Failed to load Family Vault.');
      setSnapshot(json);
      if (!targetMonth) setMonth(json.month);
      setErrorMsg('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load Family Vault.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  const handleMonthChange = (nextMonth: string) => {
    setMonth(nextMonth);
    void loadSnapshot(nextMonth);
  };

  const runPagedRangeLoop = async (input: {
    phase: 'process_staged_range' | 'split_existing_doc';
    stageId?: string;
    docId?: string;
    filename: string;
    holder?: FamilyHolder;
    totalHint?: number;
  }): Promise<number> => {
    let startPage = 1;
    let totalExtracted = 0;
    const batchSize = 3;

    while (!stopBatchRef.current) {
      const totalSuffix = input.totalHint ? ` of ${input.totalHint}` : '';
      setUploadProgress(
        `${autoSaveToVault ? 'Auto-filing' : 'Extracting'} pages ${startPage}–${startPage + batchSize - 1}${totalSuffix} (${input.filename})...`,
      );
      const res = await fetch('/api/family/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phase: input.phase,
          stageId: input.stageId,
          docId: input.docId,
          filename: input.filename,
          startPage,
          batchSize,
          hintHolder: input.holder ?? uploadHolderHint,
          userNote: uploadNote.trim() || undefined,
          autoSave: autoSaveToVault,
        }),
      });
      const json = await parseJsonResponse<{
        ok?: boolean;
        drafts?: ExtractedBondDraft[];
        savedCount?: number;
        totalPages?: number;
        endPage?: number;
        hasMore?: boolean;
        error?: string;
      }>(res);
      if (!res.ok || !json.ok || !json.drafts) {
        throw new Error(json.error || `Batch split failed at page ${startPage}.`);
      }
      if (autoSaveToVault && (json.savedCount ?? 0) > 0) {
        totalExtracted += json.savedCount ?? 0;
        await loadSnapshot(month || snapshot?.month);
      } else if (json.drafts.length > 0) {
        setPendingDrafts((prev) => [...prev, ...json.drafts!]);
        totalExtracted += json.drafts.length;
      }
      if (!json.hasMore || stopBatchRef.current) {
        if (stopBatchRef.current && input.phase === 'process_staged_range' && input.stageId) {
          await fetch('/api/family/ingest', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phase: 'process_staged_range', stageId: input.stageId, cleanup: true }),
          }).catch(() => undefined);
        }
        break;
      }
      startPage = (json.endPage ?? startPage + batchSize - 1) + 1;
      if (json.totalPages) input.totalHint = json.totalPages;
    }

    return totalExtracted;
  };

  const handleSplitExistingPolicyPdf = async (policy: FamilyPolicy) => {
    const pdfDoc = policy.documents.find((d) => d.mimeType === 'application/pdf');
    if (!pdfDoc || uploading) return;
    stopBatchRef.current = false;
    setUploading(true);
    setUploadProgress(`Preparing pages from ${pdfDoc.originalName}...`);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const count = await runPagedRangeLoop({
        phase: 'split_existing_doc',
        docId: pdfDoc.id,
        filename: pdfDoc.originalName,
        holder: policy.holder,
      });
      setNoticeMsg(
        stopBatchRef.current
          ? `Stopped early — extracted ${count} page pics into the review grid below.`
          : `Extracted & categorized all ${count} pages from ${pdfDoc.originalName}. Review categories below or click Save All.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not split saved PDF.');
    } finally {
      setUploading(false);
      setUploadProgress('');
    }
  };

  const handleUploadFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files;
    if (!selected || selected.length === 0) return;
    stopBatchRef.current = false;
    setUploading(true);
    setUploadProgress('');
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const compressed = await Promise.all(Array.from(selected).map((f) => compressImageForUpload(f)));
      if (compressed.length > 10) {
        throw new Error('Upload up to 10 files per batch.');
      }

      const sendIngestRequest = async (filesToSend: File[], mode: 'auto_split' | 'single') => {
        const form = new FormData();
        for (const file of filesToSend) {
          form.append('files', file);
        }
        form.append('hintHolder', uploadHolderHint);
        form.append('separateMode', mode);
        if (uploadNote.trim()) form.append('userNote', uploadNote.trim());

        const res = await fetch('/api/family/ingest', { method: 'POST', body: form });
        const json = await parseJsonResponse<{
          ok?: boolean;
          draft?: ExtractedBondDraft;
          drafts?: ExtractedBondDraft[];
          warning?: string;
          error?: string;
        }>(res);
        if (!res.ok || !json.ok || (!json.draft && !json.drafts?.length)) {
          throw new Error(json.error || `Could not extract document (HTTP ${res.status}).`);
        }
        return {
          drafts: json.drafts && json.drafts.length > 0 ? json.drafts : [json.draft!],
          warning: json.warning,
        };
      };

      const stagePdfAndProcessAllPages = async (file: File): Promise<number> => {
        setUploadProgress(`Uploading ${file.name} to page splitter...`);
        const stageForm = new FormData();
        stageForm.append('phase', 'stage_pdf');
        stageForm.append('files', file);
        const stageRes = await fetch('/api/family/ingest', { method: 'POST', body: stageForm });
        const stageJson = await parseJsonResponse<{
          ok?: boolean;
          stageId?: string;
          filename?: string;
          totalPages?: number;
          error?: string;
        }>(stageRes);
        if (!stageRes.ok || !stageJson.ok || !stageJson.stageId) {
          throw new Error(stageJson.error || `Could not stage ${file.name}.`);
        }
        return runPagedRangeLoop({
          phase: 'process_staged_range',
          stageId: stageJson.stageId,
          filename: stageJson.filename || file.name,
          totalHint: stageJson.totalPages,
        });
      };

      const isPdf = (f: File) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf');

      // In auto_split mode, process each uploaded file individually; multi-page PDFs
      // automatically run through staged 4-page batches so all pages (e.g. 65 pages) complete.
      if (separateMode === 'auto_split' && (compressed.length > 1 || isPdf(compressed[0]))) {
        let addedCount = 0;
        const singleDraftBuffer: ExtractedBondDraft[] = [];
        const failures: string[] = [];
        const warnings: string[] = [];

        for (let i = 0; i < compressed.length; i += 1) {
          if (stopBatchRef.current) break;
          const file = compressed[i];
          try {
            if (isPdf(file)) {
              const count = await stagePdfAndProcessAllPages(file);
              addedCount += count;
            } else {
              setUploadProgress(`Reading ${i + 1}/${compressed.length}: ${file.name}`);
              const result = await sendIngestRequest([file], 'auto_split');
              if (compressed.length === 1 && result.drafts.length === 1) {
                singleDraftBuffer.push(result.drafts[0]);
              } else {
                setPendingDrafts((prev) => [...prev, ...result.drafts]);
                addedCount += result.drafts.length;
              }
              if (result.warning) warnings.push(result.warning);
            }
          } catch (fileErr) {
            failures.push(`${file.name}: ${fileErr instanceof Error ? fileErr.message : 'failed'}`);
          }
        }

        if (singleDraftBuffer.length === 1 && addedCount === 0 && failures.length === 0) {
          setDraft(singleDraftBuffer[0]);
          setSelectedPolicy(null);
          setModalMode('draft');
        } else if (addedCount > 0) {
          setNoticeMsg(
            [
              stopBatchRef.current
                ? `Stopped early — extracted ${addedCount} page pics into the review grid below.`
                : `AI separated ${addedCount} page documents and saved all pics to Cloud DB. Navigate by category or click Save All below.`,
              ...warnings,
            ].join(' '),
          );
        }
        if (failures.length > 0) {
          setErrorMsg(failures.join(' | '));
        }
        if (addedCount > 0 || singleDraftBuffer.length > 0) setUploadNote('');
        return;
      }

      const totalBytes = compressed.reduce((sum, f) => sum + f.size, 0);
      if (totalBytes > 4.2 * 1024 * 1024 && compressed.length > 1 && separateMode === 'single') {
        throw new Error('Combined files exceed 4.2 MB in "Combine 1 Doc" mode. Switch to "Separate Each Doc" or upload smaller PDFs.');
      }
      setUploadProgress(`Reading ${compressed[0]?.name ?? 'document'}...`);
      const singleResult = await sendIngestRequest(compressed, separateMode);
      const list = singleResult.drafts;
      if (list.length > 1) {
        setPendingDrafts((prev) => [...prev, ...list]);
        setNoticeMsg(
          [
            `AI read & separated ${list.length} distinct documents and saved files to cloud DB. Review or Save All below.`,
            singleResult.warning,
          ]
            .filter(Boolean)
            .join(' '),
        );
      } else {
        setDraft(list[0]);
        setSelectedPolicy(null);
        setModalMode('draft');
        if (singleResult.warning) setNoticeMsg(singleResult.warning);
      }
      setUploadNote('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
      setUploadProgress('');
      e.target.value = '';
    }
  };

  const handleSavePendingDraft = async (item: ExtractedBondDraft) => {
    const res = await fetch('/api/family', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create_policy',
        policy: {
          holder: item.holder,
          category: item.category,
          title: item.title,
          issuer: item.issuer,
          policyNumber: item.policyNumber,
          nominee: item.nominee,
          principalAmount: item.principalAmount,
          currentValue: item.currentValue,
          sumAssured: item.sumAssured,
          maturityAmount: item.maturityAmount,
          premiumAmount: item.premiumAmount,
          premiumFrequency: item.premiumFrequency,
          interestRate: item.interestRate,
          startDate: item.startDate,
          nextDueDate: item.nextDueDate,
          maturityDate: item.maturityDate,
          status: item.status,
          plainSummary: item.plainSummary,
          earlyExitRules: item.earlyExitRules,
          claimChecklist: item.claimChecklist,
          rawExtractedText: item.rawExtractedText,
          attachDocumentIds: item.uploadedDocuments.map((d) => d.id),
        },
      }),
    });
    const json = (await res.json()) as { ok?: boolean; error?: string };
    if (!res.ok || !json.ok) {
      throw new Error(json.error || `Failed saving ${item.title}`);
    }
    setPendingDrafts((prev) => prev.filter((d) => d !== item));
  };

  const handleSaveAllPendingDrafts = async () => {
    if (pendingDrafts.length === 0 || savingBatch) return;
    setSavingBatch(true);
    setErrorMsg('');
    try {
      const snapshotList = [...pendingDrafts];
      for (const item of snapshotList) {
        await handleSavePendingDraft(item);
      }
      setNoticeMsg(`Saved ${snapshotList.length} categorized documents into Cloud Family Vault.`);
      await loadSnapshot(month || snapshot?.month);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Batch save failed.');
      await loadSnapshot(month || snapshot?.month);
    } finally {
      setSavingBatch(false);
    }
  };

  const handleAddMonthlyEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!entryTitle.trim() || !entryAmount.trim() || entryBusy) return;
    setEntryBusy(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/family', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_monthly',
          month: month || snapshot?.month,
          holder: entryHolder,
          entryType,
          title: entryTitle.trim(),
          category: entryCategory.trim() || 'General',
          amount: Number(entryAmount),
          status: entryType === 'expense' ? 'paid' : 'paid',
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Could not add entry.');
      setEntryTitle('');
      setEntryAmount('');
      await loadSnapshot(month || snapshot?.month);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save entry.');
    } finally {
      setEntryBusy(false);
    }
  };

  const handleCopyPrevMonth = async () => {
    if (!snapshot) return;
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const res = await fetch('/api/family', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'copy_previous_month', month: snapshot.month }),
      });
      const json = (await res.json()) as { ok?: boolean; copied?: number; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Copy failed.');
      setNoticeMsg(
        json.copied && json.copied > 0
          ? `Copied ${json.copied} recurring pension & expense items from previous month.`
          : 'This month already has entries or previous month was empty.',
      );
      await loadSnapshot(snapshot.month);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Copy failed.');
    }
  };

  const handleToggleEntry = async (id: string) => {
    await fetch('/api/family', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'toggle_monthly', id }),
    });
    await loadSnapshot(month || snapshot?.month);
  };

  const handleDeleteEntry = async (id: string) => {
    await fetch('/api/family', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete_monthly', id }),
    });
    await loadSnapshot(month || snapshot?.month);
  };

  const handleMarkEventPaid = async (policyId: string) => {
    await fetch('/api/family', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'mark_paid', id: policyId, month: month || snapshot?.month }),
    });
    await loadSnapshot(month || snapshot?.month);
  };

  const handleAskAi = async (customPrompt?: string) => {
    const q = (customPrompt ?? question).trim();
    if (!q || asking) return;
    if (customPrompt) setQuestion(customPrompt);
    setAsking(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/family', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ask', question: q }),
      });
      const json = (await res.json()) as { ok?: boolean; answer?: string; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'AI query failed.');
      setAiAnswer(json.answer ?? '');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI request failed.');
    } finally {
      setAsking(false);
    }
  };

  const categoryCounts = useMemo(() => {
    const counts: Partial<Record<FamilyInstrumentCategory, number>> = {};
    if (!snapshot) return counts;
    for (const p of snapshot.policies) {
      if (holderFilter !== 'All' && p.holder !== holderFilter) continue;
      counts[p.category] = (counts[p.category] ?? 0) + 1;
    }
    return counts;
  }, [snapshot, holderFilter]);

  const holderScopedCount = useMemo(() => {
    if (!snapshot) return 0;
    return snapshot.policies.filter((p) => holderFilter === 'All' || p.holder === holderFilter).length;
  }, [snapshot, holderFilter]);

  const pendingCategoryCounts = useMemo(() => {
    const counts: Partial<Record<FamilyInstrumentCategory, number>> = {};
    for (const item of pendingDrafts) {
      counts[item.category] = (counts[item.category] ?? 0) + 1;
    }
    return counts;
  }, [pendingDrafts]);

  const filteredPendingDrafts = useMemo(() => {
    if (pendingCategoryFilter === 'all') return pendingDrafts;
    return pendingDrafts.filter((item) => item.category === pendingCategoryFilter);
  }, [pendingDrafts, pendingCategoryFilter]);

  const filteredPolicies = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.policies.filter((p) => {
      if (holderFilter !== 'All' && p.holder !== holderFilter) return false;
      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      return true;
    });
  }, [snapshot, holderFilter, categoryFilter]);

  const filteredMonthlyEntries = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.monthlyEntries.filter((e) => holderFilter === 'All' || e.holder === holderFilter);
  }, [snapshot, holderFilter]);

  const filteredEvents = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.upcomingEvents.filter((ev) => holderFilter === 'All' || ev.holder === holderFilter);
  }, [snapshot, holderFilter]);

  return (
    <div className={styles.page}>
      {/* Top Bar */}
      <header className={styles.topbar}>
        <div className={styles.topbarInner}>
          <div className={styles.brandGroup}>
            <Link href="/" className={styles.backLink}>
              <ArrowLeft size={14} />
              <span>Operator</span>
            </Link>
            <div className={styles.titleWrap}>
              <span>Mom &amp; Dad · Govt Pension &amp; Bonds</span>
              <h1>Family Wealth Vault</h1>
            </div>
          </div>

          <div className={styles.controls}>
            <div className={styles.pillGroup} role="tablist" aria-label="Filter by Family Member">
              {HOLDER_FILTERS.map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => setHolderFilter(h)}
                  className={`${styles.pillBtn} ${holderFilter === h ? styles.pillBtnActive : ''}`}
                >
                  {h}
                </button>
              ))}
            </div>

            <select
              aria-label="Select Month"
              className={styles.monthSelect}
              value={month || snapshot?.month || ''}
              onChange={(e) => handleMonthChange(e.target.value)}
            >
              {(snapshot?.availableMonths ?? []).map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>

            <button
              type="button"
              className="btn active"
              onClick={() => {
                setDraft(null);
                setSelectedPolicy(null);
                setModalMode('manual');
              }}
            >
              <Plus size={14} />
              <span>Add Bond / Policy</span>
            </button>
          </div>
        </div>
      </header>

      <main className={styles.content}>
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

        {/* Hero Summary Cards */}
        <section className={styles.statsGrid}>
          <article className={styles.glassCard}>
            <div className={styles.statLabel}>Total Tracked Wealth</div>
            <div className={styles.statValue}>{fmtInr(snapshot?.summary.totalInvestedOrCurrent ?? 0)}</div>
            <div className={styles.statMeta}>
              Projected maturity: <strong>{fmtInr(snapshot?.summary.totalProjectedMaturity ?? 0)}</strong>
              {' · '}Mom {fmtInr(snapshot?.summary.momWealth ?? 0)} / Dad {fmtInr(snapshot?.summary.dadWealth ?? 0)}
            </div>
          </article>

          <article className={styles.glassCard}>
            <div className={styles.statLabel}>Health &amp; Life Shield</div>
            <div className={styles.statValue}>{fmtInr(snapshot?.summary.healthCoverTotal ?? 0)}</div>
            <div className={styles.statMeta}>
              Health Cover · Life / LIC Cover: <strong>{fmtInr(snapshot?.summary.lifeCoverTotal ?? 0)}</strong>
            </div>
          </article>

          <article className={styles.glassCard}>
            <div className={styles.statLabel}>Monthly Pension &amp; Surplus ({snapshot?.month ?? '...'})</div>
            <div
              className={styles.statValue}
              style={{
                color:
                  (snapshot?.summary.monthNetSurplus ?? 0) >= 0 ? 'var(--lime)' : 'var(--danger)',
              }}
            >
              {fmtInr(snapshot?.summary.monthNetSurplus ?? 0)}
            </div>
            <div className={styles.statMeta}>
              In: {fmtInr(snapshot?.summary.monthIncomeTotal ?? 0)} · Out:{' '}
              {fmtInr((snapshot?.summary.monthExpenseTotal ?? 0) + (snapshot?.summary.monthPremiumTotal ?? 0))}
            </div>
          </article>

          <article className={styles.glassCard}>
            <div className={styles.statLabel}>Next Due / Maturity Alert</div>
            {snapshot?.summary.nextUpcomingEvent ? (
              <>
                <div className={styles.statValue} style={{ fontSize: '1.25rem', color: 'var(--amber)' }}>
                  {snapshot.summary.nextUpcomingEvent.daysUntil === 0
                    ? 'Today'
                    : snapshot.summary.nextUpcomingEvent.daysUntil < 0
                      ? `${Math.abs(snapshot.summary.nextUpcomingEvent.daysUntil)}d overdue`
                      : `In ${snapshot.summary.nextUpcomingEvent.daysUntil} days`}
                </div>
                <div className={styles.statMeta}>
                  {snapshot.summary.nextUpcomingEvent.holder}: {snapshot.summary.nextUpcomingEvent.title} (
                  {snapshot.summary.nextUpcomingEvent.dueDate})
                </div>
              </>
            ) : (
              <>
                <div className={styles.statValue} style={{ fontSize: '1.25rem' }}>All Clear</div>
                <div className={styles.statMeta}>
                  {snapshot?.summary.activePoliciesCount ?? 0} active bonds/policies tracked
                </div>
              </>
            )}
          </article>
        </section>

        {/* Smart AI Bond / PDF / Photo Dropzone */}
        <section className={`${styles.glassCard} ${styles.uploadBanner}`}>
          <div style={{ maxWidth: '540px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
              <Sparkles size={15} style={{ color: 'var(--lime)' }} />
              <strong style={{ fontFamily: 'var(--font-display)', fontSize: '14px' }}>
                Smart Bond &amp; Policy Reader (Photo + PDF)
              </strong>
            </div>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
              Upload Aadhaar, PAN, bank passbooks, bonds, official files, or mixed multi-page PDFs from phone or laptop. Mixed PDFs
              split page-by-page, compress to Cloud DB, and AI separates &amp; categorizes every document automatically.
            </p>
          </div>

          <div className={styles.uploadControls}>
            <select
              aria-label="Document Owner Hint"
              className={styles.select}
              value={uploadHolderHint}
              onChange={(e) => setUploadHolderHint(e.target.value as FamilyHolder)}
            >
              <option value="Mom">Owner: Mom</option>
              <option value="Dad">Owner: Dad</option>
              <option value="Joint">Owner: Joint</option>
            </select>

            <select
              aria-label="Multi-file Grouping Mode"
              className={styles.select}
              value={separateMode}
              onChange={(e) => setSeparateMode(e.target.value as 'auto_split' | 'single')}
            >
              <option value="auto_split">Separate Each Doc (Mixed Set)</option>
              <option value="single">Combine 1 Doc (Front &amp; Back)</option>
            </select>

            {separateMode === 'auto_split' && (
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontSize: '12px',
                  color: 'var(--text-primary)',
                  cursor: 'pointer',
                  padding: '0 6px',
                }}
              >
                <input
                  type="checkbox"
                  checked={autoSaveToVault}
                  onChange={(e) => setAutoSaveToVault(e.target.checked)}
                />
                <span>Auto-file directly into categories</span>
              </label>
            )}

            <input
              className={styles.input}
              style={{ minWidth: '185px' }}
              placeholder="Optional note (e.g. Mom's KYC)"
              value={uploadNote}
              onChange={(e) => setUploadNote(e.target.value)}
            />

            <label className="btn" style={{ cursor: uploading ? 'wait' : 'pointer' }}>
              <Camera size={14} />
              <span>Take Photo</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleUploadFiles}
                disabled={uploading}
                style={{ display: 'none' }}
              />
            </label>

            <label className="btn active" style={{ cursor: uploading ? 'wait' : 'pointer' }}>
              <Upload size={14} />
              <span>{uploading ? (uploadProgress || 'Reading...') : 'Upload Photos / PDFs'}</span>
              <input
                type="file"
                multiple
                accept=".pdf,image/jpeg,image/png,image/webp,image/*"
                onChange={handleUploadFiles}
                disabled={uploading}
                style={{ display: 'none' }}
              />
            </label>
            {uploading && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  stopBatchRef.current = true;
                  setUploadProgress('Stopping after current batch...');
                }}
              >
                Stop
              </button>
            )}
          </div>
        </section>

        {/* Multi-Document Separated Drafts Review */}
        {pendingDrafts.length > 0 && (
          <section className={styles.glassCard} style={{ padding: '1rem 1.25rem', borderColor: 'var(--lime)' }}>
            <div className={styles.sectionHeader} style={{ marginBottom: '0.75rem' }}>
              <div>
                <h2 className={styles.sectionTitle}>
                  Separated Documents Ready to Save ({pendingDrafts.length})
                </h2>
                <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  Inspect each document pic, switch its category or owner if needed, and filter by category before saving.
                </p>
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn active"
                  onClick={handleSaveAllPendingDrafts}
                  disabled={savingBatch || uploading}
                >
                  <CheckCircle2 size={14} />
                  <span>{savingBatch ? 'Saving All...' : `Save All ${pendingDrafts.length} to Cloud Vault`}</span>
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setPendingDrafts([]);
                    setPendingCategoryFilter('all');
                  }}
                >
                  Dismiss
                </button>
              </div>
            </div>
            <div className={styles.chipRow} style={{ marginBottom: '0.75rem' }}>
              <button
                type="button"
                onClick={() => setPendingCategoryFilter('all')}
                className={`${styles.chip} ${pendingCategoryFilter === 'all' ? styles.chipActive : ''}`}
              >
                All ({pendingDrafts.length})
              </button>
              {(Object.entries(FAMILY_CATEGORY_LABELS) as Array<[FamilyInstrumentCategory, string]>).map(([key, label]) => {
                const count = pendingCategoryCounts[key] ?? 0;
                if (count === 0) return null;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setPendingCategoryFilter(key)}
                    className={`${styles.chip} ${pendingCategoryFilter === key ? styles.chipActive : ''}`}
                  >
                    {label} ({count})
                  </button>
                );
              })}
            </div>
            <div style={{ display: 'grid', gap: '0.75rem', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
              {filteredPendingDrafts.map((item, idx) => {
                const previewDoc = item.uploadedDocuments.find((d) => d.mimeType.startsWith('image/'));
                const docHref = item.uploadedDocuments[0]
                  ? `/api/family/doc/${encodeURIComponent(item.uploadedDocuments[0].id)}`
                  : null;
                return (
                  <article
                    key={`${item.uploadedDocuments[0]?.id ?? item.title}-${idx}`}
                    style={{
                      border: '1px solid var(--border-default)',
                      borderRadius: '10px',
                      padding: '0.85rem',
                      background: 'var(--bg-inset)',
                      display: 'grid',
                      gap: '8px',
                    }}
                  >
                    {previewDoc && docHref && (
                      <a
                        href={docHref}
                        target="_blank"
                        rel="noreferrer"
                        title="Open full page scan"
                        style={{
                          display: 'block',
                          borderRadius: '8px',
                          overflow: 'hidden',
                          border: '1px solid var(--border-default)',
                          background: '#fff',
                        }}
                      >
                        <img
                          src={docHref}
                          alt={previewDoc.originalName}
                          style={{ width: '100%', height: '165px', objectFit: 'contain', display: 'block' }}
                        />
                      </a>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                        {item.uploadedDocuments[0]?.originalName}
                        {item.uploadedDocuments.length > 1 ? ` (+${item.uploadedDocuments.length - 1} pages)` : ''}
                      </span>
                      {docHref && (
                        <a href={docHref} target="_blank" rel="noreferrer" style={{ fontSize: '11px', color: 'var(--lime)', fontWeight: 600 }}>
                          Open Full ↗
                        </a>
                      )}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '92px 1fr', gap: '6px' }}>
                      <select
                        aria-label="Draft Holder"
                        className={styles.select}
                        style={{ height: '30px', fontSize: '11px', padding: '0 6px' }}
                        value={item.holder}
                        onChange={(e) => {
                          const nextHolder = e.target.value as FamilyHolder;
                          setPendingDrafts((prev) =>
                            prev.map((d) => (d === item ? { ...d, holder: nextHolder } : d)),
                          );
                        }}
                      >
                        <option value="Mom">Mom</option>
                        <option value="Dad">Dad</option>
                        <option value="Joint">Joint</option>
                      </select>
                      <select
                        aria-label="Draft Category"
                        className={styles.select}
                        style={{ height: '30px', fontSize: '11px', padding: '0 6px' }}
                        value={item.category}
                        onChange={(e) => {
                          const nextCategory = e.target.value as FamilyInstrumentCategory;
                          setPendingDrafts((prev) =>
                            prev.map((d) => (d === item ? { ...d, category: nextCategory } : d)),
                          );
                        }}
                      >
                        {(Object.entries(FAMILY_CATEGORY_LABELS) as Array<[FamilyInstrumentCategory, string]>).map(
                          ([catKey, label]) => (
                            <option key={catKey} value={catKey}>
                              {label}
                            </option>
                          ),
                        )}
                      </select>
                    </div>
                    <strong style={{ fontSize: '13px' }}>{item.title}</strong>
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      {item.issuer || 'Authority'} {item.policyNumber ? `· #${item.policyNumber}` : ''}
                    </div>
                    <p style={{ fontSize: '12px', lineHeight: 1.4 }}>{item.plainSummary}</p>
                    <div style={{ display: 'flex', gap: '6px', marginTop: '2px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          setDraft(item);
                          setSelectedPolicy(null);
                          setModalMode('draft');
                        }}
                      >
                        Edit / Inspect
                      </button>
                      <button
                        type="button"
                        className="btn active"
                        onClick={async () => {
                          setErrorMsg('');
                          try {
                            await handleSavePendingDraft(item);
                            await loadSnapshot(month || snapshot?.month);
                          } catch (err) {
                            setErrorMsg(err instanceof Error ? err.message : 'Could not save document.');
                          }
                        }}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => setPendingDrafts((prev) => prev.filter((d) => d !== item))}
                      >
                        Remove
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {/* Main 2-Column Workspace */}
        <div className={styles.workspace}>
          {/* Left Column: Bonds & Policies Vault */}
          <div className={styles.columnStack}>
            <section className={styles.glassCard}>
              <div className={styles.sectionHeader}>
                <div>
                  <h2 className={styles.sectionTitle}>Bonds, Insurance &amp; Govt Schemes ({filteredPolicies.length})</h2>
                  <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                    Click any card to read the plain-English guide, view uploaded papers, or log a premium payment.
                  </p>
                </div>
              </div>

              <div className={styles.chipRow}>
                <button
                  type="button"
                  onClick={() => setCategoryFilter('all')}
                  className={`${styles.chip} ${categoryFilter === 'all' ? styles.chipActive : ''}`}
                >
                  All ({holderScopedCount})
                </button>
                {(Object.entries(FAMILY_CATEGORY_LABELS) as Array<[FamilyInstrumentCategory, string]>).map(
                  ([key, label]) => {
                    const count = categoryCounts[key] ?? 0;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setCategoryFilter(key)}
                        className={`${styles.chip} ${categoryFilter === key ? styles.chipActive : ''}`}
                      >
                        {label}
                        {count > 0 ? ` (${count})` : ''}
                      </button>
                    );
                  },
                )}
              </div>

              {loading ? (
                <p style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Loading Family Vault...</p>
              ) : filteredPolicies.length === 0 ? (
                <div className={styles.plainBox}>
                  No bonds or policies saved in this view yet. Click <strong>Upload Photo / PDF</strong> above to scan your
                  first paper bond, LIC policy, health insurance, or pension PPO—or click <strong>Add Bond / Policy</strong>.
                </div>
              ) : (
                <div className={styles.policyList}>
                  {filteredPolicies.map((p) => (
                    <div
                      key={p.id}
                      className={styles.policyCard}
                      onClick={() => {
                        setSelectedPolicy(p);
                        setDraft(null);
                        setModalMode('inspect');
                      }}
                    >
                      <div className={styles.policyTop}>
                        <div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
                            <span
                              className={`${styles.badge} ${
                                p.holder === 'Mom' ? styles.badgeMom : p.holder === 'Dad' ? styles.badgeDad : ''
                              }`}
                            >
                              {p.holder}
                            </span>
                            <span className={styles.badge}>{FAMILY_CATEGORY_LABELS[p.category]}</span>
                            {p.documents.length > 0 && (
                              <span className={styles.badge}>
                                <FileText size={10} /> {p.documents.length} file{p.documents.length > 1 ? 's' : ''}
                              </span>
                            )}
                            {!p.nominee && (
                              <span className={`${styles.badge} ${styles.badgeWarn}`}>Nominee Missing</span>
                            )}
                          </div>
                          <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '15px', fontWeight: 700 }}>
                            {p.title}
                          </h3>
                          <p style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                            {p.issuer || 'Issuer not set'}
                            {p.policyNumber ? ` · #${p.policyNumber}` : ''}
                            {p.nominee ? ` · Nominee: ${p.nominee}` : ''}
                          </p>
                        </div>

                        <span className={styles.badge}>{p.status}</span>
                      </div>

                      {p.plainSummary && (
                        <p style={{ fontSize: '12px', color: 'var(--text-muted)', lineHeight: 1.45 }}>
                          {p.plainSummary.length > 180 ? `${p.plainSummary.slice(0, 180)}...` : p.plainSummary}
                        </p>
                      )}

                      {p.documents.some((d) => d.mimeType.startsWith('image/')) && (
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }} onClick={(e) => e.stopPropagation()}>
                          {p.documents
                            .filter((d) => d.mimeType.startsWith('image/'))
                            .slice(0, 4)
                            .map((doc) => {
                              const href = `/api/family/doc/${encodeURIComponent(doc.id)}`;
                              return (
                                <a
                                  key={doc.id}
                                  href={href}
                                  target="_blank"
                                  rel="noreferrer"
                                  title={doc.originalName}
                                  style={{
                                    display: 'block',
                                    width: '64px',
                                    height: '48px',
                                    borderRadius: '6px',
                                    overflow: 'hidden',
                                    border: '1px solid var(--border-default)',
                                    background: '#fff',
                                  }}
                                >
                                  <img
                                    src={href}
                                    alt={doc.originalName}
                                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                                  />
                                </a>
                              );
                            })}
                        </div>
                      )}

                      {p.documents.some((d) => d.mimeType === 'application/pdf') && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }} onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="btn"
                            disabled={uploading}
                            style={{ height: '28px', padding: '0 10px', fontSize: '11px' }}
                            onClick={() => void handleSplitExistingPolicyPdf(p)}
                          >
                            <Sparkles size={12} />
                            <span>{uploading ? (uploadProgress || 'Splitting...') : 'Split PDF Pages into Categorized Pics'}</span>
                          </button>
                        </div>
                      )}

                      <div className={styles.policyMetrics}>
                        <div>
                          <span>{p.category === 'health_insurance' ? 'Health Cover' : 'Value / Principal'}</span>
                          <strong>
                            {p.category === 'health_insurance'
                              ? fmtInr(p.sumAssured)
                              : fmtInr(p.currentValue || p.principalAmount)}
                          </strong>
                        </div>
                        <div>
                          <span>Premium ({p.premiumFrequency.replace('_', '-')})</span>
                          <strong>{p.premiumAmount > 0 ? fmtInr(p.premiumAmount) : '—'}</strong>
                        </div>
                        <div>
                          <span>{p.maturityDate ? 'Maturity' : 'Next Due'}</span>
                          <strong>{p.maturityDate || p.nextDueDate || 'Not set'}</strong>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Right Column: AI Advisor + Reminders + Monthly Finance */}
          <div className={styles.columnStack}>
            {/* Smart ChatGPT Family Advisor */}
            <section className={styles.glassCard}>
              <div className={styles.sectionHeader} style={{ marginBottom: '0.65rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <ShieldCheck size={16} style={{ color: 'var(--lime)' }} />
                  <h2 className={styles.sectionTitle}>Ask ChatGPT About Family Bonds</h2>
                </div>
              </div>

              <div className={styles.chipRow} style={{ marginBottom: '0.75rem' }}>
                {QUICK_AI_PROMPTS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    className={styles.chip}
                    onClick={() => void handleAskAi(q)}
                  >
                    {q}
                  </button>
                ))}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleAskAi();
                }}
                style={{ display: 'flex', gap: '8px' }}
              >
                <input
                  className={styles.input}
                  style={{ flex: 1 }}
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder="Ask anything about Mom/Dad's policies, maturity, pension..."
                />
                <button type="submit" className="btn active" disabled={asking || !question.trim()}>
                  {asking ? 'Thinking...' : 'Ask'}
                </button>
              </form>

              {aiAnswer && (
                <div className={styles.plainBox} style={{ marginTop: '0.85rem', whiteSpace: 'pre-wrap' }}>
                  {aiAnswer}
                </div>
              )}
            </section>

            {/* Upcoming Renewals & Maturities */}
            <section className={styles.glassCard}>
              <div className={styles.sectionHeader} style={{ marginBottom: '0.75rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Bell size={15} style={{ color: 'var(--amber)' }} />
                  <h2 className={styles.sectionTitle}>Upcoming Dues &amp; Maturities</h2>
                </div>
                <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                  Auto-reminds at 30d, 7d &amp; 1d
                </span>
              </div>

              {filteredEvents.length === 0 ? (
                <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  No dues or maturities scheduled in the next 12–24 months.
                </p>
              ) : (
                <div className={styles.ledgerList}>
                  {filteredEvents.slice(0, 8).map((ev) => (
                    <div key={`${ev.policyId}-${ev.kind}-${ev.dueDate}`} className={styles.ledgerRow}>
                      <div>
                        <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                          {ev.holder} · {ev.title}
                        </div>
                        <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                          {ev.kind === 'maturity' ? 'Matures' : 'Due'} {ev.dueDate} (
                          {ev.daysUntil === 0
                            ? 'Today'
                            : ev.daysUntil < 0
                              ? `${Math.abs(ev.daysUntil)}d overdue`
                              : `in ${ev.daysUntil}d`}
                          )
                          {ev.amount > 0 ? ` · ${fmtInr(ev.amount)}` : ''}
                        </div>
                      </div>
                      {ev.kind === 'premium_due' && (
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: '4px 9px', fontSize: '10px' }}
                          onClick={() => void handleMarkEventPaid(ev.policyId)}
                        >
                          Paid
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Parents' Monthly Pension & Finance Ledger (No Fold!) */}
            <section className={styles.glassCard}>
              <div className={styles.sectionHeader} style={{ marginBottom: '0.75rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Wallet size={15} style={{ color: 'var(--lime)' }} />
                  <h2 className={styles.sectionTitle}>Monthly Pension &amp; Expenses ({snapshot?.month ?? ''})</h2>
                </div>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '4px 10px', fontSize: '10px' }}
                  onClick={handleCopyPrevMonth}
                >
                  <Copy size={12} />
                  <span>Copy Prev Month</span>
                </button>
              </div>

              <form
                onSubmit={handleAddMonthlyEntry}
                style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '6px', marginBottom: '0.85rem' }}
              >
                <select
                  className={styles.select}
                  value={entryHolder}
                  onChange={(e) => setEntryHolder(e.target.value as FamilyHolder)}
                >
                  <option value="Mom">Mom</option>
                  <option value="Dad">Dad</option>
                  <option value="Joint">Joint</option>
                </select>

                <select
                  className={styles.select}
                  value={entryType}
                  onChange={(e) => {
                    const next = e.target.value as MonthlyEntryType;
                    setEntryType(next);
                    if (next === 'pension') setEntryCategory('Pension');
                    else if (next === 'expense') setEntryCategory('Household');
                    else if (next === 'premium') setEntryCategory('Premium');
                    else if (next === 'investment') setEntryCategory('Savings');
                    else setEntryCategory('Income');
                  }}
                >
                  <option value="pension">Govt Pension (+)</option>
                  <option value="income">Other Income (+)</option>
                  <option value="expense">Monthly Expense (-)</option>
                  <option value="premium">Bond/Policy Premium (-)</option>
                  <option value="investment">New Bond / FD (-)</option>
                </select>

                <input
                  className={styles.input}
                  placeholder="Title (e.g. Mom Monthly Pension)"
                  value={entryTitle}
                  onChange={(e) => setEntryTitle(e.target.value)}
                  required
                />

                <div style={{ display: 'flex', gap: '6px' }}>
                  <input
                    type="number"
                    className={styles.input}
                    style={{ flex: 1 }}
                    placeholder="Amount ₹"
                    value={entryAmount}
                    onChange={(e) => setEntryAmount(e.target.value)}
                    required
                  />
                  <button type="submit" className="btn active" disabled={entryBusy}>
                    Add
                  </button>
                </div>
              </form>

              {filteredMonthlyEntries.length === 0 ? (
                <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  No monthly entries logged for {snapshot?.month} yet. Log Mom&apos;s pension, Dad&apos;s income, and monthly bills
                  safely without linking bank accounts.
                </p>
              ) : (
                <div className={styles.ledgerList}>
                  {filteredMonthlyEntries.map((entry) => {
                    const isInflow = entry.entryType === 'pension' || entry.entryType === 'income';
                    return (
                      <div key={entry.id} className={styles.ledgerRow}>
                        <div>
                          <div style={{ fontWeight: 600 }}>
                            <span style={{ color: 'var(--text-muted)', marginRight: '6px' }}>[{entry.holder}]</span>
                            {entry.title}
                          </div>
                          <div style={{ fontSize: '10px', color: 'var(--text-dim)' }}>
                            {entry.entryType.toUpperCase()} · {entry.category}
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <strong
                            style={{
                              fontFamily: 'var(--font-mono)',
                              color: isInflow ? 'var(--lime)' : 'var(--amber)',
                            }}
                          >
                            {isInflow ? '+' : '-'}
                            {fmtInr(entry.amount)}
                          </strong>
                          <button
                            type="button"
                            className={styles.chip}
                            onClick={() => void handleToggleEntry(entry.id)}
                          >
                            {entry.status}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteEntry(entry.id)}
                            aria-label="Delete entry"
                            style={{ background: 'transparent', border: 'none', color: 'var(--text-dim)', cursor: 'pointer' }}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      </main>

      {modalMode && (
        <PolicyEditorModal
          mode={modalMode}
          draft={draft}
          policy={selectedPolicy}
          month={month || snapshot?.month || ''}
          onClose={() => setModalMode(null)}
          onSaved={() => loadSnapshot(month || snapshot?.month)}
        />
      )}
    </div>
  );
}
