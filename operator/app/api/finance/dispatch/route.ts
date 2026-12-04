import { NextRequest, NextResponse } from 'next/server';
import { dispatchFinanceEmail } from '@/lib/finance/email';
import { bearerMatches } from '@/lib/security/safeEqual';
export const runtime='nodejs';
export async function POST(request:NextRequest) {
  const secret = process.env.SCHEDULER_SECRET;
  if(!secret || !bearerMatches(request.headers.get('authorization'), secret)) return NextResponse.json({error:'Unauthorized'},{status:401});
  return NextResponse.json(await dispatchFinanceEmail());
}
