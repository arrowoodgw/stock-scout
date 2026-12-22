# Stock Scout

![Next.js](https://img.shields.io/badge/Next.js-14-black)
![React](https://img.shields.io/badge/React-18-61DAFB)
![Data Pipeline](https://img.shields.io/badge/Data%20refresh-daily%20at%2006%3A00%20UTC-brightgreen)
![Mode](https://img.shields.io/badge/DATA_MODE-mock%20%7C%20real-blue)

> **Not investment advice.** Stock Scout is a demonstration project built for educational purposes. Scores and portfolios are simulated, data may be delayed, incomplete or wrong, and nothing here is a recommendation to buy or sell any security.

Stock Scout scores large U.S. companies for value using public information, then lets you paper-trade on the scores. It is built for people who want to learn how investing works before they have the money, or are old enough, to do it for real.

The question it is working toward: **if you had followed the score, how would you have done?** See [SPEC-v5.md](SPEC-v5.md) for the plan and the reasoning behind it.

---

## Table of Contents

- [What You Get](#what-you-get)
- [Architecture](#architecture)
- [Value Score v2](#value-score-v2)
- [API Surface](#api-surface)
- [Vercel Deployment](#vercel-deployment)
- [All Environment Variables](#all-environment-variables)
- [Local Development](#local-development)
- [Monitoring](#monitoring)
- [Data Sources](#data-sources)
- [Portfolio Storage](#portfolio-storage)
- [Rate Limits & Operational Notes](#rate-limits--operational-notes)
- [Disclaimer](#disclaimer)

---

## What You Get

### Rankings (`/`)
- Top universe ranked by Value Score v2.
- Server-rendered initial dataset (no client fetch on first paint).
- Client-side sort/filter interactions.
- Manual “Refresh Data” workflow that triggers server refresh and polls readiness.
- Freshness metadata (`lastUpdated`, cache age) surfaced by API/UI.

### Ticker Detail (`/ticker?ticker=...`)
- Price and fundamentals view with Value Score breakdown.
- Historical chart (1M / 6M / 1Y).
- Buy action integration for portfolio simulation.
- Cache-backed data for in-universe tickers; provider fallback for out-of-universe lookups.

### Portfolio (`/portfolio`)
- Simulated holdings with P/L calculations, private to each browser. No sign-up.
- Current pricing enriched from cache (with fallback fetch when needed).
- Add/remove holdings and quick-buy integration.

---

## Architecture

1. **Refresh**: one Polygon request gets every closing price, then one SEC request per company gets its filings (`src/server/polygonQuotes.ts`, `src/server/secClient.ts`).
2. **Interpret**: `src/lib/secFacts.ts` turns raw filings into trailing-twelve-month figures.
3. **Score**: `src/lib/enrichTicker.ts` combines price and fundamentals, and `src/lib/valueScore.ts` scores them.
4. **Store**: the result is kept in memory and saved to Postgres or a local file (`src/server/store.ts`).
5. **Serve**: pages and routes read the stored result (`src/lib/dataCache.ts`). They never calculate.

A refresh happens daily through Vercel Cron, from the "Refresh" button (at most every 15 minutes), or when the data is over 25 hours old. If a refresh fails, the last good data stays up and the reason is reported.

---

## Value Score v2

Value Score v2 is computed server-side from enriched fundamentals and valuation metrics.

- A factor with no data is left out and the score is scaled from the rest. With fewer than three of the four, the company is not scored.
- Components include valuation, growth, and quality factors.
- Sector-relative normalization is applied where configured.
- Weights are configurable through environment variables.
- UI renders precomputed scores; browser does not perform scoring math.

Reference implementation:
- `src/lib/valueScore.ts`

---

## API Surface

### Market & rankings
- `GET /api/rankings` → cached ranked dataset + cache metadata.
- `GET /api/market/universe-quotes` → universe quote view.
- `GET /api/market/quote?ticker=...` → single quote.
- `GET /api/market/history?ticker=...&range=...` → chart history.
- `GET /api/fundamentals?ticker=...` → fundamentals panel data.
- `GET /api/ticker?ticker=...` → enriched ticker detail.

### Refresh & health
- `GET /api/preload` → current preload/cache status.
- `POST /api/preload?refresh=1` → refreshes the data and responds when finished.
- `GET /api/cron/refresh` → authenticated cron refresh endpoint (`POST` also works).
- `GET /api/health` → status, lastUpdated, universeSize, scoreVersion, dataMode, cacheState.

### Portfolio
- `GET /api/portfolio` → holdings + current valuation.
- `POST /api/portfolio` → add holding.
- `DELETE /api/portfolio/[ticker]` → remove holdings by ticker.
- `POST /api/portfolio/buy` → quick-buy helper endpoint.

---

## Vercel Deployment

### 1) Create project + set environment variables
Configure production env vars in Vercel (see full table below), including:
- `DATA_MODE`
- `DATABASE_URL` (Postgres, required on Vercel because its disk is read-only)
- `POLYGON_API_KEY` (real mode)
- `SEC_USER_AGENT` (real mode)
- `CRON_SECRET` (required for cron auth)

### 2) Cron schedule
`vercel.json` already defines:

```json
{
  "crons": [
    {
      "path": "/api/cron/refresh",
      "schedule": "0 6 * * *"
    }
  ]
}
```

### 3) Recommended production settings
- Set `PRELOAD_REQUIRE_ADMIN=1` to turn off the public Refresh button's endpoint.
- For a public demo use `DATA_MODE=mock`. Polygon's individual plans do not allow showing their data to other people.
- Use a strong random `CRON_SECRET`.
- Run real mode only when Polygon/SEC credentials are configured.
- Monitor `/api/health` and preload logs after each deploy.

---

## All Environment Variables

Copy and edit:

```bash
cp .env.local.example .env.local
```

| Variable | Required | Example | Purpose |
|---|---|---|---|
| `DATA_MODE` | No (defaults to mock) | `mock` / `real` | Sample or live data. Set it at build time too, because the browser code follows it. |
| `DATABASE_URL` | On Vercel | `postgres://...` | Stores scores and portfolios. Without it, local files in `data/` are used. |
| `POLYGON_API_KEY` | Yes in `real` mode | `pk_xxx` | Polygon quote/history API authentication. |
| `SEC_USER_AGENT` | Yes in `real` mode | `Jane Doe jane@domain.com` | Contact SEC asks automated clients to send with each request. Use a project-only address and keep it out of git. |
| `CRON_SECRET` | Yes for cron + protected refresh | long random string | Bearer secret for `/api/cron/refresh` and optional admin preload gating. |
| `PRELOAD_REQUIRE_ADMIN` | Optional | `1` | If set to `1`, `POST /api/preload` requires bearer auth. |
| `SCORE_VERSION` | Optional | `v1` / `v2` | Score formula: `v2` sector-relative (default) or `v1`. |
| `ALPHAVANTAGE_API_KEY` | Optional (legacy provider paths) | `demo_or_real_key` | Used only by Alpha Vantage service/provider modules. |

> Note: Keep `.env.local` out of source control. `.env.local.example` is the canonical template.

---

## Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

### Useful scripts

```bash
npm run dev       # start Next.js in development mode
npm run build     # production build
npm run start     # run production server
npm run lint      # lint project
npm run typecheck # check types
npm test          # run tests (set TEST_DATABASE_URL to include Postgres)
```

### Real mode quick start

```bash
# .env.local
DATA_MODE=real
POLYGON_API_KEY=your_polygon_key
SEC_USER_AGENT=Stock Scout project-contact@example.com
CRON_SECRET=your_long_random_secret
PRELOAD_REQUIRE_ADMIN=1
```

---

## Monitoring

### Health endpoint
`GET /api/health` response shape:

```json
{
  "status": "ready",
  "lastUpdated": "2026-02-18T06:00:01.234Z",
  "universeSize": 50,
  "scoredCount": 45,
  "scoreVersion": "v2",
  "dataMode": "real",
  "storage": "postgres",
  "cacheState": {
    "status": "ready",
    "error": null,
    "inFlight": false
  }
}
```

### Structured preload logs
Refresh lifecycle emits JSON logs with timestamps and event keys, e.g.:
- `preload.started`
- `preload.join_in_flight`
- `preload.succeeded`
- `preload.failed`
- `fundamentals.partial_failure`
- `snapshot.read_failed` / `snapshot.write_failed`

Use these logs to detect slow refreshes, startup failures, and repeated reload churn.

### Operational checks
- Verify `lastUpdated` moves after manual/cron refresh.
- Alert when `cacheState.error` persists. `status` stays `ready` while older data is being served.
- Track refresh duration (`durationMs`) from preload logs.

---

## Data Sources

- **Universe list**: `src/universe/top50MarketCap.ts`
- **Market prices/history**: Polygon.io APIs
- **Fundamentals**: SEC EDGAR Company Facts
- **Ticker→CIK mapping**: SEC's published ticker list, fetched at refresh
npm test          # run tests (set TEST_DATABASE_URL to include Postgres)

---

## Portfolio Storage

Each browser gets a random ID in a cookie, and its portfolio is stored under that ID in Postgres or, locally, in `data/portfolio.json` (gitignored). There are no accounts and no personal information. Clearing cookies loses access to the portfolio.

---

## Rate Limits & Operational Notes

- Polygon free-tier limits are strict; grouped endpoints reduce fan-out.
- SEC EDGAR requires a valid descriptive user-agent.
- SEC allows 10 requests per second; the app stays at 8.
- Refresh time in `real` mode has not been measured against the live services yet.
- Cache-first serving keeps UI responsive even when upstream providers are slow.

---

## Disclaimer

This product is for demonstration and educational purposes only. It is **not** investment advice, and no real trades are placed.
