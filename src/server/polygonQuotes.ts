import { polygonRateLimitedFetch } from '@/server/polygonRateLimit';

export type Quote = { price: number; asOf: string };
export type QuoteMap = Record<string, Quote>;

type AggsResponse = { results?: Array<{ T?: string; c: number; t: number }> };

/** The last `count` weekdays before today, newest first (YYYY-MM-DD, UTC). */
export function recentWeekdays(count: number, now = new Date()): string[] {
  const dates: string[] = [];
  const day = new Date(now);
  while (dates.length < count) {
    day.setUTCDate(day.getUTCDate() - 1);
    if (day.getUTCDay() !== 0 && day.getUTCDay() !== 6) dates.push(day.toISOString().slice(0, 10));
  }
  return dates;
}

/** Latest close for each ticker. One request covers the whole market for a day. */
export async function fetchLatestCloses(tickers: readonly string[]): Promise<QuoteMap> {
  const apiKey = process.env.POLYGON_API_KEY?.trim();
  if (!apiKey) throw new Error('Missing POLYGON_API_KEY environment variable.');

  const wanted = new Set(tickers);
  // Five weekdays reaches past any market holiday.
  for (const date of recentWeekdays(5)) {
    const response = await polygonRateLimitedFetch(
      `https://api.polygon.io/v2/aggs/grouped/locale/us/market/stocks/${date}?adjusted=true&apiKey=${apiKey}`
    );
    // 403 means that day is not available on this plan yet, so try the day before.
    if (response.status === 403) continue;
    if (!response.ok) throw new Error(`Polygon request failed (${response.status}).`);

    const { results = [] } = (await response.json()) as AggsResponse;
    const quotes: QuoteMap = {};
    for (const { T: ticker, c: price, t: time } of results) {
      if (ticker && wanted.has(ticker) && Number.isFinite(price) && price > 0) {
        quotes[ticker] = { price, asOf: new Date(time).toISOString() };
      }
    }
    if (Object.keys(quotes).length > 0) return quotes;
  }
  throw new Error('Polygon returned no recent prices.');
}
