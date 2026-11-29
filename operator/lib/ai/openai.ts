export type OpenAITier = 'fast' | 'smart';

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
}

/**
 * Shared OpenAI chat completion helper using the user's configured OPENAI_API_KEY.
 * Routes between fast (e.g. gpt-4o-mini) and smart (e.g. gpt-5.4 / gpt-4o) tiers.
 */
export async function callOpenAI(options: OpenAIChatOptions): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is not configured.');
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
}

export async function callOpenAIJson<T>(options: Omit<OpenAIChatOptions, 'jsonMode'>): Promise<T> {
  const raw = await callOpenAI({ ...options, jsonMode: true });
  const cleaned = raw
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  return JSON.parse(cleaned) as T;
}
