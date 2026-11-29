'use client';

import { useChat } from '@ai-sdk/react';
import {
  DefaultChatTransport,
  getToolOrDynamicToolName,
  isTextUIPart,
  isToolUIPart,
  type UIMessage,
} from 'ai';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  ArrowLeft,
  Brain,
  Briefcase,
  CheckCircle2,
  ExternalLink,
  Mail,
  Mic,
  MicOff,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  Workflow,
} from 'lucide-react';
import type {
  MarketIntelItem,
  MarketIntelKind,
  ViraEmailDraft,
  ViraMemoryCategory,
  ViraProfile,
  ViraSnapshot,
} from '@/lib/vira/types';
import ViraMoodBar from '@/components/ViraMoodBar';
import styles from './vira.module.css';

type ViraTab = 'console' | 'market' | 'dossier' | 'integrations';

const KIND_LABELS: Record<MarketIntelKind, string> = {
  hiring: 'Hiring For You',
  public_market: 'Public / IPO / Market',
  startup_idea: 'Startup Idea',
  blind_spot: 'Blind Spot Signal',
};

const QUICK_PROMPTS = [
  "Critique my resume & tell me what I'm doing wrong and right",
  'Check my leg workout & reps — should I swap any exercise or push weight?',
  'Scan market intel & tell me which companies are hiring and what blind spots I have',
  'Audit my day across Gym, War Room & Career and push me forward',
  'Draft a referral / job outreach email for a Senior .NET Systems role',
];

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export default function ViraAssistantPage() {
  const [snap, setSnap] = useState<ViraSnapshot | null>(null);
  const [tab, setTab] = useState<ViraTab>('console');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');

  // Chat & Voice
  const [input, setInput] = useState('');
  const [providerChoice, setProviderChoice] = useState<'openai' | 'gemini'>('openai');
  const [listening, setListening] = useState(false);
  const [voiceSpeak, setVoiceSpeak] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const hydratedHistoryRef = useRef(false);

  // Market Intel
  const [intelFilter, setIntelFilter] = useState<'all' | MarketIntelKind>('all');
  const [scanningMarket, setScanningMarket] = useState(false);

  // Profile / Dossier form
  const [profileForm, setProfileForm] = useState<Partial<ViraProfile>>({});
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingResume, setUploadingResume] = useState(false);
  const [newMemCat, setNewMemCat] = useState<ViraMemoryCategory>('habit');
  const [newMemFact, setNewMemFact] = useState('');

  // Semantic memory search & MCP & Inngest state
  const [memQuery, setMemQuery] = useState('');
  const [memResults, setMemResults] = useState<Array<{ category: string; fact: string; score: number; origin: string }>>([]);
  const [mcpName, setMcpName] = useState('');
  const [mcpUrl, setMcpUrl] = useState('');
  const [mcpBusy, setMcpBusy] = useState(false);
  const [inngestBusy, setInngestBusy] = useState('');

  // Editable email drafts keyed by part/message key
  const [draftEdits, setDraftEdits] = useState<Record<string, ViraEmailDraft>>({});
  const [sentDraftKeys, setSentDraftKeys] = useState<Record<string, boolean>>({});
  const [sendingEmailKey, setSendingEmailKey] = useState<string | null>(null);

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: '/api/vira/stream',
        body: { provider: providerChoice },
      }),
    [providerChoice],
  );

  const {
    messages,
    setMessages,
    sendMessage,
    status,
    stop,
    error: chatError,
  } = useChat({
    transport,
    onFinish: ({ message }) => {
      void loadSnapshot();
      const fullText = (message.parts ?? [])
        .filter(isTextUIPart)
        .map((p) => p.text)
        .join(' ')
        .trim();
      if (fullText) speakText(fullText);
    },
  });

  const isStreaming = status === 'submitted' || status === 'streaming';

  const loadSnapshot = useCallback(async () => {
    try {
      const res = await fetch('/api/vira', { cache: 'no-store' });
      const json = (await res.json()) as ViraSnapshot & { error?: string };
      if (!res.ok) throw new Error(json.error || 'Failed to load VIRA.');
      setSnap(json);
      setProfileForm(json.profile);

      if (!hydratedHistoryRef.current && json.messages.length > 0) {
        hydratedHistoryRef.current = true;
        const hydrated: UIMessage[] = json.messages.map((m) => ({
          id: m.id,
          role: m.role,
          parts: [{ type: 'text', text: m.content }],
        }));
        setMessages(hydrated);
      }
      setErrorMsg('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Load failed.');
    } finally {
      setLoading(false);
    }
  }, [setMessages]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, status]);

  const speakText = (text: string) => {
    if (!voiceSpeak || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text.slice(0, 600));
    utter.rate = 1.04;
    window.speechSynthesis.speak(utter);
  };

  const handleToggleMic = () => {
    if (typeof window === 'undefined') return;
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) {
      setErrorMsg('Voice input requires Chrome or Edge browser.');
      return;
    }

    const rec = new Ctor();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) {
        setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  const handleSendChat = async (customText?: string) => {
    const msg = (customText ?? input).trim();
    if (!msg || isStreaming) return;
    if (!customText) setInput('');
    setErrorMsg('');
    setNoticeMsg('');
    await sendMessage({ text: msg });
  };

  const handleSendDraftEmail = async (draftKey: string, baseDraft: ViraEmailDraft) => {
    const draft = draftEdits[draftKey] ?? baseDraft;
    if (!draft.to.trim() || !draft.subject.trim() || !draft.body.trim()) {
      setErrorMsg('Fill in recipient email, subject, and body before sending.');
      return;
    }
    setSendingEmailKey(draftKey);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const res = await fetch('/api/vira', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'send_email', draft }),
      });
      const json = (await res.json()) as { ok?: boolean; channel?: string; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Email send failed.');
      setSentDraftKeys((p) => ({ ...p, [draftKey]: true }));
      setNoticeMsg(`Email sent to ${draft.to} via ${json.channel}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Email send failed.');
    } finally {
      setSendingEmailKey(null);
    }
  };

  const handleRefreshMarket = async () => {
    if (scanningMarket) return;
    setScanningMarket(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const res = await fetch('/api/vira', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'refresh_market' }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Market scan failed.');
      setNoticeMsg('Scanned hiring boards, startups & market signals.');
      await loadSnapshot();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Market scan failed.');
    } finally {
      setScanningMarket(false);
    }
  };

  const handleSaveJobFromIntel = async (item: MarketIntelItem) => {
    await fetch('/api/vira', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'save_job_from_intel',
        company: item.companyOrSource,
        role: item.title,
        url: item.url,
      }),
    });
    setNoticeMsg(`Saved "${item.title}" to War Room Job Switch tracker.`);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const res = await fetch('/api/vira', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update_profile', patch: profileForm }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Could not save dossier.');
      setNoticeMsg('VIRA personal dossier & schedule saved.');
      await loadSnapshot();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleUploadResume = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingResume(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const form = new FormData();
      form.append('resume', file);
      const res = await fetch('/api/vira/resume', { method: 'POST', body: form });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Resume upload failed.');
      setNoticeMsg('Resume parsed & loaded into VIRA brain.');
      await loadSnapshot();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Resume upload failed.');
    } finally {
      setUploadingResume(false);
      e.target.value = '';
    }
  };

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemFact.trim()) return;
    await fetch('/api/vira', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'add_memory', category: newMemCat, fact: newMemFact.trim() }),
    });
    setNewMemFact('');
    await loadSnapshot();
  };

  const handleSearchSemanticMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memQuery.trim()) return;
    const res = await fetch('/api/vira', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'search_memories', query: memQuery.trim() }),
    });
    const json = (await res.json()) as { ok?: boolean; results?: typeof memResults };
    if (res.ok && json.ok) setMemResults(json.results ?? []);
  };

  const handleDeleteMemory = async (id: string) => {
    await fetch('/api/vira', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete_memory', id }),
    });
    await loadSnapshot();
  };

  const handleAddMcpServer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mcpName.trim() || !mcpUrl.trim() || mcpBusy) return;
    setMcpBusy(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const res = await fetch('/api/vira', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'add_mcp_server', name: mcpName.trim(), url: mcpUrl.trim() }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        probe?: { ok: boolean; tools: Array<{ name: string }>; error?: string };
        error?: string;
      };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Could not add MCP server.');
      setMcpName('');
      setMcpUrl('');
      setNoticeMsg(
        json.probe?.ok
          ? `Connected MCP server! Discovered ${json.probe.tools.length} tool(s).`
          : `Saved MCP server (probe warning: ${json.probe?.error ?? 'unreachable right now'}).`,
      );
      await loadSnapshot();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'MCP add failed.');
    } finally {
      setMcpBusy(false);
    }
  };

  const handleTriggerInngest = async (eventName: string) => {
    setInngestBusy(eventName);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const res = await fetch('/api/vira', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'trigger_inngest', eventName }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Inngest trigger failed.');
      setNoticeMsg(`Queued durable Inngest workflow: ${eventName}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Inngest trigger failed.');
    } finally {
      setInngestBusy('');
    }
  };

  const filteredIntel = useMemo(() => {
    if (!snap) return [];
    return snap.marketIntel.filter((i) => intelFilter === 'all' || i.kind === intelFilter);
  }, [snap, intelFilter]);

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
              <span>AI SDK Streaming · Mem0/Vector · MCP · Inngest</span>
              <h1>VIRA</h1>
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.65rem' }}>
            <div className={styles.tabBar} role="tablist" aria-label="VIRA Views">
              <button
                type="button"
                onClick={() => setTab('console')}
                className={`${styles.tabBtn} ${tab === 'console' ? styles.tabBtnActive : ''}`}
              >
                Live VIRA
              </button>
              <button
                type="button"
                onClick={() => setTab('market')}
                className={`${styles.tabBtn} ${tab === 'market' ? styles.tabBtnActive : ''}`}
              >
                Market &amp; Hiring ({snap?.marketIntel.length ?? 0})
              </button>
              <button
                type="button"
                onClick={() => setTab('dossier')}
                className={`${styles.tabBtn} ${tab === 'dossier' ? styles.tabBtnActive : ''}`}
              >
                Resume &amp; Memory
              </button>
              <button
                type="button"
                onClick={() => setTab('integrations')}
                className={`${styles.tabBtn} ${tab === 'integrations' ? styles.tabBtnActive : ''}`}
              >
                MCP &amp; Workflows
              </button>
            </div>

            <select
              aria-label="AI Model Provider"
              className={styles.select}
              value={providerChoice}
              onChange={(e) => setProviderChoice(e.target.value as 'openai' | 'gemini')}
            >
              <option value="openai">OpenAI</option>
              <option value="gemini">Gemini</option>
            </select>

            <button
              type="button"
              className={`btn ${voiceSpeak ? 'active' : ''}`}
              onClick={() => setVoiceSpeak((v) => !v)}
              title="Speak VIRA replies aloud"
            >
              {voiceSpeak ? <Volume2 size={14} /> : <VolumeX size={14} />}
              <span>{voiceSpeak ? 'Voice On' : 'Voice Off'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className={styles.content}>
        <ViraMoodBar
          externalMood={snap?.mood}
          onMoodUpdated={(nextMood) =>
            setSnap((prev) => (prev ? { ...prev, mood: nextMood } : prev))
          }
        />
        {(errorMsg || chatError) && (
          <div
            className={styles.glassCard}
            style={{ padding: '0.85rem 1rem', borderColor: 'var(--danger)', color: 'var(--danger)', fontSize: '13px' }}
          >
            {errorMsg || chatError?.message}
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

        {loading ? (
          <div className={styles.glassCard}>Waking up VIRA brain...</div>
        ) : tab === 'console' ? (
          <div className={styles.consoleGrid}>
            {/* Left: Streaming Vercel AI SDK Conversation + Tools + Voice */}
            <section className={styles.glassCard} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Brain size={17} style={{ color: 'var(--lime)' }} />
                  <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '15px', fontWeight: 800 }}>
                    Live VIRA Assistant (Streaming + Multi-Step Tools)
                  </h2>
                </div>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '4px 10px', fontSize: '11px' }}
                  onClick={async () => {
                    await fetch('/api/vira', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ action: 'clear_chat' }),
                    });
                    setMessages([]);
                    await loadSnapshot();
                  }}
                >
                  Clear Chat
                </button>
              </div>

              <div className={styles.chipRow}>
                {QUICK_PROMPTS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    className={styles.chip}
                    onClick={() => void handleSendChat(q)}
                    disabled={isStreaming}
                  >
                    {q}
                  </button>
                ))}
              </div>

              <div className={styles.chatStream}>
                {messages.length === 0 ? (
                  <div className={styles.msgAssistant}>
                    I have your full daily schedule ({snap?.profile.wakeTime} wake · {snap?.profile.gymWindow} gym ·{' '}
                    {snap?.profile.grindWindow} grind), Gym OS exercises &amp; reps, War Room truth audit, Family Vault,
                    semantic vector memories, and live hiring/market signals. Ask me anything, tell me to swap a
                    workout, critique your resume, or draft an email.
                  </div>
                ) : (
                  messages.map((msg) => {
                    const textContent = (msg.parts ?? [])
                      .filter(isTextUIPart)
                      .map((p) => p.text)
                      .join('');
                    const toolParts = (msg.parts ?? []).filter(isToolUIPart);

                    return (
                      <div
                        key={msg.id}
                        className={msg.role === 'user' ? styles.msgUser : styles.msgAssistant}
                      >
                        {toolParts.length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: textContent ? '8px' : 0 }}>
                            {toolParts.map((tp, idx) => {
                              const name = getToolOrDynamicToolName(tp);
                              const done = tp.state === 'output-available';
                              return (
                                <span key={`${msg.id}-tool-${idx}`} className={styles.actionPill}>
                                  <CheckCircle2 size={11} />
                                  <span>
                                    {name} {done ? '✓' : '...'}
                                  </span>
                                </span>
                              );
                            })}
                          </div>
                        )}

                        {textContent && <div>{textContent}</div>}

                        {/* Interactive Email Draft Card if send_or_draft_email returned draft_ready */}
                        {toolParts.map((tp, idx) => {
                          if (getToolOrDynamicToolName(tp) !== 'send_or_draft_email' || tp.state !== 'output-available') {
                            return null;
                          }
                          const out = tp.output as { status?: string; draft?: ViraEmailDraft } | undefined;
                          if (!out?.draft || out.status === 'sent') return null;
                          const draftKey = `${msg.id}-${idx}`;
                          const draft = draftEdits[draftKey] ?? out.draft;
                          const isSent = Boolean(sentDraftKeys[draftKey]);

                          return (
                            <div
                              key={draftKey}
                              style={{
                                marginTop: '10px',
                                padding: '0.85rem',
                                borderRadius: '12px',
                                border: '1px solid var(--border-default)',
                                background: 'var(--bg-control, var(--bg-panel))',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '6px',
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                <span style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', fontWeight: 700, color: 'var(--lime)' }}>
                                  <Mail size={13} /> Email Draft Ready
                                </span>
                                {isSent && <span className={styles.badge}>Sent ✓</span>}
                              </div>
                              <input
                                className={styles.input}
                                placeholder="To (email address)"
                                value={draft.to}
                                onChange={(e) =>
                                  setDraftEdits((p) => ({ ...p, [draftKey]: { ...draft, to: e.target.value } }))
                                }
                              />
                              <input
                                className={styles.input}
                                placeholder="Subject"
                                value={draft.subject}
                                onChange={(e) =>
                                  setDraftEdits((p) => ({ ...p, [draftKey]: { ...draft, subject: e.target.value } }))
                                }
                              />
                              <textarea
                                rows={4}
                                className={styles.textarea}
                                value={draft.body}
                                onChange={(e) =>
                                  setDraftEdits((p) => ({ ...p, [draftKey]: { ...draft, body: e.target.value } }))
                                }
                              />
                              {!isSent && (
                                <button
                                  type="button"
                                  className="btn active"
                                  style={{ alignSelf: 'flex-end' }}
                                  disabled={sendingEmailKey === draftKey}
                                  onClick={() => void handleSendDraftEmail(draftKey, draft)}
                                >
                                  <Send size={13} />
                                  <span>{sendingEmailKey === draftKey ? 'Sending...' : 'Send Email Now'}</span>
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })
                )}
                <div ref={chatEndRef} />
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSendChat();
                }}
                style={{ display: 'flex', gap: '8px', alignItems: 'center' }}
              >
                <button
                  type="button"
                  className={`btn ${listening ? 'active' : ''}`}
                  onClick={handleToggleMic}
                  title="Speak to VIRA"
                >
                  {listening ? <MicOff size={15} /> : <Mic size={15} />}
                </button>
                <input
                  className={styles.input}
                  style={{ flex: 1 }}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder='Talk to VIRA (e.g. "Replace leg extensions with Bulgarian split squats", "Tell me what my resume is missing")'
                />
                {isStreaming ? (
                  <button type="button" className="btn" onClick={() => stop()} style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}>
                    <Square size={13} />
                    <span>Stop</span>
                  </button>
                ) : (
                  <button type="submit" className="btn active" disabled={!input.trim()}>
                    <Send size={14} />
                    <span>Send</span>
                  </button>
                )}
              </form>
            </section>

            {/* Right: Live Context Snapshot + Latest Background Intel */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              <section className={styles.glassCard}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                  <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '14px', fontWeight: 800 }}>
                    What VIRA Knows About You
                  </h2>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: '4px 10px', fontSize: '11px' }}
                    onClick={() => setTab('dossier')}
                  >
                    Edit Dossier
                  </button>
                </div>
                <div style={{ display: 'grid', gap: '6px', fontSize: '12px' }}>
                  <div><strong>Wake / Sleep:</strong> {snap?.profile.wakeTime} → {snap?.profile.sleepCutoff}</div>
                  <div><strong>Gym / Grind:</strong> {snap?.profile.gymWindow} · {snap?.profile.grindWindow}</div>
                  <div><strong>Target Role:</strong> {snap?.profile.targetRoles}</div>
                  <div>
                    <strong>Resume Status:</strong>{' '}
                    <span style={{ color: snap?.profile.resumeText ? 'var(--lime)' : 'var(--amber)' }}>
                      {snap?.profile.resumeText
                        ? `Loaded (${snap.profile.resumeText.length} chars)`
                        : 'Not uploaded yet — add in Resume tab'}
                    </span>
                  </div>
                  <div>
                    <strong>Semantic Memory:</strong> {snap?.memories.length ?? 0} facts ·{' '}
                    {snap?.mem0Connected ? 'Mem0 Cloud + Vector' : 'Local Vector Search'}
                  </div>
                  <div>
                    <strong>External MCP Servers:</strong> {snap?.mcpServers.filter((s) => s.enabled).length ?? 0} connected
                  </div>
                </div>
              </section>

              <section className={styles.glassCard}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                  <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '14px', fontWeight: 800 }}>
                    Latest Background Market Intel
                  </h2>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: '4px 10px', fontSize: '11px' }}
                    onClick={() => void handleRefreshMarket()}
                    disabled={scanningMarket}
                  >
                    <RefreshCw size={12} className={scanningMarket ? 'animate-spin' : ''} />
                    <span>{scanningMarket ? 'Scanning...' : 'Scan'}</span>
                  </button>
                </div>

                {(snap?.marketIntel ?? []).length === 0 ? (
                  <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                    Click <strong>Scan</strong> to pull live hiring companies, startups, IPO moves, and blind spots tailored to your stack.
                  </p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                    {(snap?.marketIntel ?? []).slice(0, 4).map((item) => (
                      <div key={item.id} className={styles.intelCard} style={{ padding: '0.75rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '6px' }}>
                          <span className={styles.badge}>{KIND_LABELS[item.kind]}</span>
                          <a href={item.url} target="_blank" rel="noreferrer" style={{ color: 'var(--lime)', fontSize: '11px' }}>
                            Open <ExternalLink size={10} style={{ display: 'inline' }} />
                          </a>
                        </div>
                        <strong style={{ fontSize: '12.5px' }}>{item.title}</strong>
                        <p style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>{item.whyItMattersForYou}</p>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        ) : tab === 'market' ? (
          /* Tab 2: Full Market, Hiring & Blind-Spot Intelligence */
          <section className={styles.glassCard}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', marginBottom: '1rem' }}>
              <div>
                <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '16px', fontWeight: 800 }}>
                  Autonomous Market, Hiring &amp; Startup Intelligence
                </h2>
                <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  Runs automatically in background monitoring to spot hiring companies, IPO/market moves, startup ideas &amp; blind spots.
                </p>
              </div>
              <button type="button" className="btn active" onClick={() => void handleRefreshMarket()} disabled={scanningMarket}>
                <RefreshCw size={14} className={scanningMarket ? 'animate-spin' : ''} />
                <span>{scanningMarket ? 'Scanning Live Feeds...' : 'Scan Market Now'}</span>
              </button>
            </div>

            <div className={styles.chipRow} style={{ marginBottom: '1rem' }}>
              <button
                type="button"
                className={`${styles.chip} ${intelFilter === 'all' ? styles.chipActive : ''}`}
                onClick={() => setIntelFilter('all')}
              >
                All ({snap?.marketIntel.length ?? 0})
              </button>
              {(Object.entries(KIND_LABELS) as Array<[MarketIntelKind, string]>).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  className={`${styles.chip} ${intelFilter === k ? styles.chipActive : ''}`}
                  onClick={() => setIntelFilter(k)}
                >
                  {label}
                </button>
              ))}
            </div>

            {filteredIntel.length === 0 ? (
              <p style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
                No market intelligence scanned yet. Click <strong>Scan Market Now</strong> above!
              </p>
            ) : (
              <div className={styles.intelGrid}>
                {filteredIntel.map((item) => (
                  <article key={item.id} className={styles.intelCard}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <span className={styles.badge}>{KIND_LABELS[item.kind]}</span>
                      <span style={{ fontSize: '11px', color: 'var(--text-dim)' }}>{item.fetchedDate}</span>
                    </div>
                    <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '14.5px', fontWeight: 700 }}>
                      {item.title}
                    </h3>
                    <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>{item.summary}</p>
                    <p style={{ fontSize: '12px', color: 'var(--lime)' }}>
                      <strong>Why It Matters:</strong> {item.whyItMattersForYou}
                    </p>
                    <div style={{ display: 'flex', gap: '8px', marginTop: 'auto', paddingTop: '6px' }}>
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        className="btn"
                        style={{ padding: '4px 10px', fontSize: '11px', textDecoration: 'none' }}
                      >
                        <ExternalLink size={12} />
                        <span>View Source</span>
                      </a>
                      {item.kind === 'hiring' && (
                        <button
                          type="button"
                          className="btn active"
                          style={{ padding: '4px 10px', fontSize: '11px' }}
                          onClick={() => void handleSaveJobFromIntel(item)}
                        >
                          <Briefcase size={12} />
                          <span>Save to Job Switch</span>
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        ) : tab === 'dossier' ? (
          /* Tab 3: Personal Dossier, Resume Brain & Semantic Memories */
          <div className={styles.consoleGrid}>
            <section className={styles.glassCard}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '1rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Sparkles size={16} style={{ color: 'var(--lime)' }} />
                  <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '15px', fontWeight: 800 }}>
                    Personal Dossier &amp; Resume Brain
                  </h2>
                </div>

                <label className="btn active" style={{ cursor: uploadingResume ? 'wait' : 'pointer' }}>
                  <Upload size={14} />
                  <span>{uploadingResume ? 'Parsing PDF...' : 'Upload Resume PDF'}</span>
                  <input
                    type="file"
                    accept=".pdf,.txt,.md"
                    onChange={handleUploadResume}
                    disabled={uploadingResume}
                    style={{ display: 'none' }}
                  />
                </label>
              </div>

              <form onSubmit={handleSaveProfile} style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                <div className={styles.formGrid}>
                  <div className={styles.field}>
                    <label>Your Name</label>
                    <input
                      className={styles.input}
                      value={profileForm.name ?? ''}
                      onChange={(e) => setProfileForm((p) => ({ ...p, name: e.target.value }))}
                    />
                  </div>
                  <div className={styles.field}>
                    <label>Wake Time</label>
                    <input
                      className={styles.input}
                      value={profileForm.wakeTime ?? ''}
                      onChange={(e) => setProfileForm((p) => ({ ...p, wakeTime: e.target.value }))}
                    />
                  </div>
                  <div className={styles.field}>
                    <label>Gym Window</label>
                    <input
                      className={styles.input}
                      value={profileForm.gymWindow ?? ''}
                      onChange={(e) => setProfileForm((p) => ({ ...p, gymWindow: e.target.value }))}
                    />
                  </div>
                  <div className={styles.field}>
                    <label>Office Window</label>
                    <input
                      className={styles.input}
                      value={profileForm.officeWindow ?? ''}
                      onChange={(e) => setProfileForm((p) => ({ ...p, officeWindow: e.target.value }))}
                    />
                  </div>
                  <div className={styles.field}>
                    <label>2.5h Grind Window</label>
                    <input
                      className={styles.input}
                      value={profileForm.grindWindow ?? ''}
                      onChange={(e) => setProfileForm((p) => ({ ...p, grindWindow: e.target.value }))}
                    />
                  </div>
                  <div className={styles.field}>
                    <label>Sleep Cutoff</label>
                    <input
                      className={styles.input}
                      value={profileForm.sleepCutoff ?? ''}
                      onChange={(e) => setProfileForm((p) => ({ ...p, sleepCutoff: e.target.value }))}
                    />
                  </div>
                </div>

                <div className={styles.field}>
                  <label>Target Roles &amp; Career Focus</label>
                  <input
                    className={styles.input}
                    value={profileForm.targetRoles ?? ''}
                    onChange={(e) => setProfileForm((p) => ({ ...p, targetRoles: e.target.value }))}
                  />
                </div>

                <div className={styles.formGrid}>
                  <div className={styles.field}>
                    <label>What You Like (Training, Work, Lifestyle)</label>
                    <textarea
                      rows={2}
                      className={styles.textarea}
                      value={profileForm.likes ?? ''}
                      onChange={(e) => setProfileForm((p) => ({ ...p, likes: e.target.value }))}
                    />
                  </div>
                  <div className={styles.field}>
                    <label>What You Dislike / Avoid</label>
                    <textarea
                      rows={2}
                      className={styles.textarea}
                      value={profileForm.dislikes ?? ''}
                      onChange={(e) => setProfileForm((p) => ({ ...p, dislikes: e.target.value }))}
                    />
                  </div>
                </div>

                <div className={styles.field}>
                  <label>Full Resume Text (Stored for Live AI Critique &amp; Market Matching)</label>
                  <textarea
                    rows={8}
                    className={styles.textarea}
                    placeholder="Upload your Resume PDF above or paste your full resume text here..."
                    value={profileForm.resumeText ?? ''}
                    onChange={(e) => setProfileForm((p) => ({ ...p, resumeText: e.target.value }))}
                  />
                </div>

                <button type="submit" className="btn active" style={{ alignSelf: 'flex-end' }} disabled={savingProfile}>
                  {savingProfile ? 'Saving...' : 'Save Dossier'}
                </button>
              </form>
            </section>

            {/* Right: Semantic Memories & Search */}
            <section className={styles.glassCard}>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '15px', fontWeight: 800, marginBottom: '0.5rem' }}>
                Semantic Memory ({snap?.memories.length ?? 0})
              </h2>
              <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '0.75rem' }}>
                Vector-indexed locally in SQLite/Turso{snap?.mem0Connected ? ' + synced with Mem0 Cloud' : ' (add MEM0_API_KEY for Mem0 Cloud)'}.
              </p>

              <form onSubmit={handleSearchSemanticMemory} style={{ display: 'flex', gap: '6px', marginBottom: '0.75rem' }}>
                <input
                  className={styles.input}
                  style={{ flex: 1 }}
                  placeholder="Test semantic recall (e.g. 'leg workout pain')"
                  value={memQuery}
                  onChange={(e) => setMemQuery(e.target.value)}
                />
                <button type="submit" className="btn">
                  <Search size={13} />
                </button>
              </form>

              {memResults.length > 0 && (
                <div style={{ marginBottom: '0.85rem', padding: '0.65rem', borderRadius: '10px', border: '1px solid var(--lime)', background: 'var(--lime-dim)' }}>
                  <div style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--lime)', marginBottom: '4px' }}>
                    Top Semantic Recall Matches
                  </div>
                  {memResults.map((r, i) => (
                    <div key={`${r.fact}-${i}`} style={{ fontSize: '11.5px', marginBottom: '2px' }}>
                      <strong>[{r.origin}]</strong> {r.fact} ({Math.round(r.score * 100)}%)
                    </div>
                  ))}
                </div>
              )}

              <form onSubmit={handleAddMemory} style={{ display: 'flex', gap: '6px', marginBottom: '0.85rem' }}>
                <select
                  className={styles.select}
                  value={newMemCat}
                  onChange={(e) => setNewMemCat(e.target.value as ViraMemoryCategory)}
                >
                  <option value="habit">Habit</option>
                  <option value="gym">Gym</option>
                  <option value="career">Career</option>
                  <option value="preference">Preference</option>
                  <option value="failure">Failure</option>
                  <option value="win">Win</option>
                  <option value="market">Market</option>
                </select>
                <input
                  className={styles.input}
                  style={{ flex: 1 }}
                  placeholder="Add fact for VIRA to remember..."
                  value={newMemFact}
                  onChange={(e) => setNewMemFact(e.target.value)}
                />
                <button type="submit" className="btn active">
                  <Plus size={14} />
                </button>
              </form>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', maxHeight: '380px', overflowY: 'auto' }}>
                {(snap?.memories ?? []).map((m) => (
                  <div
                    key={m.id}
                    className={styles.intelCard}
                    style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: '0.6rem 0.75rem' }}
                  >
                    <div>
                      <span className={styles.badge} style={{ marginRight: '6px' }}>{m.category}</span>
                      <span style={{ fontSize: '12px' }}>{m.fact}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteMemory(m.id)}
                      style={{ background: 'transparent', border: 'none', color: 'var(--text-dim)', cursor: 'pointer' }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          </div>
        ) : (
          /* Tab 4: MCP Server/Clients & Durable Inngest Workflows */
          <div className={styles.consoleGrid}>
            <section className={styles.glassCard}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '0.75rem' }}>
                <Plug size={16} style={{ color: 'var(--lime)' }} />
                <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '15px', fontWeight: 800 }}>
                  Model Context Protocol (MCP) Server &amp; Connectors
                </h2>
              </div>

              <div className={styles.intelCard} style={{ marginBottom: '1rem' }}>
                <span className={styles.badge}>VIRA MCP Endpoint (Streamable HTTP)</span>
                <code style={{ fontFamily: 'var(--font-mono)', fontSize: '12px', color: 'var(--lime)' }}>
                  /api/mcp
                </code>
                <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  Exposes <code>get_life_pulse</code>, <code>recall_memories</code>, <code>remember_fact</code>,{' '}
                  <code>log_gym_set</code>, and <code>log_job_application</code> to external MCP clients (Cursor, Claude Desktop, Antigravity).
                </p>
              </div>

              <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '13px', fontWeight: 700, marginBottom: '0.5rem' }}>
                Connect External HTTP MCP Server to VIRA
              </h3>
              <form onSubmit={handleAddMcpServer} style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '0.85rem' }}>
                <input
                  className={styles.input}
                  placeholder="Server Name (e.g. GitHub MCP)"
                  value={mcpName}
                  onChange={(e) => setMcpName(e.target.value)}
                  required
                />
                <input
                  className={styles.input}
                  style={{ flex: 1, minWidth: '200px' }}
                  placeholder="https://.../mcp"
                  value={mcpUrl}
                  onChange={(e) => setMcpUrl(e.target.value)}
                  required
                />
                <button type="submit" className="btn active" disabled={mcpBusy}>
                  <Plus size={14} />
                  <span>{mcpBusy ? 'Probing...' : 'Connect'}</span>
                </button>
              </form>

              {(snap?.mcpServers ?? []).length === 0 ? (
                <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  No external MCP servers connected yet.
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  {(snap?.mcpServers ?? []).map((srv) => (
                    <div
                      key={srv.id}
                      className={styles.intelCard}
                      style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: '0.65rem 0.85rem' }}
                    >
                      <div>
                        <strong style={{ fontSize: '12.5px' }}>{srv.name}</strong>
                        <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                          {srv.url}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <button
                          type="button"
                          className={styles.chip}
                          onClick={async () => {
                            await fetch('/api/vira', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ action: 'toggle_mcp_server', id: srv.id }),
                            });
                            await loadSnapshot();
                          }}
                        >
                          {srv.enabled ? 'Enabled' : 'Disabled'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch('/api/vira', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ action: 'delete_mcp_server', id: srv.id }),
                            });
                            await loadSnapshot();
                          }}
                          style={{ background: 'transparent', border: 'none', color: 'var(--text-dim)', cursor: 'pointer' }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Right: Inngest Durable Workflows */}
            <section className={styles.glassCard}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '0.75rem' }}>
                <Workflow size={16} style={{ color: 'var(--lime)' }} />
                <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '15px', fontWeight: 800 }}>
                  Inngest Durable Background Workflows
                </h2>
              </div>

              <div className={styles.intelCard} style={{ marginBottom: '0.85rem' }}>
                <span className={styles.badge}>Endpoint: /api/inngest</span>
                <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  Runs durable multi-step background jobs with automatic retries (no serverless timeouts). Locally run{' '}
                  <code>npx inngest-cli@latest dev -u http://localhost:3000/api/inngest</code> or connect Inngest Cloud on Vercel.
                </p>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                {[
                  {
                    event: 'vira/market.scan',
                    title: 'Market, Hiring & Blind-Spot Scan',
                    cron: 'Daily 07:15 AM IST',
                  },
                  {
                    event: 'vira/brain.audit',
                    title: 'Morning Second Brain Truth Audit',
                    cron: 'Daily 07:05 AM IST',
                  },
                  {
                    event: 'vira/family.reminders',
                    title: 'Family Vault Bond & Renewal Check',
                    cron: 'Daily 08:30 AM IST',
                  },
                ].map((wf) => (
                  <div
                    key={wf.event}
                    className={styles.intelCard}
                    style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
                  >
                    <div>
                      <strong style={{ fontSize: '12.5px' }}>{wf.title}</strong>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                        <code>{wf.event}</code> · {wf.cron}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn active"
                      disabled={inngestBusy === wf.event}
                      onClick={() => void handleTriggerInngest(wf.event)}
                    >
                      {inngestBusy === wf.event ? 'Queuing...' : 'Trigger'}
                    </button>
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
