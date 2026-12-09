import { NextRequest, NextResponse } from 'next/server';
import { getTask, updateTask } from '@/lib/scheduler/db';
import { viraAppUrl } from '@/lib/mail/deliver';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get('id') ?? '';
  const action = request.nextUrl.searchParams.get('action') ?? '';
  const redirectTo = viraAppUrl('/planner');
  if (!id || !['done', 'skip', 'reopen'].includes(action)) {
    return NextResponse.redirect(`${redirectTo}?mailAction=invalid`, { status: 302 });
  }

  const task = await getTask(id);
  if (!task) {
    return NextResponse.redirect(`${redirectTo}?mailAction=missing`, { status: 302 });
  }

  const status =
    action === 'done' ? 'completed' :
    action === 'skip' ? 'skipped' :
    'planned';

  await updateTask(id, { status });
  return NextResponse.redirect(`${redirectTo}?mailAction=${encodeURIComponent(action)}&task=${encodeURIComponent(task.title.slice(0, 60))}`, { status: 302 });
}
