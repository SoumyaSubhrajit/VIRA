import { NextRequest, NextResponse } from 'next/server';
import { askFamilyAdvisor } from '@/lib/family/ai';
import {
  copyPreviousMonthEntries,
  createFamilyPolicy,
  createMonthlyEntry,
  deleteFamilyPolicy,
  deleteMonthlyEntry,
  getFamilyVaultSnapshot,
  markPolicyPremiumPaid,
  toggleMonthlyEntryStatus,
  updateFamilyPolicy,
} from '@/lib/family/db';
import type { FamilyHolder, FamilyPolicyInput, MonthlyEntryType } from '@/lib/family/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const month = request.nextUrl.searchParams.get('month') ?? undefined;
    const snapshot = await getFamilyVaultSnapshot(month);
    return NextResponse.json(snapshot);
  } catch (error) {
    console.error('[api/family GET]', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Could not load Family Vault.' },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const action = String(body.action ?? '');

    if (action === 'create_policy') {
      const policy = await createFamilyPolicy(body.policy as FamilyPolicyInput);
      return NextResponse.json({ ok: true, policy });
    }

    if (action === 'update_policy') {
      const id = String(body.id ?? '');
      if (!id) return NextResponse.json({ error: 'Policy ID is required.' }, { status: 400 });
      const policy = await updateFamilyPolicy(id, (body.patch ?? {}) as Partial<FamilyPolicyInput>);
      return NextResponse.json({ ok: true, policy });
    }

    if (action === 'mark_paid') {
      const id = String(body.id ?? '');
      const month = typeof body.month === 'string' ? body.month : undefined;
      if (!id) return NextResponse.json({ error: 'Policy ID is required.' }, { status: 400 });
      const policy = await markPolicyPremiumPaid(id, month);
      return NextResponse.json({ ok: true, policy });
    }

    if (action === 'delete_policy') {
      const id = String(body.id ?? '');
      if (!id) return NextResponse.json({ error: 'Policy ID is required.' }, { status: 400 });
      await deleteFamilyPolicy(id);
      return NextResponse.json({ ok: true });
    }

    if (action === 'create_monthly') {
      const entry = await createMonthlyEntry({
        month: String(body.month ?? ''),
        holder: (body.holder as FamilyHolder) ?? 'Mom',
        entryType: (body.entryType as MonthlyEntryType) ?? 'expense',
        title: String(body.title ?? ''),
        category: String(body.category ?? 'General'),
        amount: Number(body.amount ?? 0),
        policyId: typeof body.policyId === 'string' ? body.policyId : null,
        status: body.status === 'due' ? 'due' : 'paid',
        entryDate: typeof body.entryDate === 'string' ? body.entryDate : undefined,
        notes: typeof body.notes === 'string' ? body.notes : undefined,
      });
      return NextResponse.json({ ok: true, entry });
    }

    if (action === 'toggle_monthly') {
      const id = String(body.id ?? '');
      if (!id) return NextResponse.json({ error: 'Entry ID is required.' }, { status: 400 });
      await toggleMonthlyEntryStatus(id);
      return NextResponse.json({ ok: true });
    }

    if (action === 'delete_monthly') {
      const id = String(body.id ?? '');
      if (!id) return NextResponse.json({ error: 'Entry ID is required.' }, { status: 400 });
      await deleteMonthlyEntry(id);
      return NextResponse.json({ ok: true });
    }

    if (action === 'copy_previous_month') {
      const month = String(body.month ?? '');
      const result = await copyPreviousMonthEntries(month);
      return NextResponse.json({ ok: true, copied: result.copied });
    }

    if (action === 'ask') {
      const question = String(body.question ?? '');
      const answer = await askFamilyAdvisor(question);
      return NextResponse.json({ ok: true, answer });
    }

    return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
  } catch (error) {
    console.error('[api/family POST]', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Family Vault request failed.' },
      { status: 400 },
    );
  }
}
