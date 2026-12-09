import { NextRequest, NextResponse } from 'next/server';
import {
  askSecondBrain,
  generateDailySprintPlan,
  generateSystemDesignDrill,
  runSecondBrainAnalysis,
  stressTestStartupIdea,
} from '@/lib/planner/ai';
import {
  autoSchedulePlannerGoals,
  createPlannerGoal,
  createPlannerKeyResult,
  createJobApplication,
  createStartupIdea,
  deletePlannerGoal,
  deletePlannerKeyResult,
  deleteJobApplication,
  deleteStartupIdea,
  getWarRoomSnapshot,
  istTodayKey,
  updatePlannerGoal,
  updatePlannerKeyResult,
  updateJobApplicationStatus,
  updateSystemDesignTopic,
  updateWarRoomDay,
} from '@/lib/planner/db';
import type {
  JobApplicationStatus,
  SprintOutcome,
  SystemDesignStatus,
} from '@/lib/planner/types';
import { createTask, deleteTask, getTask, setDayPlanLocked, updateTask } from '@/lib/scheduler/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const requestedDate = request.nextUrl.searchParams.get('date') ?? undefined;
    const date =
      requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
        ? requestedDate
        : istTodayKey();
    const snapshot = await getWarRoomSnapshot(date);
    return NextResponse.json(snapshot);
  } catch (error) {
    console.error('[api/planner GET]', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to load War Room.' },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const action = String(body.action ?? '');
    const date =
      typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date)
        ? body.date
        : istTodayKey();

    if (action === 'update_day') {
      const patch = (body.patch ?? {}) as {
        targetMinutes?: number;
        loggedMinutes?: number;
        block1Title?: string;
        block1Minutes?: number;
        block1Done?: boolean;
        block1Proof?: string;
        block2Title?: string;
        block2Minutes?: number;
        block2Done?: boolean;
        block2Proof?: string;
        block3Title?: string;
        block3Minutes?: number;
        block3Done?: boolean;
        block3Proof?: string;
        outcome?: SprintOutcome;
        shippedNote?: string;
        tomorrowLock?: string;
      };

      const snap = await getWarRoomSnapshot(date);
      const nextB1Proof = (patch.block1Proof ?? snap.day.block1Proof).trim();
      const nextB2Proof = (patch.block2Proof ?? snap.day.block2Proof).trim();
      const nextB3Proof = (patch.block3Proof ?? snap.day.block3Proof).trim();

      if (patch.block1Done === true && !nextB1Proof && snap.lifePulse.topicsUpdatedToday === 0) {
        return NextResponse.json(
          { error: 'Proof required: write 1 line on what System Design architecture/trade-off you solved (or update a System Design topic) before marking Block 1 Done.' },
          { status: 400 },
        );
      }
      if (patch.block2Done === true && !nextB2Proof && snap.day.loggedMinutes < 30) {
        return NextResponse.json(
          { error: 'Proof required: write what code/artifact you built (or log at least 30m on the sprint timer) before marking Block 2 Done.' },
          { status: 400 },
        );
      }
      if (patch.block3Done === true && !nextB3Proof && snap.lifePulse.jobsAppliedToday === 0) {
        return NextResponse.json(
          { error: 'Proof required: log at least 1 job application today (or enter specific outreach/YC note proof) before marking Block 3 Done.' },
          { status: 400 },
        );
      }

      const day = await updateWarRoomDay(date, patch);
      return NextResponse.json({ ok: true, day });
    }

    if (action === 'run_brain_audit') {
      const report = await runSecondBrainAnalysis(date);
      return NextResponse.json({ ok: true, report });
    }

    if (action === 'ask_brain') {
      const question = String(body.question ?? '');
      const answer = await askSecondBrain(question);
      return NextResponse.json({ ok: true, answer });
    }

    if (action === 'ai_plan_day') {
      const hint = typeof body.hint === 'string' ? body.hint : undefined;
      const plan = await generateDailySprintPlan(hint);
      const day = await updateWarRoomDay(date, {
        block1Title: plan.block1Title,
        block2Title: plan.block2Title,
        block3Title: plan.block3Title,
      });
      return NextResponse.json({ ok: true, day, rationale: plan.rationale });
    }

    if (action === 'create_task') {
      const title = String(body.title ?? '').trim();
      if (!title) return NextResponse.json({ error: 'Task title is required.' }, { status: 400 });
      const startTime =
        typeof body.startTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(body.startTime)
          ? body.startTime
          : '22:00';
      const task = await createTask({
        title: title.slice(0, 140),
        details: typeof body.details === 'string' ? body.details : '',
        taskDate: date,
        startTime,
        scheduledAt: new Date(`${date}T${startTime}:00+05:30`).toISOString(),
        personalityId: 'builder',
        priority: 1,
        reminderMinutes: 10,
        reminderChannel: 'both',
      });
      await setDayPlanLocked(date, true).catch(() => null);
      return NextResponse.json({ ok: true, task });
    }

    if (action === 'create_goal') {
      const title = String(body.title ?? '').trim();
      const deadline = String(body.deadline ?? '').trim();
      if (!title) return NextResponse.json({ error: 'Goal title is required.' }, { status: 400 });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(deadline)) {
        return NextResponse.json({ error: 'Goal deadline must be YYYY-MM-DD.' }, { status: 400 });
      }
      const goal = await createPlannerGoal({
        title,
        why: typeof body.why === 'string' ? body.why : '',
        deadline,
        priority: [1, 2, 3].includes(Number(body.priority)) ? Number(body.priority) as 1 | 2 | 3 : 2,
        successMetric: typeof body.successMetric === 'string' ? body.successMetric : '',
        targetValue: Number(body.targetValue ?? 100),
        currentValue: Number(body.currentValue ?? 0),
        confidence: Number(body.confidence ?? 0.6),
      });
      return NextResponse.json({ ok: true, goal });
    }

    if (action === 'update_goal') {
      const id = String(body.id ?? '');
      if (!id) return NextResponse.json({ error: 'Goal ID is required.' }, { status: 400 });
      if (
        body.deadline !== undefined &&
        (typeof body.deadline !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.deadline))
      ) {
        return NextResponse.json({ error: 'Goal deadline must be YYYY-MM-DD.' }, { status: 400 });
      }
      const goal = await updatePlannerGoal(id, {
        title: typeof body.title === 'string' ? body.title : undefined,
        why: typeof body.why === 'string' ? body.why : undefined,
        deadline: typeof body.deadline === 'string' ? body.deadline : undefined,
        priority: [1, 2, 3].includes(Number(body.priority)) ? Number(body.priority) as 1 | 2 | 3 : undefined,
        successMetric: typeof body.successMetric === 'string' ? body.successMetric : undefined,
        targetValue: Number.isFinite(Number(body.targetValue)) ? Number(body.targetValue) : undefined,
        currentValue: Number.isFinite(Number(body.currentValue)) ? Number(body.currentValue) : undefined,
        confidence: Number.isFinite(Number(body.confidence)) ? Number(body.confidence) : undefined,
        status:
          typeof body.status === 'string' && ['active', 'paused', 'done'].includes(body.status)
            ? body.status as 'active' | 'paused' | 'done'
            : undefined,
      });
      return NextResponse.json({ ok: true, goal });
    }

    if (action === 'delete_goal') {
      const id = String(body.id ?? '');
      if (!id) return NextResponse.json({ error: 'Goal ID is required.' }, { status: 400 });
      await deletePlannerGoal(id);
      return NextResponse.json({ ok: true });
    }

    if (action === 'create_kr') {
      const goalId = String(body.goalId ?? '');
      const title = String(body.title ?? '').trim();
      if (!goalId || !title) {
        return NextResponse.json({ error: 'Goal ID and key result title are required.' }, { status: 400 });
      }
      const keyResult = await createPlannerKeyResult({
        goalId,
        title,
        metricType: typeof body.metricType === 'string' ? body.metricType as 'count' | 'percent' | 'boolean' | 'currency' | 'duration' : 'count',
        unit: typeof body.unit === 'string' ? body.unit : '',
        baseline: Number(body.baseline ?? 0),
        target: Number(body.target ?? 1),
        current: Number(body.current ?? 0),
        estimatedMinutes: Number(body.estimatedMinutes ?? 60),
        energy: typeof body.energy === 'string' ? body.energy as 'low' | 'medium' | 'high' : 'medium',
        taskTemplate: typeof body.taskTemplate === 'string' ? body.taskTemplate : title,
      });
      return NextResponse.json({ ok: true, keyResult });
    }

    if (action === 'update_kr') {
      const id = String(body.id ?? '');
      if (!id) return NextResponse.json({ error: 'Key result ID is required.' }, { status: 400 });
      const keyResult = await updatePlannerKeyResult(id, {
        title: typeof body.title === 'string' ? body.title : undefined,
        metricType: typeof body.metricType === 'string' ? body.metricType as 'count' | 'percent' | 'boolean' | 'currency' | 'duration' : undefined,
        unit: typeof body.unit === 'string' ? body.unit : undefined,
        baseline: Number.isFinite(Number(body.baseline)) ? Number(body.baseline) : undefined,
        target: Number.isFinite(Number(body.target)) ? Number(body.target) : undefined,
        current: Number.isFinite(Number(body.current)) ? Number(body.current) : undefined,
        estimatedMinutes: Number.isFinite(Number(body.estimatedMinutes)) ? Number(body.estimatedMinutes) : undefined,
        energy: typeof body.energy === 'string' ? body.energy as 'low' | 'medium' | 'high' : undefined,
        taskTemplate: typeof body.taskTemplate === 'string' ? body.taskTemplate : undefined,
        status: typeof body.status === 'string' ? body.status as 'active' | 'paused' | 'done' : undefined,
      });
      return NextResponse.json({ ok: true, keyResult });
    }

    if (action === 'delete_kr') {
      const id = String(body.id ?? '');
      if (!id) return NextResponse.json({ error: 'Key result ID is required.' }, { status: 400 });
      await deletePlannerKeyResult(id);
      return NextResponse.json({ ok: true });
    }

    if (action === 'auto_schedule_goals') {
      const result = await autoSchedulePlannerGoals(date);
      return NextResponse.json({ ok: true, ...result });
    }

    if (action === 'toggle_task') {
      const id = String(body.id ?? '');
      if (!id) return NextResponse.json({ error: 'Task ID is required.' }, { status: 400 });
      const existing = await getTask(id);
      if (!existing) return NextResponse.json({ error: 'Task not found.' }, { status: 404 });
      const nextStatus = existing.status === 'completed' ? 'planned' : 'completed';
      const task = await updateTask(id, { status: nextStatus });
      return NextResponse.json({ ok: true, task });
    }

    if (action === 'delete_task') {
      const id = String(body.id ?? '');
      if (!id) return NextResponse.json({ error: 'Task ID is required.' }, { status: 400 });
      await deleteTask(id);
      return NextResponse.json({ ok: true });
    }

    if (action === 'update_topic') {
      const id = String(body.id ?? '');
      if (!id) return NextResponse.json({ error: 'Topic ID is required.' }, { status: 400 });
      const topic = await updateSystemDesignTopic(id, {
        status: body.status as SystemDesignStatus | undefined,
        notes: typeof body.notes === 'string' ? body.notes : undefined,
      });
      return NextResponse.json({ ok: true, topic });
    }

    if (action === 'drill_topic') {
      const title = String(body.title ?? '');
      const stackMapping = String(body.stackMapping ?? '');
      const tradeoffs = String(body.tradeoffs ?? '');
      if (!title) return NextResponse.json({ error: 'Topic title required.' }, { status: 400 });
      const drill = await generateSystemDesignDrill({ title, stackMapping, tradeoffs });
      return NextResponse.json({ ok: true, drill });
    }

    if (action === 'create_job') {
      const job = await createJobApplication({
        company: String(body.company ?? ''),
        role: String(body.role ?? ''),
        source: String(body.source ?? 'LinkedIn'),
        stack: String(body.stack ?? 'C# / .NET / Python'),
        compensation: String(body.compensation ?? ''),
        url: String(body.url ?? ''),
        status: (body.status as JobApplicationStatus) ?? 'applied',
        notes: String(body.notes ?? ''),
      });
      return NextResponse.json({ ok: true, job });
    }

    if (action === 'update_job') {
      const id = String(body.id ?? '');
      const status = body.status as JobApplicationStatus;
      if (!id || !status) return NextResponse.json({ error: 'Job ID and status required.' }, { status: 400 });
      await updateJobApplicationStatus(
        id,
        status,
        typeof body.notes === 'string' ? body.notes : undefined,
      );
      return NextResponse.json({ ok: true });
    }

    if (action === 'delete_job') {
      const id = String(body.id ?? '');
      if (!id) return NextResponse.json({ error: 'Job ID required.' }, { status: 400 });
      await deleteJobApplication(id);
      return NextResponse.json({ ok: true });
    }

    if (action === 'stress_test_idea') {
      const title = String(body.title ?? '').trim();
      const domain = String(body.domain ?? 'AI-Native Services').trim();
      const painPoint = String(body.painPoint ?? '').trim();
      if (!title || !painPoint) {
        return NextResponse.json({ error: 'Enter an idea title and the workflow pain point.' }, { status: 400 });
      }

      let evalResult = {
        outcomeModel: 'Save outcome pricing model manually (add OPENAI_API_KEY for AI stress testing).',
        moatScore: 5,
        aiVerdict: 'AI evaluation unavailable (OPENAI_API_KEY not configured).',
      };

      if (process.env.OPENAI_API_KEY) {
        evalResult = await stressTestStartupIdea({ title, domain, painPoint });
      }

      const idea = await createStartupIdea({
        title,
        domain,
        painPoint,
        outcomeModel: evalResult.outcomeModel,
        aiVerdict: evalResult.aiVerdict,
        moatScore: evalResult.moatScore,
      });
      return NextResponse.json({ ok: true, idea });
    }

    if (action === 'delete_idea') {
      const id = String(body.id ?? '');
      if (!id) return NextResponse.json({ error: 'Idea ID required.' }, { status: 400 });
      await deleteStartupIdea(id);
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
  } catch (error) {
    console.error('[api/planner POST]', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'War Room request failed.' },
      { status: 400 },
    );
  }
}
