import { getCacheSnapshot } from '@/lib/dataCache';
import { QuoteMap } from '@/server/polygonQuotes';

/** Latest price per ticker, from the same data the rankings use. */
export async function getUniverseQuotes(): Promise<QuoteMap> {
  const { tickers } = await getCacheSnapshot();
  return Object.fromEntries(
    tickers.flatMap((t) =>
      t.latestPrice !== null && t.priceAsOf !== null ? [[t.ticker, { price: t.latestPrice, asOf: t.priceAsOf }]] : []
    )
  );
}
