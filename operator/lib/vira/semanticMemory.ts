import { openai } from '@ai-sdk/openai';
import { cosineSimilarity, embed } from 'ai';
import MemoryClient from 'mem0ai';
import {
  addViraMemory,
  listMemoriesWithEmbeddings,
  updateMemoryEmbedding,
} from './memory';
import type { ViraMemoryCategory, ViraMemoryItem } from './types';

const MEM0_USER_ID = 'default-user';

function getMem0Client(): MemoryClient | null {
  const apiKey = process.env.MEM0_API_KEY?.trim();
  if (!apiKey) return null;
  return new MemoryClient({ apiKey });
}

async function computeTextEmbedding(text: string): Promise<number[] | null> {
  if (!process.env.OPENAI_API_KEY) return null;
  try {
    const { embedding } = await embed({
      model: openai.embedding('text-embedding-3-small'),
      value: text.slice(0, 2000),
    });
    return embedding;
  } catch {
    return null;
  }
}

export async function rememberSemanticFact(input: {
  category: ViraMemoryCategory;
  fact: string;
  source?: string;
}): Promise<ViraMemoryItem> {
  const saved = await addViraMemory(input);

  // 1. Local semantic vector embedding in SQLite/Turso
  const vec = await computeTextEmbedding(saved.fact);
  if (vec) {
    await updateMemoryEmbedding(saved.id, vec).catch(() => null);
  }

  // 2. Optional Mem0 Cloud sync if MEM0_API_KEY is configured
  const mem0 = getMem0Client();
  if (mem0) {
    await mem0
      .add([{ role: 'user', content: saved.fact }], {
        userId: MEM0_USER_ID,
        metadata: { category: saved.category, source: saved.source },
      })
      .catch(() => null);
  }

  return saved;
}

export async function recallRelevantMemories(
  query: string,
  topK = 8,
): Promise<Array<{ category: string; fact: string; score: number; origin: 'mem0' | 'local-vector' | 'recent' }>> {
  const results: Array<{ category: string; fact: string; score: number; origin: 'mem0' | 'local-vector' | 'recent' }> = [];
  const seenFacts = new Set<string>();

  // 1. Mem0 Cloud search if configured
  const mem0 = getMem0Client();
  if (mem0 && query.trim()) {
    try {
      const mem0Res = await mem0.search(query, {
        filters: { user_id: MEM0_USER_ID },
        topK,
      });
      for (const item of mem0Res.results ?? []) {
        const text = String((item as { memory?: string }).memory ?? '').trim();
        if (text && !seenFacts.has(text)) {
          seenFacts.add(text);
          results.push({
            category: String((item as { metadata?: { category?: string } }).metadata?.category ?? 'mem0'),
            fact: text,
            score: Number((item as { score?: number }).score ?? 0.9),
            origin: 'mem0',
          });
        }
      }
    } catch {
      // fall through to local vector search
    }
  }

  // 2. Local OpenAI Vector Search across stored memories
  const allLocal = await listMemoriesWithEmbeddings();
  const queryVec = query.trim() ? await computeTextEmbedding(query) : null;

  if (queryVec && allLocal.length > 0) {
    const scored: Array<{ category: string; fact: string; score: number }> = [];
    for (const m of allLocal) {
      let vec = m.embedding;
      if (!vec) {
        // Backfill missing embedding lazily (up to a few per call)
        vec = await computeTextEmbedding(m.fact);
        if (vec) await updateMemoryEmbedding(m.id, vec).catch(() => null);
      }
      if (vec) {
        scored.push({
          category: m.category,
          fact: m.fact,
          score: cosineSimilarity(queryVec, vec),
        });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    for (const s of scored.slice(0, topK)) {
      if (!seenFacts.has(s.fact)) {
        seenFacts.add(s.fact);
        results.push({ ...s, origin: 'local-vector' });
      }
    }
  }

  // 3. Always include most recent facts if space remains
  for (const m of allLocal.slice(0, 6)) {
    if (results.length >= topK + 4) break;
    if (!seenFacts.has(m.fact)) {
      seenFacts.add(m.fact);
      results.push({ category: m.category, fact: m.fact, score: 0.5, origin: 'recent' });
    }
  }

  return results;
}
