/** GET /api/rankings: the scored universe. Reads the cache; never calculates. */

import { NextResponse } from 'next/server';
import { getCacheSnapshot } from '@/lib/dataCache';

// Without this, Next.js would run the route once at build time and serve that forever.
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET() {
  return NextResponse.json(await getCacheSnapshot());
}
