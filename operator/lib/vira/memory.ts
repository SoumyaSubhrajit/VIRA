import crypto from 'crypto';
import { getSchedulerDb } from '@/lib/scheduler/db';
import type {
  MarketIntelItem,
  MarketIntelKind,
  McpServerConfig,
  ViraEmailDraft,
  ViraMemoryCategory,
  ViraMemoryItem,
  ViraMessage,
  ViraProfile,
} from './types';

const DEFAULT_USER_ID = 'default-user';

let initialized: Promise<void> | null = null;

async function ensureInitialized(): Promise<void> {
  if (initialized) return initialized;
  initialized = (async () => {
    const db = await getSchedulerDb();
    if (process.env.TURSO_DATABASE_URL) {
      try {
        await Promise.all([
          db.prepare('SELECT resume_text FROM vira_profile WHERE user_id=? LIMIT 1').get(DEFAULT_USER_ID),
          db.prepare('SELECT embedding_json FROM vira_memories LIMIT 1').get(),
          db.prepare('SELECT 1 FROM vira_mcp_servers LIMIT 1').get(),
        ]);
        return;
      } catch {
        // Missing table/column — fall through to full initialization
      }
    }
    await db.exec(`
      CREATE TABLE IF NOT EXISTS vira_profile (
        user_id TEXT PRIMARY KEY,
        name TEXT NOT NULL DEFAULT 'Dhruv',
        wake_time TEXT NOT NULL DEFAULT '07:00 AM',
        gym_window TEXT NOT NULL DEFAULT '08:00 AM - 09:45 AM',
        office_window TEXT NOT NULL DEFAULT '11:30 AM - 08:30 PM',
        grind_window TEXT NOT NULL DEFAULT '09:45 PM - 12:15 AM (2.5h)',
        sleep_cutoff TEXT NOT NULL DEFAULT '12:30 AM',
        target_roles TEXT NOT NULL DEFAULT 'Senior C# / .NET, Python Automation & Distributed Systems Engineer',
        likes TEXT NOT NULL DEFAULT 'High-leverage systems, clean code, compound lifting, direct feedback without fluff',
        dislikes TEXT NOT NULL DEFAULT 'Doomscrolling after 10 PM, generic CRUD wrappers, bluffing progress',
        resume_text TEXT NOT NULL DEFAULT '',
        resume_updated_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS vira_memories (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL DEFAULT 'default-user',
        category TEXT NOT NULL DEFAULT 'habit',
        fact TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'conversation',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_vira_memories_created
        ON vira_memories(user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS vira_chat_messages (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL DEFAULT 'default-user',
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        executed_actions_json TEXT NOT NULL DEFAULT '[]',
        email_draft_json TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_vira_chat_created
        ON vira_chat_messages(user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS vira_market_intel (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        company_or_source TEXT NOT NULL,
        url TEXT NOT NULL,
        summary TEXT NOT NULL,
        why_it_matters TEXT NOT NULL,
        fetched_date TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_vira_market_date
        ON vira_market_intel(fetched_date DESC, created_at DESC);

      CREATE TABLE IF NOT EXISTS vira_mcp_servers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        url TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );
    `);

    const memCols = await db.prepare('PRAGMA table_info(vira_memories)').all<{ name: string }>();
    if (!memCols.some((c) => c.name === 'embedding_json')) {
      await db.exec('ALTER TABLE vira_memories ADD COLUMN embedding_json TEXT');
    }

    await db
      .prepare('INSERT OR IGNORE INTO vira_profile (user_id, updated_at) VALUES (?, ?)')
      .run(DEFAULT_USER_ID, new Date().toISOString());
  })();
  return initialized;
}

type ProfileRow = {
  user_id: string;
  name: string;
  wake_time: string;
  gym_window: string;
  office_window: string;
  grind_window: string;
  sleep_cutoff: string;
  target_roles: string;
  likes: string;
  dislikes: string;
  resume_text: string;
  resume_updated_at: string | null;
  updated_at: string;
};

type MemoryRow = {
  id: string;
  category: ViraMemoryCategory;
  fact: string;
  source: string;
  created_at: string;
};

type MessageRow = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  executed_actions_json: string;
  email_draft_json: string | null;
  created_at: string;
};

type MarketRow = {
  id: string;
  kind: MarketIntelKind;
  title: string;
  company_or_source: string;
  url: string;
  summary: string;
  why_it_matters: string;
  fetched_date: string;
  created_at: string;
};

function mapProfile(row: ProfileRow): ViraProfile {
  return {
    userId: row.user_id,
    name: row.name,
    wakeTime: row.wake_time,
    gymWindow: row.gym_window,
    officeWindow: row.office_window,
    grindWindow: row.grind_window,
    sleepCutoff: row.sleep_cutoff,
    targetRoles: row.target_roles,
    likes: row.likes,
    dislikes: row.dislikes,
    resumeText: row.resume_text,
    resumeUpdatedAt: row.resume_updated_at,
    updatedAt: row.updated_at,
  };
}

function mapMessage(row: MessageRow): ViraMessage {
  let executedActions: string[] = [];
  let emailDraft: ViraEmailDraft | null = null;
  try {
    const parsed = JSON.parse(row.executed_actions_json);
    if (Array.isArray(parsed)) executedActions = parsed.map(String);
  } catch {
    executedActions = [];
  }
  if (row.email_draft_json) {
    try {
      emailDraft = JSON.parse(row.email_draft_json) as ViraEmailDraft;
    } catch {
      emailDraft = null;
    }
  }
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    executedActions,
    emailDraft,
    createdAt: row.created_at,
  };
}

export async function getViraProfile(): Promise<ViraProfile> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const row = await db
    .prepare('SELECT * FROM vira_profile WHERE user_id = ?')
    .get<ProfileRow>(DEFAULT_USER_ID);
  if (!row) throw new Error('VIRA profile missing.');
  return mapProfile(row);
}

export async function updateViraProfile(
  patch: Partial<Omit<ViraProfile, 'userId' | 'updatedAt'>>,
): Promise<ViraProfile> {
  const current = await getViraProfile();
  const db = await getSchedulerDb();
  const now = new Date().toISOString();
  const resumeChanged = patch.resumeText !== undefined && patch.resumeText !== current.resumeText;

  await db
    .prepare(`
      UPDATE vira_profile SET
        name = ?,
        wake_time = ?,
        gym_window = ?,
        office_window = ?,
        grind_window = ?,
        sleep_cutoff = ?,
        target_roles = ?,
        likes = ?,
        dislikes = ?,
        resume_text = ?,
        resume_updated_at = ?,
        updated_at = ?
      WHERE user_id = ?
    `)
    .run(
      patch.name !== undefined ? patch.name.trim() || current.name : current.name,
      patch.wakeTime !== undefined ? patch.wakeTime.trim() : current.wakeTime,
      patch.gymWindow !== undefined ? patch.gymWindow.trim() : current.gymWindow,
      patch.officeWindow !== undefined ? patch.officeWindow.trim() : current.officeWindow,
      patch.grindWindow !== undefined ? patch.grindWindow.trim() : current.grindWindow,
      patch.sleepCutoff !== undefined ? patch.sleepCutoff.trim() : current.sleepCutoff,
      patch.targetRoles !== undefined ? patch.targetRoles.trim() : current.targetRoles,
      patch.likes !== undefined ? patch.likes.trim() : current.likes,
      patch.dislikes !== undefined ? patch.dislikes.trim() : current.dislikes,
      patch.resumeText !== undefined ? patch.resumeText.trim() : current.resumeText,
      resumeChanged ? now : current.resumeUpdatedAt,
      now,
      DEFAULT_USER_ID,
    );

  return getViraProfile();
}

export async function listViraMemories(limit = 40): Promise<ViraMemoryItem[]> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const rows = await db
    .prepare('SELECT * FROM vira_memories WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
    .all<MemoryRow>(DEFAULT_USER_ID, limit);
  return rows.map((r) => ({
    id: r.id,
    category: r.category,
    fact: r.fact,
    source: r.source,
    createdAt: r.created_at,
  }));
}

export async function addViraMemory(input: {
  category: ViraMemoryCategory;
  fact: string;
  source?: string;
}): Promise<ViraMemoryItem> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const cleanFact = input.fact.trim().slice(0, 400);
  await db
    .prepare('INSERT INTO vira_memories (id, user_id, category, fact, source, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, DEFAULT_USER_ID, input.category, cleanFact, input.source ?? 'conversation', now);
  return {
    id,
    category: input.category,
    fact: cleanFact,
    source: input.source ?? 'conversation',
    createdAt: now,
  };
}

export async function deleteViraMemory(id: string): Promise<void> {
  await ensureInitialized();
  await (await getSchedulerDb()).prepare('DELETE FROM vira_memories WHERE id = ?').run(id);
}

export async function listMemoriesWithEmbeddings(): Promise<
  Array<ViraMemoryItem & { embedding: number[] | null }>
> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const rows = await db
    .prepare('SELECT * FROM vira_memories WHERE user_id = ? ORDER BY created_at DESC LIMIT 150')
    .all<MemoryRow & { embedding_json?: string | null }>(DEFAULT_USER_ID);
  return rows.map((r) => {
    let embedding: number[] | null = null;
    if (r.embedding_json) {
      try {
        const parsed = JSON.parse(r.embedding_json);
        if (Array.isArray(parsed)) embedding = parsed.map(Number);
      } catch {
        embedding = null;
      }
    }
    return {
      id: r.id,
      category: r.category,
      fact: r.fact,
      source: r.source,
      createdAt: r.created_at,
      embedding,
    };
  });
}

export async function updateMemoryEmbedding(id: string, embedding: number[]): Promise<void> {
  await ensureInitialized();
  await (await getSchedulerDb())
    .prepare('UPDATE vira_memories SET embedding_json = ? WHERE id = ?')
    .run(JSON.stringify(embedding), id);
}

export async function listMcpServers(): Promise<McpServerConfig[]> {
  await ensureInitialized();
  const rows = await (await getSchedulerDb())
    .prepare('SELECT * FROM vira_mcp_servers ORDER BY created_at DESC')
    .all<{ id: string; name: string; url: string; enabled: number; created_at: string }>();
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    url: r.url,
    enabled: Boolean(r.enabled),
    createdAt: r.created_at,
  }));
}

export async function addMcpServer(name: string, url: string): Promise<McpServerConfig> {
  await ensureInitialized();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await (await getSchedulerDb())
    .prepare('INSERT INTO vira_mcp_servers (id, name, url, enabled, created_at) VALUES (?, ?, ?, 1, ?)')
    .run(id, name.trim(), url.trim(), now);
  return { id, name: name.trim(), url: url.trim(), enabled: true, createdAt: now };
}

export async function toggleMcpServer(id: string): Promise<void> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const row = await db.prepare('SELECT enabled FROM vira_mcp_servers WHERE id = ?').get<{ enabled: number }>(id);
  if (!row) return;
  await db.prepare('UPDATE vira_mcp_servers SET enabled = ? WHERE id = ?').run(row.enabled ? 0 : 1, id);
}

export async function deleteMcpServer(id: string): Promise<void> {
  await ensureInitialized();
  await (await getSchedulerDb()).prepare('DELETE FROM vira_mcp_servers WHERE id = ?').run(id);
}

export async function listViraMessages(limit = 30): Promise<ViraMessage[]> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const rows = await db
    .prepare('SELECT * FROM vira_chat_messages WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
    .all<MessageRow>(DEFAULT_USER_ID, limit);
  return rows.reverse().map(mapMessage);
}

export async function saveViraMessage(input: {
  role: 'user' | 'assistant';
  content: string;
  executedActions?: string[];
  emailDraft?: ViraEmailDraft | null;
}): Promise<ViraMessage> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db
    .prepare(`
      INSERT INTO vira_chat_messages (
        id, user_id, role, content, executed_actions_json, email_draft_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      id,
      DEFAULT_USER_ID,
      input.role,
      input.content,
      JSON.stringify(input.executedActions ?? []),
      input.emailDraft ? JSON.stringify(input.emailDraft) : null,
      now,
    );
  return {
    id,
    role: input.role,
    content: input.content,
    executedActions: input.executedActions ?? [],
    emailDraft: input.emailDraft ?? null,
    createdAt: now,
  };
}

export async function markViraMessageEmailSent(messageId: string): Promise<void> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const row = await db
    .prepare('SELECT * FROM vira_chat_messages WHERE id = ?')
    .get<MessageRow>(messageId);
  if (!row || !row.email_draft_json) return;
  try {
    const draft = JSON.parse(row.email_draft_json) as ViraEmailDraft;
    draft.sent = true;
    await db
      .prepare('UPDATE vira_chat_messages SET email_draft_json = ? WHERE id = ?')
      .run(JSON.stringify(draft), messageId);
  } catch {
    // ignore
  }
}

export async function clearViraMessages(): Promise<void> {
  await ensureInitialized();
  await (await getSchedulerDb())
    .prepare('DELETE FROM vira_chat_messages WHERE user_id = ?')
    .run(DEFAULT_USER_ID);
}

export async function listMarketIntel(limit = 20): Promise<MarketIntelItem[]> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const rows = await db
    .prepare('SELECT * FROM vira_market_intel ORDER BY fetched_date DESC, created_at DESC LIMIT ?')
    .all<MarketRow>(limit);
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    title: r.title,
    companyOrSource: r.company_or_source,
    url: r.url,
    summary: r.summary,
    whyItMattersForYou: r.why_it_matters,
    fetchedDate: r.fetched_date,
    createdAt: r.created_at,
  }));
}

export async function replaceMarketIntelForDate(
  date: string,
  items: Array<Omit<MarketIntelItem, 'id' | 'fetchedDate' | 'createdAt'>>,
): Promise<void> {
  await ensureInitialized();
  const db = await getSchedulerDb();
  const now = new Date().toISOString();
  const writeTx = db.transaction(async (tx) => {
    await tx.prepare('DELETE FROM vira_market_intel WHERE fetched_date = ?').run(date);
    const stmt = tx.prepare(`
      INSERT INTO vira_market_intel (
        id, kind, title, company_or_source, url, summary, why_it_matters, fetched_date, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of items) {
      await stmt.run(
        crypto.randomUUID(),
        item.kind,
        item.title,
        item.companyOrSource,
        item.url,
        item.summary,
        item.whyItMattersForYou,
        date,
        now,
      );
    }
  });
  await writeTx();
}
