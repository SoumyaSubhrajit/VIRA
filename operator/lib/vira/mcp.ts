import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { dynamicTool, jsonSchema, type ToolSet } from 'ai';
import { z } from 'zod';
import { applyGymAction } from '@/lib/gym/db';
import { createJobApplication, getWarRoomSnapshot, istTodayKey } from '@/lib/planner/db';
import { listMcpServers } from './memory';
import { recallRelevantMemories, rememberSemanticFact } from './semanticMemory';

export function createViraMcpServer(): McpServer {
  const server = new McpServer({
    name: 'vira-personal-os',
    version: '1.0.0',
  });

  server.registerTool(
    'get_life_pulse',
    {
      description: 'Get live War Room, Gym OS sets/tonnage, Career, Finance, and Family Vault pulse for today.',
      inputSchema: {
        date: z.string().optional().describe('Optional YYYY-MM-DD date in Asia/Kolkata'),
      },
    },
    async ({ date }) => {
      const snap = await getWarRoomSnapshot(date || istTodayKey());
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                today: snap.today,
                sprint: snap.day,
                lifePulse: snap.lifePulse,
                metrics: snap.metrics,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    'recall_memories',
    {
      description: 'Semantically search VIRA long-term memories (habits, gym tweaks, resume/career facts, failures, wins).',
      inputSchema: {
        query: z.string().describe('Search query'),
        topK: z.number().optional().describe('Number of memories to return'),
      },
    },
    async ({ query, topK }) => {
      const memories = await recallRelevantMemories(query, topK ?? 8);
      return {
        content: [{ type: 'text', text: JSON.stringify(memories, null, 2) }],
      };
    },
  );

  server.registerTool(
    'remember_fact',
    {
      description: 'Store a permanent personal fact, habit, failure, win, or preference in VIRA semantic memory.',
      inputSchema: {
        category: z.enum(['habit', 'gym', 'career', 'preference', 'failure', 'win', 'market']),
        fact: z.string(),
      },
    },
    async ({ category, fact }) => {
      const saved = await rememberSemanticFact({ category, fact, source: 'mcp' });
      return {
        content: [{ type: 'text', text: `Saved [${saved.category}]: ${saved.fact}` }],
      };
    },
  );

  server.registerTool(
    'log_gym_set',
    {
      description: 'Log a working set in Gym OS.',
      inputSchema: {
        exerciseName: z.string(),
        weightKg: z.number(),
        reps: z.number(),
        rir: z.number().optional(),
        pain: z.number().optional(),
      },
    },
    async ({ exerciseName, weightKg, reps, rir, pain }) => {
      const today = istTodayKey();
      await applyGymAction({
        action: 'log_set',
        date: today,
        exerciseName,
        weightKg,
        reps,
        rir: rir ?? 2,
        pain: pain ?? 0,
        warmup: false,
      });
      return {
        content: [{ type: 'text', text: `Logged ${exerciseName}: ${weightKg}kg × ${reps} reps (${today}).` }],
      };
    },
  );

  server.registerTool(
    'log_job_application',
    {
      description: 'Log a job application into the War Room Job Switch tracker.',
      inputSchema: {
        company: z.string(),
        role: z.string(),
        source: z.string().optional(),
        url: z.string().optional(),
      },
    },
    async ({ company, role, source, url }) => {
      const job = await createJobApplication({
        company,
        role,
        source: source ?? 'MCP',
        url: url ?? '',
        status: 'applied',
      });
      return {
        content: [{ type: 'text', text: `Logged job application: ${job.company} — ${job.role}` }],
      };
    },
  );

  return server;
}

export async function probeMcpServer(url: string): Promise<{
  ok: boolean;
  tools: Array<{ name: string; description: string }>;
  error?: string;
}> {
  const client = new Client({ name: 'vira-probe', version: '1.0.0' });
  try {
    const transport = new StreamableHTTPClientTransport(new URL(url));
    await client.connect(transport);
    const list = await client.listTools();
    const tools = (list.tools ?? []).map((t) => ({
      name: t.name,
      description: t.description ?? '',
    }));
    await client.close();
    return { ok: true, tools };
  } catch (err) {
    await client.close().catch(() => null);
    return {
      ok: false,
      tools: [],
      error: err instanceof Error ? err.message : 'Failed to connect to MCP server.',
    };
  }
}

export async function loadExternalMcpTools(): Promise<{
  tools: ToolSet;
  connectedServers: string[];
  cleanup: () => Promise<void>;
}> {
  const servers = (await listMcpServers()).filter((s) => s.enabled);
  const tools: ToolSet = {};
  const connectedServers: string[] = [];
  const clients: Client[] = [];

  for (const srv of servers) {
    const client = new Client({ name: 'vira-host', version: '1.0.0' });
    try {
      const transport = new StreamableHTTPClientTransport(new URL(srv.url));
      await client.connect(transport);
      clients.push(client);
      connectedServers.push(srv.name);

      const list = await client.listTools();
      const safePrefix = srv.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'mcp';
      for (const t of list.tools ?? []) {
        const toolKey = `mcp_${safePrefix}_${t.name}`.slice(0, 64);
        tools[toolKey] = dynamicTool({
          description: `[MCP: ${srv.name}] ${t.description || t.name}`,
          inputSchema: jsonSchema((t.inputSchema as Record<string, unknown>) || { type: 'object', properties: {} }),
          execute: async (args) => {
            const res = await client.callTool({
              name: t.name,
              arguments: (args ?? {}) as Record<string, unknown>,
            });
            return res.content;
          },
        });
      }
    } catch {
      await client.close().catch(() => null);
    }
  }

  return {
    tools,
    connectedServers,
    cleanup: async () => {
      await Promise.all(clients.map((c) => c.close().catch(() => null)));
    },
  };
}
