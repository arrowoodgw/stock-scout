import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Snapshot, Store } from '@/server/store';
import { tickers } from '@/universe/top50MarketCap';
import { company, filings } from './facts';

/** Real mode against fake SEC and Polygon servers. */
let secStatus = 200;
let polygonStatus: (call: number) => number = () => 200;
let store: Store & { saved: Snapshot | null };
let secAgents: (string | null)[] = [];

const year = new Date().getUTCFullYear();
const points = filings({ [year - 2]: [90, 90, 90, 90], [year - 1]: [100, 100, 100, 100] }, { year: year - 1, q: 4 })
  .map((p) => ({ ...p, filed: `${year - 1}-01-01` }));
const facts = company({ Revenues: points, NetIncomeLoss: points, WeightedAverageNumberOfDilutedSharesOutstanding: points });

beforeEach(() => {
  secStatus = 200;
  polygonStatus = () => 200;
  secAgents = [];
  let polygonCalls = 0;

  vi.useFakeTimers();
  vi.resetModules();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubEnv('DATA_MODE', 'real');
  vi.stubEnv('POLYGON_API_KEY', 'key');
  vi.stubEnv('SEC_USER_AGENT', 'Test test@example.com');
  vi.stubEnv('CRON_SECRET', 'secret');

  store = {
    saved: null,
    async readSnapshot() { return this.saved; },
    async writeSnapshot(s) { this.saved = s; },
    listHoldings: async () => [],
    addHolding: async () => undefined,
    removeHoldings: async () => 0
  };
  Object.assign(globalThis, { __stockScoutStore: store, __stockScoutCache: undefined });

  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.includes('polygon.io')) {
      const status = polygonStatus(++polygonCalls);
      return Response.json({ results: tickers.map((T) => ({ T, c: 50, t: Date.now() })) }, { status });
    }
    secAgents.push(new Headers(init?.headers).get('user-agent'));
    if (url.endsWith('company_tickers.json')) {
      return Response.json(tickers.map((t, i) => ({ ticker: t.replace('.', '-'), cik_str: i + 1 })));
    }
    return Response.json(facts, { status: secStatus });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** Fast-forwards the clock until the work is done, skipping the rate-limit waits. */
async function settle<T>(work: Promise<T>): Promise<T> {
  let done = false;
  const finish = () => { done = true; };
  work.then(finish, finish);
  while (!done) await vi.advanceTimersByTimeAsync(1_000);
  return work;
}

const loadCron = () => import('../app/api/cron/refresh/route');
const cronRequest = (token = 'secret') =>
  new NextRequest('http://localhost/api/cron/refresh', { headers: { authorization: `Bearer ${token}` } });

describe('refresh', () => {
  it('runs from a GET, which is what Vercel Cron sends', async () => {
    const { GET } = await loadCron();
    expect((await GET(cronRequest('wrong!'))).status).toBe(401);
    const response = await settle(GET(cronRequest()));
    expect(await response.json()).toMatchObject({ ok: true, tickerCount: 50 });
    expect(store.saved?.tickers.every((t) => t.valueScore !== null)).toBe(true);
    expect(new Set(secAgents)).toEqual(new Set(['Test test@example.com']));
  });

  it('finds Berkshire, whose symbol SEC writes differently', async () => {
    await settle((await loadCron()).GET(cronRequest()));
    expect(store.saved?.tickers.find((t) => t.ticker === 'BRK.B')?.revenueTtm).toBe(400);
  });

  it('falls back a day when Polygon has not released the latest one', async () => {
    polygonStatus = (call) => (call === 1 ? 403 : 200);
    expect((await settle((await loadCron()).GET(cronRequest()))).status).toBe(200);
  });

  it('serves fresh data even when it cannot be saved', async () => {
    store.writeSnapshot = async () => { throw new Error('read-only file system'); };
    const { getCacheSnapshot } = await import('@/lib/dataCache');
    expect(await settle(getCacheSnapshot())).toMatchObject({ status: 'ready', tickers: { length: 50 } });
  });

  it('keeps the last good data and reports failure when SEC is down', async () => {
    const { GET } = await loadCron();
    await settle(GET(cronRequest()));
    secStatus = 404;
    const response = await settle(GET(cronRequest()));
    expect(response.status).toBe(502);
    expect((await response.json()).error).toContain('50 of 50');

    const { getCacheSnapshot } = await import('@/lib/dataCache');
    const after = await settle(getCacheSnapshot());
    expect(after.status).toBe('ready');
    expect(after.tickers[0].valueScore).not.toBeNull();
  });

  it('picks up newer data saved by another server', async () => {
    const { getCacheSnapshot } = await import('@/lib/dataCache');
    await settle(getCacheSnapshot());
    store.saved = { ...store.saved!, tickers: store.saved!.tickers.slice(0, 1), lastUpdated: '2999-01-01T00:00:00.000Z' };
    vi.setSystemTime(Date.now() + 61_000);
    expect((await settle(getCacheSnapshot())).tickers).toHaveLength(1);
  });

  it('never serves sample data in real mode', async () => {
    const { getCacheSnapshot } = await import('@/lib/dataCache');
    store.saved = { tickers: [], lastUpdated: '2999-01-01T00:00:00.000Z', dataMode: 'mock', scoreVersion: 'v2' };
    expect((await settle(getCacheSnapshot())).tickers).toHaveLength(50);
  });
});
