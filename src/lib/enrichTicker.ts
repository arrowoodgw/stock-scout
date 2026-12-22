import { calculateValueScore, TICKER_SECTOR_MAP } from '@/lib/valueScore';
import { EnrichedTicker } from '@/types';

type Input = {
  ticker: string;
  companyName: string | null;
  quote: { price: number; asOf: string } | null;
  facts: {
    epsTtm: number | null;
    revenueTtm: number | null;
    revenueGrowthYoY: number | null;
    operatingMargin: number | null;
    sharesOutstanding?: number | null;
    asOf: string | null;
  };
};

/** Combines a price with fundamentals and scores the result. */
export function enrichTicker({ ticker, companyName, quote, facts }: Input): EnrichedTicker {
  const price = quote?.price ?? null;
  const shares = facts.sharesOutstanding ?? null;
  const peTtm = price !== null && facts.epsTtm ? price / facts.epsTtm : null;
  const marketCap = price !== null && shares !== null ? price * shares : null;
  const ps = marketCap !== null && facts.revenueTtm ? marketCap / facts.revenueTtm : null;
  const sector = TICKER_SECTOR_MAP[ticker] ?? null;

  const score = calculateValueScore({
    peTtm,
    ps,
    revenueGrowthYoY: facts.revenueGrowthYoY,
    operatingMargin: facts.operatingMargin,
    sector
  });

  return {
    ticker,
    companyName,
    latestPrice: price,
    priceAsOf: quote?.asOf ?? null,
    marketCap,
    peTtm,
    ps,
    epsTtm: facts.epsTtm,
    revenueTtm: facts.revenueTtm,
    revenueGrowthYoY: facts.revenueGrowthYoY,
    operatingMargin: facts.operatingMargin,
    valueScore: score.total,
    scoreBreakdown: score.breakdown,
    scoreVersion: score.scoreVersion,
    scoreWeights: score.weights,
    sector,
    fundamentalsAsOf: facts.asOf
  };
}
