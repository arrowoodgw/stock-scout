import { NextRequest, NextResponse } from 'next/server';
import { getCacheHealth, triggerRefresh } from '@/lib/dataCache';
import { hasCronSecret } from '@/server/adminAuth';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Vercel Cron sends GET. POST is kept for manual calls. */
export async function GET(request: NextRequest) {
  if (!hasCronSecret(request)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  await triggerRefresh();
  const health = await getCacheHealth();
  const ok = health.cacheState.error === null;

  return NextResponse.json(
    { ok, error: health.cacheState.error, lastUpdated: health.lastUpdated, tickerCount: health.universeSize },
    { status: ok ? 200 : 502 }
  );
}

export const POST = GET;
