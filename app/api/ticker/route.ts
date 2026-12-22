/**
 * app/api/ticker/route.ts
 *
 * GET /api/ticker?ticker=AAPL
 *
 * Returns an EnrichedTicker for the requested symbol.
 *
 * Strategy:
 * 1. If the ticker is in the pre-loaded cache → return from cache immediately.
 *    (Sample data never changes, so a refresh is served from the cache too.)
 * 2. If the ticker is NOT in the universe (user typed an arbitrary symbol) →
 *    fetch it on demand and score it the same way.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getCacheSnapshot } from '@/lib/dataCache';
import { enrichTicker } from '@/lib/enrichTicker';

// We re-use the existing fundamentals + stock providers for out-of-universe tickers
import { getFundamentalsDataProvider, getStockDataProvider } from '@/providers';

const fundamentalsProvider = getFundamentalsDataProvider();
const stockProvider = getStockDataProvider();

export async function GET(request: NextRequest) {
  const tickerParam = request.nextUrl.searchParams.get('ticker') ?? '';
  const ticker = tickerParam.trim().toUpperCase();
  const forceRefresh = request.nextUrl.searchParams.get('refresh') === '1';

  if (!ticker) {
    return NextResponse.json({ error: 'Missing ticker parameter.' }, { status: 400 });
  }

  const snapshot = await getCacheSnapshot();

  // 1. Happy path: serve from cache for universe tickers
  if (!forceRefresh || (process.env.DATA_MODE ?? 'mock').toLowerCase() !== 'real') {
    const cached = snapshot.tickers.find((t) => t.ticker === ticker);
    if (cached) {
      return NextResponse.json({ status: 'ready', ticker: cached });
    }
  }

  // 2. Ticker not in universe (or forceRefresh) — fetch on-demand
  try {
    const [fundamentalsRaw, quote] = await Promise.all([
      fundamentalsProvider.getFundamentals(ticker, { forceRefresh }),
      stockProvider.getLatestQuote(ticker, { forceRefresh }).catch(() => null)
    ]);

    const enriched = enrichTicker({
      ticker,
      companyName: fundamentalsRaw.companyName ?? null,
      quote: quote ? { price: quote.price, asOf: quote.updatedAt } : null,
      facts: fundamentalsRaw
    });

    return NextResponse.json({ status: 'ready', ticker: enriched });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not load ticker data.';
    if (message.includes('Missing')) {
      return NextResponse.json({ error: 'Service configuration error.' }, { status: 500 });
    }
    const status = message.includes('Please provide') ? 400 : 502;
    return NextResponse.json({ error: message }, { status });
  }
}
