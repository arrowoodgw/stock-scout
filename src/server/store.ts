/**
 * Persistence for the scored snapshot and for portfolios.
 *
 * DATABASE_URL set → Postgres (needed on Vercel, whose disk is read-only).
 * Otherwise        → JSON files in ./data, for running locally with no setup.
 */

import { promises as fs } from 'fs';
import path from 'path';
import { Pool, PoolClient } from 'pg';
import { EnrichedTicker, PortfolioHolding } from '@/types';

export type Snapshot = {
  tickers: EnrichedTicker[];
  lastUpdated: string;
  dataMode: 'real' | 'mock';
  scoreVersion: 'v1' | 'v2';
};

export interface Store {
  readSnapshot(): Promise<Snapshot | null>;
  writeSnapshot(snapshot: Snapshot): Promise<void>;
  listHoldings(owner: string): Promise<PortfolioHolding[]>;
  addHolding(owner: string, holding: PortfolioHolding): Promise<void>;
  /** Removes every lot of a ticker. Returns how many were removed. */
  removeHoldings(owner: string, ticker: string): Promise<number>;
}

// ---------------------------------------------------------------------------
// Local files
// ---------------------------------------------------------------------------

type PortfolioFile = {
  owners?: Record<string, PortfolioHolding[]>;
  /** Written by versions that had one shared portfolio. */
  holdings?: PortfolioHolding[];
  [key: string]: unknown;
};

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T;
  } catch (error) {
    // Anything but "not there yet" must surface, or a write would erase the file.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function writeJson(file: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(value, null, 2), 'utf8');
  await fs.rename(tmp, file);
}

export class FileStore implements Store {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly dir: string) {}

  private get snapshotFile() {
    return path.join(this.dir, 'cache', 'rankings-snapshot.json');
  }

  private get portfolioFile() {
    return path.join(this.dir, 'portfolio.json');
  }

  /** One read-modify-write at a time, so quick successive buys are not lost. */
  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work, work);
    this.queue = result.catch(() => undefined);
    return result;
  }

  readSnapshot() {
    return readJson<Snapshot>(this.snapshotFile);
  }

  writeSnapshot(snapshot: Snapshot) {
    return this.exclusive(() => writeJson(this.snapshotFile, snapshot));
  }

  listHoldings(owner: string) {
    return this.exclusive(async () => {
      const file = await readJson<PortfolioFile>(this.portfolioFile);
      if (!file) return [];
      if (!file.owners && file.holdings?.length) {
        // Hand the old shared portfolio to the first visitor: the person running this locally.
        const { holdings, ...rest } = file;
        await writeJson(this.portfolioFile, { ...rest, owners: { [owner]: holdings } });
        return holdings;
      }
      return file.owners?.[owner] ?? [];
    });
  }

  async addHolding(owner: string, holding: PortfolioHolding) {
    await this.listHoldings(owner); // adopts an old portfolio before it could be hidden
    await this.exclusive(async () => {
      const file = (await readJson<PortfolioFile>(this.portfolioFile)) ?? {};
      const owners = file.owners ?? {};
      await writeJson(this.portfolioFile, {
        ...file,
        owners: { ...owners, [owner]: [...(owners[owner] ?? []), holding] }
      });
    });
  }

  removeHoldings(owner: string, ticker: string) {
    return this.exclusive(async () => {
      const file = await readJson<PortfolioFile>(this.portfolioFile);
      const before = file?.owners?.[owner] ?? [];
      const after = before.filter((h) => h.ticker !== ticker);
      if (after.length < before.length) {
        await writeJson(this.portfolioFile, { ...file, owners: { ...file?.owners, [owner]: after } });
      }
      return before.length - after.length;
    });
  }
}

// ---------------------------------------------------------------------------
// Postgres
// ---------------------------------------------------------------------------

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS snapshots (
    id text PRIMARY KEY,
    payload jsonb NOT NULL
  );
  CREATE TABLE IF NOT EXISTS holdings (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner uuid NOT NULL,
    ticker text NOT NULL,
    company_name text NOT NULL,
    shares double precision NOT NULL,
    purchase_price double precision NOT NULL,
    purchase_date text NOT NULL,
    notes text
  );
  CREATE INDEX IF NOT EXISTS holdings_owner_idx ON holdings (owner);
`;

export class PostgresStore implements Store {
  private readonly pool: Pool;
  private ready: Promise<void> | null = null;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString, max: 3, connectionTimeoutMillis: 10_000 });
    // Without a listener, a dropped idle connection would crash the process.
    this.pool.on('error', (error) => console.error('Postgres pool error:', error.message));
  }

  private async createSchema(): Promise<void> {
    const client: PoolClient = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Two servers starting together would otherwise race on CREATE TABLE.
      await client.query('SELECT pg_advisory_xact_lock(727265)');
      await client.query(SCHEMA);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  private async query(text: string, values: unknown[] = []) {
    this.ready ??= this.createSchema().catch((error) => {
      this.ready = null;
      throw error;
    });
    await this.ready;
    return this.pool.query(text, values);
  }

  async readSnapshot() {
    const { rows } = await this.query(`SELECT payload FROM snapshots WHERE id = 'latest'`);
    return (rows[0]?.payload as Snapshot | undefined) ?? null;
  }

  async writeSnapshot(snapshot: Snapshot) {
    await this.query(
      `INSERT INTO snapshots (id, payload) VALUES ('latest', $1)
       ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload`,
      [JSON.stringify(snapshot)]
    );
  }

  async listHoldings(owner: string): Promise<PortfolioHolding[]> {
    const { rows } = await this.query('SELECT * FROM holdings WHERE owner = $1 ORDER BY id', [owner]);
    return rows.map((row) => ({
      ticker: row.ticker,
      companyName: row.company_name,
      shares: row.shares,
      purchasePrice: row.purchase_price,
      purchaseDate: row.purchase_date,
      ...(row.notes ? { notes: row.notes } : {})
    }));
  }

  async addHolding(owner: string, h: PortfolioHolding) {
    await this.query(
      `INSERT INTO holdings (owner, ticker, company_name, shares, purchase_price, purchase_date, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [owner, h.ticker, h.companyName, h.shares, h.purchasePrice, h.purchaseDate, h.notes ?? null]
    );
  }

  async removeHoldings(owner: string, ticker: string) {
    const result = await this.query('DELETE FROM holdings WHERE owner = $1 AND ticker = $2', [owner, ticker]);
    return result.rowCount ?? 0;
  }

  close() {
    return this.pool.end();
  }
}

// Next.js bundles routes separately, so module-level state is not shared. globalThis is.
const shared = globalThis as typeof globalThis & { __stockScoutStore?: Store };

export function getStore(): Store {
  const url = process.env.DATABASE_URL?.trim();
  shared.__stockScoutStore ??= url
    ? new PostgresStore(url)
    : new FileStore(path.join(process.cwd(), 'data'));
  return shared.__stockScoutStore;
}
