import { callLocalOllamaChat, detectLocalOllama, extractCleanJsonText } from './ollama';

export type OpenAITier = 'fast' | 'smart';

const LARGE_TEXT_LOCAL_THRESHOLD = 2_200;

export function resolveOpenAIModel(tier: OpenAITier = 'fast'): string {
  if (tier === 'smart') {
    return (
      process.env.OPENAI_SMART_MODEL ||
      process.env.OPENAI_FINANCE_MODEL ||
      'gpt-4o-mini'
    );
  }
  return (
    process.env.OPENAI_FAST_MODEL ||
    process.env.OPENAI_FINANCE_MODEL ||
    'gpt-4o-mini'
  );
}

export interface OpenAIChatOptions {
  tier?: OpenAITier;
  system: string;
  user: string;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  timeoutMs?: number;
  preferLocal?: boolean;
}

async function tryLocalOllama(options: OpenAIChatOptions): Promise<string | null> {
  const caps = await detectLocalOllama();
  if (!caps.available || !caps.bestTextModel) return null;
  try {
    const content = await callLocalOllamaChat({
      model: caps.bestTextModel,
      system: options.system,
      user: options.user,
      temperature: options.temperature,
      jsonMode: options.jsonMode,
      timeoutMs: Math.max(options.timeoutMs ?? 25_000, 45_000),
    });
    if (options.jsonMode) {
      JSON.parse(extractCleanJsonText(content));
    }
    return content;
  } catch (err) {
    console.warn('[ai/router] Local Ollama fallback failed:', err instanceof Error ? err.message : String(err));
    return null;
  }
}

/**
 * Shared smart LLM router:
 * - Uses local Ollama ($0) FIRST when `preferLocal` is set, prompt text is large (>= 2,200 chars),
 *   or OPENAI_API_KEY is not configured.
 * - Uses OpenAI otherwise, and falls back to local Ollama if OpenAI fails (429/timeout/error).
 */
export async function callOpenAI(options: OpenAIChatOptions): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY;
  const promptChars = options.system.length + options.user.length;
  const localFirst = Boolean(options.preferLocal) || promptChars >= LARGE_TEXT_LOCAL_THRESHOLD || !apiKey;

  if (localFirst) {
    const localOut = await tryLocalOllama(options);
    if (localOut) return localOut;
  }

  if (!apiKey) {
    throw new Error('Neither local Ollama nor OPENAI_API_KEY is available.');
  }

  const model = resolveOpenAIModel(options.tier ?? 'fast');
  const body: Record<string, unknown> = {
    model,
    temperature: options.temperature ?? 0.2,
    messages: [
      { role: 'system', content: options.system },
      { role: 'user', content: options.user },
    ],
  };

  if (options.maxTokens) {
    body.max_tokens = options.maxTokens;
  }
  if (options.jsonMode) {
    body.response_format = { type: 'json_object' };
  }

  try {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(options.timeoutMs ?? 25_000),
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(`OpenAI (${model}) failed (${response.status}): ${errText.slice(0, 200)}`);
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content?.trim();
    if (!content) {
      throw new Error(`Empty response from OpenAI (${model}).`);
    }
    return content;
  } catch (openAiErr) {
    if (!localFirst) {
      const localOut = await tryLocalOllama(options);
      if (localOut) return localOut;
    }
    throw openAiErr;
  }
}

export async function callOpenAIJson<T>(options: Omit<OpenAIChatOptions, 'jsonMode'>): Promise<T> {
  const raw = await callOpenAI({ ...options, jsonMode: true });
  return JSON.parse(extractCleanJsonText(raw)) as T;
}
