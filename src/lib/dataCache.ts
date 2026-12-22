/**
 * src/lib/dataCache.ts
 *
 * Holds the scored universe. Pages and routes read from here; they never fetch
 * market data or calculate scores themselves.
 *
 * Reads come from memory, then the store (see src/server/store.ts), and only
 * then trigger a refresh. A refresh that fails leaves the last good data in place.
 */

import { ParsedFacts } from '@/lib/secFacts';
import { enrichTicker } from '@/lib/enrichTicker';
import { SCORE_VERSION } from '@/lib/valueScore';
import { mockLatestPrice } from '@/providers/mockStockDataProvider';
import { fetchLatestCloses, QuoteMap } from '@/server/polygonQuotes';
import { fetchParsedFacts } from '@/server/secClient';
import { getStore, Snapshot } from '@/server/store';
import { CacheStatus, DataCachePayload, EnrichedTicker } from '@/types';
import { companyNames, top50MarketCap } from '@/universe/top50MarketCap';

/** How often to check whether another server instance has stored newer data. */
const STORE_CHECK_MS = 60_000;
/** After a failure with nothing to serve, wait before letting a visitor retry. */
const RETRY_AFTER_FAILURE_MS = 60_000;
/** Without a scheduler (e.g. running locally), refresh once data is this old. */
const STALE_AFTER_MS = 25 * 60 * 60 * 1000;
/** Refuse to replace good data if more of the universe than this failed to load. */
const MAX_FAILED_SHARE = 0.2;

type PreloadLogLevel = 'info' | 'error';

type CacheState = {
  snapshot: Snapshot | null;
  error: string | undefined;
  failedAt: number;
  storeCheckedAt: number;
  inFlight: Promise<void> | null;
};

// Next.js bundles instrumentation, pages and routes separately, so a plain
// module-level variable would give each its own cache.
const shared = globalThis as typeof globalThis & { __stockScoutCache?: CacheState };
const state: CacheState = (shared.__stockScoutCache ??= {
  snapshot: null,
  error: undefined,
  failedAt: 0,
  storeCheckedAt: 0,
  inFlight: null
});

function logPreloadEvent(level: PreloadLogLevel, event: string, details: Record<string, unknown> = {}): void {
  const payload = {
    ts: new Date().toISOString(),
    level,
    source: 'dataCache',
    event,
    ...details
  };

  if (level === 'error') {
    console.error(JSON.stringify(payload));
    return;
  }

  console.log(JSON.stringify(payload));
}

function dataMode(): 'real' | 'mock' {
  return (process.env.DATA_MODE ?? 'mock').toLowerCase() === 'real' ? 'real' : 'mock';
}

function currentStatus(): CacheStatus {
  if (state.snapshot) return 'ready';
  if (state.inFlight) return 'loading';
  return state.error ? 'error' : 'cold';
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Refresh failed.';
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** The scored universe, loading it first if this server has nothing yet. */
export async function getCacheSnapshot(): Promise<DataCachePayload> {
  await adoptStoredSnapshot();

  if (!state.snapshot) {
    if (state.inFlight || Date.now() - state.failedAt > RETRY_AFTER_FAILURE_MS) await triggerRefresh();
  } else if (Date.now() - Date.parse(state.snapshot.lastUpdated) > STALE_AFTER_MS) {
    if (Date.now() - state.failedAt > RETRY_AFTER_FAILURE_MS) void triggerRefresh();
  }

  return {
    status: currentStatus(),
    tickers: state.snapshot?.tickers ?? [],
    lastUpdated: state.snapshot?.lastUpdated ?? null,
    ...(state.error ? { error: state.error } : {})
  };
}

/** Rebuild everything. Never throws; simultaneous callers share one refresh. */
export function triggerRefresh(): Promise<void> {
  if (state.inFlight) {
    logPreloadEvent('info', 'preload.join_in_flight');
    return state.inFlight;
  }
  state.inFlight = refresh().finally(() => {
    state.inFlight = null;
  });
  return state.inFlight;
}

export async function getCacheHealth() {
  await adoptStoredSnapshot();
  const status = currentStatus();
  return {
    status,
    lastUpdated: state.snapshot?.lastUpdated ?? null,
    universeSize: state.snapshot?.tickers.length ?? 0,
    scoredCount: state.snapshot?.tickers.filter((t) => t.valueScore !== null).length ?? 0,
    scoreVersion: SCORE_VERSION,
    dataMode: dataMode(),
    storage: process.env.DATABASE_URL?.trim() ? 'postgres' : 'file',
    cacheState: {
      status,
      error: state.error ?? null,
      inFlight: state.inFlight !== null
    }
  };
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

/** Picks up data saved by an earlier run or by another server instance. */
async function adoptStoredSnapshot(): Promise<void> {
  if (Date.now() - state.storeCheckedAt < STORE_CHECK_MS) return;
  state.storeCheckedAt = Date.now();
  try {
    const stored = await getStore().readSnapshot();
    if (!stored || stored.dataMode !== dataMode() || stored.scoreVersion !== SCORE_VERSION) return;
    if (!state.snapshot || stored.lastUpdated > state.snapshot.lastUpdated) {
      state.snapshot = stored;
      state.error = undefined;
    }
  } catch (error) {
    logPreloadEvent('error', 'snapshot.read_failed', { error: errorMessage(error) });
  }
}

async function refresh(): Promise<void> {
  const startedAt = Date.now();
  const mode = dataMode();
  logPreloadEvent('info', 'preload.started', { tickerTarget: top50MarketCap.tickers.length, dataMode: mode });

  try {
    const tickers = mode === 'real' ? await loadRealTickers() : loadMockTickers();
    // Memory first: saving is a bonus and must not cost us fresh data.
    state.snapshot = { tickers, lastUpdated: new Date().toISOString(), dataMode: mode, scoreVersion: SCORE_VERSION };
    state.error = undefined;
    state.failedAt = 0;
    logPreloadEvent('info', 'preload.succeeded', {
      durationMs: Date.now() - startedAt,
      tickerCount: tickers.length,
      scoredCount: tickers.filter((t) => t.valueScore !== null).length
    });
  } catch (error) {
    state.error = errorMessage(error);
    state.failedAt = Date.now();
    logPreloadEvent('error', 'preload.failed', { durationMs: Date.now() - startedAt, error: state.error });
    return;
  }

  try {
    await getStore().writeSnapshot(state.snapshot);
  } catch (error) {
    logPreloadEvent('error', 'snapshot.write_failed', { error: errorMessage(error) });
  }
}

async function loadRealTickers(): Promise<EnrichedTicker[]> {
  const { tickers } = top50MarketCap;
  const quotes: QuoteMap = await fetchLatestCloses(tickers);
  const results = await Promise.allSettled(tickers.map((ticker) => fetchParsedFacts(ticker)));

  const failures = results.flatMap((result, i) =>
    result.status === 'rejected' ? [{ ticker: tickers[i], error: errorMessage(result.reason) }] : []
  );
  if (failures.length > 0) logPreloadEvent('error', 'fundamentals.partial_failure', { failures });
  if (failures.length > tickers.length * MAX_FAILED_SHARE) {
    throw new Error(`Fundamentals failed for ${failures.length} of ${tickers.length} companies: ${failures[0].error}`);
  }

  return tickers.map((ticker, i) => {
    const result = results[i];
    const facts = result.status === 'fulfilled' ? result.value : NO_FACTS;
    return enrichTicker({
      ticker,
      companyName: companyNames[ticker] ?? facts.companyName,
      quote: quotes[ticker] ?? null,
      facts
    });
  });
}

const NO_FACTS: ParsedFacts = {
  companyName: null,
  epsTtm: null,
  revenueTtm: null,
  revenueGrowthYoY: null,
  operatingMargin: null,
  sharesOutstanding: null,
  asOf: null
};

// ---------------------------------------------------------------------------
// Sample data
// ---------------------------------------------------------------------------

function loadMockTickers(): EnrichedTicker[] {
  const asOf = new Date().toISOString();
  return top50MarketCap.tickers.map((ticker) =>
    enrichTicker({
      ticker,
      companyName: companyNames[ticker],
      quote: { price: mockLatestPrice(ticker), asOf },
      facts: { ...buildMockFacts(ticker), ...knownMockFacts[ticker] }
    })
  );
}

function buildMockFacts(ticker: string): ParsedFacts {
  const seed = ticker.split('').reduce((s, c) => s + c.charCodeAt(0), 0);
  const revenueTtm = 6_000_000_000 + (seed % 220) * 900_000_000;
  const opIncomeTtm = revenueTtm * (0.05 + (seed % 26) * 0.012);
  const priorRevenue = revenueTtm / (1 + (-0.04 + (seed % 18) * 0.015));
  return {
    companyName: null,
    epsTtm: 1.2 + (seed % 80) / 10,
    revenueTtm,
    revenueGrowthYoY: ((revenueTtm - priorRevenue) / Math.abs(priorRevenue)) * 100,
    operatingMargin: (opIncomeTtm / revenueTtm) * 100,
    sharesOutstanding: 500_000_000 + (seed % 200) * 10_000_000,
    asOf: new Date().toISOString()
  };
}

// Known sample fundamentals for AAPL and MSFT (mirrors mockFundamentalsDataProvider)
const knownMockFacts: Record<string, Partial<ParsedFacts>> = {
  AAPL: { epsTtm: 6.43, revenueTtm: 383_300_000_000, revenueGrowthYoY: 2.8, operatingMargin: 30.1, sharesOutstanding: 15_400_000_000 },
  MSFT: { epsTtm: 11.8, revenueTtm: 236_600_000_000, revenueGrowthYoY: 15.4, operatingMargin: 44.6, sharesOutstanding: 7_440_000_000 }
};
