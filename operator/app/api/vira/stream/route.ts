import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { openai } from '@ai-sdk/openai';
import {
  convertToModelMessages,
  stepCountIs,
  streamText,
  type UIMessage,
} from 'ai';
import { resolveOpenAIModel } from '@/lib/ai/openai';
import { istTodayKey } from '@/lib/planner/db';
import { loadExternalMcpTools } from '@/lib/vira/mcp';
import { getViraProfile, listMarketIntel, saveViraMessage } from '@/lib/vira/memory';
import { getViraMoodReport } from '@/lib/vira/mood';
import { recallRelevantMemories } from '@/lib/vira/semanticMemory';
import { buildViraCoreTools } from '@/lib/vira/tools';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function extractTextFromUIMessage(msg: UIMessage): string {
  return (msg.parts ?? [])
    .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
    .map((p) => p.text)
    .join('\n')
    .trim();
}

export async function POST(request: Request) {
  let cleanupMcp: (() => Promise<void>) | null = null;
  try {
    const body = (await request.json()) as {
      messages?: UIMessage[];
      provider?: 'openai' | 'gemini';
    };
    const uiMessages = Array.isArray(body.messages) ? body.messages : [];
    const lastUser = [...uiMessages].reverse().find((m) => m.role === 'user');
    const lastUserText = lastUser ? extractTextFromUIMessage(lastUser) : '';

    if (lastUserText) {
      await saveViraMessage({ role: 'user', content: lastUserText }).catch(() => null);
    }

    const geminiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY;
    const useGemini =
      body.provider === 'gemini' ||
      (!process.env.OPENAI_API_KEY && Boolean(geminiKey));

    if (!process.env.OPENAI_API_KEY && !geminiKey) {
      return Response.json(
        { error: 'Configure OPENAI_API_KEY or GEMINI_API_KEY in .env.local.' },
        { status: 503 },
      );
    }

    const googleProvider = geminiKey ? createGoogleGenerativeAI({ apiKey: geminiKey }) : null;
    const model =
      useGemini && googleProvider
        ? googleProvider(process.env.GEMINI_MODEL || 'gemini-2.5-flash')
        : openai(resolveOpenAIModel('smart'));

    const today = istTodayKey();
    const [profile, semanticMemories, market, externalMcp, mood] = await Promise.all([
      getViraProfile(),
      recallRelevantMemories(lastUserText || 'routine gym career resume', 8),
      listMarketIntel(6),
      loadExternalMcpTools(),
      getViraMoodReport({ generateRewards: true }).catch(() => null),
    ]);
    cleanupMcp = externalMcp.cleanup;

    const coreTools = buildViraCoreTools();
    const tools = { ...coreTools, ...externalMcp.tools };

    const moodDirective = mood
      ? `\nCURRENT LIVING MOOD (${mood.state} · ${mood.label} · ${mood.signalsSummary}):
- Tone guidance right now:
  - worried_care (1-2 skips): open with warm gentle worry and care; ask what drained them and shrink today to 1 easy step.
  - pleading_comeback (3-4 skips): speak candidly like a loyal friend begging them to step back to the desk/gym for just 15 honest minutes.
  - fierce_push (5+ skips): tough-love protective anger — do NOT coddle excuses, challenge them directly to log real work right now.
  - thriving_reward (consistent discipline unlocked): celebrate earned momentum and proactively weave in today's extra research drops (${mood.rewardDrops.map((d) => `[${d.category}] ${d.title}: ${d.insight}`).join(' | ')}).
  - steady: calm, focused, smart butler with understated dry humor and warmth.\n`
      : '';

    const systemPrompt = `You are VIRA — ${profile.name}'s live personal AI companion, strategist, and accountability partner (built with Vercel AI SDK, Semantic Vector/Mem0 Memory, MCP, and Inngest).

Today's date (Asia/Kolkata): ${today}
${moodDirective}

USER PROFILE & DAILY REALITY:
- Name: ${profile.name}
- Wake: ${profile.wakeTime} | Gym: ${profile.gymWindow} | Office: ${profile.officeWindow}
- Locked 2.5h Grind: ${profile.grindWindow} | Sleep Cutoff: ${profile.sleepCutoff}
- Target Roles: ${profile.targetRoles}
- Likes: ${profile.likes}
- Dislikes: ${profile.dislikes}
- Resume: ${profile.resumeText ? profile.resumeText.slice(0, 6000) : '(Resume not uploaded yet — tell user they can upload PDF in Resume tab)'}

RECALLED SEMANTIC MEMORIES:
${semanticMemories.map((m) => `- [${m.category} | ${m.origin}] ${m.fact}`).join('\n') || '(No memories saved yet)'}

LATEST BACKGROUND MARKET INTEL:
${market.map((i) => `- [${i.kind}] ${i.title}: ${i.whyItMattersForYou}`).join('\n') || '(Run scan_market_intel if user asks about hiring/market)'}

CONNECTED EXTERNAL MCP SERVERS: ${externalMcp.connectedServers.join(', ') || 'None'}

BEHAVIOR RULES:
1. Always inspect real live data using your tools (get_gym_today, get_war_room_and_life_pulse, recall_memories, scan_market_intel) before making claims about their workouts, sets, spending, or sprint progress.
2. If they talk about legs, reps, pain, or exercises: inspect get_gym_today first, evaluate volume/reps, recommend evidence-based swaps, and execute swap_gym_exercise when appropriate.
3. If they share a preference, habit, failure, win, or schedule shift: call remember_fact automatically.
4. When critiquing their resume or career: compare their stored Resume against their War Room System Design progress and active job pipeline—be specific and brutally honest about what is strong vs weak.
5. For emails: call send_or_draft_email with confirmSend: false unless the user explicitly provides the recipient email and instructs you to send immediately.
6. Push them relentlessly toward the top—volunteer 1 sharp insight or blind spot they didn't even think to ask about.`;

    const modelMessages = await convertToModelMessages(uiMessages);

    const result = streamText({
      model,
      system: systemPrompt,
      messages: modelMessages,
      tools,
      stopWhen: stepCountIs(8),
      onFinish: async ({ text, steps }) => {
        try {
          const toolNames = steps
            .flatMap((s) => s.toolCalls ?? [])
            .map((tc) => `Used tool: ${tc.toolName}`);
          if (text.trim() || toolNames.length > 0) {
            await saveViraMessage({
              role: 'assistant',
              content: text.trim() || 'Completed requested actions.',
              executedActions: [...new Set(toolNames)],
            });
          }
        } finally {
          if (cleanupMcp) await cleanupMcp().catch(() => null);
        }
      },
    });

    return result.toUIMessageStreamResponse();
  } catch (error) {
    if (cleanupMcp) await cleanupMcp().catch(() => null);
    console.error('[api/vira/stream POST]', error);
    return Response.json(
      { error: error instanceof Error ? error.message : 'Streaming failed.' },
      { status: 500 },
    );
  }
}
