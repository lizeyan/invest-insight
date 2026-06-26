import { describe, expect, it } from 'vitest';
import { calculateTwr, calculateXirr } from '../../src/shared/returns';

describe('return calculations', () => {
  it('rejects XIRR inputs without enough or opposite-signed cash flows', () => {
    expect(() => calculateXirr([{ date: '2026-01-01', amount: -1000 }])).toThrow('at least two cash flows');
    expect(() =>
      calculateXirr([
        { date: '2026-01-01', amount: 1000 },
        { date: '2026-02-01', amount: 100 }
      ])
    ).toThrow('both positive and negative');
  });

  it('calculates XIRR for dated personal cash flows', () => {
    const result = calculateXirr([
      { date: '2026-01-01', amount: -10000 },
      { date: '2026-06-18', amount: 10420 }
    ]);

    expect(result).toBeCloseTo(0.0935, 4);
  });

  it('calculates time-weighted return across valuation periods', () => {
    const result = calculateTwr([
      { startValue: 10000, endValueBeforeFlow: 10200 },
      { startValue: 11200, endValueBeforeFlow: 11760 }
    ]);

    expect(result).toBeCloseTo(0.071, 3);
  });

  it('rejects invalid TWR periods', () => {
    expect(() => calculateTwr([])).toThrow('at least one valuation period');
    expect(() => calculateTwr([{ startValue: 0, endValueBeforeFlow: 100 }])).toThrow('cannot be zero');
  });
});
