'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowLeft,
  Check,
  Clock3,
  Dumbbell,
  List,
  Mail,
  Palette,
  Play,
  Plus,
  SkipForward,
  TimerReset,
  Trash2,
  Trophy,
  X,
  Zap,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { applyUiTheme, getSavedUiTheme, UI_THEMES, type UiTheme } from '@/lib/theme';
import type { GymOsSnapshot, GymTemplateExercise } from '@/lib/gym/types';

function todayIso(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function formatShortDate(date: string): string {
  return new Date(`${date}T12:00:00`).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

function formatRestTime(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

const REST_STORAGE_KEY = 'vira:gym-rest-timer';

export default function GymOS() {
  const [tab, setTab] = useState('today');
  const [date, setDate] = useState(todayIso);
  const [snapshot, setSnapshot] = useState<GymOsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [theme, setTheme] = useState<UiTheme>('light');

  // Inline set inputs keyed by exercise id
  const [setInputs, setSetInputs] = useState<Record<string, { weight: string; reps: string }>>({});
  const [focusMode, setFocusMode] = useState(false);
  const [restEndsAt, setRestEndsAt] = useState<number | null>(null);
  const [restSecondsLeft, setRestSecondsLeft] = useState(0);
  const [restExercise, setRestExercise] = useState('');

  // Quick weight log
  const [weightInput, setWeightInput] = useState('');

  // Reminders & schedule settings
  const [remEnabled, setRemEnabled] = useState(true);
  const [remEmail, setRemEmail] = useState('');
  const [startTime, setStartTime] = useState('08:00');
  const [sessionMins, setSessionMins] = useState('90');

  // Weekly split editor
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [editingExercises, setEditingExercises] = useState<GymTemplateExercise[]>([]);

  // Drag-and-drop swap state for This Week strip
  const [dragDate, setDragDate] = useState<string | null>(null);
  const [dragOverDate, setDragOverDate] = useState<string | null>(null);

  useEffect(() => {
    const saved = getSavedUiTheme();
    setTheme(saved);
    applyUiTheme(saved);
  }, []);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(REST_STORAGE_KEY);
      if (!saved) return;
      const timer = JSON.parse(saved) as { endsAt?: number; exercise?: string };
      if (typeof timer.endsAt === 'number' && timer.endsAt > Date.now()) {
        setRestEndsAt(timer.endsAt);
        setRestExercise(timer.exercise ?? 'Next set');
      } else {
        window.localStorage.removeItem(REST_STORAGE_KEY);
      }
    } catch {
      window.localStorage.removeItem(REST_STORAGE_KEY);
    }
  }, []);

  useEffect(() => {
    if (!restEndsAt) return;
    const tick = () => {
      const left = Math.max(0, Math.ceil((restEndsAt - Date.now()) / 1000));
      setRestSecondsLeft(left);
      if (left > 0) return;
      setRestEndsAt(null);
      window.localStorage.removeItem(REST_STORAGE_KEY);
      navigator.vibrate?.([180, 80, 180]);
    };
    tick();
    const interval = window.setInterval(tick, 250);
    return () => window.clearInterval(interval);
  }, [restEndsAt]);

  function startRest(seconds: number, exerciseName: string) {
    const endsAt = Date.now() + seconds * 1000;
    setRestEndsAt(endsAt);
    setRestSecondsLeft(seconds);
    setRestExercise(exerciseName);
    window.localStorage.setItem(REST_STORAGE_KEY, JSON.stringify({ endsAt, exercise: exerciseName }));
  }

  function skipRest() {
    setRestEndsAt(null);
    setRestSecondsLeft(0);
    window.localStorage.removeItem(REST_STORAGE_KEY);
  }

  function extendRest() {
    if (!restEndsAt) return;
    const endsAt = restEndsAt + 15_000;
    setRestEndsAt(endsAt);
    window.localStorage.setItem(REST_STORAGE_KEY, JSON.stringify({ endsAt, exercise: restExercise }));
  }

  const syncFormState = useCallback((snap: GymOsSnapshot) => {
    setRemEnabled(snap.reminders.enabled);
    setRemEmail(snap.reminders.recipientEmail);
    setStartTime(snap.profile.trainingStartTime);
    setSessionMins(String(snap.profile.sessionMinutes));
    setWeightInput(
      snap.todayCheckIn?.weightKg != null
        ? String(snap.todayCheckIn.weightKg)
        : String(snap.profile.currentWeightKg),
    );
    setSetInputs((previous) => {
      const next = { ...previous };
      for (const exercise of snap.todayTemplate.exercises) {
        const current = next[exercise.id];
        if (current?.weight || current?.reps) continue;
        const hint = snap.exerciseHints?.[exercise.id];
        if (hint) {
          next[exercise.id] = {
            weight: String(hint.lastWeightKg),
            reps: String(hint.lastReps),
          };
        }
      }
      return next;
    });
    setSelectedTemplateId((prev) => {
      const targetId = prev || snap.todayTemplate.id;
      const tpl = snap.templates.find((t) => t.id === targetId) ?? snap.templates[0];
      if (tpl) setEditingExercises(tpl.exercises);
      return tpl?.id ?? '';
    });
  }, []);

  const loadSnapshot = useCallback(
    async (targetDate = date) => {
      setLoading(true);
      try {
        const res = await fetch(`/api/gym/os?date=${encodeURIComponent(targetDate)}`, {
          cache: 'no-store',
        });
        const json = (await res.json()) as GymOsSnapshot & { error?: string };
        if (res.ok) {
          setSnapshot(json);
          syncFormState(json);
        } else {
          setNotice(json.error || 'Could not load Gym OS.');
        }
      } catch {
        setNotice('Network error loading Gym OS.');
      } finally {
        setLoading(false);
      }
    },
    [date, syncFormState],
  );

  useEffect(() => {
    loadSnapshot(date);
  }, [date, loadSnapshot]);

  async function postAction(payload: Record<string, unknown>, successMsg?: string): Promise<boolean> {
    setBusy(true);
    setNotice('');
    try {
      const res = await fetch('/api/gym/os', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, ...payload }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Action failed');
      setSnapshot(json as GymOsSnapshot);
      syncFormState(json as GymOsSnapshot);
      if (successMsg) setNotice(successMsg);
      return true;
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Something went wrong');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleStartWorkout() {
    if (!todayTemplate) return;
    const started = await postAction(
      { action: 'start_session', templateId: todayTemplate.id, prePain: 0 },
      'Session started. Lock in.',
    );
    if (started) setFocusMode(true);
  }

  async function handleLogSet(exercise: GymTemplateExercise) {
    const input = setInputs[exercise.id] ?? { weight: '', reps: '' };
    const weightKg = Number(input.weight);
    const reps = Number(input.reps);
    if (!Number.isFinite(weightKg) || weightKg < 0 || !Number.isFinite(reps) || reps < 1 || !Number.isInteger(reps)) {
      setNotice('Enter a valid weight and whole-number reps.');
      return;
    }
    const saved = await postAction({
      action: 'log_set',
      exerciseId: exercise.id,
      exerciseName: exercise.name,
      weightKg,
      reps,
      rir: 2,
      pain: 0,
      warmup: false,
      notes: '',
    });
    if (saved) {
      startRest(exercise.restSeconds, exercise.name);
      setNotice(`Set saved. Rest ${exercise.restSeconds}s, then move with intent.`);
    }
  }

  async function handleFinishWorkout() {
    if (!snapshot || !window.confirm('Finish this workout? You can still review it afterwards.')) return;
    const elapsedMinutes = snapshot.todaySession?.startedAt
      ? Math.round((Date.now() - new Date(snapshot.todaySession.startedAt).getTime()) / 60_000)
      : snapshot.profile.sessionMinutes;
    const finished = await postAction(
      {
        action: 'finish_session',
        durationMinutes: Math.min(360, Math.max(1, elapsedMinutes || snapshot.profile.sessionMinutes || 90)),
        postPain: 0,
        postFatigue: 3,
        notes: '',
      },
      'Workout completed. Recovery mode on.',
    );
    if (finished) {
      skipRest();
      setFocusMode(false);
    }
  }

  async function handleSaveWeight() {
    const kg = Number(weightInput);
    if (!Number.isFinite(kg) || kg < 30 || kg > 300) {
      setNotice('Enter a valid weight in kg');
      return;
    }
    await postAction(
      {
        action: 'save_checkin',
        weightKg: kg,
        ...(snapshot?.todayCheckIn ?? {}),
      },
      `Logged ${kg} kg`,
    );
  }

  async function handleSaveReminders() {
    if (!snapshot) return;
    setBusy(true);
    setNotice('');
    try {
      const profileResponse = await fetch('/api/gym/os', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_profile',
          date,
          ...snapshot.profile,
          trainingStartTime: startTime,
          sessionMinutes: Number(sessionMins) || 90,
        }),
      });
      const profileJson = await profileResponse.json();
      if (!profileResponse.ok) throw new Error(profileJson.error || 'Failed to save training time');
      const res = await fetch('/api/gym/os', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_gym_reminders',
          date,
          enabled: remEnabled,
          recipientEmail: remEmail,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save reminders');
      setSnapshot(json as GymOsSnapshot);
      syncFormState(json as GymOsSnapshot);
      setNotice('Reminders saved');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Failed to save reminders');
    } finally {
      setBusy(false);
    }
  }

  async function handleSendTestEmail() {
    setBusy(true);
    setNotice('');
    try {
      const res = await fetch('/api/gym/reminders/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Test email failed');
      setNotice(`Test email sent to ${json.recipient}`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Test email failed');
    } finally {
      setBusy(false);
    }
  }

  function handleThemeChange(nextTheme: UiTheme) {
    setTheme(nextTheme);
    applyUiTheme(nextTheme);
  }

  const todayTemplate = snapshot?.todayTemplate;
  const session = snapshot?.todaySession;
  const totalTargetSets =
    todayTemplate?.exercises.reduce((sum, e) => sum + e.targetSets, 0) ?? 0;
  const loggedSetsCount = session?.sets.filter((s) => !s.warmup).length ?? 0;
  const sessionPct =
    totalTargetSets > 0 ? Math.min(100, Math.round((loggedSetsCount / totalTargetSets) * 100)) : 0;
  const nextExercise = todayTemplate?.exercises.find((exercise) => {
    const logged = session?.sets.filter(
      (set) => !set.warmup && (set.exerciseId === exercise.id || set.exerciseName.toLowerCase() === exercise.name.toLowerCase()),
    ).length ?? 0;
    return logged < exercise.targetSets;
  });
  const visibleExercises = focusMode && nextExercise ? [nextExercise] : todayTemplate?.exercises ?? [];
  const nextExerciseIndex = nextExercise && todayTemplate
    ? todayTemplate.exercises.findIndex((exercise) => exercise.id === nextExercise.id) + 1
    : 0;
  const mobileCtaLabel = !session
    ? 'Start Workout'
    : session.status === 'completed'
    ? 'Completed'
    : nextExercise
    ? `Next: ${nextExercise.name}`
    : 'Finish Workout';

  function scrollToNextExercise() {
    if (!nextExercise) return;
    document.getElementById(`gym-exercise-${nextExercise.id}`)?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Minimal Header */}
      <header className="sticky top-0 z-20 border-b border-border bg-card/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-2 px-3 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <Link
              href="/"
              className="hidden items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors sm:inline-flex"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Operator
            </Link>
            <span className="hidden text-border sm:inline">/</span>
            <h1 className="text-sm font-semibold tracking-tight">Gym</h1>
            {session?.status === 'completed' && <Badge variant="success">Completed</Badge>}
            {session?.status === 'in_progress' && <Badge variant="warning">In Progress</Badge>}
          </div>

          <div className="flex items-center gap-2">
            <input
              type="date"
              aria-label="Workout date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="h-10 max-w-[142px] rounded-lg border border-border bg-card px-2 text-base font-medium text-foreground sm:h-8 sm:max-w-none sm:px-2.5 sm:text-xs"
            />
            <div className="relative hidden items-center sm:flex">
              <Palette className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <select
                aria-label="UI Style"
                value={theme}
                onChange={(e) => handleThemeChange(e.target.value as UiTheme)}
                className="h-8 rounded-lg border border-border bg-card pl-8 pr-2.5 text-xs font-medium text-foreground focus:outline-none"
              >
                {UI_THEMES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </header>

      <main className={`mx-auto max-w-4xl px-3 pt-4 sm:px-5 sm:py-8 md:pb-8 ${session?.status === 'completed' ? 'pb-12' : 'pb-32'}`}>
        {notice && (
          <div role="status" className="mb-4 rounded-lg border border-border bg-card px-3.5 py-3 text-sm font-medium text-emerald-600">
            {notice}
          </div>
        )}

        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="today" className="min-h-11 px-2 text-sm sm:min-h-0 sm:text-xs">Today</TabsTrigger>
            <TabsTrigger value="progress" className="min-h-11 px-2 text-sm sm:min-h-0 sm:text-xs">Progress</TabsTrigger>
            <TabsTrigger value="plan" className="min-h-11 px-2 text-sm sm:min-h-0 sm:text-xs">Plan & Email</TabsTrigger>
          </TabsList>

          {/* ── TAB 1: TODAY ──────────────────────────────────────────────── */}
          <TabsContent value="today" className="mt-4 space-y-4 sm:mt-6 sm:space-y-6">
            <Card>
              <CardContent className="p-4 sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                      {formatShortDate(date)}
                    </p>
                    <h2 className="mt-1 text-2xl font-bold tracking-tight">
                      {todayTemplate?.name ?? 'Loading...'}
                    </h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {todayTemplate?.focus}
                    </p>
                  </div>

                  <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                    {snapshot && (
                      <select
                        aria-label="Switch today's workout"
                        value={todayTemplate?.id ?? ''}
                        disabled={busy}
                        onChange={(e) => {
                          setFocusMode(false);
                          void postAction(
                            { action: 'save_schedule', assignments: [{ date, templateId: e.target.value }] },
                            'Workout switched for this date.',
                          );
                        }}
                        className="h-11 min-w-0 flex-1 rounded-lg border border-border bg-card px-2.5 text-base text-foreground sm:h-8 sm:flex-none sm:text-xs"
                      >
                        {snapshot.templates.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    )}

                    {!session && todayTemplate && todayTemplate.weekday !== 0 && (
                      <Button
                        variant="default"
                        size="sm"
                        disabled={busy}
                        className="h-11 flex-1 text-sm sm:h-8 sm:flex-none sm:text-xs"
                        onClick={handleStartWorkout}
                      >
                        <Play className="h-3.5 w-3.5" />
                        Start Workout
                      </Button>
                    )}

                    {session && session.status !== 'completed' && (
                      <Button
                        variant="default"
                        size="sm"
                        disabled={busy}
                        className="hidden h-8 sm:inline-flex"
                        onClick={handleFinishWorkout}
                      >
                        <Check className="h-3.5 w-3.5" />
                        Finish Workout
                      </Button>
                    )}
                  </div>
                </div>

                {todayTemplate && todayTemplate.exercises.length > 0 && (
                  <div className="mt-5 space-y-1.5">
                    <Progress value={sessionPct} />
                    <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
                      <span>
                        {loggedSetsCount} / {totalTargetSets} target sets logged
                      </span>
                      <span>{sessionPct}%</span>
                    </div>
                  </div>
                )}

                {snapshot && todayTemplate && todayTemplate.weekday !== 0 && (
                  <div className="mt-4 flex flex-col gap-3 border-t border-border pt-4 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
                    <span className="inline-flex items-start gap-2">
                      <Mail className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      {snapshot.reminders.enabled
                        ? `Briefing ${snapshot.reminders.schedule[0]?.time ?? ''} · ${todayTemplate.exercises.length} exercises · ${snapshot.profile.sessionMinutes} min`
                        : 'Gym emails paused · enable them in Plan & Email'}
                    </span>
                    {session && session.status !== 'completed' && (
                      <Button
                        type="button"
                        variant="ghost"
                        className="h-10 justify-start px-0 text-xs sm:h-8 sm:px-3"
                        onClick={() => setFocusMode((current) => !current)}
                      >
                        {focusMode ? <List className="h-4 w-4" /> : <Zap className="h-4 w-4" />}
                        {focusMode ? 'Show full workout' : 'Focus next exercise'}
                      </Button>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>

            {restEndsAt && (
              <Card className="border-emerald-500/50 bg-emerald-500/5">
                <CardContent className="flex items-center justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-emerald-600">
                      <TimerReset className="h-4 w-4" /> Rest · {restExercise}
                    </p>
                    <p className="mt-1 text-4xl font-bold tabular-nums tracking-tight" aria-live="polite">
                      {formatRestTime(restSecondsLeft)}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
                    <Button type="button" variant="outline" className="h-11" onClick={extendRest}>
                      <Clock3 className="h-4 w-4" /> +15s
                    </Button>
                    <Button type="button" variant="ghost" className="h-11" onClick={skipRest}>
                      <SkipForward className="h-4 w-4" /> Skip
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}

            {focusMode && nextExercise && (
              <div className="flex items-center justify-between rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
                <span>Up next · exercise {nextExerciseIndex} of {todayTemplate?.exercises.length}</span>
                <span>{nextExercise.targetSets} sets · {nextExercise.restSeconds}s rest</span>
              </div>
            )}

            {/* Exercise Cards */}
            {todayTemplate?.weekday === 0 ? (
              <Card>
                <CardContent className="py-10 text-center text-xs text-muted-foreground">
                  Rest day. Recover, walk, and prepare for Monday.
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-3">
                {visibleExercises.map((ex) => {
                  const logged =
                    session?.sets.filter(
                      (s) => !s.warmup && (s.exerciseId === ex.id || s.exerciseName.toLowerCase() === ex.name.toLowerCase()),
                    ) ?? [];
                  const val = setInputs[ex.id] ?? { weight: '', reps: '' };
                  const hintInfo = snapshot?.exerciseHints?.[ex.id];

                  return (
                    <Card key={ex.id} id={`gym-exercise-${ex.id}`} className="scroll-mt-32">
                      <CardContent className="p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] font-mono text-muted-foreground">
                                {String(ex.order).padStart(2, '0')}
                              </span>
                              <span className="text-base font-semibold sm:text-sm">{ex.name}</span>
                            </div>
                            <p className="text-xs text-muted-foreground">
                              {ex.muscleGroup} · {ex.targetSets} × {ex.minReps}–{ex.maxReps} reps · {ex.restSeconds}s rest
                            </p>
                            {hintInfo && (
                              <p className="mt-1 text-[11px] font-medium text-emerald-600">
                                Last ({hintInfo.lastDate}): {hintInfo.lastSets} · {hintInfo.hint}
                              </p>
                            )}
                          </div>
                          <Badge variant={logged.length >= ex.targetSets ? 'success' : 'muted'}>
                            {logged.length}/{ex.targetSets} sets
                          </Badge>
                        </div>

                        {logged.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {logged.map((set) => (
                              <span
                                key={set.id}
                                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/60 px-2.5 py-1 text-xs font-medium tabular-nums"
                              >
                                {set.weightKg}kg × {set.reps}
                                <button
                                  type="button"
                                  aria-label="Delete set"
                                  disabled={busy}
                                  onClick={() => postAction({ action: 'delete_set', setId: set.id })}
                                  className="-mr-1 inline-flex h-9 w-9 items-center justify-center text-muted-foreground hover:text-red-600 cursor-pointer"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </span>
                            ))}
                          </div>
                        )}

                        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-end">
                          <label className="space-y-1">
                            <span className="block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Weight · kg</span>
                            <input
                              type="number"
                              inputMode="decimal"
                              min="0"
                              step="0.5"
                              enterKeyHint="next"
                              aria-label={`Weight for ${ex.name} in kilograms`}
                              placeholder={hintInfo ? String(hintInfo.lastWeightKg) : '0'}
                              value={val.weight}
                              onChange={(e) =>
                                setSetInputs((prev) => ({
                                  ...prev,
                                  [ex.id]: { ...val, weight: e.target.value },
                                }))
                              }
                              className="h-12 w-full rounded-lg border border-border bg-background px-3 text-base font-semibold tabular-nums sm:h-9 sm:w-32 sm:text-sm"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Reps</span>
                            <input
                              type="number"
                              inputMode="numeric"
                              min="1"
                              step="1"
                              enterKeyHint="done"
                              aria-label={`Reps for ${ex.name}`}
                              placeholder={hintInfo ? String(hintInfo.lastReps) : String(ex.minReps)}
                              value={val.reps}
                              onChange={(e) =>
                                setSetInputs((prev) => ({
                                  ...prev,
                                  [ex.id]: { ...val, reps: e.target.value },
                                }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && !busy) void handleLogSet(ex);
                              }}
                              className="h-12 w-full rounded-lg border border-border bg-background px-3 text-base font-semibold tabular-nums sm:h-9 sm:w-24 sm:text-sm"
                            />
                          </label>
                          <Button
                            size="sm"
                            variant="default"
                            disabled={busy}
                            className="col-span-2 h-12 text-sm sm:col-span-1 sm:h-9 sm:px-4"
                            onClick={() => handleLogSet(ex)}
                          >
                            <Plus className="h-4 w-4" />
                            {busy
                              ? 'Saving...'
                              : logged.length >= ex.targetSets
                              ? `Extra set ${logged.length + 1}`
                              : `Log set ${logged.length + 1}`}
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            )}
          </TabsContent>

          {/* ── TAB 2: PROGRESS ───────────────────────────────────────────── */}
          <TabsContent value="progress" className="mt-4 space-y-4 sm:mt-6 sm:space-y-6">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <Card>
                <CardContent className="p-4">
                  <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    This Week
                  </p>
                  <p className="mt-1 text-xl font-bold tabular-nums">
                    {snapshot?.trends.completedThisWeek ?? 0} / {snapshot?.trends.plannedThisWeek ?? 6}
                  </p>
                  <p className="text-[11px] text-muted-foreground">sessions</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    Streak
                  </p>
                  <p className="mt-1 text-xl font-bold tabular-nums">
                    {snapshot?.trends.streak ?? 0} {(snapshot?.trends.streak ?? 0) === 1 ? 'day' : 'days'}
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    Weight
                  </p>
                  <p className="mt-1 text-xl font-bold tabular-nums">
                    {snapshot?.profile.currentWeightKg ?? '—'} kg
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    target {snapshot?.profile.targetWeightKg ?? '—'} kg
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    Volume
                  </p>
                  <p className="mt-1 text-xl font-bold tabular-nums">
                    {(snapshot?.trends.totalVolumeKg ?? 0).toLocaleString('en-IN')} kg
                  </p>
                </CardContent>
              </Card>
            </div>

            {/* 7-Day Consistency (Draggable to swap days) */}
            <Card>
              <CardHeader>
                <CardTitle>This Week</CardTitle>
                <CardDescription>Drag any day onto another to swap workouts · Click to open</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-7 gap-2">
                  {(snapshot?.week ?? []).map((day) => {
                    const done = day.sessionStatus === 'completed';
                    const rest = day.template.weekday === 0;
                    const active = day.date === date;
                    const isDragging = dragDate === day.date;
                    const isDropTarget = dragOverDate === day.date && dragDate !== day.date;
                    return (
                      <button
                        key={day.date}
                        type="button"
                        draggable={!busy}
                        onDragStart={(e) => {
                          setDragDate(day.date);
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', day.date);
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          if (dragOverDate !== day.date) setDragOverDate(day.date);
                        }}
                        onDragLeave={() => {
                          if (dragOverDate === day.date) setDragOverDate(null);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          const sourceDate = dragDate || e.dataTransfer.getData('text/plain');
                          setDragDate(null);
                          setDragOverDate(null);
                          if (!sourceDate || sourceDate === day.date) return;
                          const source = snapshot?.week.find((w) => w.date === sourceDate);
                          if (!source) return;
                          void postAction(
                            {
                              action: 'swap_schedule',
                              firstDate: source.date,
                              secondDate: day.date,
                              firstTemplateId: source.template.id,
                              secondTemplateId: day.template.id,
                            },
                            `Swapped ${source.weekday} (${source.template.shortName}) ↔ ${day.weekday} (${day.template.shortName})`,
                          );
                        }}
                        onDragEnd={() => {
                          setDragDate(null);
                          setDragOverDate(null);
                        }}
                        onClick={() => {
                          setDate(day.date);
                          setTab('today');
                        }}
                        className={`flex min-h-14 flex-col items-center justify-center rounded-lg border p-2 text-center transition-all cursor-grab active:cursor-grabbing sm:min-h-0 sm:p-2.5 ${
                          isDropTarget
                            ? 'border-emerald-600 ring-2 ring-emerald-500/30 bg-emerald-500/10 scale-[1.03]'
                            : isDragging
                            ? 'opacity-40 border-dashed border-foreground'
                            : done
                            ? 'border-emerald-500/40 bg-emerald-500/10'
                            : active
                            ? 'border-foreground bg-muted'
                            : 'border-border bg-card hover:bg-muted/50'
                        }`}
                      >
                        <span className="text-[10px] font-medium text-muted-foreground">
                          {day.weekday}
                        </span>
                        <span className="mt-1 text-sm font-bold sm:text-xs">
                          {done ? '✓' : rest ? 'Rest' : day.template.shortName}
                        </span>
                        <span className="mt-0.5 hidden max-w-full truncate text-[10px] text-muted-foreground sm:block">
                          {day.template.name}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </CardContent>
            </Card>

            {/* Quick Weight Log & Trend */}
            <Card>
              <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 space-y-0">
                <div>
                  <CardTitle>Body Weight</CardTitle>
                  <CardDescription>Log today&apos;s morning weight</CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.1"
                    value={weightInput}
                    onChange={(e) => setWeightInput(e.target.value)}
                    placeholder="kg"
                    aria-label="Body weight in kilograms"
                    className="h-11 w-28 rounded-lg border border-border bg-background px-3 text-base tabular-nums sm:h-8 sm:w-24 sm:text-xs"
                  />
                  <Button size="sm" variant="default" disabled={busy} className="h-11 sm:h-8" onClick={handleSaveWeight}>
                    Save Weight
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                {(snapshot?.trends.weight.length ?? 0) > 0 ? (
                  <div className="h-44 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={snapshot?.trends.weight ?? []}>
                        <CartesianGrid stroke="var(--border)" vertical={false} strokeDasharray="3 3" />
                        <XAxis
                          dataKey="date"
                          tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          domain={['auto', 'auto']}
                          tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          contentStyle={{
                            background: 'var(--card)',
                            border: '1px solid var(--border)',
                            borderRadius: '8px',
                            fontSize: '12px',
                          }}
                        />
                        <Line
                          type="monotone"
                          dataKey="value"
                          name="Weight (kg)"
                          stroke="#059669"
                          strokeWidth={2}
                          dot={{ r: 3 }}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    Log your weight above to start tracking your trend.
                  </p>
                )}
              </CardContent>
            </Card>

            {/* Personal Records */}
            <Card>
              <CardHeader className="flex-row items-center justify-between space-y-0">
                <div>
                  <CardTitle>Personal Records</CardTitle>
                  <CardDescription>Your best logged sets</CardDescription>
                </div>
                <Trophy className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                {(snapshot?.personalRecords.length ?? 0) > 0 ? (
                  <div className="divide-y divide-border">
                    {snapshot?.personalRecords.slice(0, 10).map((pr) => (
                      <div
                        key={pr.exerciseName}
                        className="flex items-center justify-between py-2.5 text-xs"
                      >
                        <span className="font-medium">{pr.exerciseName}</span>
                        <span className="font-semibold tabular-nums">
                          {pr.weightKg} kg × {pr.reps}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    Log sets in the Today tab to record your first PRs.
                  </p>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* ── TAB 3: PLAN & EMAIL ───────────────────────────────────────── */}
          <TabsContent value="plan" className="mt-4 space-y-4 sm:mt-6 sm:space-y-6">
            {/* Reminders */}
            <Card>
              <CardHeader className="flex-col gap-2 space-y-0 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <CardTitle>Daily Email Briefing</CardTitle>
                  <CardDescription>
                    Full workout, previous loads and targets · delivered 30m before
                  </CardDescription>
                </div>
                <Badge variant={remEnabled ? 'success' : 'muted'} className="self-start sm:self-auto">
                  {remEnabled ? 'Active' : 'Paused'}
                </Badge>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="space-y-1 text-xs">
                    <span className="text-muted-foreground">Start Time</span>
                    <input
                      type="time"
                      value={startTime}
                      onChange={(e) => setStartTime(e.target.value)}
                      className="block h-11 w-full rounded-lg border border-border bg-background px-3 text-base sm:h-9 sm:text-xs"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="text-muted-foreground">Duration (mins)</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={15}
                      max={240}
                      value={sessionMins}
                      onChange={(e) => setSessionMins(e.target.value)}
                      className="block h-11 w-full rounded-lg border border-border bg-background px-3 text-base tabular-nums sm:h-9 sm:text-xs"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="text-muted-foreground">Email</span>
                    <input
                      type="email"
                      autoComplete="email"
                      value={remEmail}
                      onChange={(e) => setRemEmail(e.target.value)}
                      className="block h-11 w-full rounded-lg border border-border bg-background px-3 text-base sm:h-9 sm:text-xs"
                    />
                  </label>
                </div>

                <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
                  <label className="inline-flex min-h-11 items-center gap-2 text-sm cursor-pointer">
                    <input
                      type="checkbox"
                      checked={remEnabled}
                      onChange={(e) => setRemEnabled(e.target.checked)}
                      className="h-5 w-5 accent-emerald-600"
                    />
                    Enable daily email briefings
                  </label>

                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy || !remEmail}
                      className="h-11 flex-1 text-sm sm:h-8 sm:flex-none sm:text-xs"
                      onClick={handleSendTestEmail}
                    >
                      <Mail className="h-4 w-4" />
                      Send Test
                    </Button>
                    <Button
                      variant="default"
                      size="sm"
                      disabled={busy}
                      className="h-11 flex-1 text-sm sm:h-8 sm:flex-none sm:text-xs"
                      onClick={handleSaveReminders}
                    >
                      Save Email
                    </Button>
                  </div>
                </div>

                {snapshot && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Today&apos;s delivery timeline
                    </p>
                    <div className="divide-y divide-border rounded-lg border border-border">
                      {snapshot.reminders.schedule.map((item) => {
                        const delivery = snapshot.reminders.deliveries.find((entry) => entry.slot === item.slot);
                        return (
                          <div key={item.slot} className="flex items-start justify-between gap-3 p-3 text-xs">
                            <div className="min-w-0">
                              <p className="font-semibold tabular-nums">
                                {item.time} · {item.label}
                              </p>
                              <p className="mt-0.5 text-[11px] text-muted-foreground">{item.purpose}</p>
                              {delivery?.error && (
                                <p className="mt-1 text-[11px] text-red-600">{delivery.error}</p>
                              )}
                            </div>
                            <Badge
                              variant={
                                delivery?.status === 'sent'
                                  ? 'success'
                                  : delivery?.status === 'failed'
                                  ? 'warning'
                                  : 'muted'
                              }
                            >
                              {delivery?.status ?? 'Scheduled'}
                            </Badge>
                          </div>
                        );
                      })}
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Delivery requires the app scheduler or an external cron hitting{' '}
                      <code className="rounded bg-muted px-1 py-0.5">/api/cron/tick</code> every 5
                      minutes. Test first, then trust it.
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Weekly Split Editor */}
            <Card>
              <CardHeader>
                <CardTitle>Weekly Split</CardTitle>
                <CardDescription>Customize exercises for each training day</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-wrap gap-1.5">
                  {(snapshot?.templates ?? []).map((tpl) => (
                    <Button
                      key={tpl.id}
                      size="sm"
                      className="min-h-10"
                      variant={selectedTemplateId === tpl.id ? 'default' : 'outline'}
                      onClick={() => {
                        setSelectedTemplateId(tpl.id);
                        setEditingExercises(tpl.exercises);
                      }}
                    >
                      {tpl.name}
                    </Button>
                  ))}
                </div>

                {editingExercises.length === 0 ? (
                  <p className="py-4 text-center text-xs text-muted-foreground">
                    Rest day — no exercises scheduled.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {editingExercises.map((ex, idx) => (
                      <div key={ex.id} className="grid grid-cols-12 items-center gap-2">
                        <input
                          value={ex.name}
                          onChange={(e) => {
                            const next = [...editingExercises];
                            next[idx] = { ...ex, name: e.target.value };
                            setEditingExercises(next);
                          }}
                          aria-label="Exercise name"
                          className="col-span-6 h-11 rounded-lg border border-border bg-background px-2.5 text-base sm:h-8 sm:text-xs"
                        />
                        <input
                          type="number"
                          value={ex.targetSets}
                          onChange={(e) => {
                            const next = [...editingExercises];
                            next[idx] = { ...ex, targetSets: Number(e.target.value) || 3 };
                            setEditingExercises(next);
                          }}
                          aria-label="Sets"
                          inputMode="numeric"
                          className="col-span-2 h-11 rounded-lg border border-border bg-background px-2 text-base tabular-nums sm:h-8 sm:text-xs"
                        />
                        <input
                          type="number"
                          value={ex.minReps}
                          onChange={(e) => {
                            const next = [...editingExercises];
                            next[idx] = { ...ex, minReps: Number(e.target.value) || 8 };
                            setEditingExercises(next);
                          }}
                          aria-label="Min reps"
                          inputMode="numeric"
                          className="col-span-2 h-11 rounded-lg border border-border bg-background px-2 text-base tabular-nums sm:h-8 sm:text-xs"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setEditingExercises(editingExercises.filter((_, i) => i !== idx))
                          }
                          className="col-span-2 inline-flex h-11 items-center justify-center rounded-lg border border-border text-muted-foreground hover:text-red-600 cursor-pointer sm:h-8"
                          aria-label="Remove exercise"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}

                    <div className="flex justify-between pt-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-11 sm:h-8"
                        onClick={() =>
                          setEditingExercises([
                            ...editingExercises,
                            {
                              id: crypto.randomUUID(),
                              name: 'New Exercise',
                              muscleGroup: 'General',
                              order: editingExercises.length + 1,
                              targetSets: 3,
                              minReps: 8,
                              maxReps: 12,
                              restSeconds: 90,
                            },
                          ])
                        }
                      >
                        <Dumbbell className="h-3.5 w-3.5" />
                        Add Exercise
                      </Button>

                      <Button
                        size="sm"
                        variant="default"
                        disabled={busy}
                        className="h-11 sm:h-8"
                        onClick={() =>
                          postAction(
                            {
                              action: 'save_template',
                              templateId: selectedTemplateId,
                              exercises: editingExercises,
                            },
                            'Split saved',
                          )
                        }
                      >
                        Save Split
                      </Button>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        {loading && !snapshot && (
          <p className="py-12 text-center text-xs text-muted-foreground">Loading gym...</p>
        )}
      </main>

      {snapshot && todayTemplate?.weekday !== 0 && session?.status !== 'completed' && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card/95 px-3 py-3 shadow-[0_-10px_30px_rgba(0,0,0,0.12)] backdrop-blur-md md:hidden">
          <div className="mx-auto flex max-w-4xl items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                {restEndsAt ? `Rest ${formatRestTime(restSecondsLeft)}` : `${loggedSetsCount}/${totalTargetSets} sets · ${sessionPct}%`}
              </p>
              <p className="truncate text-sm font-semibold">
                {mobileCtaLabel}
              </p>
            </div>

            {!session && (
              <Button
                type="button"
                variant="default"
                disabled={busy}
                className="h-12 px-4 text-sm"
                onClick={handleStartWorkout}
              >
                <Play className="h-4 w-4" />
                Start
              </Button>
            )}

            {session && (
              <>
                {restEndsAt ? (
                  <Button type="button" variant="outline" className="h-12 px-3 text-sm" onClick={skipRest}>
                    Skip
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-12 px-3 text-sm"
                    onClick={() => {
                      setFocusMode(true);
                      window.setTimeout(scrollToNextExercise, 0);
                    }}
                  >
                    <Zap className="h-4 w-4" />
                    Focus
                  </Button>
                )}
                <Button
                  type="button"
                  variant="default"
                  disabled={busy}
                  className="h-12 px-3 text-sm"
                  onClick={handleFinishWorkout}
                >
                  <Check className="h-4 w-4" />
                  Done
                </Button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
