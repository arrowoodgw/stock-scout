import { timingSafeEqual } from 'crypto';
import { NextRequest } from 'next/server';

/** True when the request carries `Authorization: Bearer <CRON_SECRET>`. */
export function hasCronSecret(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const actual = Buffer.from(request.headers.get('authorization') ?? '');
  const expected = Buffer.from(`Bearer ${secret}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
