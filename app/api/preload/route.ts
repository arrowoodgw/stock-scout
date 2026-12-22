/**
 * GET  /api/preload            current data, same as /api/rankings
 * POST /api/preload?refresh=1  rebuild the data (the "Refresh" button)
 */

import { NextRequest, NextResponse } from 'next/server';
import { getCacheHealth, getCacheSnapshot, triggerRefresh } from '@/lib/dataCache';
import { hasCronSecret } from '@/server/adminAuth';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Prices only change once a day, so visitors gain nothing from refreshing more often. */
const COOLDOWN_MS = 15 * 60 * 1000;

export async function GET() {
  return NextResponse.json(await getCacheSnapshot());
}

export async function POST(request: NextRequest) {
  const isAdmin = hasCronSecret(request);
  if (process.env.PRELOAD_REQUIRE_ADMIN?.trim() === '1' && !isAdmin) {
    return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
  }

  const before = await getCacheSnapshot();
  const isForced = request.nextUrl.searchParams.get('refresh') === '1';
  const age = before.lastUpdated ? Date.now() - Date.parse(before.lastUpdated) : Infinity;
  if (before.lastUpdated && (!isForced || (!isAdmin && age < COOLDOWN_MS))) {
    return NextResponse.json({ refreshed: false, lastUpdated: before.lastUpdated });
  }

  // Wait for it: serverless hosts stop background work once the response is sent.
  await triggerRefresh();
  const { cacheState, lastUpdated } = await getCacheHealth();
  if (cacheState.error) {
    return NextResponse.json({ error: `Refresh failed: ${cacheState.error}`, lastUpdated }, { status: 502 });
  }
  return NextResponse.json({ refreshed: true, lastUpdated });
}
