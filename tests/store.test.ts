import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FileStore, PostgresStore, Snapshot, Store } from '@/server/store';

const holding = (ticker: string) => ({ ticker, companyName: ticker, shares: 1.5, purchasePrice: 10.25, purchaseDate: '2026-01-02' });
const snapshot = (lastUpdated: string): Snapshot => ({ tickers: [], lastUpdated, dataMode: 'mock', scoreVersion: 'v2' });
const tempDir = () => fs.mkdtemp(path.join(os.tmpdir(), 'stock-scout-'));

function behavesLikeAStore(getStore: () => Store) {
  it('keeps each owner separate', async () => {
    const [ann, bob] = [randomUUID(), randomUUID()];
    await getStore().addHolding(ann, { ...holding('AAPL'), notes: 'first' });
    await getStore().addHolding(bob, holding('MSFT'));
    expect(await getStore().listHoldings(ann)).toEqual([{ ...holding('AAPL'), notes: 'first' }]);
    expect(await getStore().removeHoldings(bob, 'AAPL')).toBe(0);
    expect(await getStore().removeHoldings(ann, 'AAPL')).toBe(1);
    expect(await getStore().listHoldings(ann)).toEqual([]);
    expect(await getStore().listHoldings(bob)).toEqual([holding('MSFT')]);
  });

  it('does not lose simultaneous buys', async () => {
    const owner = randomUUID();
    await Promise.all(Array.from({ length: 10 }, (_, i) => getStore().addHolding(owner, holding(`T${i}`))));
    expect(await getStore().listHoldings(owner)).toHaveLength(10);
  });

  it('replaces the snapshot', async () => {
    await getStore().writeSnapshot(snapshot('2026-01-01T00:00:00.000Z'));
    await getStore().writeSnapshot(snapshot('2026-01-02T00:00:00.000Z'));
    expect(await getStore().readSnapshot()).toEqual(snapshot('2026-01-02T00:00:00.000Z'));
  });
}

describe('FileStore', () => {
  let store: Store;
  beforeAll(async () => { store = new FileStore(await tempDir()); });
  behavesLikeAStore(() => store);

  it('hands an old shared portfolio to the first visitor only', async () => {
    const dir = await tempDir();
    await fs.writeFile(path.join(dir, 'portfolio.json'), JSON.stringify({ holdings: [holding('KO')], trades: [1] }));
    const old = new FileStore(dir);
    const first = randomUUID();
    await old.addHolding(first, holding('PEP'));
    expect((await old.listHoldings(first)).map((h) => h.ticker)).toEqual(['KO', 'PEP']);
    expect(await old.listHoldings(randomUUID())).toEqual([]);
    expect(JSON.parse(await fs.readFile(path.join(dir, 'portfolio.json'), 'utf8')).trades).toEqual([1]);
  });

  it('refuses to overwrite a portfolio file it cannot read', async () => {
    const dir = await tempDir();
    await fs.writeFile(path.join(dir, 'portfolio.json'), '{ broken');
    await expect(new FileStore(dir).addHolding(randomUUID(), holding('KO'))).rejects.toThrow();
    expect(await fs.readFile(path.join(dir, 'portfolio.json'), 'utf8')).toBe('{ broken');
  });
});

const testDatabase = process.env.TEST_DATABASE_URL;
describe.skipIf(!testDatabase)('PostgresStore', () => {
  let store: PostgresStore;
  beforeAll(() => { store = new PostgresStore(testDatabase!); });
  afterAll(() => store.close());
  behavesLikeAStore(() => store);
});
