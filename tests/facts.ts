import { CompanyFactsResponse, FactPoint } from '@/lib/secFacts';

type Quarters = [number, number, number, number];

/**
 * Builds facts the way real filers report them: 10-Qs carry the quarter, the year
 * to date and last year's comparatives; the 10-K carries annual totals only, so Q4
 * never appears by itself.
 */
export function filings(byYear: Record<number, Quarters>, lastQuarter: { year: number; q: 1 | 2 | 3 | 4 }): FactPoint[] {
  const starts = ['01-01', '04-01', '07-01', '10-01'];
  const ends = ['03-31', '06-30', '09-30', '12-31'];
  const filedOn = ['04-30', '07-31', '10-31'];
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const points: FactPoint[] = [];

  for (const year of Object.keys(byYear).map(Number)) {
    for (let q = 0; q < 4; q++) {
      if (year > lastQuarter.year || (year === lastQuarter.year && q >= lastQuarter.q)) continue;
      const covered = [year - 1, year].filter((y) => byYear[y]);
      if (q === 3) {
        for (const y of covered) {
          points.push({ start: `${y}-01-01`, end: `${y}-12-31`, val: sum(byYear[y]), fy: year, fp: 'FY', form: '10-K', filed: `${year + 1}-02-15` });
        }
        continue;
      }
      for (const y of covered) {
        const common = { end: `${y}-${ends[q]}`, fy: year, fp: `Q${q + 1}`, form: '10-Q', filed: `${year}-${filedOn[q]}` };
        points.push({ ...common, start: `${y}-${starts[q]}`, val: byYear[y][q] });
        if (q > 0) points.push({ ...common, start: `${y}-01-01`, val: sum(byYear[y].slice(0, q + 1)) });
      }
    }
  }
  return points;
}

export function company(concepts: Record<string, FactPoint[]>, unit = 'USD', namespace = 'us-gaap'): CompanyFactsResponse {
  return {
    entityName: 'Test Co',
    facts: {
      [namespace]: Object.fromEntries(
        Object.entries(concepts).map(([name, points]) => [
          name,
          { units: { [name.startsWith('WeightedAverage') ? 'shares' : name.startsWith('EarningsPerShare') ? 'USD/shares' : unit]: points } }
        ])
      )
    }
  };
}
