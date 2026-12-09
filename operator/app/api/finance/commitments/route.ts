import { NextRequest, NextResponse } from 'next/server';
import {
  createCommitment,
  deleteCommitment,
  getCommitment,
  getCommitments,
  updateCommitment,
  type CommitmentInput,
} from '@/lib/finance/commitments';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    return NextResponse.json(await getCommitments());
  } catch (error) {
    console.error('[api/finance/commitments GET]', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to load commitments.' },
      { status: 500 },
    );
  }
}

function sameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  return origin === new URL(request.url).origin || origin === `${request.nextUrl.protocol}//${request.headers.get('host')}`;
}

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) {
    return NextResponse.json({ error: 'Cross-origin request rejected.' }, { status: 403 });
  }
  try {
    const body = (await request.json()) as Record<string, unknown> & { action?: string };
    if (body.action === 'create') {
      const item = await createCommitment(body as unknown as CommitmentInput);
      return NextResponse.json({ ok: true, item });
    }
    if (body.action === 'update') {
      if (typeof body.id !== 'string') throw new Error('Missing commitment id.');
      const item = await updateCommitment(body.id, body as unknown as CommitmentInput);
      if (!item) return NextResponse.json({ error: 'Commitment not found.' }, { status: 404 });
      return NextResponse.json({ ok: true, item });
    }
    if (body.action === 'delete') {
      if (typeof body.id !== 'string') throw new Error('Missing commitment id.');
      const removed = await deleteCommitment(body.id);
      if (!removed) return NextResponse.json({ error: 'Commitment not found.' }, { status: 404 });
      return NextResponse.json({ ok: true });
    }
    throw new Error('Unknown action.');
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Could not save commitment.' },
      { status: 400 },
    );
  }
}
