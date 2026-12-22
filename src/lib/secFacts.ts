/**
 * Turns a SEC "company facts" document into the handful of numbers we score.
 *
 * Pure functions, no I/O. This is the only place SEC facts are interpreted.
 *
 * Things about SEC data that are easy to get wrong:
 *  - Q4 is rarely reported on its own; it only exists inside the annual total.
 *  - A 10-Q repeats last year's figures, so "the last four quarters in the file"
 *    can silently include a quarter from the wrong year.
 *  - Companies switch tags over time and leave the old one behind, years stale.
 *  - `fy` and `fp` describe the *filing*, not the period. Only trust start/end.
 */

export type FactPoint = {
  start?: string;
  end?: string;
  filed?: string;
  form?: string;
  fp?: string;
  fy?: number;
  val?: number;
};

export type CompanyFactsResponse = {
  entityName?: string;
  facts?: Record<string, Record<string, { units?: Record<string, FactPoint[]> }>>;
};

export type ParsedFacts = {
  companyName: string | null;
  epsTtm: number | null;
  revenueTtm: number | null;
  revenueGrowthYoY: number | null;
  operatingMargin: number | null;
  sharesOutstanding: number | null;
  /** End of the period the revenue figure covers. */
  asOf: string | null;
};

export type ParseOptions = {
  /** Ignore anything filed after this date (YYYY-MM-DD). Defaults to today. */
  knownOn?: string;
  /** Share classes that trade at a fraction of the reported share, e.g. BRK.B = 1500. */
  sharesMultiplier?: number;
};

const DAY_MS = 86_400_000;
/** Fiscal calendars drift by a few days (52/53-week years). */
const DATE_TOLERANCE_DAYS = 10;
/** Older than this and we would be scoring a company on ancient history. */
const MAX_AGE_DAYS = 550;

const REVENUE = [
  'Revenues',
  'RevenueFromContractWithCustomerExcludingAssessedTax',
  'RevenueFromContractWithCustomerIncludingAssessedTax',
  'RevenuesNetOfInterestExpense',
  'SalesRevenueNet',
  'Revenue',
  'RevenueFromContractsWithCustomers'
];
const OPERATING_INCOME = ['OperatingIncomeLoss', 'ProfitLossFromOperatingActivities'];
const NET_INCOME = ['NetIncomeLossAvailableToCommonStockholdersBasic', 'NetIncomeLoss'];
const EPS = ['EarningsPerShareDiluted', 'EarningsPerShareBasic'];
const DILUTED_SHARES = [
  'WeightedAverageNumberOfDilutedSharesOutstanding',
  'WeightedAverageNumberOfSharesOutstandingBasic'
];

/** A fact covering a span of time. `start` and `end` are day numbers. */
type Period = { start: number; end: number; days: number; val: number; filed: string };
type Series = { unit: string; periods: Period[] };

function toDay(date: string): number {
  return Math.round(Date.parse(`${date}T00:00:00.000Z`) / DAY_MS);
}

function near(a: number, b: number): boolean {
  return Math.abs(a - b) <= DATE_TOLERANCE_DAYS;
}

function toPeriods(points: FactPoint[], knownOn: string): Period[] {
  // Restatements repeat a period; keep the most recently filed value.
  const latest = new Map<string, Period>();
  for (const p of points) {
    if (!p.start || !p.end || typeof p.val !== 'number' || !Number.isFinite(p.val)) continue;
    const filed = p.filed ?? p.end;
    if (filed > knownOn) continue;

    const start = toDay(p.start);
    const end = toDay(p.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;

    const key = `${start}:${end}`;
    const existing = latest.get(key);
    if (!existing || filed >= existing.filed) {
      latest.set(key, { start, end, days: end - start + 1, val: p.val, filed });
    }
  }
  return [...latest.values()].sort((a, b) => b.end - a.end || b.days - a.days);
}

/**
 * Of several equivalent tags, use whichever has the most recent data.
 * Order in `concepts` only breaks ties.
 */
function pickSeries(
  payload: CompanyFactsResponse,
  concepts: string[],
  preferredUnit: string,
  knownOn: string
): Series | null {
  let best: Series | null = null;
  for (const namespace of ['us-gaap', 'ifrs-full']) {
    for (const concept of concepts) {
      const units = payload.facts?.[namespace]?.[concept]?.units;
      if (!units) continue;
      const names = Object.keys(units).sort((a, b) => Number(b === preferredUnit) - Number(a === preferredUnit));
      for (const unit of names) {
        const periods = toPeriods(units[unit], knownOn);
        if (!periods.length) continue;
        if (!best || periods[0].end > best.periods[0].end + DATE_TOLERANCE_DAYS) {
          best = { unit, periods };
        }
        break;
      }
    }
  }
  return best;
}

/** Total for the twelve months ending at `end`, or null if it cannot be worked out. */
function twelveMonthsEnding(periods: Period[], end: number): number | null {
  const isYear = (p: Period) => p.days >= 350 && p.days <= 380;

  const full = periods.find((p) => isYear(p) && near(p.end, end));
  if (full) return full.val;

  // Last full year + this year so far - the same stretch of last year.
  for (const soFar of periods.filter((p) => near(p.end, end) && p.days >= 60 && p.days <= 300)) {
    const lastYear = periods.find((p) => isYear(p) && near(p.end + 1, soFar.start));
    if (!lastYear) continue;
    const sameStretch = periods.find(
      (p) => near(p.start, lastYear.start) && near(p.end, soFar.end - 365) && near(p.days, soFar.days)
    );
    if (sameStretch) return lastYear.val + soFar.val - sameStretch.val;
  }

  // Four back-to-back quarters.
  let total = 0;
  let quarterEnd = end;
  for (let i = 0; i < 4; i++) {
    const quarter = periods.find((p) => p.days >= 75 && p.days <= 105 && near(p.end, quarterEnd));
    if (!quarter) return null;
    total += quarter.val;
    quarterEnd = quarter.start - 1;
  }
  return total;
}

function recentEnds(periods: Period[], today: number): number[] {
  return [...new Set(periods.map((p) => p.end))].filter((end) => today - end <= MAX_AGE_DAYS);
}

function latestTtm(series: Series | null, today: number): { value: number; end: number } | null {
  if (!series) return null;
  for (const end of recentEnds(series.periods, today)) {
    const value = twelveMonthsEnding(series.periods, end);
    if (value !== null) return { value, end };
  }
  return null;
}

function yearOverYearGrowth(series: Series | null, today: number): number | null {
  if (!series) return null;
  for (const end of recentEnds(series.periods, today)) {
    const current = twelveMonthsEnding(series.periods, end);
    const prior = twelveMonthsEnding(series.periods, end - 365);
    if (current !== null && prior !== null && prior > 0) return ((current - prior) / prior) * 100;
  }
  return null;
}

/** Foreign filers' U.S. shares may each stand for several (or part of) ordinary shares. */
function isForeignFiler(payload: CompanyFactsResponse, knownOn: string): boolean {
  let latest = { filed: '', form: '' };
  for (const namespace of ['us-gaap', 'ifrs-full']) {
    for (const concept of [...REVENUE, ...NET_INCOME, 'ProfitLoss']) {
      for (const points of Object.values(payload.facts?.[namespace]?.[concept]?.units ?? {})) {
        for (const { filed, form } of points) {
          if (filed && form && filed <= knownOn && filed > latest.filed) latest = { filed, form };
        }
      }
    }
  }
  return /^(20-F|40-F|6-K)/.test(latest.form);
}

export function parseCompanyFacts(payload: CompanyFactsResponse, options: ParseOptions = {}): ParsedFacts {
  const knownOn = options.knownOn ?? new Date().toISOString().slice(0, 10);
  const today = toDay(knownOn);
  const foreign = isForeignFiler(payload, knownOn);

  const revenue = pickSeries(payload, REVENUE, 'USD', knownOn);
  const operatingIncome = pickSeries(payload, OPERATING_INCOME, 'USD', knownOn);
  const revenueTtm = latestTtm(revenue, today);

  // Margin needs both numbers over the same twelve months, in the same currency.
  let operatingMargin: number | null = null;
  if (revenueTtm && revenueTtm.value > 0 && operatingIncome?.unit === revenue?.unit && operatingIncome) {
    const income = twelveMonthsEnding(operatingIncome.periods, revenueTtm.end);
    if (income !== null) operatingMargin = (income / revenueTtm.value) * 100;
  }

  let sharesOutstanding: number | null = null;
  let epsTtm: number | null = null;
  if (!foreign) {
    const multiplier = options.sharesMultiplier ?? 1;
    // Shortest period at the latest date = the most current count.
    const shares = pickSeries(payload, DILUTED_SHARES, 'shares', knownOn)?.periods ?? [];
    const current = shares.filter((p) => p.end === shares[0].end).at(-1);
    if (current && current.val > 0 && today - current.end <= MAX_AGE_DAYS) {
      sharesOutstanding = current.val * multiplier;
    }

    // Income over current shares, rather than summing reported EPS, because older
    // EPS figures are not restated in the annual report until a year after a split.
    const netIncome = pickSeries(payload, NET_INCOME, 'USD', knownOn);
    const netIncomeTtm = netIncome?.unit === 'USD' ? latestTtm(netIncome, today) : null;
    if (netIncomeTtm && sharesOutstanding) {
      epsTtm = netIncomeTtm.value / sharesOutstanding;
    } else {
      const eps = pickSeries(payload, EPS, 'USD/shares', knownOn);
      const reported = eps?.unit === 'USD/shares' ? latestTtm(eps, today) : null;
      if (reported) epsTtm = reported.value / multiplier;
    }
  }

  return {
    companyName: payload.entityName?.trim() || null,
    epsTtm,
    revenueTtm: revenue?.unit === 'USD' ? (revenueTtm?.value ?? null) : null,
    revenueGrowthYoY: yearOverYearGrowth(revenue, today),
    operatingMargin,
    sharesOutstanding,
    asOf: revenueTtm ? new Date(revenueTtm.end * DAY_MS).toISOString() : null
  };
}
