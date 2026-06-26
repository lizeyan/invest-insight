import { describe, expect, it } from 'vitest';
import { fxRatesFromBaselineDataPoints } from '../../src/server/fx';

describe('server FX adapter', () => {
  it('returns cached USD/CNY points without synthetic fallbacks when no dates are required', () => {
    expect(
      fxRatesFromBaselineDataPoints([
        {
          id: 'USD_CNY:2026-06-18',
          kind: 'USD_CNY',
          source: 'fixture',
          date: '2026-06-18',
          value: 7.2,
          currency: 'CNY',
          providerTimestamp: '2026-06-18T15:00:00.000Z',
          fallback: false
        },
        {
          id: 'CSI300_CLOSE:2026-06-18',
          kind: 'CSI300_CLOSE',
          source: 'fixture',
          date: '2026-06-18',
          value: 3977.55,
          currency: 'CNY',
          providerTimestamp: '2026-06-18T15:00:00.000Z',
          fallback: false
        }
      ])
    ).toEqual([{ date: '2026-06-18', from: 'USD', to: 'CNY', rate: 7.2, source: 'fixture' }]);
  });

  it('preserves fallback flags from cached USD/CNY points', () => {
    expect(
      fxRatesFromBaselineDataPoints([
        {
          id: 'USD_CNY:2026-06-18',
          kind: 'USD_CNY',
          source: 'manual',
          date: '2026-06-18',
          value: 7.2,
          currency: 'CNY',
          providerTimestamp: '2026-06-18T15:00:00.000Z',
          fallback: true
        }
      ])
    ).toEqual([{ date: '2026-06-18', from: 'USD', to: 'CNY', rate: 7.2, source: 'manual', fallback: true }]);
  });

  it('adds a synthetic fallback only when a required USD date has no prior cached rate', () => {
    expect(
      fxRatesFromBaselineDataPoints(
        [
          {
            id: 'USD_CNY:2026-06-18',
            kind: 'USD_CNY',
            source: 'fixture',
            date: '2026-06-18',
            value: 7.2,
            currency: 'CNY',
            providerTimestamp: '2026-06-18T15:00:00.000Z',
            fallback: false
          }
        ],
        {
          asOfDate: '2026-06-19',
          events: [
            {
              id: 'open-usd',
              date: '2026-01-01',
              type: 'opening_position',
              accountId: 'usd-account',
              productId: 'usd-fund',
              currency: 'USD',
              marketValue: 1000
            },
            {
              id: 'open-cny',
              date: '2026-01-01',
              type: 'opening_position',
              accountId: 'fund-account',
              productId: 'fund-001',
              currency: 'CNY',
              marketValue: 1000
            }
          ]
        }
      )
    ).toEqual([
      { date: '2026-01-01', from: 'USD', to: 'CNY', rate: 0, source: 'missing_fx_rate', fallback: true },
      { date: '2026-06-18', from: 'USD', to: 'CNY', rate: 7.2, source: 'fixture' }
    ]);
  });
});
