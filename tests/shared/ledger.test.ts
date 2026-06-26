import { describe, expect, it } from 'vitest';
import {
  applyRevisions,
  calculatePortfolioSummary,
  calculateProductCnySummary,
  calculateProductState,
  convertToCny,
  type FxRate,
  type LedgerEvent,
  type Revision
} from '../../src/shared/ledger';

const fxRates: FxRate[] = [
  { date: '2026-01-01', from: 'USD', to: 'CNY', rate: 7.1, source: 'fixture' },
  { date: '2026-06-17', from: 'USD', to: 'CNY', rate: 7.18, source: 'fixture' },
  { date: '2026-06-18', from: 'USD', to: 'CNY', rate: 7.1842, source: 'fixture' }
];

describe('currency conversion', () => {
  it('uses exact FX rates when available', () => {
    expect(convertToCny(100, 'USD', '2026-06-18', fxRates)).toEqual({
      amount: 718.42,
      rate: 7.1842,
      rateDate: '2026-06-18',
      fallback: false
    });
  });

  it('uses the latest prior FX rate and marks fallback when exact date is missing', () => {
    expect(convertToCny(100, 'USD', '2026-06-19', fxRates)).toEqual({
      amount: 718.42,
      rate: 7.1842,
      rateDate: '2026-06-18',
      fallback: true
    });
  });

  it('throws when no prior FX rate is available', () => {
    expect(() => convertToCny(100, 'USD', '2025-12-31', fxRates)).toThrow('Missing FX rate');
  });

  it('does not require an FX rate for zero foreign-currency amounts', () => {
    expect(convertToCny(0, 'USD', '2025-12-31', [])).toEqual({
      amount: 0,
      rate: 1,
      rateDate: '2025-12-31',
      fallback: false
    });
  });
});

describe('ledger state replay', () => {
  it('counts idle account cash as portfolio market value without creating investment profit', () => {
    const events: LedgerEvent[] = [
      {
        id: 'deposit-idle-cash',
        date: '2026-06-18',
        type: 'deposit',
        accountId: 'fund-account',
        currency: 'CNY',
        amount: 1000
      }
    ];

    expect(calculatePortfolioSummary(events, fxRates, '2026-06-18')).toMatchObject({
      marketValue: 1000,
      costBasis: 1000,
      realizedProfit: 0,
      unrealizedProfit: 0,
      totalProfit: 0
    });
  });

  it('replays cash product balances as account cash when requested', () => {
    const events: LedgerEvent[] = [
      {
        id: 'open-cash',
        date: '2026-06-18',
        type: 'opening_position',
        accountId: 'cash-account',
        productId: 'cash-cny',
        currency: 'CNY',
        marketValue: 5000,
        costBasis: 5000
      },
      {
        id: 'withdraw-cash',
        date: '2026-06-19',
        type: 'withdrawal',
        accountId: 'cash-account',
        currency: 'CNY',
        amount: 2000
      },
      {
        id: 'reconcile-cash',
        date: '2026-06-20',
        type: 'position_reconciliation',
        accountId: 'cash-account',
        productId: 'cash-cny',
        currency: 'CNY',
        marketValue: 4000,
        costBasis: 4000,
        reason: '现金余额校准',
        dataQuality: 'reconciled_snapshot'
      }
    ];

    expect(calculatePortfolioSummary(events, fxRates, '2026-06-19', { cashProductIds: new Set(['cash-cny']) })).toMatchObject({
      marketValue: 3000,
      cashBalance: 3000,
      totalProfit: 0
    });
    expect(calculatePortfolioSummary(events, fxRates, '2026-06-20', { cashProductIds: new Set(['cash-cny']) })).toMatchObject({
      marketValue: 4000,
      cashBalance: 4000,
      totalProfit: 0
    });
  });

  it('orders same-day cash opening before withdrawals and cash reconciliation after deposits', () => {
    const events: LedgerEvent[] = [
      {
        id: 'same-day-withdraw',
        date: '2026-06-18',
        type: 'withdrawal',
        accountId: 'cash-account',
        currency: 'CNY',
        amount: 2000
      },
      {
        id: 'same-day-open-cash',
        date: '2026-06-18',
        type: 'opening_position',
        accountId: 'cash-account',
        productId: 'cash-cny',
        currency: 'CNY',
        marketValue: 5000,
        costBasis: 5000
      },
      {
        id: 'same-day-reconcile-cash',
        date: '2026-06-19',
        type: 'position_reconciliation',
        accountId: 'cash-account',
        productId: 'cash-cny',
        currency: 'CNY',
        marketValue: 4500,
        costBasis: 4500,
        reason: '现金余额校准',
        dataQuality: 'reconciled_snapshot'
      },
      {
        id: 'same-day-deposit',
        date: '2026-06-19',
        type: 'deposit',
        accountId: 'cash-account',
        currency: 'CNY',
        amount: 1000
      }
    ];

    expect(calculatePortfolioSummary(events, fxRates, '2026-06-18', { cashProductIds: new Set(['cash-cny']) })).toMatchObject({
      marketValue: 3000,
      cashBalance: 3000
    });
    expect(calculatePortfolioSummary(events, fxRates, '2026-06-19', { cashProductIds: new Set(['cash-cny']) })).toMatchObject({
      marketValue: 4500,
      cashBalance: 4500
    });
  });

  it('treats sparse cash product snapshots as zero account cash', () => {
    const events: LedgerEvent[] = [
      {
        id: 'sparse-cash-open',
        date: '2026-06-18',
        type: 'opening_position',
        accountId: 'cash-account',
        productId: 'cash-cny',
        currency: 'CNY'
      },
      {
        id: 'sparse-cash-reconcile',
        date: '2026-06-19',
        type: 'position_reconciliation',
        accountId: 'cash-account',
        productId: 'cash-cny',
        currency: 'CNY',
        reason: '缺少现金快照金额'
      },
      {
        id: 'ignored-cash-valuation',
        date: '2026-06-20',
        type: 'valuation',
        accountId: 'cash-account',
        productId: 'cash-cny',
        currency: 'CNY',
        marketValue: 999
      }
    ];

    expect(calculatePortfolioSummary(events, fxRates, '2026-06-20', { cashProductIds: new Set(['cash-cny']) })).toMatchObject({
      marketValue: 0,
      cashBalance: 0,
      totalProfit: 0
    });
  });

  it('imports an opening position without pretending it is a historical buy', () => {
    const events: LedgerEvent[] = [
      {
        id: 'open-fund',
        date: '2026-06-18',
        type: 'opening_position',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        quantity: 82410.55,
        marketValue: 97511.36,
        costBasis: 88000,
        dataQuality: 'opening_cost_known'
      }
    ];

    expect(calculateProductState('fund-001', events, fxRates)).toMatchObject({
      productId: 'fund-001',
      quantity: 82410.55,
      marketValue: 97511.36,
      costBasis: 88000,
      unrealizedProfit: 9511.36,
      dataQuality: 'opening_cost_known',
      hasOpeningPosition: true
    });
  });

  it('replays later events after a historical event revision', () => {
    const events: LedgerEvent[] = [
      {
        id: 'open-etf',
        date: '2026-01-01',
        type: 'opening_position',
        accountId: 'broker',
        productId: 'etf-001',
        currency: 'CNY',
        quantity: 100,
        marketValue: 1000,
        costBasis: 1000,
        dataQuality: 'exact_history'
      },
      {
        id: 'buy-etf',
        date: '2026-03-01',
        type: 'buy',
        accountId: 'broker',
        productId: 'etf-001',
        currency: 'CNY',
        amount: 500,
        quantity: 50
      },
      {
        id: 'value-etf',
        date: '2026-06-18',
        type: 'valuation',
        accountId: 'broker',
        productId: 'etf-001',
        currency: 'CNY',
        marketValue: 1800
      }
    ];
    const revisions: Revision[] = [
      {
        id: 'rev-buy-etf',
        targetEventId: 'buy-etf',
        reason: '成交金额录错',
        revisedAt: '2026-06-19T08:00:00.000Z',
        replacement: { amount: 600, quantity: 60 }
      }
    ];

    const revisedEvents = applyRevisions(events, revisions);

    expect(calculateProductState('etf-001', revisedEvents, fxRates)).toMatchObject({
      quantity: 160,
      costBasis: 1600,
      marketValue: 1800,
      unrealizedProfit: 200
    });
  });

  it('applies same-day trades before valuation snapshots regardless of event id order', () => {
    const events: LedgerEvent[] = [
      {
        id: 'open-fund',
        date: '2026-01-01',
        type: 'opening_position',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        quantity: 100,
        marketValue: 1000,
        costBasis: 1000
      },
      {
        id: 'a-closing-valuation',
        date: '2026-06-18',
        type: 'valuation',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        marketValue: 1600
      },
      {
        id: 'z-additional-buy',
        date: '2026-06-18',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 500,
        quantity: 50
      }
    ];

    const state = calculateProductState('fund-001', events, fxRates);
    const summary = calculatePortfolioSummary(events, fxRates, '2026-06-18');

    expect(state).toMatchObject({
      quantity: 150,
      costBasis: 1500,
      marketValue: 1600,
      unrealizedProfit: 100
    });
    expect(summary).toMatchObject({
      marketValue: 1600,
      costBasis: 1500,
      totalProfit: 100
    });
  });

  it('applies same-day buys before exits regardless of event id order', () => {
    const events: LedgerEvent[] = [
      {
        id: 'z-same-day-buy',
        date: '2026-06-18',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000,
        quantity: 100
      },
      {
        id: 'a-same-day-sell',
        date: '2026-06-18',
        type: 'sell',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 500,
        quantity: 40
      }
    ];

    const state = calculateProductState('fund-001', events, fxRates);
    const summary = calculatePortfolioSummary(events, fxRates, '2026-06-18');

    expect(state).toMatchObject({
      quantity: 60,
      costBasis: 600,
      marketValue: 600,
      realizedProfit: 100,
      unrealizedProfit: 0
    });
    expect(summary).toMatchObject({
      marketValue: 600,
      costBasis: 600,
      realizedProfit: 100,
      totalProfit: 100
    });
  });

  it('cumulatively applies multiple revisions to the same historical event', () => {
    const events: LedgerEvent[] = [
      {
        id: 'open-etf',
        date: '2026-01-01',
        type: 'opening_position',
        accountId: 'broker',
        productId: 'etf-001',
        currency: 'CNY',
        quantity: 100,
        marketValue: 1000,
        costBasis: 1000,
        dataQuality: 'exact_history'
      },
      {
        id: 'value-etf',
        date: '2026-06-18',
        type: 'valuation',
        accountId: 'broker',
        productId: 'etf-001',
        currency: 'CNY',
        marketValue: 1800
      }
    ];
    const revisions: Revision[] = [
      {
        id: 'rev-open-cost',
        targetEventId: 'open-etf',
        reason: '成本录错',
        revisedAt: '2026-06-19T08:00:00.000Z',
        replacement: { costBasis: 1200 }
      },
      {
        id: 'rev-open-quantity',
        targetEventId: 'open-etf',
        reason: '份额录错',
        revisedAt: '2026-06-19T09:00:00.000Z',
        replacement: { quantity: 120 }
      }
    ];

    const revisedEvents = applyRevisions(events, revisions);

    expect(revisedEvents[0]).toMatchObject({
      id: 'open-etf',
      quantity: 120,
      costBasis: 1200
    });
    expect(calculateProductState('etf-001', revisedEvents, fxRates)).toMatchObject({
      quantity: 120,
      costBasis: 1200,
      marketValue: 1800,
      unrealizedProfit: 600
    });
  });

  it('applies same-timestamp revisions in id order for deterministic replay', () => {
    const events: LedgerEvent[] = [
      {
        id: 'open-etf',
        date: '2026-01-01',
        type: 'opening_position',
        accountId: 'broker',
        productId: 'etf-001',
        currency: 'CNY',
        quantity: 100,
        marketValue: 1000,
        costBasis: 1000
      }
    ];
    const revisions: Revision[] = [
      {
        id: 'rev-b',
        targetEventId: 'open-etf',
        reason: '最终成本',
        revisedAt: '2026-06-19T08:00:00.000Z',
        replacement: { costBasis: 1300 }
      },
      {
        id: 'rev-a',
        targetEventId: 'open-etf',
        reason: '初次成本',
        revisedAt: '2026-06-19T08:00:00.000Z',
        replacement: { costBasis: 1200 }
      }
    ];

    expect(applyRevisions(events, revisions)[0]).toMatchObject({
      id: 'open-etf',
      costBasis: 1300
    });
  });

  it('uses position reconciliation as a new state anchor after messy history', () => {
    const events: LedgerEvent[] = [
      {
        id: 'bad-open',
        date: '2026-01-01',
        type: 'opening_position',
        accountId: 'fund-account',
        productId: 'nasdaq-fund',
        currency: 'USD',
        quantity: 10,
        marketValue: 1000,
        costBasis: 1200,
        dataQuality: 'manual_estimate'
      },
      {
        id: 'reconcile',
        date: '2026-06-18',
        type: 'position_reconciliation',
        accountId: 'fund-account',
        productId: 'nasdaq-fund',
        currency: 'USD',
        quantity: 15,
        marketValue: 18438,
        costBasis: 16900,
        reason: '历史出入金登记乱了',
        dataQuality: 'reconciled_snapshot'
      }
    ];

    expect(calculateProductState('nasdaq-fund', events, fxRates)).toMatchObject({
      quantity: 15,
      marketValue: 18438,
      costBasis: 16900,
      unrealizedProfit: 1538,
      dataQuality: 'reconciled_snapshot',
      hasReconciliation: true
    });
  });

  it('uses reconciliation market value as temporary cost when cost basis is unknown', () => {
    const events: LedgerEvent[] = [
      {
        id: 'messy-open',
        date: '2026-01-01',
        type: 'opening_position',
        accountId: 'fund-account',
        productId: 'messy-fund',
        currency: 'CNY',
        quantity: 100,
        marketValue: 1000,
        costBasis: 300,
        dataQuality: 'manual_estimate'
      },
      {
        id: 'reconcile-without-cost',
        date: '2026-06-18',
        type: 'position_reconciliation',
        accountId: 'fund-account',
        productId: 'messy-fund',
        currency: 'CNY',
        quantity: 120,
        marketValue: 2000,
        reason: '平台只显示当前份额和市值',
        dataQuality: 'reconciled_snapshot'
      }
    ];

    expect(calculateProductState('messy-fund', events, fxRates)).toMatchObject({
      quantity: 120,
      marketValue: 2000,
      costBasis: 2000,
      unrealizedProfit: 0,
      hasReconciliation: true
    });
    expect(calculatePortfolioSummary(events, fxRates, '2026-06-18')).toMatchObject({
      marketValue: 2000,
      costBasis: 2000,
      totalProfit: 0
    });
  });

  it('keeps prior cost basis for an incomplete reconciliation without market value', () => {
    const events: LedgerEvent[] = [
      {
        id: 'open-incomplete-reconcile',
        date: '2026-01-01',
        type: 'opening_position',
        accountId: 'fund-account',
        productId: 'incomplete-reconcile-fund',
        currency: 'CNY',
        quantity: 100,
        marketValue: 1000,
        costBasis: 800
      },
      {
        id: 'incomplete-reconcile',
        date: '2026-06-18',
        type: 'position_reconciliation',
        accountId: 'fund-account',
        productId: 'incomplete-reconcile-fund',
        currency: 'CNY',
        quantity: 120,
        reason: '底层防御性回放',
        dataQuality: 'reconciled_snapshot'
      }
    ];

    expect(calculatePortfolioSummary(events, fxRates, '2026-06-18')).toMatchObject({
      marketValue: 1000,
      costBasis: 800,
      totalProfit: 200
    });
  });

  it('keeps redeemed products in portfolio returns after quantity reaches zero', () => {
    const events: LedgerEvent[] = [
      {
        id: 'open-closed',
        date: '2026-01-01',
        type: 'opening_position',
        accountId: 'fund-account',
        productId: 'closed-fund',
        currency: 'CNY',
        quantity: 100,
        marketValue: 80000,
        costBasis: 80000,
        dataQuality: 'opening_cost_known'
      },
      {
        id: 'redeem-closed',
        date: '2026-06-01',
        type: 'redeem',
        accountId: 'fund-account',
        productId: 'closed-fund',
        currency: 'CNY',
        amount: 82180,
        quantity: 100
      }
    ];

    const state = calculateProductState('closed-fund', events, fxRates);
    const summary = calculatePortfolioSummary(events, fxRates, '2026-06-18');

    expect(state).toMatchObject({
      quantity: 0,
      marketValue: 0,
      realizedProfit: 2180,
      status: 'closed'
    });
    expect(summary.realizedProfit).toBe(2180);
    expect(summary.closedProductIds).toEqual(['closed-fund']);
  });

  it('ignores future redemptions when calculating portfolio summary for an earlier as-of date', () => {
    const events: LedgerEvent[] = [
      {
        id: 'open-fund',
        date: '2026-01-01',
        type: 'opening_position',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        quantity: 100,
        marketValue: 1000,
        costBasis: 1000
      },
      {
        id: 'value-fund',
        date: '2026-06-18',
        type: 'valuation',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        marketValue: 1200
      },
      {
        id: 'future-redeem',
        date: '2026-07-01',
        type: 'redeem',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1300,
        quantity: 100
      }
    ];

    expect(calculatePortfolioSummary(events, fxRates, '2026-06-18')).toMatchObject({
      marketValue: 1200,
      costBasis: 1000,
      realizedProfit: 0,
      totalProfit: 200,
      closedProductIds: []
    });
    expect(calculatePortfolioSummary(events, fxRates, '2026-07-01')).toMatchObject({
      marketValue: 1300,
      cashBalance: 1300,
      costBasis: 1300,
      realizedProfit: 300,
      totalProfit: 300,
      closedProductIds: ['fund-001']
    });
  });

  it('reduces remaining market value proportionally after a partial redemption', () => {
    const events: LedgerEvent[] = [
      {
        id: 'open-fund',
        date: '2026-01-01',
        type: 'opening_position',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        quantity: 100,
        marketValue: 1200,
        costBasis: 1000
      },
      {
        id: 'partial-redeem',
        date: '2026-06-18',
        type: 'redeem',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 650,
        quantity: 50
      }
    ];

    const state = calculateProductState('fund-001', events, fxRates);
    const summary = calculatePortfolioSummary(events, fxRates, '2026-06-18');

    expect(state).toMatchObject({
      quantity: 50,
      marketValue: 600,
      costBasis: 500,
      realizedProfit: 150,
      unrealizedProfit: 100,
      status: 'open'
    });
    expect(summary).toMatchObject({
      marketValue: 1250,
      cashBalance: 650,
      costBasis: 1150,
      realizedProfit: 150,
      unrealizedProfit: 100,
      totalProfit: 250
    });
  });

  it('caps cost and market-value release when redemption quantity exceeds current holdings', () => {
    const events: LedgerEvent[] = [
      {
        id: 'open-fund',
        date: '2026-01-01',
        type: 'opening_position',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        quantity: 100,
        marketValue: 1200,
        costBasis: 1000
      },
      {
        id: 'over-redeem',
        date: '2026-06-18',
        type: 'redeem',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1300,
        quantity: 150
      }
    ];

    const state = calculateProductState('fund-001', events, fxRates);
    const summary = calculatePortfolioSummary(events, fxRates, '2026-06-18');

    expect(state).toMatchObject({
      quantity: 0,
      marketValue: 0,
      costBasis: 0,
      realizedProfit: 300,
      unrealizedProfit: 0,
      status: 'closed'
    });
    expect(summary).toMatchObject({
      marketValue: 1300,
      cashBalance: 1300,
      costBasis: 1300,
      realizedProfit: 300,
      totalProfit: 300
    });
  });

  it('treats redemption without quantity as full redemption', () => {
    const events: LedgerEvent[] = [
      {
        id: 'open-fund',
        date: '2026-01-01',
        type: 'opening_position',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        quantity: 100,
        marketValue: 1200,
        costBasis: 1000
      },
      {
        id: 'full-redeem-without-quantity',
        date: '2026-06-18',
        type: 'redeem',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1250
      }
    ];

    const state = calculateProductState('fund-001', events, fxRates);
    const summary = calculatePortfolioSummary(events, fxRates, '2026-06-18');

    expect(state).toMatchObject({
      quantity: 0,
      marketValue: 0,
      costBasis: 0,
      realizedProfit: 250,
      status: 'closed'
    });
    expect(summary).toMatchObject({
      marketValue: 1250,
      cashBalance: 1250,
      costBasis: 1250,
      realizedProfit: 250,
      totalProfit: 250
    });
  });

  it('reduces quantity-free bank wealth redemptions by redeemed market value', () => {
    const events: LedgerEvent[] = [
      {
        id: 'buy-bank-wealth',
        date: '2026-01-01',
        type: 'buy',
        accountId: 'bank',
        productId: 'wealth-001',
        currency: 'CNY',
        amount: 2000
      },
      {
        id: 'value-bank-wealth',
        date: '2026-06-01',
        type: 'valuation',
        accountId: 'bank',
        productId: 'wealth-001',
        currency: 'CNY',
        marketValue: 2200
      },
      {
        id: 'redeem-bank-wealth',
        date: '2026-06-18',
        type: 'redeem',
        accountId: 'bank',
        productId: 'wealth-001',
        currency: 'CNY',
        amount: 1100
      }
    ];

    const state = calculateProductState('wealth-001', events, fxRates);
    const summary = calculatePortfolioSummary(events, fxRates, '2026-06-18');

    expect(state).toMatchObject({
      quantity: 0,
      marketValue: 1100,
      costBasis: 1000,
      realizedProfit: 100,
      unrealizedProfit: 100,
      status: 'open'
    });
    expect(summary).toMatchObject({
      marketValue: 2200,
      cashBalance: 1100,
      costBasis: 2100,
      realizedProfit: 100,
      totalProfit: 200
    });
  });

  it('includes imported closed-position summaries in historical returns', () => {
    const events: LedgerEvent[] = [
      {
        id: 'closed-summary-short-bond',
        date: '2025-12-28',
        type: 'closed_position_summary',
        accountId: 'fund-account',
        productId: 'short-bond-closed',
        currency: 'CNY',
        amount: 82180,
        costBasis: 80000,
        reason: '建账前已清仓收益汇总'
      }
    ];

    const state = calculateProductState('short-bond-closed', events, fxRates);
    const summary = calculatePortfolioSummary(events, fxRates, '2026-06-18');

    expect(state).toMatchObject({
      quantity: 0,
      marketValue: 0,
      costBasis: 0,
      realizedProfit: 2180,
      status: 'closed'
    });
    expect(summary.realizedProfit).toBe(2180);
    expect(summary.closedProductIds).toEqual(['short-bond-closed']);
  });

  it('converts USD buys and reconciliation anchors by event date in portfolio summaries', () => {
    const rates: FxRate[] = [
      { date: '2026-01-01', from: 'USD', to: 'CNY', rate: 7.1, source: 'fixture' },
      { date: '2026-02-01', from: 'USD', to: 'CNY', rate: 7.12, source: 'fixture' },
      { date: '2026-03-01', from: 'USD', to: 'CNY', rate: 7.16, source: 'fixture' },
      { date: '2026-06-18', from: 'USD', to: 'CNY', rate: 7.2, source: 'fixture' }
    ];
    const events: LedgerEvent[] = [
      {
        id: 'open-usd',
        date: '2026-01-01',
        type: 'opening_position',
        accountId: 'usd-account',
        productId: 'usd-fund',
        currency: 'USD',
        quantity: 10,
        marketValue: 1000,
        costBasis: 1000
      },
      {
        id: 'buy-usd',
        date: '2026-02-01',
        type: 'buy',
        accountId: 'usd-account',
        productId: 'usd-fund',
        currency: 'USD',
        amount: 100,
        quantity: 1
      },
      {
        id: 'estimated-buy-usd',
        date: '2026-02-01',
        type: 'buy',
        accountId: 'usd-account',
        productId: 'usd-fund',
        currency: 'USD'
      },
      {
        id: 'reconcile-usd',
        date: '2026-03-01',
        type: 'position_reconciliation',
        accountId: 'usd-account',
        productId: 'usd-fund',
        currency: 'USD',
        quantity: 12,
        marketValue: 1300,
        costBasis: 1150
      },
      {
        id: 'reconcile-without-cost-usd',
        date: '2026-03-01',
        type: 'position_reconciliation',
        accountId: 'usd-account',
        productId: 'usd-fund',
        currency: 'USD',
        marketValue: 1350
      },
      {
        id: 'value-usd',
        date: '2026-06-18',
        type: 'valuation',
        accountId: 'usd-account',
        productId: 'usd-fund',
        currency: 'USD',
        marketValue: 1400
      }
    ];

    const summary = calculatePortfolioSummary(events, rates, '2026-06-18');

    expect(summary).toMatchObject({
      marketValue: 10080,
      costBasis: 9666,
      unrealizedProfit: 414,
      totalProfit: 414,
      usedFallbackFx: false
    });
  });

  it('keeps sparse opening and zero-quantity redemption summaries deterministic', () => {
    const events: LedgerEvent[] = [
      {
        id: 'sparse-open',
        date: '2026-01-01',
        type: 'opening_position',
        accountId: 'fund-account',
        productId: 'sparse-fund',
        currency: 'CNY'
      },
      {
        id: 'zero-open',
        date: '2026-01-01',
        type: 'opening_position',
        accountId: 'fund-account',
        productId: 'zero-redeem-fund',
        currency: 'CNY',
        quantity: 0,
        marketValue: 100,
        costBasis: 100
      },
      {
        id: 'zero-redeem',
        date: '2026-02-01',
        type: 'redeem',
        accountId: 'fund-account',
        productId: 'zero-redeem-fund',
        currency: 'CNY'
      }
    ];

    const summary = calculatePortfolioSummary(events, fxRates, '2026-06-18');

    expect(summary).toMatchObject({
      marketValue: 0,
      costBasis: 0,
      realizedProfit: -100,
      totalProfit: -100,
      closedProductIds: ['sparse-fund', 'zero-redeem-fund']
    });
  });

  it('handles incomplete closed-position summaries as zero profit instead of inventing values', () => {
    const events: LedgerEvent[] = [
      {
        id: 'closed-summary-incomplete',
        date: '2025-12-28',
        type: 'closed_position_summary',
        accountId: 'fund-account',
        productId: 'incomplete-closed',
        currency: 'CNY'
      }
    ];

    expect(calculateProductState('incomplete-closed', events, fxRates)).toMatchObject({
      realizedProfit: 0,
      status: 'closed'
    });
  });

  it('keeps partially known closed-position summaries explicit in portfolio returns', () => {
    const events: LedgerEvent[] = [
      {
        id: 'closed-summary-amount-only',
        date: '2025-12-28',
        type: 'closed_position_summary',
        accountId: 'fund-account',
        productId: 'amount-only-closed',
        currency: 'CNY',
        amount: 50
      },
      {
        id: 'closed-summary-cost-only',
        date: '2025-12-28',
        type: 'closed_position_summary',
        accountId: 'fund-account',
        productId: 'cost-only-closed',
        currency: 'CNY',
        costBasis: 40
      }
    ];

    const summary = calculatePortfolioSummary(events, fxRates, '2026-06-18');

    expect(summary).toMatchObject({
      realizedProfit: 10,
      totalProfit: 10,
      closedProductIds: ['amount-only-closed', 'cost-only-closed']
    });
  });

  it('reduces market value proportionally for partial sells', () => {
    const events: LedgerEvent[] = [
      {
        id: 'open-stock',
        date: '2026-01-01',
        type: 'opening_position',
        accountId: 'broker',
        productId: 'stock-001',
        currency: 'CNY',
        quantity: 100,
        marketValue: 1200,
        costBasis: 1000,
        dataQuality: 'exact_history'
      },
      {
        id: 'sell-stock',
        date: '2026-06-18',
        type: 'sell',
        accountId: 'broker',
        productId: 'stock-001',
        currency: 'CNY',
        amount: 660,
        quantity: 50
      }
    ];

    expect(calculateProductState('stock-001', events, fxRates)).toMatchObject({
      quantity: 50,
      costBasis: 500,
      marketValue: 600,
      realizedProfit: 160,
      unrealizedProfit: 100,
      status: 'open'
    });
  });

  it('records account deposits and withdrawals without changing product holding state', () => {
    const events: LedgerEvent[] = [
      {
        id: 'open-fund',
        date: '2026-01-01',
        type: 'opening_position',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        quantity: 100,
        marketValue: 1000,
        costBasis: 900,
        dataQuality: 'exact_history'
      },
      {
        id: 'account-deposit',
        date: '2026-02-01',
        type: 'deposit',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 5000
      },
      {
        id: 'account-withdrawal',
        date: '2026-03-01',
        type: 'withdrawal',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1200
      }
    ];

    expect(calculateProductState('fund-001', events, fxRates)).toMatchObject({
      quantity: 100,
      marketValue: 1000,
      costBasis: 900,
      unrealizedProfit: 100,
      status: 'open'
    });
  });

  it('includes account-only cash flows in portfolio market value without changing product profit', () => {
    const events = [
      {
        id: 'open-fund',
        date: '2026-01-01',
        type: 'opening_position',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        quantity: 100,
        marketValue: 1000,
        costBasis: 900,
        dataQuality: 'exact_history'
      },
      {
        id: 'account-deposit',
        date: '2026-02-01',
        type: 'deposit',
        accountId: 'fund-account',
        currency: 'CNY',
        amount: 5000
      },
      {
        id: 'account-withdrawal',
        date: '2026-03-01',
        type: 'withdrawal',
        accountId: 'fund-account',
        currency: 'CNY',
        amount: 1200
      }
    ] as LedgerEvent[];

    const summary = calculatePortfolioSummary(events, fxRates, '2026-06-18');

    expect(summary).toMatchObject({
      marketValue: 4800,
      cashBalance: 3800,
      costBasis: 4700,
      unrealizedProfit: 100,
      closedProductIds: []
    });
  });

  it('uses original-currency proportions for USD amount-only redemptions', () => {
    const events: LedgerEvent[] = [
      {
        id: 'open-usd-wealth',
        date: '2026-01-01',
        type: 'opening_position',
        accountId: 'usd-account',
        productId: 'usd-wealth',
        currency: 'USD',
        marketValue: 1000,
        costBasis: 1000,
        dataQuality: 'opening_cost_known'
      },
      {
        id: 'redeem-half-usd-wealth',
        date: '2026-06-18',
        type: 'redeem',
        accountId: 'usd-account',
        productId: 'usd-wealth',
        currency: 'USD',
        amount: 500
      }
    ];

    expect(calculateProductState('usd-wealth', events, fxRates)).toMatchObject({
      marketValue: 500,
      costBasis: 500,
      realizedProfit: 0
    });
    expect(calculateProductCnySummary('usd-wealth', events, fxRates, '2026-06-18')).toMatchObject({
      marketValue: 3592.1,
      costBasis: 3550,
      realizedProfit: 42.1
    });
  });

  it('does not mark fallback FX for a closed USD product with no remaining value', () => {
    const events: LedgerEvent[] = [
      {
        id: 'open-closed-usd-wealth',
        date: '2026-01-01',
        type: 'opening_position',
        accountId: 'usd-account',
        productId: 'closed-usd-wealth',
        currency: 'USD',
        marketValue: 1000,
        costBasis: 1000,
        dataQuality: 'opening_cost_known'
      },
      {
        id: 'redeem-closed-usd-wealth',
        date: '2026-06-18',
        type: 'redeem',
        accountId: 'usd-account',
        productId: 'closed-usd-wealth',
        currency: 'USD',
        amount: 1000
      }
    ];

    expect(calculateProductCnySummary('closed-usd-wealth', events, fxRates, '2026-06-19')).toMatchObject({
      marketValue: 0,
      costBasis: 0,
      usedFallbackFx: false
    });
  });

  it('ignores events outside the selected product and leaves unknown event types unchanged', () => {
    const events = [
      {
        id: 'other',
        date: '2026-01-01',
        type: 'opening_position',
        accountId: 'broker',
        productId: 'other-product',
        currency: 'CNY',
        quantity: 100,
        marketValue: 1200,
        costBasis: 1000,
        dataQuality: 'exact_history'
      },
      {
        id: 'unknown',
        date: '2026-01-02',
        type: 'fee_adjustment',
        accountId: 'broker',
        productId: 'stock-001',
        currency: 'CNY'
      }
    ] as unknown as LedgerEvent[];

    expect(calculateProductState('stock-001', events, fxRates)).toMatchObject({
      productId: 'stock-001',
      quantity: 0,
      marketValue: 0,
      costBasis: 0,
      status: 'closed'
    });
  });

  it('handles missing optional amount, quantity, and valuation fields conservatively', () => {
    const events: LedgerEvent[] = [
      {
        id: 'open-zero',
        date: '2026-01-01',
        type: 'opening_position',
        accountId: 'broker',
        productId: 'edge-product',
        currency: 'CNY',
        quantity: 0,
        marketValue: 100,
        costBasis: 100,
        dataQuality: 'manual_estimate'
      },
      {
        id: 'buy-without-values',
        date: '2026-01-02',
        type: 'buy',
        accountId: 'broker',
        productId: 'edge-product',
        currency: 'CNY'
      },
      {
        id: 'valuation-without-value',
        date: '2026-01-03',
        type: 'valuation',
        accountId: 'broker',
        productId: 'edge-product',
        currency: 'CNY'
      },
      {
        id: 'redeem-without-values',
        date: '2026-01-04',
        type: 'redeem',
        accountId: 'broker',
        productId: 'edge-product',
        currency: 'CNY'
      }
    ];

    expect(calculateProductState('edge-product', events, fxRates)).toMatchObject({
      quantity: 0,
      marketValue: 0,
      costBasis: 0,
      realizedProfit: -100,
      status: 'closed'
    });
  });

  it('falls back for sparse opening and reconciliation events and sorts same-date events by id', () => {
    const events: LedgerEvent[] = [
      {
        id: 'b-reconcile',
        date: '2026-06-18',
        type: 'position_reconciliation',
        accountId: 'broker',
        productId: 'sparse-product',
        currency: 'CNY',
        dataQuality: 'reconciled_snapshot'
      },
      {
        id: 'a-open',
        date: '2026-06-18',
        type: 'opening_position',
        accountId: 'broker',
        productId: 'sparse-product',
        currency: 'CNY'
      }
    ];

    expect(calculateProductState('sparse-product', events, fxRates)).toMatchObject({
      quantity: 0,
      marketValue: 0,
      costBasis: 0,
      dataQuality: 'reconciled_snapshot',
      hasOpeningPosition: true,
      hasReconciliation: true
    });
  });
});
