// Shared Polygon.io rate limiter.
// Polygon free tier allows 5 requests per minute.
// All server-side Polygon API calls go through this single module so that
// separate services (universe quotes, individual quote fetches) do not
// accidentally combine to exceed the limit.

const MIN_REQUEST_INTERVAL_MS = 12 * 1000; // 12 s ≈ 5 req / min with margin

let nextSlot = 0;

export async function polygonRateLimitedFetch(url: string): Promise<Response> {
  // Reserve a slot before waiting, so simultaneous callers queue up.
  const now = Date.now();
  const slot = Math.max(now, nextSlot);
  nextSlot = slot + MIN_REQUEST_INTERVAL_MS;
  if (slot > now) {
    await new Promise<void>((resolve) => setTimeout(resolve, slot - now));
  }
  return fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
}
