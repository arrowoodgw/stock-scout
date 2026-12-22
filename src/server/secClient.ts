import { CompanyFactsResponse, ParsedFacts, parseCompanyFacts } from '@/lib/secFacts';

const COMPANY_TICKERS_URL = 'https://www.sec.gov/files/company_tickers.json';
const COMPANY_FACTS_BASE = 'https://data.sec.gov/api/xbrl/companyfacts';

/** SEC allows 10 requests per second. Stay under it. */
const MIN_INTERVAL_MS = 125;
const REQUEST_TIMEOUT_MS = 20_000;

/** One reported Berkshire share is a class A share, worth 1,500 class B. */
const SHARES_MULTIPLIER: Record<string, number> = { 'BRK.B': 1500 };

let nextSlot = 0;
let cikMap: Promise<Map<string, string>> | null = null;

async function waitForSlot(): Promise<void> {
  const now = Date.now();
  const slot = Math.max(now, nextSlot);
  nextSlot = slot + MIN_INTERVAL_MS;
  if (slot > now) await new Promise((resolve) => setTimeout(resolve, slot - now));
}

async function fetchSecJson<T>(url: string): Promise<T> {
  const userAgent = process.env.SEC_USER_AGENT?.trim();
  if (!userAgent) throw new Error('Missing SEC_USER_AGENT environment variable.');

  for (let attempt = 1; ; attempt++) {
    await waitForSlot();
    const response = await fetch(url, {
      cache: 'no-store',
      headers: { 'User-Agent': userAgent, Accept: 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    if (response.ok) return (await response.json()) as T;
    if (attempt === 2 || (response.status !== 429 && response.status < 500)) {
      throw new Error(`SEC request failed (${response.status}).`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

/** SEC writes share classes with a dash (BRK-B); Polygon and this app use a dot. */
function secSymbol(ticker: string): string {
  return ticker.trim().toUpperCase().replace('.', '-');
}

async function getCik(ticker: string): Promise<string> {
  cikMap ??= fetchSecJson<Record<string, { cik_str: number; ticker: string }>>(COMPANY_TICKERS_URL)
    .then((payload) => new Map(
      Object.values(payload).map((entry) => [entry.ticker.toUpperCase(), String(entry.cik_str).padStart(10, '0')])
    ))
    .catch((error) => {
      cikMap = null; // allow a retry next time
      throw error;
    });
  const cik = (await cikMap).get(secSymbol(ticker));
  if (!cik) throw new Error('Ticker was not found in SEC company mapping.');
  return cik;
}

export async function fetchParsedFacts(ticker: string): Promise<ParsedFacts> {
  const cik = await getCik(ticker);
  const payload = await fetchSecJson<CompanyFactsResponse>(`${COMPANY_FACTS_BASE}/CIK${cik}.json`);
  return parseCompanyFacts(payload, { sharesMultiplier: SHARES_MULTIPLIER[ticker.trim().toUpperCase()] });
}
