export type FinanceAiProvider = 'openai' | 'gemini';

export type FinanceAiConfig = {
  provider: FinanceAiProvider;
  apiKey: string;
  model: string;
};

export type FinanceAiRequest = {
  system: string;
  user: string;
  /** Ask for a JSON object when the provider supports a JSON response mode. */
  json?: boolean;
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
};

function usableKey(value: string | undefined): string | null {
  const key = value?.trim();
  if (!key || key.length < 20) return null;
  if (/^(your|replace|changeme|example)[_-]/i.test(key)) return null;
  if (/_here$/i.test(key)) return null;
  return key;
}

/** OpenAI is preferred; Gemini is the fallback key that already powers VIRA. */
function financeAiConfigs(): FinanceAiConfig[] {
  const configs: FinanceAiConfig[] = [];

  const openaiKey = usableKey(process.env.OPENAI_API_KEY);
  if (openaiKey) {
    configs.push({
      provider: 'openai',
      apiKey: openaiKey,
      model: process.env.OPENAI_FINANCE_MODEL?.trim() || 'gpt-4o-mini',
    });
  }

  const geminiKey = usableKey(
    process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY,
  );
  if (geminiKey) {
    configs.push({
      provider: 'gemini',
      apiKey: geminiKey,
      model: process.env.GEMINI_FINANCE_MODEL?.trim() || 'gemini-2.0-flash',
    });
  }

  return configs;
}

export function getFinanceAiConfig(): FinanceAiConfig | null {
  return financeAiConfigs()[0] ?? null;
}

export function financeAiConfigured(): boolean {
  return financeAiConfigs().length > 0;
}

type GeminiResponse = {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
    finishReason?: string;
  }>;
  promptFeedback?: { blockReason?: string };
  error?: { message?: string };
};

type OpenAiChatResponse = {
  choices?: Array<{ message?: { content?: string } }>;
  error?: { message?: string };
};

type OpenAiResponsesResponse = {
  status?: string;
  incomplete_details?: { reason?: string };
  output?: Array<{ content?: Array<{ type?: string; text?: string }> }>;
  error?: { message?: string };
};

function requestTimeout(input: FinanceAiRequest): {
  signal: AbortSignal;
  clear: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs ?? 25_000);
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}

async function generateWithGemini(
  config: FinanceAiConfig,
  input: FinanceAiRequest,
): Promise<string> {
  const timeout = requestTimeout(input);
  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: timeout.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: input.system }] },
          contents: [{ role: 'user', parts: [{ text: input.user }] }],
          generationConfig: {
            temperature: input.temperature ?? 0.2,
            maxOutputTokens: input.maxOutputTokens ?? 1800,
            ...(input.json ? { responseMimeType: 'application/json' } : {}),
          },
        }),
      },
    );

    const data = (await response.json().catch(() => null)) as GeminiResponse | null;
    if (!response.ok) {
      throw new Error(
        `Gemini request failed (${response.status}): ${data?.error?.message ?? 'unknown error'}`,
      );
    }

    const text = (data?.candidates?.[0]?.content?.parts ?? [])
      .map((part) => part.text ?? '')
      .join('')
      .trim();
    if (!text) {
      const reason =
        data?.promptFeedback?.blockReason ?? data?.candidates?.[0]?.finishReason ?? 'empty response';
      throw new Error(`Gemini returned no text (${reason}).`);
    }
    return text;
  } finally {
    timeout.clear();
  }
}

async function generateWithOpenAi(
  config: FinanceAiConfig,
  input: FinanceAiRequest,
): Promise<string> {
  const timeout = requestTimeout(input);
  try {
    if (input.json) {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          'Content-Type': 'application/json',
        },
        signal: timeout.signal,
        body: JSON.stringify({
          model: config.model,
          temperature: input.temperature ?? 0.2,
          max_tokens: input.maxOutputTokens ?? 1800,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: input.system },
            { role: 'user', content: input.user },
          ],
        }),
      });

      const data = (await response.json().catch(() => null)) as OpenAiChatResponse | null;
      if (!response.ok) {
        throw new Error(
          `OpenAI request failed (${response.status}): ${data?.error?.message ?? 'unknown error'}`,
        );
      }
      const text = data?.choices?.[0]?.message?.content?.trim();
      if (!text) throw new Error('OpenAI returned no text.');
      return text;
    }

    const response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      signal: timeout.signal,
      body: JSON.stringify({
        model: config.model,
        store: false,
        max_output_tokens: input.maxOutputTokens ?? 1800,
        instructions: input.system,
        input: input.user,
      }),
    });

    const data = (await response.json().catch(() => null)) as OpenAiResponsesResponse | null;
    if (!response.ok) {
      throw new Error(
        `OpenAI request failed (${response.status}): ${data?.error?.message ?? 'unknown error'}`,
      );
    }
    if (data?.status === 'incomplete') {
      throw new Error(
        `OpenAI returned an incomplete response (${data.incomplete_details?.reason ?? 'unknown reason'}).`,
      );
    }

    const text = (data?.output ?? [])
      .flatMap((item) => item.content ?? [])
      .filter((item) => item.type === 'output_text')
      .map((item) => item.text ?? '')
      .join('\n')
      .trim();
    if (!text) throw new Error('OpenAI returned no text.');
    return text;
  } finally {
    timeout.clear();
  }
}

/**
 * Run one finance prompt. Tries OpenAI first when configured, then the Gemini
 * fallback, so an expired OpenAI key does not take reports down with it.
 * The database always does the maths; this layer only classifies and explains.
 */
export async function generateFinanceText(
  input: FinanceAiRequest,
): Promise<{ text: string; provider: FinanceAiProvider; model: string }> {
  const configs = financeAiConfigs();
  if (configs.length === 0) {
    throw new Error('No finance AI provider configured. Add GEMINI_API_KEY or OPENAI_API_KEY.');
  }

  const failures: string[] = [];
  for (const config of configs) {
    try {
      const text =
        config.provider === 'gemini'
          ? await generateWithGemini(config, input)
          : await generateWithOpenAi(config, input);
      return { text, provider: config.provider, model: config.model };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${config.provider}: ${message}`);
      console.error(`[finance-llm] ${config.provider} failed; trying the next provider.`, message);
    }
  }

  throw new Error(`Finance AI failed on every configured provider (${failures.join(' | ')}).`);
}
