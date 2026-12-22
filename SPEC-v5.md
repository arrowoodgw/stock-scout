# Stock Scout SPEC v5.0: Does the score actually work?

Supersedes [SPEC-v4.md](SPEC-v4.md).

## Goal
Score U.S. stocks for value using public information, let people paper-trade on it, and show honestly whether the score has been any use.

**Who it is for:** people who want to learn how investing works before they have money, or are old enough, to invest.

**The question every feature serves:** "If I had followed this score, how would I have done?"

This is a demonstration project, not investment advice. No real trades are placed.

## Decisions

| Decision | Why |
|---|---|
| **Keep SEC EDGAR for fundamentals** (reverses v4) | Free, public and official. Each fact carries the date it was *filed*, which makes an honest backtest possible. |
| **Use Polygon for prices only** | One grouped call returns every ticker's close for a day, which suits the free tier's 5 calls per minute. |
| **Use a project-only SEC contact address** | SEC asks automated clients to name a contact in the `User-Agent` header. It is an identifier on each request, not an email. It lives in `SEC_USER_AGENT`, never in git. |
| **Missing data is "unknown", never zero** | Scoring a gap as 0 makes a company look bad when we simply do not know. |
| **No accounts; an anonymous cookie owns each portfolio** | The audience may be minors. We collect no personal information. |
| **Public demo runs on sample prices, clearly labelled** | Polygon individual plans do not allow showing their data to other people. Real prices are for people running it with their own key. |

## Milestones

### M7: Make it work
**Acceptance criteria**
- `lint`, `typecheck`, `test` and `build` pass, and CI runs them on every push.
- Rankings are served per request, never frozen at build time.
- Vercel Cron (which sends GET) refreshes the data. A failed refresh reports failure and leaves the last good data in place.
- Trailing-twelve-month (TTM) figures are correct when Q4 is only reported inside the annual total, when a company changes XBRL tags, and after a stock split.
- Companies with too little comparable data show "Not enough data" and rank last.
- Snapshots and portfolios persist in Postgres when `DATABASE_URL` is set, and in local files otherwise.
- Each visitor has their own portfolio.
- Sample mode shows the same price for a stock on every page.
- Parsed financials for at least 10 companies are checked by hand against their real filings.

### M8: Scorecard
**Acceptance criteria**
- Rebuild the score for past month-ends using only facts filed by that date (`parseCompanyFacts(facts, { knownOn })`).
- Compare the later returns of the top and bottom fifth by score with an S&P 500 fund, over the two years of prices the free tier allows.
- Show results even when the score loses.
- State the limits on the page: two years is short, and today's largest companies are already winners (survivorship bias).
- Store each day's score so a genuine live record builds up from here.

### M9: Paper portfolio worth keeping
**Acceptance criteria**
- Start with $10,000 of pretend cash. Buys and sells are priced by the server, not by the browser.
- Record the score at purchase.
- Chart portfolio value over time against the same money in an S&P 500 fund.
- Answer "did following the score help you?" by comparing high-score and low-score picks.

### M10: Plain English
**Acceptance criteria**
- Every score has a one-sentence reason, such as "Cheap for its profits, but sales are shrinking."
- Every metric has a short beginner explanation.

### M11: A wider universe
**Acceptance criteria**
- About 500 companies, loaded from SEC's nightly bulk file rather than one request each.
- Sector medians are calculated from the data instead of hardcoded.

## Known limits
- Foreign companies filing 20-F or 40-F report in other currencies, and their U.S. shares can represent several ordinary shares. We show growth and margin but not P/E or P/S, so they are not scored.
- Many banks and some large companies do not report operating income. They are scored on the other three factors.
- Between a stock split and the next quarterly filing, share counts are stale, so P/E and P/S will be wrong.

## Non-goals
- Real trading or brokerage links
- Buy or sell recommendations
- Intraday prices
- Payments
