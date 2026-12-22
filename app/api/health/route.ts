import { NextResponse } from 'next/server';
import { getCacheHealth } from '@/lib/dataCache';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(await getCacheHealth());
}
