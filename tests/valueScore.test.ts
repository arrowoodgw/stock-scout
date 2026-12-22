import { describe, expect, it } from 'vitest';
import { calculateValueScore } from '@/lib/valueScore';

const full = { peTtm: 10, ps: 1, revenueGrowthYoY: 20, operatingMargin: 25 };

describe('calculateValueScore', () => {
  it('gives full marks for cheap, growing and profitable', () => {
    expect(calculateValueScore(full).total).toBe(100);
  });

  it('leaves out an unknown factor instead of scoring it zero', () => {
    const result = calculateValueScore({ ...full, operatingMargin: null });
    expect(result.breakdown.operatingMarginScore).toBeNull();
    expect(result.total).toBe(100);
  });

  it('does not score a company with two unknown factors', () => {
    expect(calculateValueScore({ ...full, peTtm: null, ps: null }).total).toBeNull();
  });

  it('scores a loss-making company zero on P/E, which is not the same as unknown', () => {
    const result = calculateValueScore({ ...full, peTtm: -5 });
    expect(result.breakdown.peScore).toBe(0);
    expect(result.total).toBe(80);
  });

  it('judges P/E against the sector', () => {
    const pe = (sector: string) => calculateValueScore({ ...full, peTtm: 25, sector }).breakdown.peScore!;
    expect(pe('Technology')).toBeGreaterThan(pe('Financials'));
  });
});
