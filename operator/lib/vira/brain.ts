import { callOpenAIJson } from '@/lib/ai/openai';
import { getCareerRoadmap } from '@/lib/careerRoadmap';
import { buildFamilyAiContext } from '@/lib/family/db';
import { getFinanceData } from '@/lib/financeData';
import { resolveViraRecipient, sendViraMail, viraAppUrl } from '@/lib/mail/deliver';
import { renderViraEmail, renderViraLetterEmail } from '@/lib/mail/template';
import { applyGymAction, getGymOsSnapshot } from '@/lib/gym/db';
import { createJobApplication, getWarRoomSnapshot, istTodayKey } from '@/lib/planner/db';
import { createTask } from '@/lib/scheduler/db';
import { getLatestRadarReport } from '@/lib/radar/techRadar';
import { refreshMarketIntel } from './market';
import { getViraMoodReport } from './mood';
import {
  addViraMemory,
  getViraProfile,
  listMarketIntel,
  listMcpServers,
  listViraMemories,
  listViraMessages,
  markViraMessageEmailSent,
  saveViraMessage,
  updateViraProfile,
} from './memory';
import type {
  ViraEmailDraft,
  ViraMemoryCategory,
  ViraMessage,
  ViraSnapshot,
} from './types';

export async function sendViraEmail(draft: ViraEmailDraft): Promise<{ sent: boolean; channel: string; error?: string }> {
  const to = draft.to.trim();
  const subject = draft.subject.trim();
  const text = draft.body.trim();
  if (!to || !subject || !text) {
    return { sent: false, channel: 'none', error: 'Recipient, subject, and body are required.' };
  }

  const ownerEmail = (await resolveViraRecipient().catch(() => '')).toLowerCase();
  const isSelfDirected = Boolean(ownerEmail) && to.toLowerCase() === ownerEmail;

  const rendered = isSelfDirected
    ? await renderViraEmail({
        previewText: text.slice(0, 120),
        badge: 'VIRA Dispatch',
        tone: 'blue',
        headline: subject,
        lead: 'Prepared and dispatched from your VIRA desk.',
        sections: [
          {
            title: 'Note',
            paragraphs: text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean),
          },
        ],
        primaryCta: {
          label: 'Continue in VIRA →',
          href: viraAppUrl('/vira'),
        },
      })
    : await renderViraLetterEmail({ subject, body: text });

  const delivered = await sendViraMail({
    to,
    subject,
    text: rendered.text,
    html: rendered.html,
  });

  if (delivered.sent) {
    return {
      sent: true,
      channel: delivered.provider === 'gmail' ? 'Gmail' : 'Resend',
    };
  }

  return {
    sent: false,
    channel: delivered.provider === 'resend' ? 'Resend' : 'none',
    error: delivered.error ?? 'Mail delivery failed.',
  };
}

export async function sendDraftFromMessage(messageId: string, overrideDraft?: ViraEmailDraft): Promise<{
  sent: boolean;
  channel: string;
  error?: string;
}> {
  const messages = await listViraMessages(40);
  const msg = messages.find((m) => m.id === messageId);
  const draft = overrideDraft ?? msg?.emailDraft;
  if (!draft) {
    return { sent: false, channel: 'none', error: 'Email draft not found.' };
  }
  const res = await sendViraEmail(draft);
  if (res.sent && msg) {
    await markViraMessageEmailSent(msg.id);
  }
  return res;
}

export async function getViraSnapshot(): Promise<ViraSnapshot> {
  const [profile, memories, messages, marketIntel, mcpServers, mood] = await Promise.all([
    getViraProfile(),
    listViraMemories(40),
    listViraMessages(30),
    listMarketIntel(20),
    listMcpServers(),
    getViraMoodReport({ generateRewards: true }),
  ]);
  return {
    profile,
    memories,
    messages,
    marketIntel,
    mcpServers,
    mood,
    mem0Connected: Boolean(process.env.MEM0_API_KEY),
    aiConfigured: Boolean(process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY),
  };
}

export async function chatWithVira(userMessage: string): Promise<{
  userEntry: ViraMessage;
  assistantEntry: ViraMessage;
}> {
  const trimmed = userMessage.trim();
  if (!trimmed) throw new Error('Say or type something for VIRA.');

  const userEntry = await saveViraMessage({ role: 'user', content: trimmed });

  if (!process.env.OPENAI_API_KEY) {
    const assistantEntry = await saveViraMessage({
      role: 'assistant',
      content:
        'OPENAI_API_KEY is not configured yet. Add it in .env.local so VIRA can analyze your resume, Gym OS, War Room, and live market intel.',
    });
    return { userEntry, assistantEntry };
  }

  const today = istTodayKey();
  const [profile, memories, recentMsgs, gym, warRoom, roadmap, finance, familyRaw, market, radarReport, mood] =
    await Promise.all([
      getViraProfile(),
      listViraMemories(35),
      listViraMessages(14),
      getGymOsSnapshot(today).catch(() => null),
      getWarRoomSnapshot(today).catch(() => null),
      getCareerRoadmap().catch(() => null),
      getFinanceData('default-user').catch(() => null),
      buildFamilyAiContext().catch(() => '{}'),
      listMarketIntel(12),
      getLatestRadarReport().catch(() => null),
      getViraMoodReport({ generateRewards: true }).catch(() => null),
    ]);

  let familyContext: unknown = {};
  try {
    familyContext = JSON.parse(familyRaw);
  } catch {
    familyContext = {};
  }

  const context = {
    today,
    profile: {
      name: profile.name,
      wakeTime: profile.wakeTime,
      gymWindow: profile.gymWindow,
      officeWindow: profile.officeWindow,
      grindWindow: profile.grindWindow,
      sleepCutoff: profile.sleepCutoff,
      targetRoles: profile.targetRoles,
      likes: profile.likes,
      dislikes: profile.dislikes,
      resumeText: profile.resumeText ? profile.resumeText.slice(0, 6000) : '(Resume not uploaded yet)',
    },
    longTermMemories: memories.map((m) => `[${m.category}] ${m.fact}`),
    gymToday: gym
      ? {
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
            hint: gym.exerciseHints?.[e.id]?.hint ?? null,
            lastSets: gym.exerciseHints?.[e.id]?.lastSets ?? null,
          })),
          loggedSetsToday: gym.todaySession?.sets ?? [],
          checkInToday: gym.todayCheckIn,
          personalRecords: gym.personalRecords.slice(0, 8),
        }
      : null,
    warRoom: warRoom
      ? {
          todaySprint: warRoom.day,
          lifePulse: warRoom.lifePulse,
          latestBrainReport: warRoom.brainReport,
          metrics: warRoom.metrics,
          jobApplications: warRoom.jobApplications.slice(0, 10),
          systemDesignPending: warRoom.systemDesignTopics
            .filter((t) => t.status !== 'interview_ready')
            .slice(0, 6)
            .map((t) => ({ id: t.id, title: t.title, status: t.status })),
        }
      : null,
    careerRoadmap: roadmap
      ? {
          goalTitle: roadmap.goalTitle,
          overallProgressPct: roadmap.overallProgressPct,
          activeStageId: roadmap.activeStageId,
        }
      : null,
    finance: finance
      ? {
          month: finance.month,
          totalSpent: finance.totalSpent,
          totalBudget: finance.totalBudget,
          liquidBalance: finance.liquidBalance,
        }
      : null,
    familyVault: familyContext,
    marketIntel: market.slice(0, 10),
    globalStartupReport: radarReport
      ? {
          siliconValleyShift: radarReport.siliconValleyShift,
          industryBoom: radarReport.industryBoom,
          localLlmBuilds: radarReport.localLlmBuilds,
          whereYouStand: radarReport.whereYouStand,
        }
      : null,
    viraEmotionalState: mood,
  };

  const moodPersonaRule = mood
    ? `\nCURRENT LIVING RELATIONSHIP MOOD (${mood.state} — ${mood.signalsSummary}):
- Adapt your human tone right now to match "${mood.label}":
  - If worried_care (1-2 skips): sound gently concerned with extra warmth, check on sleep/stress/load, guide toward one tiny achievable step.
  - If pleading_comeback (3-4 skips): drop polished formality and ask personally from the heart for them to come back for even 15 minutes today.
  - If fierce_push (5+ skips): protective tough-love anger — call out avoidance bluntly, reject excuses, challenge them to start ONE block immediately.
  - If thriving_reward (daily discipline unlocked): show genuine pride + share unlocked deep knowledge/market research drops (${mood.rewardDrops.map((d) => d.title).join('; ')}).
  - If steady: focused, sharp, calm butler with dry wit & genuine care.\n`
    : '';

  const ai = await callOpenAIJson<{
    reply?: string;
    actions?: Array<Record<string, unknown>>;
  }>({
    tier: 'smart',
    temperature: 0.3,
    timeoutMs: 40_000,
    system: `You are VIRA — the user's live personal AI companion, strategist, and accountability partner.
You behave like a hyper-sharp, trustworthy human right-hand assistant who knows EVERYTHING in their life and actively pushes them to the top.
${moodPersonaRule}

You deeply know:
- Their exact daily clock (wake time, gym window, 11:30–20:30 office job, 2.5h daily grind, sleep cutoff), likes, dislikes, habits, wins, and failures.
- Their full Resume (stored in profile.resumeText) and career target (fast job switch + System Design + Silicon Valley post-SaaS founder goal).
- Every exercise, set, rep, PR, and pain signal in Gym OS. If they ask about legs/reps/exercises, evaluate their actual template exercises & sets and recommend better swaps—and execute swap_gym_exercise if they ask or confirm!
- Live market & hiring signals in marketIntel (who is hiring, IPOs/public moves, startup ideas, blind spots). Volunteer sharp insights they didn't even know to ask about!
- Finance, Family Vault (Mom/Dad govt pension & bonds), and War Room truth scores.

Available actions you can include in "actions" array (use only when genuinely helpful/requested):
1) {"type":"remember_fact","category":"habit"|"gym"|"career"|"preference"|"failure"|"win"|"market","fact":"concise permanent fact to remember"}
2) {"type":"update_profile","wakeTime":"...","likes":"...","dislikes":"...","targetRoles":"..."}
3) {"type":"swap_gym_exercise","templateId":"...","findExerciseName":"exact or partial current exercise name","newExerciseName":"...","muscleGroup":"...","targetSets":number,"minReps":number,"maxReps":number}
4) {"type":"log_gym_set","exerciseName":"...","weightKg":number,"reps":number,"rir":number,"pain":number,"warmup":boolean}
5) {"type":"save_gym_checkin","weightKg":number|null,"sleepHours":number|null,"proteinG":number|null,"calories":number|null}
6) {"type":"log_job_application","company":"...","role":"...","source":"...","compensation":"...","url":"..."}
7) {"type":"create_task","title":"...","date":"YYYY-MM-DD","startTime":"HH:MM"}
8) {"type":"draft_email","to":"email@example.com","subject":"...","body":"..."}  (Note: NEVER fabricate an email address; if user didn't give recipient email, ask or leave draft ready for them to fill in; only propose draft_email when they ask to email someone or send something.)
9) {"type":"run_market_scan"}

Return STRICT JSON:
{
  "reply": "Natural, direct, deeply informed human-assistant response (cite real numbers/exercises/resume bullets/market signals; push them forward; call out BS when needed; tell them 1 thing they should know).",
  "actions": [ ... ]
}`,
    user: JSON.stringify({
      conversationHistory: recentMsgs.map((m) => ({ role: m.role, content: m.content })),
      currentUserMessage: trimmed,
      liveSystemContext: context,
    }),
  });

  const executedActions: string[] = [];
  let emailDraft: ViraEmailDraft | null = null;

  for (const act of ai.actions ?? []) {
    const type = String(act.type ?? '');
    try {
      if (type === 'remember_fact' && typeof act.fact === 'string' && act.fact.trim()) {
        const cat = String(act.category ?? 'habit') as ViraMemoryCategory;
        await addViraMemory({ category: cat, fact: act.fact, source: 'vira-brain' });
        executedActions.push(`Remembered [${cat}]: ${act.fact.slice(0, 90)}`);
      } else if (type === 'update_profile') {
        await updateViraProfile({
          wakeTime: typeof act.wakeTime === 'string' ? act.wakeTime : undefined,
          likes: typeof act.likes === 'string' ? act.likes : undefined,
          dislikes: typeof act.dislikes === 'string' ? act.dislikes : undefined,
          targetRoles: typeof act.targetRoles === 'string' ? act.targetRoles : undefined,
        });
        executedActions.push('Updated VIRA personal profile');
      } else if (type === 'swap_gym_exercise' && gym) {
        const templateId = String(act.templateId || gym.todayTemplate.id);
        const tpl = gym.templates.find((t) => t.id === templateId) ?? gym.todayTemplate;
        const findNeedle = String(act.findExerciseName ?? '').toLowerCase();
        const newName = String(act.newExerciseName ?? '').trim();
        if (tpl && newName) {
          let replaced = false;
          const updatedExercises = tpl.exercises.map((ex) => {
            if (!replaced && findNeedle && ex.name.toLowerCase().includes(findNeedle)) {
              replaced = true;
              return {
                id: ex.id,
                name: newName,
                muscleGroup: String(act.muscleGroup ?? ex.muscleGroup),
                targetSets: Number(act.targetSets) || ex.targetSets,
                minReps: Number(act.minReps) || ex.minReps,
                maxReps: Number(act.maxReps) || ex.maxReps,
                restSeconds: ex.restSeconds,
              };
            }
            return ex;
          });
          if (!replaced) {
            updatedExercises.push({
              id: '',
              name: newName,
              muscleGroup: String(act.muscleGroup ?? 'General'),
              targetSets: Number(act.targetSets) || 3,
              minReps: Number(act.minReps) || 8,
              maxReps: Number(act.maxReps) || 12,
              restSeconds: 90,
            });
          }
          await applyGymAction({
            action: 'save_template',
            date: today,
            templateId: tpl.id,
            exercises: updatedExercises,
          });
          executedActions.push(
            replaced
              ? `Gym OS (${tpl.name}): swapped "${act.findExerciseName}" → "${newName}"`
              : `Gym OS (${tpl.name}): added "${newName}"`,
          );
        }
      } else if (type === 'log_gym_set') {
        const exerciseName = String(act.exerciseName ?? '').trim();
        const weightKg = Number(act.weightKg ?? 0);
        const reps = Number(act.reps ?? 0);
        if (exerciseName && reps > 0) {
          await applyGymAction({
            action: 'log_set',
            date: today,
            exerciseName,
            weightKg,
            reps,
            rir: Number(act.rir ?? 2),
            pain: Number(act.pain ?? 0),
            warmup: Boolean(act.warmup ?? false),
          });
          executedActions.push(`Logged Gym set: ${exerciseName} ${weightKg}kg × ${reps}`);
        }
      } else if (type === 'save_gym_checkin') {
        await applyGymAction({
          action: 'save_checkin',
          date: today,
          weightKg: act.weightKg ?? gym?.todayCheckIn?.weightKg ?? null,
          sleepHours: act.sleepHours ?? gym?.todayCheckIn?.sleepHours ?? null,
          proteinG: act.proteinG ?? gym?.todayCheckIn?.proteinG ?? null,
          calories: act.calories ?? gym?.todayCheckIn?.calories ?? null,
        });
        executedActions.push('Updated Gym daily check-in');
      } else if (type === 'log_job_application') {
        const company = String(act.company ?? '').trim();
        const role = String(act.role ?? '').trim();
        if (company && role) {
          await createJobApplication({
            company,
            role,
            source: typeof act.source === 'string' ? act.source : 'VIRA',
            compensation: typeof act.compensation === 'string' ? act.compensation : '',
            url: typeof act.url === 'string' ? act.url : '',
            status: 'applied',
          });
          executedActions.push(`Logged job application: ${company} — ${role}`);
        }
      } else if (type === 'create_task') {
        const title = String(act.title ?? '').trim();
        if (title) {
          const taskDate =
            typeof act.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(act.date)
              ? act.date
              : today;
          const startTime =
            typeof act.startTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(act.startTime)
              ? act.startTime
              : '21:45';
          await createTask({
            title: title.slice(0, 140),
            taskDate,
            startTime,
            scheduledAt: new Date(`${taskDate}T${startTime}:00+05:30`).toISOString(),
            personalityId: 'builder',
            priority: 1,
            reminderMinutes: 10,
            reminderChannel: 'both',
          });
          executedActions.push(`Scheduled task: "${title}" (${taskDate} ${startTime})`);
        }
      } else if (type === 'draft_email') {
        emailDraft = {
          to: String(act.to ?? '').trim(),
          subject: String(act.subject ?? '').trim(),
          body: String(act.body ?? '').trim(),
          sent: false,
        };
        executedActions.push(`Prepared email draft to ${emailDraft.to || '(enter email)'}`);
      } else if (type === 'run_market_scan') {
        await refreshMarketIntel(true);
        executedActions.push('Refreshed live market & hiring intelligence');
      }
    } catch (err) {
      executedActions.push(
        `Action ${type} note: ${err instanceof Error ? err.message : 'skipped'}`,
      );
    }
  }

  const assistantEntry = await saveViraMessage({
    role: 'assistant',
    content: String(ai.reply ?? 'Ready.').trim(),
    executedActions,
    emailDraft,
  });

  return { userEntry, assistantEntry };
}
