import { describe, expect, it } from 'vitest';
import { parseCompanyFacts } from '@/lib/secFacts';
import { company, filings } from './facts';

const knownOn = '2025-12-01';
// A retailer: the holiday quarter is worth as much as the other three together.
const revenue = filings({ 2022: [80, 80, 80, 240], 2023: [90, 90, 90, 270], 2024: [100, 100, 100, 300], 2025: [110, 110, 110, 0] }, { year: 2025, q: 3 });

describe('parseCompanyFacts', () => {
  it('includes Q4 in the trailing year although it is never reported alone', () => {
    const facts = parseCompanyFacts(company({ Revenues: revenue }), { knownOn });
    expect(facts.revenueTtm).toBe(300 + 110 * 3);
    expect(facts.asOf).toBe('2025-09-30T00:00:00.000Z');
  });

  it('compares the trailing year with the one before it', () => {
    const facts = parseCompanyFacts(company({ Revenues: revenue }), { knownOn });
    expect(facts.revenueGrowthYoY).toBeCloseTo((630 / 570 - 1) * 100);
  });

  it('uses the annual total right after a 10-K', () => {
    const points = filings({ 2023: [90, 90, 90, 270], 2024: [100, 100, 100, 300] }, { year: 2024, q: 4 });
    const facts = parseCompanyFacts(company({ Revenues: points }), { knownOn: '2025-03-01' });
    expect(facts.revenueTtm).toBe(600);
    expect(facts.revenueGrowthYoY).toBeCloseTo((600 / 540 - 1) * 100);
  });

  it('ignores a tag the company stopped using', () => {
    const old = filings({ 2017: [10, 10, 10, 10], 2018: [12, 12, 12, 12] }, { year: 2018, q: 4 });
    const facts = parseCompanyFacts(
      company({ Revenues: old, RevenueFromContractWithCustomerExcludingAssessedTax: revenue }),
      { knownOn }
    );
    expect(facts.revenueTtm).toBe(630);
  });

  it('returns nothing rather than figures that are years old', () => {
    const old = filings({ 2017: [10, 10, 10, 10], 2018: [12, 12, 12, 12] }, { year: 2018, q: 4 });
    expect(parseCompanyFacts(company({ Revenues: old }), { knownOn }).revenueTtm).toBeNull();
  });

  it('handles 53-week fiscal years', () => {
    const facts = parseCompanyFacts(company({
      Revenues: [
        { start: '2022-09-25', end: '2023-09-30', val: 1000, filed: '2023-11-03', form: '10-K' },
        { start: '2022-09-25', end: '2022-12-31', val: 300, filed: '2023-02-03', form: '10-Q' },
        { start: '2023-10-01', end: '2023-12-30', val: 350, filed: '2024-02-02', form: '10-Q' }
      ]
    }), { knownOn: '2024-03-01' });
    expect(facts.revenueTtm).toBe(1050);
  });

  it('uses the latest restatement, but only once it has been filed', () => {
    const points = [
      { start: '2024-01-01', end: '2024-12-31', val: 500, filed: '2025-02-15', form: '10-K' },
      { start: '2024-01-01', end: '2024-12-31', val: 450, filed: '2025-06-01', form: '10-K/A' }
    ];
    const at = (date: string) => parseCompanyFacts(company({ Revenues: points }), { knownOn: date }).revenueTtm;
    expect(at('2025-01-31')).toBeNull();
    expect(at('2025-03-01')).toBe(500);
    expect(at('2025-07-01')).toBe(450);
  });

  it('divides income by current shares, so a split does not distort EPS', () => {
    const income = filings({ 2023: [10, 10, 10, 10], 2024: [10, 10, 10, 10], 2025: [10, 10, 10, 0] }, { year: 2025, q: 3 });
    const shares = [
      { start: '2024-01-01', end: '2024-12-31', val: 1, filed: '2025-02-15', form: '10-K' },
      { start: '2025-01-01', end: '2025-09-30', val: 9, filed: '2025-10-31', form: '10-Q' },
      { start: '2025-07-01', end: '2025-09-30', val: 10, filed: '2025-10-31', form: '10-Q' } // after a 10:1 split
    ];
    const payload = company({ NetIncomeLoss: income, WeightedAverageNumberOfDilutedSharesOutstanding: shares });
    expect(parseCompanyFacts(payload, { knownOn })).toMatchObject({ sharesOutstanding: 10, epsTtm: 4 });
    expect(parseCompanyFacts(payload, { knownOn, sharesMultiplier: 1500 }).epsTtm).toBeCloseTo(4 / 1500);
  });

  it('measures margin over the same twelve months as revenue', () => {
    const income = filings({ 2024: [10, 10, 10, 60], 2025: [11, 11, 11, 0] }, { year: 2025, q: 3 });
    expect(parseCompanyFacts(company({ Revenues: revenue, OperatingIncomeLoss: income }), { knownOn }).operatingMargin)
      .toBeCloseTo((93 / 630) * 100);
  });

  it('gives foreign filers growth and margin but nothing per share or in dollars', () => {
    const year = (y: number, val: number) => ({ start: `${y}-01-01`, end: `${y}-12-31`, val, filed: `${y + 1}-03-01`, form: '20-F' });
    const facts = parseCompanyFacts(company({
      Revenue: [year(2023, 100), year(2024, 120)],
      ProfitLossFromOperatingActivities: [year(2023, 20), year(2024, 30)]
    }, 'EUR', 'ifrs-full'), { knownOn });
    expect(facts).toMatchObject({ revenueTtm: null, epsTtm: null, sharesOutstanding: null });
    expect(facts.revenueGrowthYoY).toBeCloseTo(20);
    expect(facts.operatingMargin).toBeCloseTo(25);
  });

  it('copes with an empty document', () => {
    expect(parseCompanyFacts({}, { knownOn })).toMatchObject({ companyName: null, revenueTtm: null, epsTtm: null, asOf: null });
  });
});
