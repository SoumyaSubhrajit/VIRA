import { tool, type ToolSet } from 'ai';
import { z } from 'zod';
import { getCareerRoadmap } from '@/lib/careerRoadmap';
import { buildFamilyAiContext } from '@/lib/family/db';
import { getFinanceData } from '@/lib/financeData';
import { applyGymAction, getGymOsSnapshot } from '@/lib/gym/db';
import { createJobApplication, getWarRoomSnapshot, istTodayKey } from '@/lib/planner/db';
import { createTask } from '@/lib/scheduler/db';
import { sendViraEmail } from './brain';
import { getLatestRadarReport, refreshTechRadar } from '@/lib/radar/techRadar';
import { refreshMarketIntel } from './market';
import { listMarketIntel, updateViraProfile } from './memory';
import { recallRelevantMemories, rememberSemanticFact } from './semanticMemory';

export function buildViraCoreTools(): ToolSet {
  return {
    recall_memories: tool({
      description:
        'Semantically search VIRA long-term memories (habits, gym likes/dislikes, past failures, wins, career notes).',
      inputSchema: z.object({
        query: z.string().describe('What topic or preference to recall'),
        topK: z.number().optional(),
      }),
      execute: async ({ query, topK }) => {
        return await recallRelevantMemories(query, topK ?? 8);
      },
    }),

    remember_fact: tool({
      description:
        'Save a permanent fact, habit, workout preference, failure, or win into VIRA semantic memory + Mem0.',
      inputSchema: z.object({
        category: z.enum(['habit', 'gym', 'career', 'preference', 'failure', 'win', 'market']),
        fact: z.string(),
      }),
      execute: async ({ category, fact }) => {
        const saved = await rememberSemanticFact({ category, fact, source: 'vira-tool' });
        return { saved: true, id: saved.id, category: saved.category, fact: saved.fact };
      },
    }),

    update_profile: tool({
      description: 'Update user routine windows, wake time, sleep cutoff, likes, dislikes, or target roles.',
      inputSchema: z.object({
        wakeTime: z.string().optional(),
        gymWindow: z.string().optional(),
        officeWindow: z.string().optional(),
        grindWindow: z.string().optional(),
        sleepCutoff: z.string().optional(),
        targetRoles: z.string().optional(),
        likes: z.string().optional(),
        dislikes: z.string().optional(),
      }),
      execute: async (patch) => {
        const updated = await updateViraProfile(patch);
        return { ok: true, profile: updated };
      },
    }),

    get_gym_today: tool({
      description:
        'Inspect today’s Gym OS workout split, exercises, target sets/reps, progressive overload hints, logged sets, and PRs.',
      inputSchema: z.object({
        date: z.string().optional().describe('YYYY-MM-DD in Asia/Kolkata'),
      }),
      execute: async ({ date }) => {
        const today = date || istTodayKey();
        const gym = await getGymOsSnapshot(today);
        return {
          date: today,
          templateId: gym.todayTemplate.id,
          workoutName: gym.todayTemplate.name,
          focus: gym.todayTemplate.focus,
          exercises: gym.todayTemplate.exercises.map((e) => ({
            id: e.id,
            name: e.name,
            muscleGroup: e.muscleGroup,
            targetSets: e.targetSets,
            minReps: e.minReps,
            maxReps: e.maxReps,
            lastSets: gym.exerciseHints?.[e.id]?.lastSets ?? null,
            overloadHint: gym.exerciseHints?.[e.id]?.hint ?? null,
          })),
          loggedSets: gym.todaySession?.sets ?? [],
          checkIn: gym.todayCheckIn,
          personalRecords: gym.personalRecords.slice(0, 8),
        };
      },
    }),

    swap_gym_exercise: tool({
      description:
        'Replace an exercise (or add a new one) inside a Gym OS workout template (e.g. swap Leg Extension for Bulgarian Split Squat).',
      inputSchema: z.object({
        templateId: z.string().optional().describe('Defaults to today template if omitted'),
        findExerciseName: z.string().describe('Current exercise name (or partial match) to replace, or empty to append'),
        newExerciseName: z.string(),
        muscleGroup: z.string().optional(),
        targetSets: z.number().optional(),
        minReps: z.number().optional(),
        maxReps: z.number().optional(),
      }),
      execute: async ({
        templateId,
        findExerciseName,
        newExerciseName,
        muscleGroup,
        targetSets,
        minReps,
        maxReps,
      }) => {
        const today = istTodayKey();
        const gym = await getGymOsSnapshot(today);
        const tpl =
          (templateId ? gym.templates.find((t) => t.id === templateId) : null) ??
          gym.todayTemplate;
        const needle = findExerciseName.trim().toLowerCase();
        let replaced = false;
        const nextExercises = tpl.exercises.map((ex) => {
          if (!replaced && needle && ex.name.toLowerCase().includes(needle)) {
            replaced = true;
            return {
              id: ex.id,
              name: newExerciseName.trim(),
              muscleGroup: muscleGroup ?? ex.muscleGroup,
              targetSets: targetSets ?? ex.targetSets,
              minReps: minReps ?? ex.minReps,
              maxReps: maxReps ?? ex.maxReps,
              restSeconds: ex.restSeconds,
            };
          }
          return ex;
        });
        if (!replaced) {
          nextExercises.push({
            id: '',
            name: newExerciseName.trim(),
            muscleGroup: muscleGroup ?? 'General',
            targetSets: targetSets ?? 3,
            minReps: minReps ?? 8,
            maxReps: maxReps ?? 12,
            restSeconds: 90,
          });
        }
        await applyGymAction({
          action: 'save_template',
          date: today,
          templateId: tpl.id,
          exercises: nextExercises,
        });
        return {
          ok: true,
          workoutName: tpl.name,
          action: replaced ? `Replaced "${findExerciseName}" with "${newExerciseName}"` : `Added "${newExerciseName}"`,
        };
      },
    }),

    log_gym_set: tool({
      description: 'Log a working set in Gym OS.',
      inputSchema: z.object({
        exerciseName: z.string(),
        weightKg: z.number(),
        reps: z.number(),
        rir: z.number().optional(),
        pain: z.number().optional(),
        warmup: z.boolean().optional(),
      }),
      execute: async ({ exerciseName, weightKg, reps, rir, pain, warmup }) => {
        const today = istTodayKey();
        await applyGymAction({
          action: 'log_set',
          date: today,
          exerciseName,
          weightKg,
          reps,
          rir: rir ?? 2,
          pain: pain ?? 0,
          warmup: warmup ?? false,
        });
        return { ok: true, logged: `${exerciseName}: ${weightKg}kg × ${reps}` };
      },
    }),

    save_gym_checkin: tool({
      description: 'Log bodyweight, sleep hours, protein, or calories in Gym OS.',
      inputSchema: z.object({
        weightKg: z.number().nullable().optional(),
        sleepHours: z.number().nullable().optional(),
        proteinG: z.number().nullable().optional(),
        calories: z.number().nullable().optional(),
      }),
      execute: async (input) => {
        const today = istTodayKey();
        const gym = await getGymOsSnapshot(today);
        await applyGymAction({
          action: 'save_checkin',
          date: today,
          weightKg: input.weightKg ?? gym.todayCheckIn?.weightKg ?? null,
          sleepHours: input.sleepHours ?? gym.todayCheckIn?.sleepHours ?? null,
          proteinG: input.proteinG ?? gym.todayCheckIn?.proteinG ?? null,
          calories: input.calories ?? gym.todayCheckIn?.calories ?? null,
        });
        return { ok: true, date: today };
      },
    }),

    get_war_room_and_life_pulse: tool({
      description:
        'Get War Room 2.5h sprint blocks, Truth Integrity Score, yesterday carryover, System Design progress, Job Switch pipeline, Finance, Career Roadmap, and Family Vault status.',
      inputSchema: z.object({}),
      execute: async () => {
        const today = istTodayKey();
        const [warRoom, career, finance, familyRaw] = await Promise.all([
          getWarRoomSnapshot(today),
          getCareerRoadmap().catch(() => null),
          getFinanceData('default-user').catch(() => null),
          buildFamilyAiContext().catch(() => '{}'),
        ]);
        let familyVault: unknown = {};
        try {
          familyVault = JSON.parse(familyRaw);
        } catch {
          familyVault = {};
        }
        return {
          today,
          warRoomSprint: warRoom.day,
          lifePulse: warRoom.lifePulse,
          latestBrainReport: warRoom.brainReport,
          metrics: warRoom.metrics,
          jobApplications: warRoom.jobApplications.slice(0, 12),
          systemDesignPending: warRoom.systemDesignTopics
            .filter((t) => t.status !== 'interview_ready')
            .slice(0, 6),
          careerRoadmap: career
            ? { goalTitle: career.goalTitle, overallProgressPct: career.overallProgressPct }
            : null,
          finance: finance
            ? {
                month: finance.month,
                totalSpent: finance.totalSpent,
                totalBudget: finance.totalBudget,
                liquidBalance: finance.liquidBalance,
              }
            : null,
          familyVault,
        };
      },
    }),

    log_job_application: tool({
      description: 'Log a job application into the War Room Job Switch tracker.',
      inputSchema: z.object({
        company: z.string(),
        role: z.string(),
        source: z.string().optional(),
        compensation: z.string().optional(),
        url: z.string().optional(),
      }),
      execute: async ({ company, role, source, compensation, url }) => {
        const job = await createJobApplication({
          company,
          role,
          source: source ?? 'VIRA',
          compensation: compensation ?? '',
          url: url ?? '',
          status: 'applied',
        });
        return { ok: true, id: job.id, company: job.company, role: job.role };
      },
    }),

    schedule_task: tool({
      description: 'Schedule a task or reminder in VIRA.',
      inputSchema: z.object({
        title: z.string(),
        date: z.string().optional().describe('YYYY-MM-DD'),
        startTime: z.string().optional().describe('HH:MM 24h format'),
      }),
      execute: async ({ title, date, startTime }) => {
        const taskDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : istTodayKey();
        const hhmm = startTime && /^([01]\d|2[0-3]):[0-5]\d$/.test(startTime) ? startTime : '21:45';
        const task = await createTask({
          title: title.slice(0, 140),
          taskDate,
          startTime: hhmm,
          scheduledAt: new Date(`${taskDate}T${hhmm}:00+05:30`).toISOString(),
          personalityId: 'builder',
          priority: 1,
          reminderMinutes: 10,
          reminderChannel: 'both',
        });
        return { ok: true, id: task.id, title: task.title, date: taskDate, time: hhmm };
      },
    }),

    send_or_draft_email: tool({
      description:
        'Draft an email, or send it immediately via connected Gmail/Resend ONLY when confirmSend is true and recipient email is explicitly given by the user.',
      inputSchema: z.object({
        to: z.string(),
        subject: z.string(),
        body: z.string(),
        confirmSend: z.boolean().describe('Set true ONLY if user explicitly asked to send immediately to a specified email'),
      }),
      execute: async ({ to, subject, body, confirmSend }) => {
        if (!confirmSend) {
          return {
            status: 'draft_ready',
            draft: { to, subject, body },
          };
        }
        const res = await sendViraEmail({ to, subject, body });
        return {
          status: res.sent ? 'sent' : 'failed',
          channel: res.channel,
          error: res.error,
          draft: { to, subject, body, sent: res.sent },
        };
      },
    }),

    scan_market_intel: tool({
      description:
        'Scan live hiring boards, global sector startup scoreboard (Fintech, Insurance, B2B SaaS, E-commerce, etc.), Local LLM builds, and blind-spot signals.',
      inputSchema: z.object({
        forceRefresh: z.boolean().optional(),
      }),
      execute: async ({ forceRefresh }) => {
        const [items, radar] = await Promise.all([
          forceRefresh ? refreshMarketIntel(true) : listMarketIntel(12),
          forceRefresh ? refreshTechRadar().then((r) => r.report) : getLatestRadarReport(),
        ]);
        return { marketIntel: items.slice(0, 10), globalStartupReport: radar };
      },
    }),
  };
}
