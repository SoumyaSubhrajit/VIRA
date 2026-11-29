import { NextRequest, NextResponse } from 'next/server';
import { inngest } from '@/lib/inngest/client';
import { createJobApplication } from '@/lib/planner/db';
import { chatWithVira, getViraSnapshot, sendDraftFromMessage, sendViraEmail } from '@/lib/vira/brain';
import { refreshMarketIntel } from '@/lib/vira/market';
import { probeMcpServer } from '@/lib/vira/mcp';
import {
  addMcpServer,
  clearViraMessages,
  deleteMcpServer,
  deleteViraMemory,
  toggleMcpServer,
  updateViraProfile,
} from '@/lib/vira/memory';
import { recallRelevantMemories, rememberSemanticFact } from '@/lib/vira/semanticMemory';
import type { ViraEmailDraft, ViraMemoryCategory } from '@/lib/vira/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const snapshot = await getViraSnapshot();
    return NextResponse.json(snapshot);
  } catch (error) {
    console.error('[api/vira GET]', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to load VIRA.' },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const action = String(body.action ?? '');

    if (action === 'chat') {
      const message = String(body.message ?? '');
      const result = await chatWithVira(message);
      return NextResponse.json({ ok: true, ...result });
    }

    if (action === 'send_email') {
      const messageId = String(body.messageId ?? '');
      const draft = body.draft as ViraEmailDraft | undefined;
      const res = messageId
        ? await sendDraftFromMessage(messageId, draft)
        : draft
          ? await sendViraEmail(draft)
          : { sent: false, channel: 'none', error: 'Draft required.' };
      return NextResponse.json({ ok: res.sent, ...res }, { status: res.sent ? 200 : 400 });
    }

    if (action === 'update_profile') {
      const profile = await updateViraProfile((body.patch ?? {}) as Record<string, string>);
      return NextResponse.json({ ok: true, profile });
    }

    if (action === 'add_memory') {
      const category = String(body.category ?? 'habit') as ViraMemoryCategory;
      const fact = String(body.fact ?? '').trim();
      if (!fact) return NextResponse.json({ error: 'Fact is required.' }, { status: 400 });
      const item = await rememberSemanticFact({ category, fact, source: 'manual' });
      return NextResponse.json({ ok: true, item });
    }

    if (action === 'search_memories') {
      const query = String(body.query ?? '');
      const results = await recallRelevantMemories(query, 8);
      return NextResponse.json({ ok: true, results });
    }

    if (action === 'add_mcp_server') {
      const name = String(body.name ?? '').trim();
      const url = String(body.url ?? '').trim();
      if (!name || !url) return NextResponse.json({ error: 'Name and URL required.' }, { status: 400 });
      const probe = await probeMcpServer(url);
      const server = await addMcpServer(name, url);
      return NextResponse.json({ ok: true, server, probe });
    }

    if (action === 'toggle_mcp_server') {
      const id = String(body.id ?? '');
      if (id) await toggleMcpServer(id);
      return NextResponse.json({ ok: true });
    }

    if (action === 'delete_mcp_server') {
      const id = String(body.id ?? '');
      if (id) await deleteMcpServer(id);
      return NextResponse.json({ ok: true });
    }

    if (action === 'probe_mcp_server') {
      const url = String(body.url ?? '').trim();
      if (!url) return NextResponse.json({ error: 'URL required.' }, { status: 400 });
      const probe = await probeMcpServer(url);
      return NextResponse.json(probe);
    }

    if (action === 'trigger_inngest') {
      const eventName = String(body.eventName ?? 'vira/market.scan');
      try {
        await inngest.send({ name: eventName, data: { triggeredAt: new Date().toISOString() } });
        return NextResponse.json({ ok: true, queued: true, eventName });
      } catch (err) {
        return NextResponse.json(
          {
            ok: false,
            error:
              err instanceof Error
                ? `Inngest event not sent (run Inngest Dev Server or set INNGEST_EVENT_KEY): ${err.message}`
                : 'Inngest unavailable.',
          },
          { status: 400 },
        );
      }
    }

    if (action === 'delete_memory') {
      const id = String(body.id ?? '');
      if (!id) return NextResponse.json({ error: 'Memory ID required.' }, { status: 400 });
      await deleteViraMemory(id);
      return NextResponse.json({ ok: true });
    }

    if (action === 'refresh_market') {
      const items = await refreshMarketIntel(true);
      return NextResponse.json({ ok: true, marketIntel: items });
    }

    if (action === 'save_job_from_intel') {
      const company = String(body.company ?? 'Target Company');
      const role = String(body.role ?? 'Software Engineer');
      const url = String(body.url ?? '');
      const job = await createJobApplication({
        company,
        role,
        source: 'VIRA Market Intel',
        url,
        status: 'target',
      });
      return NextResponse.json({ ok: true, job });
    }

    if (action === 'clear_chat') {
      await clearViraMessages();
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
  } catch (error) {
    console.error('[api/vira POST]', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'VIRA action failed.' },
      { status: 400 },
    );
  }
}
