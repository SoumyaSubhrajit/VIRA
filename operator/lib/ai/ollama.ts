export interface OllamaCapabilities {
  baseUrl: string;
  available: boolean;
  models: string[];
  bestTextModel: string | null;
  bestVisionModel: string | null;
}

const VISION_NAME_RE = /vision|vl\b|llava|minicpm-v|moondream|bakllava|granite3\.2-vision|gemma3/i;
const CACHE_TTL_MS = 60_000;

let cachedProbe: { at: number; caps: OllamaCapabilities } | null = null;

export function resetOllamaCacheForTest(): void {
  cachedProbe = null;
}

function isOllamaDisabledForEnv(): boolean {
  if (process.env.OLLAMA_FORCE_LOCAL === '1') return false;
  if (process.env.OLLAMA_DISABLED === '1') return true;
  if (process.env.VERCEL === '1' && !process.env.OLLAMA_BASE_URL) return true;
  const openAiKey = process.env.OPENAI_API_KEY ?? '';
  if (openAiKey.startsWith('sk-mock-') || openAiKey.startsWith('sk-test')) return true;
  return false;
}

export function resolveOllamaBaseUrl(): string {
  return (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
}

export async function detectLocalOllama(forceRefresh = false): Promise<OllamaCapabilities> {
  const baseUrl = resolveOllamaBaseUrl();
  if (isOllamaDisabledForEnv()) {
    return { baseUrl, available: false, models: [], bestTextModel: null, bestVisionModel: null };
  }
  const now = Date.now();
  if (!forceRefresh && cachedProbe && now - cachedProbe.at < CACHE_TTL_MS && cachedProbe.caps.baseUrl === baseUrl) {
    return cachedProbe.caps;
  }

  try {
    const res = await fetch(`${baseUrl}/api/tags`, {
      method: 'GET',
      signal: AbortSignal.timeout(1_500),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const payload = (await res.json()) as {
      models?: Array<{ name?: string; model?: string }>;
    };
    const models = (payload.models ?? [])
      .map((m) => String(m.name || m.model || '').trim())
      .filter(Boolean);

    if (models.length === 0) {
      const emptyCaps: OllamaCapabilities = {
        baseUrl,
        available: false,
        models: [],
        bestTextModel: null,
        bestVisionModel: null,
      };
      cachedProbe = { at: now, caps: emptyCaps };
      return emptyCaps;
    }

    const configuredText = process.env.OLLAMA_MODEL?.trim();
    const configuredVision = process.env.OLLAMA_VISION_MODEL?.trim();

    const bestVisionModel =
      (configuredVision && models.includes(configuredVision) ? configuredVision : null) ??
      models.find((m) => VISION_NAME_RE.test(m)) ??
      null;

    const bestTextModel =
      (configuredText && models.includes(configuredText) ? configuredText : null) ??
      models.find((m) => !VISION_NAME_RE.test(m)) ??
      models[0];

    const caps: OllamaCapabilities = {
      baseUrl,
      available: true,
      models,
      bestTextModel,
      bestVisionModel,
    };
    cachedProbe = { at: now, caps };
    return caps;
  } catch {
    const downCaps: OllamaCapabilities = {
      baseUrl,
      available: false,
      models: [],
      bestTextModel: null,
      bestVisionModel: null,
    };
    cachedProbe = { at: now, caps: downCaps };
    return downCaps;
  }
}

export function extractCleanJsonText(raw: string): string {
  const stripped = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const firstBrace = stripped.indexOf('{');
  const lastBrace = stripped.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return stripped.slice(firstBrace, lastBrace + 1);
  }
  return stripped;
}

export interface OllamaChatOptions {
  model?: string;
  system: string;
  user: string;
  imagesBase64?: string[];
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  timeoutMs?: number;
}

export async function callLocalOllamaChat(options: OllamaChatOptions): Promise<string> {
  const caps = await detectLocalOllama();
  if (!caps.available) {
    throw new Error('Local Ollama is not running.');
  }

  const wantsVision = (options.imagesBase64?.length ?? 0) > 0;
  const model = options.model ?? (wantsVision ? caps.bestVisionModel : caps.bestTextModel);
  if (!model) {
    throw new Error(wantsVision ? 'No vision-capable Ollama model is installed.' : 'No Ollama model is installed.');
  }

  const userMessage: Record<string, unknown> = {
    role: 'user',
    content: options.user,
  };
  if (wantsVision && options.imagesBase64) {
    userMessage.images = options.imagesBase64;
  }

  const body: Record<string, unknown> = {
    model,
    stream: false,
    think: false,
    keep_alive: '15m',
    options: {
      temperature: options.temperature ?? 0.15,
      repeat_penalty: 1.18,
      ...(options.maxTokens ? { num_predict: options.maxTokens } : {}),
    },
    messages: [
      { role: 'system', content: options.system },
      userMessage,
    ],
  };

  if (options.jsonMode) {
    body.format = 'json';
  }

  const res = await fetch(`${caps.baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(options.timeoutMs ?? 60_000),
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Ollama (${model}) failed (${res.status}): ${errText.slice(0, 160)}`);
  }

  const data = (await res.json()) as {
    message?: { content?: string };
    response?: string;
  };
  const raw = String(data.message?.content ?? data.response ?? '').trim();
  if (!raw) {
    throw new Error(`Empty response from Ollama (${model}).`);
  }
  return options.jsonMode ? extractCleanJsonText(raw) : raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}
