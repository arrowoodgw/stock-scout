import { FundamentalsDataProvider, RequestOptions, StockFundamentals } from './types';

const FUNDAMENTALS_TTL_MS = 24 * 60 * 60 * 1000;

type CacheEntry = {
  expiresAt: number;
  value: StockFundamentals;
};

const fundamentalsCache = new Map<string, CacheEntry>();
const fundamentalsInFlight = new Map<string, Promise<StockFundamentals>>();

function isBrowser() {
  return typeof window !== 'undefined';
}

function normalizeTicker(input: string) {
  const ticker = input.trim().toUpperCase();
  if (!ticker) {
    throw new Error('Please provide a ticker symbol.');
  }
  return ticker;
}

async function fetchJson<T>(path: string): Promise<T> {
  const response = await fetch(path, {
    method: 'GET',
    cache: 'no-store'
  });

  const payload = (await response.json()) as T & { error?: string };

  if (!response.ok) {
    throw new Error(payload.error ?? `Request failed (${response.status}).`);
  }

  return payload;
}

export class SecFundamentalsDataProvider implements FundamentalsDataProvider {
  async getFundamentals(tickerInput: string, options?: RequestOptions): Promise<StockFundamentals> {
    const ticker = normalizeTicker(tickerInput);

    if (isBrowser()) {
      return fetchJson<StockFundamentals>(`/api/fundamentals?ticker=${encodeURIComponent(ticker)}${options?.forceRefresh ? '&refresh=1' : ''}`);
    }

    if (!options?.forceRefresh) {
      const cached = fundamentalsCache.get(ticker);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.value;
      }

      const inFlight = fundamentalsInFlight.get(ticker);
      if (inFlight) {
        return inFlight;
      }
    }

    const request = (async () => {
      // Imported here so the SEC client stays out of the browser bundle.
      const { fetchParsedFacts } = await import('@/server/secClient');
      const facts = await fetchParsedFacts(ticker);
      // Price-based ratios are added by the caller, which has the price.
      const fundamentals: StockFundamentals = { ticker, marketCap: null, peTtm: null, ps: null, ...facts };

      fundamentalsCache.set(ticker, {
        value: fundamentals,
        expiresAt: Date.now() + FUNDAMENTALS_TTL_MS
      });

      return fundamentals;
    })();

    fundamentalsInFlight.set(ticker, request);

    try {
      return await request;
    } finally {
      fundamentalsInFlight.delete(ticker);
    }
  }
}
