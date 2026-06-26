import { afterEach, describe, expect, it } from 'vitest';
import { createAnalyticsSnapshot } from '../../src/server/analytics';
import { createAppDatabase, type AppDatabase } from '../../src/server/database';

let database: AppDatabase | undefined;

afterEach(() => {
  database?.close();
  database = undefined;
});

describe('analytics service', () => {
  it('calculates period windows for month, YTD, trailing year, and specific year', () => {
    database = seededAnalyticsDatabase();

    expect(createAnalyticsSnapshot(database, { period: 'month', asOfDate: '2026-06-18' }).period).toEqual({
      label: '本月',
      startDate: '2026-06-01',
      endDate: '2026-06-18'
    });
    expect(createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' }).period).toEqual({
      label: '今年年初至今',
      startDate: '2026-01-01',
      endDate: '2026-06-18'
    });
    expect(createAnalyticsSnapshot(database, { period: 'trailing_year', asOfDate: '2026-06-18' }).period).toEqual({
      label: '最近一年',
      startDate: '2025-06-18',
      endDate: '2026-06-18'
    });
    expect(createAnalyticsSnapshot(database, { period: 'trailing_year', asOfDate: '2024-02-29' }).period).toEqual({
      label: '最近一年',
      startDate: '2023-02-28',
      endDate: '2024-02-29'
    });
    expect(createAnalyticsSnapshot(database, { period: 'year', year: 2025, asOfDate: '2026-06-18' }).period).toEqual({
      label: '2025 年',
      startDate: '2025-01-01',
      endDate: '2025-12-31'
    });
    expect(createAnalyticsSnapshot(database, { period: 'year', year: 2026, asOfDate: '2026-06-18' }).period).toEqual({
      label: '2026 年',
      startDate: '2026-01-01',
      endDate: '2026-06-18'
    });
    expect(createAnalyticsSnapshot(database, { period: 'year', asOfDate: '2026-06-18' }).period).toEqual({
      label: '今年',
      startDate: '2026-01-01',
      endDate: '2026-06-18'
    });
  });

  it('rejects invalid as-of dates', () => {
    database = seededAnalyticsDatabase();

    expect(() => createAnalyticsSnapshot(database!, { period: 'ytd', asOfDate: 'bad-date' })).toThrow('Invalid asOfDate');
  });

  it('returns product ranking with redeemed products included', () => {
    database = seededAnalyticsDatabase();

    const snapshot = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' });

    expect(snapshot.ranking.map((item) => item.productId)).toEqual(['active-fund', 'closed-fund']);
    expect(snapshot.ranking).toMatchObject([
      { productId: 'active-fund', productName: '主动基金', status: 'open', currency: 'CNY', kind: 'off_exchange_fund', profit: 200, returnRate: 0.2, xirr: 0.486, twr: 0.2, annualizedReturn: 0.486, maxDrawdown: -0.1, marketValue: 1200, sampleDays: 168 },
      { productId: 'closed-fund', productName: '已赎回短债基金', status: 'closed', currency: 'CNY', kind: 'off_exchange_fund', profit: 180, returnRate: 0.0023, xirr: 0.0054, twr: 0.0023, annualizedReturn: 0.0054, maxDrawdown: 0, marketValue: 0, sampleDays: 168 }
    ]);
  });

  it('derives product status from ledger state for analysis filters', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'metadata-open-redeemed',
      accountId: 'fund-account',
      name: '元数据仍显示持仓的已赎回基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-metadata-open-redeemed',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'metadata-open-redeemed',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'redeem-metadata-open-redeemed',
      date: '2026-06-18',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'metadata-open-redeemed',
      currency: 'CNY',
      amount: 1200,
      quantity: 100
    });

    const all = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' });
    const closed = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18', status: 'closed' });
    const open = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18', status: 'open' });

    expect(all.ranking).toMatchObject([{ productId: 'metadata-open-redeemed', status: 'closed', profit: 200 }]);
    expect(closed.ranking.map((item) => item.productId)).toEqual(['metadata-open-redeemed']);
    expect(open.ranking).toEqual([]);
  });

  it('keeps zero-profit open holdings in analysis ranking', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'flat-open-fund',
      accountId: 'fund-account',
      name: '未涨跌持仓基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-flat',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'flat-open-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });

    const snapshot = createAnalyticsSnapshot(database, {
      period: 'ytd',
      asOfDate: '2026-06-18',
      sortBy: 'marketValue'
    });

    expect(snapshot.ranking).toMatchObject([
      { productId: 'flat-open-fund', status: 'open', profit: 0, returnRate: 0, marketValue: 1000 }
    ]);
  });

  it('uses saved revisions when calculating product analytics', () => {
    database = seededAnalyticsDatabase();
    database.revisions.save({
      id: 'revision-active-cost',
      targetEventId: 'open-active',
      reason: '期初成本录错',
      revisedAt: '2026-06-19T10:00:00.000Z',
      replacement: { costBasis: 1100 }
    });

    const active = createAnalyticsSnapshot(database, {
      period: 'ytd',
      asOfDate: '2026-06-18',
      returnScope: 'opening_cost_estimate'
    }).ranking.find(
      (item) => item.productId === 'active-fund'
    );

    expect(active).toMatchObject({
      productId: 'active-fund',
      profit: 100,
      returnRate: 0.0909,
      marketValue: 1200
    });
  });

  it('calculates ranking metrics within the selected analysis period', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'long-held-fund',
      accountId: 'fund-account',
      name: '跨年持仓基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-long-held',
      date: '2025-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'long-held-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'value-before-ytd',
      date: '2025-12-31',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'long-held-fund',
      currency: 'CNY',
      marketValue: 1200
    });
    database.ledgerEvents.save({
      id: 'value-ytd',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'long-held-fund',
      currency: 'CNY',
      marketValue: 1300
    });

    const [fund] = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' }).ranking;

    expect(fund).toMatchObject({
      productId: 'long-held-fund',
      profit: 100,
      returnRate: 0.0833,
      marketValue: 1300
    });
  });

  it('uses actual in-period holding days for newly bought product samples', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'new-ytd-fund',
      accountId: 'fund-account',
      name: '年中买入基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'buy-new-ytd-fund',
      date: '2026-06-01',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'new-ytd-fund',
      currency: 'CNY',
      amount: 1000,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'value-new-ytd-fund',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'new-ytd-fund',
      currency: 'CNY',
      marketValue: 1100
    });

    const [fund] = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' }).ranking;

    expect(fund).toMatchObject({
      productId: 'new-ytd-fund',
      profit: 100,
      returnRate: 0.1,
      sampleDays: 17
    });
  });

  it('keeps post-onboarding returns separate from opening-cost estimates', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'pre-gain-fund',
      accountId: 'fund-account',
      name: '建账前已盈利基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-pre-gain',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'pre-gain-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 800,
      dataQuality: 'opening_cost_known'
    });
    database.ledgerEvents.save({
      id: 'value-pre-gain',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'pre-gain-fund',
      currency: 'CNY',
      marketValue: 1100
    });

    const precise = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' });
    const estimate = createAnalyticsSnapshot(database, {
      period: 'ytd',
      asOfDate: '2026-06-18',
      returnScope: 'opening_cost_estimate'
    });

    expect(precise.returnScope).toBe('post_onboarding');
    expect(precise.ranking).toMatchObject([{ productId: 'pre-gain-fund', profit: 100, returnRate: 0.1 }]);
    expect(precise.timeSeries.at(-1)).toMatchObject({ profit: 100, netInflow: 1000, returnRate: 0.1 });
    expect(estimate.returnScope).toBe('opening_cost_estimate');
    expect(estimate.ranking).toMatchObject([{ productId: 'pre-gain-fund', profit: 300, returnRate: 0.375 }]);
    expect(estimate.timeSeries.at(-1)).toMatchObject({ profit: 300, netInflow: 800, returnRate: 0.375 });
  });

  it('keeps a current trend point for long-held products without in-period events', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'quiet-long-held-fund',
      accountId: 'fund-account',
      name: '区间内无操作持仓',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-quiet-long-held',
      date: '2025-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'quiet-long-held-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'last-prior-value',
      date: '2025-12-31',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'quiet-long-held-fund',
      currency: 'CNY',
      marketValue: 1200
    });

    const snapshot = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' });

    expect(snapshot.ranking).toMatchObject([
      { productId: 'quiet-long-held-fund', profit: 0, returnRate: 0, marketValue: 1200 }
    ]);
    expect(snapshot.timeSeries).toEqual([
      { label: '2026-01', profit: 0, returnRate: 0, xirr: 0, twr: 0, netInflow: 0, sampleDays: 30, marketValue: 1200 },
      { label: '2026-02', profit: 0, returnRate: 0, xirr: 0, twr: 0, netInflow: 0, sampleDays: 58, marketValue: 1200 },
      { label: '2026-03', profit: 0, returnRate: 0, xirr: 0, twr: 0, netInflow: 0, sampleDays: 89, marketValue: 1200 },
      { label: '2026-04', profit: 0, returnRate: 0, xirr: 0, twr: 0, netInflow: 0, sampleDays: 119, marketValue: 1200 },
      { label: '2026-05', profit: 0, returnRate: 0, xirr: 0, twr: 0, netInflow: 0, sampleDays: 150, marketValue: 1200 },
      { label: '2026-06', profit: 0, returnRate: 0, xirr: 0, twr: 0, netInflow: 0, sampleDays: 168, marketValue: 1200 }
    ]);
    expect(snapshot.chartSeries.find((series) => series.id === 'portfolio-profit')).toMatchObject({
      points: [
        { label: '2026-01', value: 0 },
        { label: '2026-02', value: 0 },
        { label: '2026-03', value: 0 },
        { label: '2026-04', value: 0 },
        { label: '2026-05', value: 0 },
        { label: '2026-06', value: 0 }
      ]
    });
    expect(snapshot.chartSeries.find((series) => series.id === 'product-quiet-long-held-fund')).toMatchObject({
      points: [
        { label: '2026-01', value: 0 },
        { label: '2026-02', value: 0 },
        { label: '2026-03', value: 0 },
        { label: '2026-04', value: 0 },
        { label: '2026-05', value: 0 },
        { label: '2026-06', value: 0 }
      ]
    });
  });

  it('excludes unrelated account cash flows from filtered analysis net inflow', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.accounts.save({ id: 'stock-account', name: '证券账户', type: 'brokerage', baseCurrency: 'CNY' });
    database.products.save({
      id: 'filtered-fund',
      accountId: 'fund-account',
      name: '筛选基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.products.save({
      id: 'unrelated-stock',
      accountId: 'stock-account',
      name: '无关股票',
      kind: 'stock',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-filtered-fund',
      date: '2026-05-31',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'filtered-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'value-filtered-fund',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'filtered-fund',
      currency: 'CNY',
      marketValue: 1100
    });
    database.ledgerEvents.save({
      id: 'deposit-unrelated-stock-account',
      date: '2026-06-10',
      type: 'deposit',
      accountId: 'stock-account',
      currency: 'CNY',
      amount: 5000
    });

    const snapshot = createAnalyticsSnapshot(database, {
      period: 'month',
      asOfDate: '2026-06-18',
      kind: 'off_exchange_fund'
    });

    expect(snapshot.ranking).toMatchObject([{ productId: 'filtered-fund', profit: 100, returnRate: 0.1 }]);
    expect(snapshot.timeSeries).toMatchObject([
      { label: '2026-06', profit: 100, returnRate: 0.1, netInflow: 0, marketValue: 1100 }
    ]);
  });

  it('does not let same-account excluded products contaminate kind-filtered portfolio analysis', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'mixed-account', name: '综合证券账户', type: 'brokerage', baseCurrency: 'CNY' });
    database.products.save({
      id: 'stock-selected',
      accountId: 'mixed-account',
      name: '筛选股票',
      kind: 'stock',
      currency: 'CNY',
      status: 'open'
    });
    database.products.save({
      id: 'fund-excluded',
      accountId: 'mixed-account',
      name: '同账户基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'deposit-mixed-account',
      date: '2026-01-02',
      type: 'deposit',
      accountId: 'mixed-account',
      currency: 'CNY',
      amount: 2000
    });
    database.ledgerEvents.save({
      id: 'buy-stock-selected',
      date: '2026-01-03',
      type: 'buy',
      accountId: 'mixed-account',
      productId: 'stock-selected',
      currency: 'CNY',
      amount: 1000,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'buy-fund-excluded',
      date: '2026-01-04',
      type: 'buy',
      accountId: 'mixed-account',
      productId: 'fund-excluded',
      currency: 'CNY',
      amount: 1000,
      quantity: 1000
    });
    database.ledgerEvents.save({
      id: 'value-stock-selected',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'mixed-account',
      productId: 'stock-selected',
      currency: 'CNY',
      marketValue: 1100
    });
    database.ledgerEvents.save({
      id: 'value-fund-excluded',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'mixed-account',
      productId: 'fund-excluded',
      currency: 'CNY',
      marketValue: 1500
    });

    const snapshot = createAnalyticsSnapshot(database, {
      period: 'ytd',
      asOfDate: '2026-06-18',
      kind: 'stock'
    });

    expect(snapshot.ranking).toMatchObject([{ productId: 'stock-selected', profit: 100, returnRate: 0.1, marketValue: 1100 }]);
    expect(snapshot.timeSeries.at(-1)).toMatchObject({
      label: '2026-06',
      profit: 100,
      returnRate: 0.1,
      netInflow: 1000,
      marketValue: 1100
    });
  });

  it('applies account withdrawals to cash-product analytics', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'cash-account', name: '现金账户', type: 'cash', baseCurrency: 'CNY' });
    database.products.save({
      id: 'cash-cny',
      accountId: 'cash-account',
      name: '账户现金',
      kind: 'cash',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-cash-cny',
      date: '2026-06-01',
      type: 'opening_position',
      accountId: 'cash-account',
      productId: 'cash-cny',
      currency: 'CNY',
      marketValue: 5000,
      costBasis: 5000
    });
    database.ledgerEvents.save({
      id: 'withdraw-cash',
      date: '2026-06-18',
      type: 'withdrawal',
      accountId: 'cash-account',
      currency: 'CNY',
      amount: 2000
    });

    const snapshot = createAnalyticsSnapshot(database, {
      period: 'month',
      asOfDate: '2026-06-18',
      kind: 'cash'
    });

    expect(snapshot.ranking).toMatchObject([{ productId: 'cash-cny', profit: 0, returnRate: 0, marketValue: 3000 }]);
    expect(snapshot.timeSeries).toMatchObject([
      { label: '2026-06', profit: 0, returnRate: 0, xirr: 0, twr: 0, netInflow: 3000, marketValue: 3000 }
    ]);
  });

  it('derives cash product analysis status from account cash balance', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'cash-account', name: '现金账户', type: 'cash', baseCurrency: 'CNY' });
    database.products.save({
      id: 'cash-cny',
      accountId: 'cash-account',
      name: '账户现金',
      kind: 'cash',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-cash-cny',
      date: '2026-06-01',
      type: 'opening_position',
      accountId: 'cash-account',
      productId: 'cash-cny',
      currency: 'CNY',
      marketValue: 5000,
      costBasis: 5000
    });
    database.ledgerEvents.save({
      id: 'withdraw-all-cash',
      date: '2026-06-18',
      type: 'withdrawal',
      accountId: 'cash-account',
      currency: 'CNY',
      amount: 5000
    });

    const openSnapshot = createAnalyticsSnapshot(database, {
      period: 'month',
      asOfDate: '2026-06-18',
      kind: 'cash',
      status: 'open'
    });
    const closedSnapshot = createAnalyticsSnapshot(database, {
      period: 'month',
      asOfDate: '2026-06-18',
      kind: 'cash',
      status: 'closed'
    });

    expect(openSnapshot.ranking).toEqual([]);
    expect(closedSnapshot.ranking).toMatchObject([{ productId: 'cash-cny', status: 'closed', marketValue: 0 }]);
    expect(closedSnapshot.timeSeries.at(-1)).toMatchObject({ marketValue: 0, netInflow: 0 });
  });

  it('includes closed-position summary profit inside the selected analysis period', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'historical-closed',
      accountId: 'fund-account',
      name: '建账前已清仓基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'closed'
    });
    database.ledgerEvents.save({
      id: 'summary-closed',
      date: '2026-03-01',
      type: 'closed_position_summary',
      accountId: 'fund-account',
      productId: 'historical-closed',
      currency: 'CNY',
      amount: 1200,
      costBasis: 1000
    });
    database.products.save({
      id: 'amount-only-closed',
      accountId: 'fund-account',
      name: '只知道到账已清仓',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'closed'
    });
    database.ledgerEvents.save({
      id: 'summary-amount-only',
      date: '2026-03-02',
      type: 'closed_position_summary',
      accountId: 'fund-account',
      productId: 'amount-only-closed',
      currency: 'CNY',
      amount: 1200
    });
    database.products.save({
      id: 'cost-only-closed',
      accountId: 'fund-account',
      name: '只知道成本已清仓',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'closed'
    });
    database.ledgerEvents.save({
      id: 'summary-cost-only',
      date: '2026-03-03',
      type: 'closed_position_summary',
      accountId: 'fund-account',
      productId: 'cost-only-closed',
      currency: 'CNY',
      costBasis: 1000
    });

    const ranking = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' }).ranking;

    expect(ranking).toMatchObject([
      { productId: 'amount-only-closed', profit: 1200, returnRate: 0 },
      {
      productId: 'historical-closed',
      profit: 200,
      returnRate: 0.2,
      xirr: 0.2,
      annualizedReturn: 0.2,
      marketValue: 0
      },
      { productId: 'cost-only-closed', profit: -1000, returnRate: -1 }
    ]);
  });

  it('calculates amount-only bank wealth redemption returns in analysis', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'bank', name: '招商银行理财', type: 'bank_wealth', baseCurrency: 'CNY' });
    database.products.save({
      id: 'wealth-001',
      accountId: 'bank',
      name: '招银理财稳健',
      kind: 'bank_wealth',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'buy-wealth',
      date: '2026-01-01',
      type: 'buy',
      accountId: 'bank',
      productId: 'wealth-001',
      currency: 'CNY',
      amount: 2000
    });
    database.ledgerEvents.save({
      id: 'value-wealth',
      date: '2026-06-01',
      type: 'valuation',
      accountId: 'bank',
      productId: 'wealth-001',
      currency: 'CNY',
      marketValue: 2200
    });
    database.ledgerEvents.save({
      id: 'redeem-wealth',
      date: '2026-06-18',
      type: 'redeem',
      accountId: 'bank',
      productId: 'wealth-001',
      currency: 'CNY',
      amount: 1100
    });

    const snapshot = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' });

    expect(snapshot.ranking).toMatchObject([
      {
        productId: 'wealth-001',
        status: 'open',
        profit: 200,
        returnRate: 0.1,
        twr: 0.1,
        marketValue: 1100
      }
    ]);
    expect(snapshot.timeSeries.at(-1)).toMatchObject({
      profit: 200,
      returnRate: 0.1,
      netInflow: 900,
      marketValue: 2200
    });
  });

  it('keeps break-even redeemed products visible in analysis ranking', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'break-even-redeemed',
      accountId: 'fund-account',
      name: '不赚不亏已赎回基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'closed'
    });
    database.ledgerEvents.save({
      id: 'open-break-even',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'break-even-redeemed',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'redeem-break-even',
      date: '2026-06-18',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'break-even-redeemed',
      currency: 'CNY',
      amount: 1000,
      quantity: 100
    });

    const snapshot = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' });

    expect(snapshot.ranking).toMatchObject([
      {
        productId: 'break-even-redeemed',
        status: 'closed',
        profit: 0,
        returnRate: 0,
        marketValue: 0
      }
    ]);
  });

  it('calculates product TWR independently from additional purchase timing', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'cash-flow-fund',
      accountId: 'fund-account',
      name: '现金流测试基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-cash-flow',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'cash-flow-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'first-valuation',
      date: '2026-02-01',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'cash-flow-fund',
      currency: 'CNY',
      marketValue: 1100
    });
    database.ledgerEvents.save({
      id: 'additional-buy',
      date: '2026-06-18',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'cash-flow-fund',
      currency: 'CNY',
      amount: 1000,
      quantity: 90
    });
    database.ledgerEvents.save({
      id: 'second-valuation',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'cash-flow-fund',
      currency: 'CNY',
      marketValue: 2200
    });

    const [fund] = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' }).ranking;

    expect(fund).toMatchObject({
      productId: 'cash-flow-fund',
      profit: 200,
      returnRate: 0.1,
      twr: 0.1524
    });
  });

  it('calculates max drawdown from the first buy to first valuation', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'buy-started-drawdown',
      accountId: 'fund-account',
      name: '买入开始回撤基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'buy-drawdown-fund',
      date: '2026-01-01',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'buy-started-drawdown',
      currency: 'CNY',
      amount: 1000,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'value-drawdown-fund',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'buy-started-drawdown',
      currency: 'CNY',
      marketValue: 800
    });

    const [fund] = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' }).ranking;

    expect(fund).toMatchObject({
      productId: 'buy-started-drawdown',
      returnRate: -0.2,
      twr: -0.2,
      maxDrawdown: -0.2
    });
  });

  it('keeps additional-buy cash flow out of max drawdown', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'additional-buy-drawdown',
      accountId: 'fund-account',
      name: '追加买入回撤基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-additional-drawdown',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'additional-buy-drawdown',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'first-value-additional-drawdown',
      date: '2026-02-01',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'additional-buy-drawdown',
      currency: 'CNY',
      marketValue: 1100
    });
    database.ledgerEvents.save({
      id: 'additional-buy-drawdown',
      date: '2026-06-18',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'additional-buy-drawdown',
      currency: 'CNY',
      amount: 1000,
      quantity: 90
    });
    database.ledgerEvents.save({
      id: 'second-value-additional-drawdown',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'additional-buy-drawdown',
      currency: 'CNY',
      marketValue: 2200
    });

    const [fund] = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' }).ranking;

    expect(fund).toMatchObject({
      productId: 'additional-buy-drawdown',
      twr: 0.1524,
      maxDrawdown: 0
    });
  });

  it('calculates period profit correctly after partial redemption', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'partial-redeem-fund',
      accountId: 'fund-account',
      name: '部分赎回基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-partial-redeem',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'partial-redeem-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1200,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'partial-redeem',
      date: '2026-06-18',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'partial-redeem-fund',
      currency: 'CNY',
      amount: 650,
      quantity: 50
    });

    const [fund] = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' }).ranking;

    expect(fund).toMatchObject({
      productId: 'partial-redeem-fund',
      profit: 50,
      returnRate: 0.0417,
      marketValue: 600
    });
    expect(
      createAnalyticsSnapshot(database, {
        period: 'ytd',
        asOfDate: '2026-06-18',
        returnScope: 'opening_cost_estimate'
      }).ranking
    ).toMatchObject([{ productId: 'partial-redeem-fund', profit: 250, returnRate: 0.25 }]);
  });

  it('does not count partial redemption cash-out as product max drawdown', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'flat-partial-redeem-fund',
      accountId: 'fund-account',
      name: '价格未跌但部分赎回基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-flat-partial-redeem',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'flat-partial-redeem-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'flat-partial-redeem',
      date: '2026-06-18',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'flat-partial-redeem-fund',
      currency: 'CNY',
      amount: 500,
      quantity: 50
    });

    const [fund] = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' }).ranking;

    expect(fund).toMatchObject({
      productId: 'flat-partial-redeem-fund',
      profit: 0,
      returnRate: 0,
      maxDrawdown: 0,
      marketValue: 500
    });
  });

  it('treats position reconciliation as a data anchor rather than investment return', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'reconciled-fund',
      accountId: 'fund-account',
      name: '校准后的基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-reconciled',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'reconciled-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'reconcile-reconciled',
      date: '2026-03-01',
      type: 'position_reconciliation',
      accountId: 'fund-account',
      productId: 'reconciled-fund',
      currency: 'CNY',
      quantity: 200,
      marketValue: 2000,
      costBasis: 2000,
      reason: '历史持仓补录混乱，按平台当前状态校准',
      dataQuality: 'reconciled_snapshot'
    });

    const [fund] = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' }).ranking;

    expect(fund).toMatchObject({
      productId: 'reconciled-fund',
      profit: 0,
      returnRate: 0,
      xirr: 0,
      twr: 0,
      marketValue: 2000
    });
  });

  it('orders same-day reconciliation before valuation when calculating product TWR', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'same-day-reconciled-valued',
      accountId: 'fund-account',
      name: '同日校准估值基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-same-day-reconciled-valued',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'same-day-reconciled-valued',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'z-reconcile-before-valuation',
      date: '2026-03-01',
      type: 'position_reconciliation',
      accountId: 'fund-account',
      productId: 'same-day-reconciled-valued',
      currency: 'CNY',
      quantity: 200,
      marketValue: 2000,
      costBasis: 2000,
      reason: '平台校准当前份额和成本',
      dataQuality: 'reconciled_snapshot'
    });
    database.ledgerEvents.save({
      id: 'a-valuation-after-reconciliation',
      date: '2026-03-01',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'same-day-reconciled-valued',
      currency: 'CNY',
      marketValue: 2200
    });

    const [fund] = createAnalyticsSnapshot(database, {
      period: 'ytd',
      asOfDate: '2026-06-18',
      returnScope: 'opening_cost_estimate'
    }).ranking;

    expect(fund).toMatchObject({
      productId: 'same-day-reconciled-valued',
      profit: 200,
      returnRate: 0.1,
      twr: 0.1,
      maxDrawdown: 0,
      marketValue: 2200
    });
  });

  it('uses cost-basis-only reconciliation when calculating product analysis returns', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'cost-reconciled-fund',
      accountId: 'fund-account',
      name: '补成本校准基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-cost-reconciled',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'cost-reconciled-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 500
    });
    database.ledgerEvents.save({
      id: 'reconcile-cost-only',
      date: '2026-03-01',
      type: 'position_reconciliation',
      accountId: 'fund-account',
      productId: 'cost-reconciled-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 900,
      reason: '补充平台确认的真实成本',
      dataQuality: 'reconciled_snapshot'
    });

    const snapshot = createAnalyticsSnapshot(database, {
      period: 'ytd',
      asOfDate: '2026-06-18',
      returnScope: 'opening_cost_estimate'
    });

    expect(snapshot.ranking).toMatchObject([
      {
        productId: 'cost-reconciled-fund',
        profit: 100,
        returnRate: 0.1111,
        xirr: 0.3108,
        marketValue: 1000
      }
    ]);
    expect(snapshot.timeSeries.at(-1)).toMatchObject({
      label: '2026-06',
      profit: 100,
      returnRate: 0.1111,
      xirr: 0.3108,
      netInflow: 900,
      marketValue: 1000
    });
  });

  it('keeps cost-basis-only reconciliation out of post-onboarding precise returns', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'post-onboarding-cost-reconciled',
      accountId: 'fund-account',
      name: '建账后补成本基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-post-onboarding-cost-reconciled',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'post-onboarding-cost-reconciled',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 500
    });
    database.ledgerEvents.save({
      id: 'reconcile-cost-only-post-onboarding',
      date: '2026-03-01',
      type: 'position_reconciliation',
      accountId: 'fund-account',
      productId: 'post-onboarding-cost-reconciled',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 900,
      reason: '补充平台确认的真实成本',
      dataQuality: 'reconciled_snapshot'
    });

    const precise = createAnalyticsSnapshot(database, {
      period: 'ytd',
      asOfDate: '2026-06-18',
      returnScope: 'post_onboarding'
    });
    const estimate = createAnalyticsSnapshot(database, {
      period: 'ytd',
      asOfDate: '2026-06-18',
      returnScope: 'opening_cost_estimate'
    });

    expect(precise.ranking).toMatchObject([
      {
        productId: 'post-onboarding-cost-reconciled',
        profit: 0,
        returnRate: 0,
        xirr: 0,
        marketValue: 1000
      }
    ]);
    expect(precise.timeSeries.at(-1)).toMatchObject({
      profit: 0,
      returnRate: 0,
      netInflow: 1000,
      marketValue: 1000
    });
    expect(estimate.ranking).toMatchObject([
      {
        productId: 'post-onboarding-cost-reconciled',
        profit: 100,
        returnRate: 0.1111,
        marketValue: 1000
      }
    ]);
  });

  it('keeps legacy cost-only reconciliation without market value out of post-onboarding precise returns', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'legacy-cost-only-reconciled',
      accountId: 'fund-account',
      name: '遗留补成本基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-legacy-cost-only-reconciled',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'legacy-cost-only-reconciled',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 500
    });
    database.ledgerEvents.save({
      id: 'legacy-reconcile-cost-only-no-market',
      date: '2026-03-01',
      type: 'position_reconciliation',
      accountId: 'fund-account',
      productId: 'legacy-cost-only-reconciled',
      currency: 'CNY',
      quantity: 100,
      costBasis: 900,
      reason: '遗留记录只补充了真实成本',
      dataQuality: 'reconciled_snapshot'
    });

    const precise = createAnalyticsSnapshot(database, {
      period: 'ytd',
      asOfDate: '2026-06-18',
      returnScope: 'post_onboarding'
    });
    const estimate = createAnalyticsSnapshot(database, {
      period: 'ytd',
      asOfDate: '2026-06-18',
      returnScope: 'opening_cost_estimate'
    });

    expect(precise.ranking).toMatchObject([
      {
        productId: 'legacy-cost-only-reconciled',
        profit: 0,
        returnRate: 0,
        xirr: 0,
        marketValue: 1000
      }
    ]);
    expect(estimate.ranking).toMatchObject([
      {
        productId: 'legacy-cost-only-reconciled',
        profit: 100,
        returnRate: 0.1111,
        marketValue: 1000
      }
    ]);
  });

  it('keeps same-month future events out of as-of time-series points', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'future-in-month-fund',
      accountId: 'fund-account',
      name: '同月未来事件基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-future-in-month',
      date: '2026-06-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'future-in-month-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'value-as-of',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'future-in-month-fund',
      currency: 'CNY',
      marketValue: 1100
    });
    database.ledgerEvents.save({
      id: 'future-same-month-value',
      date: '2026-06-25',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'future-in-month-fund',
      currency: 'CNY',
      marketValue: 2000
    });

    const snapshot = createAnalyticsSnapshot(database, { period: 'month', asOfDate: '2026-06-18' });

    expect(snapshot.timeSeries).toEqual([{ label: '2026-06', profit: 100, returnRate: 0.1, xirr: 6.7397, twr: 0.1, netInflow: 1000, sampleDays: 17, marketValue: 1100 }]);
    expect(snapshot.chartSeries.find((series) => series.id === 'portfolio-profit')).toMatchObject({
      points: [{ label: '2026-06', value: 100 }]
    });
  });

  it('keeps future events out of current-year analysis as of today', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'current-year-fund',
      accountId: 'fund-account',
      name: '今年持仓基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-current-year',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'current-year-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'value-as-of-current-year',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'current-year-fund',
      currency: 'CNY',
      marketValue: 1100
    });
    database.ledgerEvents.save({
      id: 'future-current-year-value',
      date: '2026-12-31',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'current-year-fund',
      currency: 'CNY',
      marketValue: 2000
    });

    const snapshot = createAnalyticsSnapshot(database, { period: 'year', asOfDate: '2026-06-18' });

    expect(snapshot.period).toEqual({ label: '今年', startDate: '2026-01-01', endDate: '2026-06-18' });
    expect(snapshot.ranking).toMatchObject([
      { productId: 'current-year-fund', profit: 100, returnRate: 0.1, marketValue: 1100 }
    ]);
    expect(snapshot.timeSeries.map((point) => point.label)).toEqual([
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
      '2026-05',
      '2026-06'
    ]);
  });

  it('converts USD product analytics to CNY for all-asset ranking and trend charts', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'usd-account', name: '美元账户', type: 'brokerage', baseCurrency: 'USD' });
    database.products.save({
      id: 'usd-fund',
      accountId: 'usd-account',
      name: '美元基金',
      kind: 'off_exchange_fund',
      currency: 'USD',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-usd',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'usd-account',
      productId: 'usd-fund',
      currency: 'USD',
      quantity: 10,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'value-usd',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'usd-account',
      productId: 'usd-fund',
      currency: 'USD',
      marketValue: 1100
    });
    database.baselineDataPoints.save({
      id: 'USD_CNY:2026-01-01',
      kind: 'USD_CNY',
      source: 'fixture',
      date: '2026-01-01',
      value: 7.1,
      currency: 'CNY',
      providerTimestamp: '2026-01-01T15:00:00.000Z',
      fallback: false
    });
    database.baselineDataPoints.save({
      id: 'USD_CNY:2026-06-18',
      kind: 'USD_CNY',
      source: 'fixture',
      date: '2026-06-18',
      value: 7.2,
      currency: 'CNY',
      providerTimestamp: '2026-06-18T15:00:00.000Z',
      fallback: false
    });

    const snapshot = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' });

    expect(snapshot.ranking).toMatchObject([
      {
        productId: 'usd-fund',
        currency: 'USD',
        profit: 820,
        returnRate: 0.1155,
        twr: 0.1155,
        marketValue: 7920,
        maxDrawdown: 0
      }
    ]);
    expect(snapshot.timeSeries).toEqual([
      { label: '2026-01', profit: 0, returnRate: 0, xirr: 0, twr: 0, netInflow: 7100, sampleDays: 30, marketValue: 7100 },
      { label: '2026-02', profit: 0, returnRate: 0, xirr: 0, twr: 0, netInflow: 7100, sampleDays: 58, marketValue: 7100 },
      { label: '2026-03', profit: 0, returnRate: 0, xirr: 0, twr: 0, netInflow: 7100, sampleDays: 89, marketValue: 7100 },
      { label: '2026-04', profit: 0, returnRate: 0, xirr: 0, twr: 0, netInflow: 7100, sampleDays: 119, marketValue: 7100 },
      { label: '2026-05', profit: 0, returnRate: 0, xirr: 0, twr: 0, netInflow: 7100, sampleDays: 150, marketValue: 7100 },
      { label: '2026-06', profit: 820, returnRate: 0.1155, xirr: 0.268, twr: 0.1155, netInflow: 7100, sampleDays: 168, marketValue: 7920 }
    ]);
    expect(snapshot.chartSeries.find((series) => series.id === 'product-usd-fund')).toMatchObject({
      label: '美元基金',
      points: [
        { label: '2026-01', value: 0 },
        { label: '2026-02', value: 0 },
        { label: '2026-03', value: 0 },
        { label: '2026-04', value: 0 },
        { label: '2026-05', value: 0 },
        { label: '2026-06', value: 820 }
      ]
    });
  });

  it('does not amplify USD amount-only redemption TWR through FX cash-flow timing', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'usd-account', name: '美元账户', type: 'brokerage', baseCurrency: 'USD' });
    database.products.save({
      id: 'usd-wealth',
      accountId: 'usd-account',
      name: '美元理财',
      kind: 'bank_wealth',
      currency: 'USD',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-usd-wealth',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'usd-account',
      productId: 'usd-wealth',
      currency: 'USD',
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'redeem-half-usd-wealth',
      date: '2026-06-18',
      type: 'redeem',
      accountId: 'usd-account',
      productId: 'usd-wealth',
      currency: 'USD',
      amount: 500
    });
    database.baselineDataPoints.save({
      id: 'USD_CNY:2026-01-01',
      kind: 'USD_CNY',
      source: 'fixture',
      date: '2026-01-01',
      value: 7.1,
      currency: 'CNY',
      providerTimestamp: '2026-01-01T15:00:00.000Z',
      fallback: false
    });
    database.baselineDataPoints.save({
      id: 'USD_CNY:2026-06-18',
      kind: 'USD_CNY',
      source: 'fixture',
      date: '2026-06-18',
      value: 7.1842,
      currency: 'CNY',
      providerTimestamp: '2026-06-18T15:00:00.000Z',
      fallback: false
    });

    const [wealth] = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' }).ranking;

    expect(wealth).toMatchObject({
      productId: 'usd-wealth',
      profit: 84.2,
      returnRate: 0.0119,
      twr: 0.0119,
      marketValue: 3592.1
    });
  });

  it('keeps unvalued post-cash-flow TWR periods neutral after same-day opening cash flows', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'unvalued-buy-fund',
      accountId: 'fund-account',
      name: '未估值追加基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'a-same-day-open',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'unvalued-buy-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'b-same-day-buy',
      date: '2026-01-01',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'unvalued-buy-fund',
      currency: 'CNY',
      amount: 1000,
      quantity: 90
    });
    database.ledgerEvents.save({
      id: 'later-valuation',
      date: '2026-02-01',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'unvalued-buy-fund',
      currency: 'CNY',
      marketValue: 2200
    });
    database.ledgerEvents.save({
      id: 'a-late-buy',
      date: '2026-03-01',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'unvalued-buy-fund',
      currency: 'CNY',
      amount: 500,
      quantity: 40
    });
    database.ledgerEvents.save({
      id: 'b-late-buy',
      date: '2026-03-01',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'unvalued-buy-fund',
      currency: 'CNY',
      amount: 500,
      quantity: 40
    });

    const [fund] = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' }).ranking;

    expect(fund).toMatchObject({
      productId: 'unvalued-buy-fund',
      profit: 200,
      returnRate: 0.0667,
      twr: 0.1,
      marketValue: 3200
    });
  });

  it('falls back when a TWR valuation period starts from zero value', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'zero-anchor-fund',
      accountId: 'fund-account',
      name: '零起点基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'zero-open',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'zero-anchor-fund',
      currency: 'CNY',
      quantity: 0,
      marketValue: 0,
      costBasis: 0
    });
    database.ledgerEvents.save({
      id: 'zero-valuation',
      date: '2026-02-01',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'zero-anchor-fund',
      currency: 'CNY',
      marketValue: 100
    });

    const [fund] = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' }).ranking;

    expect(fund).toMatchObject({
      productId: 'zero-anchor-fund',
      profit: 100,
      returnRate: 0,
      twr: 0
    });
  });

  it('filters and sorts product ranking for analysis controls', () => {
    database = seededAnalyticsDatabase();

    const closedByReturn = createAnalyticsSnapshot(database, {
      period: 'ytd',
      asOfDate: '2026-06-18',
      status: 'closed',
      sortBy: 'returnRate',
      sortDirection: 'asc'
    });
    const cnyFundByMarketValue = createAnalyticsSnapshot(database, {
      period: 'ytd',
      asOfDate: '2026-06-18',
      accountId: 'fund-account',
      currency: 'CNY',
      kind: 'off_exchange_fund',
      sortBy: 'marketValue'
    });
    const otherAccount = createAnalyticsSnapshot(database, {
      period: 'ytd',
      asOfDate: '2026-06-18',
      accountId: 'other-account'
    });
    const byName = createAnalyticsSnapshot(database, {
      period: 'ytd',
      asOfDate: '2026-06-18',
      sortBy: 'productName',
      sortDirection: 'asc'
    });
    const byTwr = createAnalyticsSnapshot(database, {
      period: 'ytd',
      asOfDate: '2026-06-18',
      sortBy: 'twr',
      sortDirection: 'desc'
    });
    const byXirr = createAnalyticsSnapshot(database, {
      period: 'ytd',
      asOfDate: '2026-06-18',
      sortBy: 'xirr',
      sortDirection: 'desc'
    });
    const byAnnualizedReturn = createAnalyticsSnapshot(database, {
      period: 'ytd',
      asOfDate: '2026-06-18',
      sortBy: 'annualizedReturn',
      sortDirection: 'desc'
    });
    const byMaxDrawdown = createAnalyticsSnapshot(database, {
      period: 'ytd',
      asOfDate: '2026-06-18',
      sortBy: 'maxDrawdown',
      sortDirection: 'asc'
    });

    expect(closedByReturn.ranking).toMatchObject([{ productId: 'closed-fund', status: 'closed', returnRate: 0.0023 }]);
    expect(cnyFundByMarketValue.ranking.map((item) => item.productId)).toEqual(['active-fund', 'closed-fund']);
    expect(otherAccount.ranking).toEqual([]);
    expect(byName.ranking.map((item) => item.productName)).toEqual(['主动基金', '已赎回短债基金']);
    expect(byTwr.ranking.map((item) => item.productId)).toEqual(['active-fund', 'closed-fund']);
    expect(byXirr.ranking.map((item) => item.productId)).toEqual(['active-fund', 'closed-fund']);
    expect(byAnnualizedReturn.ranking.map((item) => item.productId)).toEqual(['active-fund', 'closed-fund']);
    expect(byMaxDrawdown.ranking.map((item) => item.productId)).toEqual(['active-fund', 'closed-fund']);
  });

  it('applies analysis filters to time-series and product chart series', () => {
    database = seededAnalyticsDatabase();

    const openOnly = createAnalyticsSnapshot(database, {
      period: 'ytd',
      asOfDate: '2026-06-18',
      status: 'open'
    });
    const closedOnly = createAnalyticsSnapshot(database, {
      period: 'ytd',
      asOfDate: '2026-06-18',
      status: 'closed'
    });

    expect(openOnly.ranking.map((item) => item.productId)).toEqual(['active-fund']);
    expect(openOnly.timeSeries.at(-1)).toMatchObject({
      label: '2026-06',
      profit: 200,
      returnRate: 0.2,
      netInflow: 1000,
      marketValue: 1200
    });
    expect(openOnly.chartSeries.find((series) => series.id === 'portfolio-profit')).toMatchObject({
      points: [
        { label: '2026-01', value: 0 },
        { label: '2026-02', value: 0 },
        { label: '2026-03', value: -100 },
        { label: '2026-04', value: -100 },
        { label: '2026-05', value: -100 },
        { label: '2026-06', value: 200 }
      ]
    });
    expect(openOnly.chartSeries.map((series) => series.id)).toContain('product-active-fund');
    expect(openOnly.chartSeries.map((series) => series.id)).not.toContain('product-closed-fund');

    expect(closedOnly.ranking.map((item) => item.productId)).toEqual(['closed-fund']);
    expect(closedOnly.timeSeries.at(-1)).toMatchObject({
      label: '2026-06',
      profit: 180,
      returnRate: 0.0023,
      netInflow: -180,
      marketValue: 0
    });
    expect(closedOnly.chartSeries.find((series) => series.id === 'portfolio-profit')).toMatchObject({
      points: [
        { label: '2026-01', value: 0 },
        { label: '2026-02', value: 0 },
        { label: '2026-03', value: 0 },
        { label: '2026-04', value: 0 },
        { label: '2026-05', value: 0 },
        { label: '2026-06', value: 180 }
      ]
    });
    expect(closedOnly.chartSeries.map((series) => series.id)).toContain('product-closed-fund');
    expect(closedOnly.chartSeries.map((series) => series.id)).not.toContain('product-active-fund');
  });

  it('does not keep filtered closed-product proceeds as ending cash after excluded reinvestment', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'mixed-account', name: '混合账户', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'closed-selected',
      accountId: 'mixed-account',
      name: '已赎回基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'closed'
    });
    database.products.save({
      id: 'open-excluded',
      accountId: 'mixed-account',
      name: '当前持仓基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-closed-selected',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'mixed-account',
      productId: 'closed-selected',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'redeem-closed-selected',
      date: '2026-02-01',
      type: 'redeem',
      accountId: 'mixed-account',
      productId: 'closed-selected',
      currency: 'CNY',
      amount: 1200,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'buy-open-excluded',
      date: '2026-02-02',
      type: 'buy',
      accountId: 'mixed-account',
      productId: 'open-excluded',
      currency: 'CNY',
      amount: 1200,
      quantity: 1200
    });
    database.ledgerEvents.save({
      id: 'value-open-excluded',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'mixed-account',
      productId: 'open-excluded',
      currency: 'CNY',
      marketValue: 1500
    });

    const snapshot = createAnalyticsSnapshot(database, {
      period: 'ytd',
      asOfDate: '2026-06-18',
      status: 'closed'
    });

    expect(snapshot.ranking).toMatchObject([{ productId: 'closed-selected', profit: 200, returnRate: 0.2, marketValue: 0 }]);
    expect(snapshot.timeSeries.at(-1)).toMatchObject({
      label: '2026-06',
      profit: 200,
      returnRate: 0.2,
      netInflow: -200,
      marketValue: 0
    });
  });

  it('does not report idle redemption cash as closed-product ending value when filtering closed products', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'closed-only-account', name: '已清仓账户', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'closed-only-fund',
      accountId: 'closed-only-account',
      name: '已清仓基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'closed'
    });
    database.ledgerEvents.save({
      id: 'open-closed-only',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'closed-only-account',
      productId: 'closed-only-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'redeem-closed-only',
      date: '2026-06-18',
      type: 'redeem',
      accountId: 'closed-only-account',
      productId: 'closed-only-fund',
      currency: 'CNY',
      amount: 1200,
      quantity: 100
    });

    const snapshot = createAnalyticsSnapshot(database, {
      period: 'ytd',
      asOfDate: '2026-06-18',
      status: 'closed'
    });

    expect(snapshot.ranking).toMatchObject([{ productId: 'closed-only-fund', profit: 200, returnRate: 0.2, marketValue: 0 }]);
    expect(snapshot.timeSeries.at(-1)).toMatchObject({
      label: '2026-06',
      profit: 200,
      returnRate: 0.2,
      netInflow: -200,
      marketValue: 0
    });
  });

  it('builds time-series points for trend charts', () => {
    database = seededAnalyticsDatabase();

    const snapshot = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' });

    expect(snapshot.timeSeries).toEqual([
      { label: '2026-01', profit: 0, returnRate: 0, xirr: 0, twr: 0, netInflow: 81000, sampleDays: 30, marketValue: 81000 },
      { label: '2026-02', profit: 0, returnRate: 0, xirr: 0, twr: 0, netInflow: 81000, sampleDays: 58, marketValue: 81000 },
      { label: '2026-03', profit: -100, returnRate: -0.0012, xirr: -0.0051, twr: -0.0012, netInflow: 81000, sampleDays: 89, marketValue: 80900 },
      { label: '2026-04', profit: -100, returnRate: -0.0012, xirr: -0.0038, twr: -0.0012, netInflow: 81000, sampleDays: 119, marketValue: 80900 },
      { label: '2026-05', profit: -100, returnRate: -0.0012, xirr: -0.003, twr: -0.0012, netInflow: 81000, sampleDays: 150, marketValue: 80900 },
      { label: '2026-06', profit: 380, returnRate: 0.0047, xirr: 0.0102, twr: 0.0047, netInflow: 820, sampleDays: 168, marketValue: 81380 }
    ]);
  });

  it('adds period return, XIRR, TWR, net inflow, and ending value to time-series rows', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'simple-period-fund',
      accountId: 'fund-account',
      name: '简单区间基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-simple-period',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'simple-period-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'value-simple-period',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'simple-period-fund',
      currency: 'CNY',
      marketValue: 1200
    });

    const snapshot = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' });

    expect(snapshot.timeSeries.at(-1)).toEqual({
      label: '2026-06',
      profit: 200,
      returnRate: 0.2,
      xirr: 0.486,
      twr: 0.2,
      netInflow: 1000,
      sampleDays: 168,
      marketValue: 1200
    });
  });

  it('uses account deposits and withdrawals for portfolio period net inflow when present', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'cash-flow-aware-fund',
      accountId: 'fund-account',
      name: '账户现金流基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'account-deposit',
      date: '2026-01-01',
      type: 'deposit',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 2000
    });
    database.ledgerEvents.save({
      id: 'open-cash-flow-aware',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'cash-flow-aware-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'account-withdrawal',
      date: '2026-06-01',
      type: 'withdrawal',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 300
    });
    database.ledgerEvents.save({
      id: 'value-cash-flow-aware',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'cash-flow-aware-fund',
      currency: 'CNY',
      marketValue: 1200
    });

    const snapshot = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' });

    expect(snapshot.timeSeries.at(-1)).toMatchObject({
      label: '2026-06',
      profit: 200,
      netInflow: 1700,
      marketValue: 2900
    });
  });

  it('treats account cash that existed before the analysis period as starting capital for later buys', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'pre-funded-fund',
      accountId: 'fund-account',
      name: '期初现金买入基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'cash-before-period',
      date: '2025-12-31',
      type: 'deposit',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 1000
    });
    database.ledgerEvents.save({
      id: 'buy-with-starting-cash',
      date: '2026-01-02',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'pre-funded-fund',
      currency: 'CNY',
      amount: 1000,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'value-pre-funded-fund',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'pre-funded-fund',
      currency: 'CNY',
      marketValue: 1200
    });

    const snapshot = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' });

    expect(snapshot.timeSeries.at(-1)).toMatchObject({
      label: '2026-06',
      profit: 200,
      returnRate: 0.2,
      xirr: 0.486,
      twr: 0.2,
      netInflow: 0,
      marketValue: 1200
    });
  });

  it('matches starting account cash through mixed period cash flows and adjustments', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    for (const product of [
      ['pre-funded-fund', '期初现金买入基金'],
      ['new-opening-fund', '本期补录基金'],
      ['closed-summary-fund', '本期清仓汇总基金'],
      ['reconciled-fund', '本期校准基金'],
      ['redeemed-fund', '本期赎回基金']
    ] as const) {
      database.products.save({
        id: product[0],
        accountId: 'fund-account',
        name: product[1],
        kind: 'off_exchange_fund',
        currency: 'CNY',
        status: 'open'
      });
    }
    for (const event of [
      { id: 'cash-before-period', date: '2025-12-31', type: 'deposit' as const, accountId: 'fund-account', currency: 'CNY' as const, amount: 1000 },
      { id: 'open-reconciled-before-period', date: '2025-12-31', type: 'opening_position' as const, accountId: 'fund-account', productId: 'reconciled-fund', currency: 'CNY' as const, quantity: 10, marketValue: 100, costBasis: 100 },
      { id: 'open-redeemed-before-period', date: '2025-12-31', type: 'opening_position' as const, accountId: 'fund-account', productId: 'redeemed-fund', currency: 'CNY' as const, quantity: 10, marketValue: 100, costBasis: 100 },
      { id: 'buy-with-starting-cash', date: '2026-01-02', type: 'buy' as const, accountId: 'fund-account', productId: 'pre-funded-fund', currency: 'CNY' as const, amount: 1000, quantity: 100 },
      { id: 'period-deposit', date: '2026-01-03', type: 'deposit' as const, accountId: 'fund-account', currency: 'CNY' as const, amount: 500 },
      { id: 'period-withdrawal', date: '2026-01-04', type: 'withdrawal' as const, accountId: 'fund-account', currency: 'CNY' as const, amount: 200 },
      { id: 'open-new-in-period', date: '2026-01-05', type: 'opening_position' as const, accountId: 'fund-account', productId: 'new-opening-fund', currency: 'CNY' as const, quantity: 30, marketValue: 300, costBasis: 300 },
      { id: 'closed-summary-in-period', date: '2026-01-06', type: 'closed_position_summary' as const, accountId: 'fund-account', productId: 'closed-summary-fund', currency: 'CNY' as const, amount: 450, costBasis: 400 },
      { id: 'reconcile-in-period', date: '2026-01-07', type: 'position_reconciliation' as const, accountId: 'fund-account', productId: 'reconciled-fund', currency: 'CNY' as const, quantity: 10, marketValue: 150, costBasis: 150 },
      { id: 'redeem-in-period', date: '2026-01-08', type: 'redeem' as const, accountId: 'fund-account', productId: 'redeemed-fund', currency: 'CNY' as const, amount: 110, quantity: 10 },
      { id: 'value-pre-funded-fund', date: '2026-06-18', type: 'valuation' as const, accountId: 'fund-account', productId: 'pre-funded-fund', currency: 'CNY' as const, marketValue: 1200 },
      { id: 'value-new-opening-fund', date: '2026-06-18', type: 'valuation' as const, accountId: 'fund-account', productId: 'new-opening-fund', currency: 'CNY' as const, marketValue: 330 }
    ]) {
      database.ledgerEvents.save(event);
    }

    const point = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' }).timeSeries.at(-1)!;

    expect(point).toMatchObject({
      label: '2026-06',
      profit: 290,
      netInflow: 300,
      marketValue: 2090
    });
    expect(Number.isFinite(point.xirr)).toBe(true);
    expect(Number.isFinite(point.twr)).toBe(true);
  });

  it('falls back for starting account cash XIRR when the period has no positive terminal value', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'lost-starting-cash-fund',
      accountId: 'fund-account',
      name: '期初现金亏完基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'cash-before-loss-period',
      date: '2025-12-31',
      type: 'deposit',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 1000
    });
    database.ledgerEvents.save({
      id: 'buy-lost-with-starting-cash',
      date: '2026-01-02',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'lost-starting-cash-fund',
      currency: 'CNY',
      amount: 1000,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'value-lost-starting-cash-fund',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'lost-starting-cash-fund',
      currency: 'CNY',
      marketValue: 0
    });

    const point = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' }).timeSeries.at(-1)!;

    expect(point).toMatchObject({
      profit: -1000,
      returnRate: -1,
      xirr: -1,
      twr: -1,
      netInflow: 0,
      marketValue: 0
    });
  });

  it('skips zero-value TWR periods when starting account cash is fully withdrawn', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'cash-withdrawn-fund',
      accountId: 'fund-account',
      name: '期初现金取出基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'cash-before-withdrawal-period',
      date: '2025-12-31',
      type: 'deposit',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 1000
    });
    database.ledgerEvents.save({
      id: 'withdraw-starting-cash',
      date: '2026-01-02',
      type: 'withdrawal',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 1000
    });

    const point = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' }).timeSeries.at(-1)!;

    expect(point).toMatchObject({
      profit: 0,
      returnRate: 0,
      twr: 0,
      netInflow: -1000,
      marketValue: 0
    });
  });

  it('treats amountless period cash events as neutral when matching starting account cash', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    for (const product of [
      ['amountless-fund', '缺金额基金'],
      ['amountless-open-fund', '缺成本期初基金'],
      ['empty-open-fund', '空期初基金'],
      ['amountless-closed-summary-fund', '缺金额清仓基金']
    ] as const) {
      database.products.save({
        id: product[0],
        accountId: 'fund-account',
        name: product[1],
        kind: 'off_exchange_fund',
        currency: 'CNY',
        status: 'open'
      });
    }
    for (const event of [
      { id: 'cash-before-amountless-period', date: '2025-12-31', type: 'deposit' as const, accountId: 'fund-account', currency: 'CNY' as const, amount: 100 },
      { id: 'amountless-deposit-period', date: '2026-01-02', type: 'deposit' as const, accountId: 'fund-account', currency: 'CNY' as const },
      { id: 'amountless-withdrawal-period', date: '2026-01-03', type: 'withdrawal' as const, accountId: 'fund-account', currency: 'CNY' as const },
      { id: 'amountless-buy-period', date: '2026-01-04', type: 'buy' as const, accountId: 'fund-account', productId: 'amountless-fund', currency: 'CNY' as const, quantity: 1 },
      { id: 'amountless-redeem-period', date: '2026-01-05', type: 'redeem' as const, accountId: 'fund-account', productId: 'amountless-fund', currency: 'CNY' as const, quantity: 1 },
      { id: 'amountless-open-period', date: '2026-01-06', type: 'opening_position' as const, accountId: 'fund-account', productId: 'amountless-open-fund', currency: 'CNY' as const, quantity: 1, marketValue: 100 },
      { id: 'empty-open-period', date: '2026-01-07', type: 'opening_position' as const, accountId: 'fund-account', productId: 'empty-open-fund', currency: 'CNY' as const, quantity: 1 },
      { id: 'amountless-closed-summary-period', date: '2026-01-08', type: 'closed_position_summary' as const, accountId: 'fund-account', productId: 'amountless-closed-summary-fund', currency: 'CNY' as const }
    ]) {
      database.ledgerEvents.save(event);
    }

    const point = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' }).timeSeries.at(-1)!;

    expect(point).toMatchObject({
      profit: 0,
      netInflow: 100,
      marketValue: 200
    });
    expect(Number.isFinite(point.twr)).toBe(true);
  });

  it('uses portfolio-level cash-flow matching for time-series XIRR across product rotation', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'broker-account', name: '华泰证券', type: 'brokerage', baseCurrency: 'CNY' });
    database.products.save({
      id: 'stock-a',
      accountId: 'broker-account',
      name: '股票 A',
      kind: 'stock',
      currency: 'CNY',
      status: 'open'
    });
    database.products.save({
      id: 'stock-b',
      accountId: 'broker-account',
      name: '股票 B',
      kind: 'stock',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'buy-stock-a',
      date: '2026-01-02',
      type: 'buy',
      accountId: 'broker-account',
      productId: 'stock-a',
      currency: 'CNY',
      amount: 1000,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'sell-stock-a',
      date: '2026-03-01',
      type: 'sell',
      accountId: 'broker-account',
      productId: 'stock-a',
      currency: 'CNY',
      amount: 1200,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'buy-stock-b',
      date: '2026-04-01',
      type: 'buy',
      accountId: 'broker-account',
      productId: 'stock-b',
      currency: 'CNY',
      amount: 1200,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'value-stock-b',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'broker-account',
      productId: 'stock-b',
      currency: 'CNY',
      marketValue: 1300
    });

    const snapshot = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' });

    expect(snapshot.timeSeries.at(-1)).toMatchObject({
      label: '2026-06',
      profit: 300,
      xirr: 0.7743,
      twr: 0.25,
      netInflow: 1000,
      marketValue: 1300
    });
  });

  it('treats closed-position summary proceeds as same-account cash for later product rotation', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'closed-summary-fund',
      accountId: 'fund-account',
      name: '已清仓基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'closed'
    });
    database.products.save({
      id: 'new-fund',
      accountId: 'fund-account',
      name: '复投基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'closed-summary-profit',
      date: '2026-01-02',
      type: 'closed_position_summary',
      accountId: 'fund-account',
      productId: 'closed-summary-fund',
      currency: 'CNY',
      amount: 1200,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'buy-new-fund-with-closed-proceeds',
      date: '2026-01-03',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'new-fund',
      currency: 'CNY',
      amount: 1200,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'value-new-fund',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'new-fund',
      currency: 'CNY',
      marketValue: 1300
    });

    const point = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' }).timeSeries.at(-1)!;

    expect(point).toMatchObject({
      profit: 300,
      returnRate: 0.3,
      xirr: 0.7743,
      twr: 0.25,
      netInflow: 1000,
      marketValue: 1300
    });
  });

  it('matches same-day closed-summary proceeds before buys when calculating portfolio period returns', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'closed-summary-fund',
      accountId: 'fund-account',
      name: '同日清仓基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'closed'
    });
    database.products.save({
      id: 'rotated-fund',
      accountId: 'fund-account',
      name: '同日轮动基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'zzz-closed-summary',
      date: '2026-01-10',
      type: 'closed_position_summary',
      accountId: 'fund-account',
      productId: 'closed-summary-fund',
      currency: 'CNY',
      amount: 1200,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'aaa-buy-from-summary-proceeds',
      date: '2026-01-10',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'rotated-fund',
      currency: 'CNY',
      amount: 1200,
      quantity: 1200
    });
    database.ledgerEvents.save({
      id: 'value-rotated-fund',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'rotated-fund',
      currency: 'CNY',
      marketValue: 1300
    });

    const point = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' }).timeSeries.at(-1)!;

    expect(point).toMatchObject({
      profit: 300,
      returnRate: 0.3,
      netInflow: 1000,
      marketValue: 1300
    });
    expect(point.xirr).toBeGreaterThan(0.3);
  });

  it('includes account cash balances in portfolio time-series ending market value', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'cash-balance-aware-fund',
      accountId: 'fund-account',
      name: '账户现金计入组合基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-cash-balance-aware',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'cash-balance-aware-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'value-cash-balance-aware',
      date: '2026-02-01',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'cash-balance-aware-fund',
      currency: 'CNY',
      marketValue: 1100
    });
    database.ledgerEvents.save({
      id: 'idle-cash-deposit',
      date: '2026-03-01',
      type: 'deposit',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 1000
    });

    const snapshot = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' });

    expect(snapshot.timeSeries.at(-1)).toMatchObject({
      label: '2026-06',
      profit: 100,
      returnRate: 0.05,
      netInflow: 1000,
      marketValue: 2100
    });
  });

  it('keeps idle USD account cash FX movement out of investment return metrics', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'usd-account', name: '美元账户', type: 'brokerage', baseCurrency: 'USD' });
    database.products.save({
      id: 'usd-watchlist-product',
      accountId: 'usd-account',
      name: '美元观察产品',
      kind: 'off_exchange_fund',
      currency: 'USD',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'usd-idle-cash',
      date: '2026-01-01',
      type: 'deposit',
      accountId: 'usd-account',
      currency: 'USD',
      amount: 1000
    });
    database.baselineDataPoints.save({
      id: 'USD_CNY:2026-01-01',
      kind: 'USD_CNY',
      source: 'fixture',
      date: '2026-01-01',
      value: 7.1,
      currency: 'CNY',
      providerTimestamp: '2026-01-01T15:00:00.000Z',
      fallback: false
    });
    database.baselineDataPoints.save({
      id: 'USD_CNY:2026-06-18',
      kind: 'USD_CNY',
      source: 'fixture',
      date: '2026-06-18',
      value: 7.2,
      currency: 'CNY',
      providerTimestamp: '2026-06-18T15:00:00.000Z',
      fallback: false
    });

    const point = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' }).timeSeries.at(-1)!;

    expect(point).toMatchObject({
      profit: 0,
      returnRate: 0,
      xirr: 0,
      twr: 0,
      netInflow: 7100,
      marketValue: 7200
    });
  });

  it('keeps starting USD cash FX movement neutral when that cash is later invested', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'usd-account', name: '美元账户', type: 'brokerage', baseCurrency: 'USD' });
    database.products.save({
      id: 'usd-funded-product',
      accountId: 'usd-account',
      name: '美元现金买入产品',
      kind: 'off_exchange_fund',
      currency: 'USD',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'usd-cash-before-period',
      date: '2025-12-31',
      type: 'deposit',
      accountId: 'usd-account',
      currency: 'USD',
      amount: 1000
    });
    database.ledgerEvents.save({
      id: 'buy-usd-funded-product',
      date: '2026-01-02',
      type: 'buy',
      accountId: 'usd-account',
      productId: 'usd-funded-product',
      currency: 'USD',
      amount: 1000,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'value-usd-funded-product',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'usd-account',
      productId: 'usd-funded-product',
      currency: 'USD',
      marketValue: 1100
    });
    for (const [date, value] of [
      ['2025-12-31', 7.1],
      ['2026-01-02', 7.3],
      ['2026-06-18', 7.4]
    ] as const) {
      database.baselineDataPoints.save({
        id: `USD_CNY:${date}`,
        kind: 'USD_CNY',
        source: 'fixture',
        date,
        value,
        currency: 'CNY',
        providerTimestamp: `${date}T15:00:00.000Z`,
        fallback: false
      });
    }

    const point = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' }).timeSeries.at(-1)!;

    expect(point).toMatchObject({
      profit: 840,
      returnRate: 0.1151,
      twr: 0.1151,
      netInflow: 0,
      marketValue: 8140
    });
  });

  it('keeps withdrawn idle USD account cash FX movement out of investment return metrics', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.accounts.save({ id: 'usd-account', name: '美元账户', type: 'brokerage', baseCurrency: 'USD' });
    database.products.save({
      id: 'flat-fund',
      accountId: 'fund-account',
      name: '净值稳定基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.products.save({
      id: 'usd-watchlist-product',
      accountId: 'usd-account',
      name: '美元观察产品',
      kind: 'off_exchange_fund',
      currency: 'USD',
      status: 'open'
    });
    for (const event of [
      {
        id: 'open-flat-fund',
        date: '2026-01-01',
        type: 'opening_position' as const,
        accountId: 'fund-account',
        productId: 'flat-fund',
        currency: 'CNY' as const,
        quantity: 100,
        marketValue: 1000,
        costBasis: 1000
      },
      {
        id: 'deposit-idle-usd',
        date: '2026-03-01',
        type: 'deposit' as const,
        accountId: 'usd-account',
        currency: 'USD' as const,
        amount: 1000
      },
      {
        id: 'withdraw-idle-usd',
        date: '2026-05-01',
        type: 'withdrawal' as const,
        accountId: 'usd-account',
        currency: 'USD' as const,
        amount: 1000
      },
      {
        id: 'value-flat-fund',
        date: '2026-06-18',
        type: 'valuation' as const,
        accountId: 'fund-account',
        productId: 'flat-fund',
        currency: 'CNY' as const,
        marketValue: 1000
      }
    ]) {
      database.ledgerEvents.save(event);
    }
    for (const [date, value] of [
      ['2026-03-01', 7.1],
      ['2026-05-01', 7.2]
    ] as const) {
      database.baselineDataPoints.save({
        id: `USD_CNY:${date}`,
        kind: 'USD_CNY',
        source: 'fixture',
        date,
        value,
        currency: 'CNY',
        providerTimestamp: `${date}T15:00:00.000Z`,
        fallback: false
      });
    }

    const point = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' }).timeSeries.at(-1)!;

    expect(point).toMatchObject({
      profit: 0,
      returnRate: 0,
      xirr: 0,
      twr: 0,
      marketValue: 1000
    });
  });

  it('ignores zero or amountless account cash flows when deriving portfolio period net inflow', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'zero-cash-flow-fund',
      accountId: 'fund-account',
      name: '零现金流基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'zero-account-deposit',
      date: '2026-01-01',
      type: 'deposit',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 0
    });
    database.ledgerEvents.save({
      id: 'amountless-account-deposit',
      date: '2026-01-01',
      type: 'deposit',
      accountId: 'fund-account',
      currency: 'CNY'
    });
    database.ledgerEvents.save({
      id: 'amountless-account-withdrawal',
      date: '2026-01-02',
      type: 'withdrawal',
      accountId: 'fund-account',
      currency: 'CNY'
    });
    database.ledgerEvents.save({
      id: 'open-zero-cash-flow-fund',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'zero-cash-flow-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'value-zero-cash-flow-fund',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'zero-cash-flow-fund',
      currency: 'CNY',
      marketValue: 1200
    });

    const snapshot = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' });

    expect(snapshot.timeSeries.at(-1)).toMatchObject({
      profit: 200,
      netInflow: 1000,
      marketValue: 1200
    });
  });

  it('builds chart series for portfolio, product, and baseline comparison', () => {
    database = seededAnalyticsDatabase();

    const snapshot = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' });

    expect(snapshot.chartSeries).toEqual([
      {
        id: 'portfolio-profit',
        label: '组合收益',
        kind: 'portfolio',
        points: [
          { label: '2026-01', value: 0 },
          { label: '2026-02', value: 0 },
          { label: '2026-03', value: -100 },
          { label: '2026-04', value: -100 },
          { label: '2026-05', value: -100 },
          { label: '2026-06', value: 380 }
        ]
      },
      {
        id: 'product-active-fund',
        label: '主动基金',
        kind: 'product',
        points: [
          { label: '2026-01', value: 0 },
          { label: '2026-02', value: 0 },
          { label: '2026-03', value: -100 },
          { label: '2026-04', value: -100 },
          { label: '2026-05', value: -100 },
          { label: '2026-06', value: 200 }
        ]
      },
      {
        id: 'product-closed-fund',
        label: '已赎回短债基金',
        kind: 'product',
        points: [
          { label: '2026-01', value: 0 },
          { label: '2026-02', value: 0 },
          { label: '2026-03', value: 0 },
          { label: '2026-04', value: 0 },
          { label: '2026-05', value: 0 },
          { label: '2026-06', value: 180 }
        ]
      },
      {
        id: 'baseline-CSI300',
        label: '沪深300 基准',
        kind: 'baseline',
        points: [
          { label: '2026-01', value: 0 },
          { label: '2026-06', value: 0.0412 }
        ]
      },
      {
        id: 'baseline-SP500',
        label: '标普500 基准',
        kind: 'baseline',
        points: [
          { label: '2026-01', value: 0 },
          { label: '2026-06', value: 0.0955 }
        ]
      },
      {
        id: 'baseline-CN_SAVINGS_BOND_5Y',
        label: '储蓄国债基准',
        kind: 'baseline',
        points: [
          { label: '2026-01', value: 0 },
          { label: '2026-06', value: 0.0078 }
        ]
      }
    ]);
  });

  it('keeps same-month baseline chart point labels unique for monthly analysis', () => {
    database = seededAnalyticsDatabase();

    const snapshot = createAnalyticsSnapshot(database, { period: 'month', asOfDate: '2026-06-18' });
    const baselineSeries = snapshot.chartSeries.filter((series) => series.kind === 'baseline');

    expect(baselineSeries).not.toEqual([]);
    for (const series of baselineSeries) {
      const labels = series.points.map((point) => point.label);
      expect(labels).toEqual([...new Set(labels)]);
      expect(labels).toEqual(['2026-06-01', '2026-06-18']);
    }

    const firstDaySnapshot = createAnalyticsSnapshot(database, { period: 'month', asOfDate: '2026-06-01' });
    for (const series of firstDaySnapshot.chartSeries.filter((candidate) => candidate.kind === 'baseline')) {
      expect(series.points).toEqual([{ label: '2026-06-01', value: 0 }]);
    }
  });

  it('builds baseline cards from cached data points with calculation details', () => {
    database = seededAnalyticsDatabase();

    const snapshot = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' });

    expect(snapshot.baselines).toMatchObject([
      {
        kind: 'CSI300',
        label: '沪深300 基准',
        returnRate: 0.0412,
        source: 'fixture',
        startDate: '2026-01-01',
        endDate: '2026-06-18',
        startFallback: false,
        endFallback: false,
        startValue: 3820.16,
        endValue: 3977.55
      },
      {
        kind: 'SP500',
        label: '标普500 基准',
        returnRate: 0.0955,
        source: 'fixture',
        startDate: '2026-01-01',
        endDate: '2026-06-18',
        startFallback: false,
        endFallback: false,
        startValue: 4800,
        endValue: 5200,
        startFxDate: '2026-01-01',
        endFxDate: '2026-06-18',
        startFxFallback: false,
        endFxFallback: false,
        startFxRate: 7.1,
        endFxRate: 7.18
      },
      {
        kind: 'CN_SAVINGS_BOND_5Y',
        label: '储蓄国债基准',
        source: 'fixture',
        annualRate: 0.017,
        days: 168,
        rateDate: '2026-06-10',
        rateFallback: true,
        returnRate: 0.0078
      }
    ]);
  });

  it('uses nearest prior cached points for baseline period boundaries', () => {
    database = createAppDatabase(':memory:');
    database.baselineDataPoints.save({
      id: 'CSI300_CLOSE:2025-12-31',
      kind: 'CSI300_CLOSE',
      source: 'fixture',
      date: '2025-12-31',
      value: 3800,
      currency: 'CNY',
      providerTimestamp: '2025-12-31T15:00:00.000Z',
      fallback: false
    });
    database.baselineDataPoints.save({
      id: 'CSI300_CLOSE:2026-06-17',
      kind: 'CSI300_CLOSE',
      source: 'fixture',
      date: '2026-06-17',
      value: 3990,
      currency: 'CNY',
      providerTimestamp: '2026-06-17T15:00:00.000Z',
      fallback: false
    });
    database.baselineDataPoints.save({
      id: 'SP500_CLOSE:2025-12-31',
      kind: 'SP500_CLOSE',
      source: 'fixture',
      date: '2025-12-31',
      value: 4800,
      currency: 'USD',
      providerTimestamp: '2025-12-31T15:00:00.000Z',
      fallback: false
    });
    database.baselineDataPoints.save({
      id: 'SP500_CLOSE:2026-06-17',
      kind: 'SP500_CLOSE',
      source: 'fixture',
      date: '2026-06-17',
      value: 5280,
      currency: 'USD',
      providerTimestamp: '2026-06-17T15:00:00.000Z',
      fallback: false
    });
    database.baselineDataPoints.save({
      id: 'USD_CNY:2025-12-31',
      kind: 'USD_CNY',
      source: 'fixture',
      date: '2025-12-31',
      value: 7.1,
      currency: 'CNY',
      providerTimestamp: '2025-12-31T15:00:00.000Z',
      fallback: false
    });
    database.baselineDataPoints.save({
      id: 'USD_CNY:2026-06-17',
      kind: 'USD_CNY',
      source: 'fixture',
      date: '2026-06-17',
      value: 7.2,
      currency: 'CNY',
      providerTimestamp: '2026-06-17T15:00:00.000Z',
      fallback: false
    });

    const snapshot = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' });

    expect(snapshot.baselines).toMatchObject([
      {
        kind: 'CSI300',
        startDate: '2025-12-31',
        endDate: '2026-06-17',
        startFallback: true,
        endFallback: true,
        startValue: 3800,
        endValue: 3990,
        returnRate: 0.05
      },
      {
        kind: 'SP500',
        startDate: '2025-12-31',
        endDate: '2026-06-17',
        startFallback: true,
        endFallback: true,
        startValue: 4800,
        endValue: 5280,
        startFxDate: '2025-12-31',
        endFxDate: '2026-06-17',
        startFxFallback: true,
        endFxFallback: true,
        startFxRate: 7.1,
        endFxRate: 7.2,
        returnRate: 0.1155
      }
    ]);
  });

  it('uses the latest savings bond point before the period end date', () => {
    database = seededAnalyticsDatabase();
    database.baselineDataPoints.save({
      id: 'CN_SAVINGS_BOND_5Y:2026-01-01',
      kind: 'CN_SAVINGS_BOND_5Y',
      source: 'fixture',
      date: '2026-01-01',
      value: 0.01,
      currency: 'CNY',
      providerTimestamp: '2026-01-01T09:00:00.000Z',
      fallback: false
    });

    const bond = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' }).baselines.find(
      (baseline) => baseline.kind === 'CN_SAVINGS_BOND_5Y'
    );

    expect(bond).toMatchObject({ annualRate: 0.017 });
  });

  it('omits baseline cards when cached endpoints are missing', () => {
    database = createAppDatabase(':memory:');

    expect(createAnalyticsSnapshot(database, { period: 'ytd', asOfDate: '2026-06-18' }).baselines).toEqual([]);
  });
});

function seededAnalyticsDatabase(): AppDatabase {
  const db = createAppDatabase(':memory:');
  db.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
  db.products.save({
    id: 'active-fund',
    accountId: 'fund-account',
    name: '主动基金',
    kind: 'off_exchange_fund',
    currency: 'CNY',
    status: 'open'
  });
  db.products.save({
    id: 'closed-fund',
    accountId: 'fund-account',
    name: '已赎回短债基金',
    kind: 'off_exchange_fund',
    currency: 'CNY',
    status: 'closed'
  });
  db.products.save({
    id: 'empty-opening',
    accountId: 'fund-account',
    name: '空起点产品',
    kind: 'off_exchange_fund',
    currency: 'CNY',
    status: 'open'
  });
  db.ledgerEvents.save({
    id: 'open-active',
    date: '2026-01-01',
    type: 'opening_position',
    accountId: 'fund-account',
    productId: 'active-fund',
    currency: 'CNY',
    quantity: 100,
    marketValue: 1000,
    costBasis: 1000,
    dataQuality: 'opening_cost_known'
  });
  db.ledgerEvents.save({
    id: 'value-active',
    date: '2026-06-18',
    type: 'valuation',
    accountId: 'fund-account',
    productId: 'active-fund',
    currency: 'CNY',
    marketValue: 1200
  });
  db.ledgerEvents.save({
    id: 'drawdown-active',
    date: '2026-03-18',
    type: 'valuation',
    accountId: 'fund-account',
    productId: 'active-fund',
    currency: 'CNY',
    marketValue: 900
  });
  db.ledgerEvents.save({
    id: 'buy-without-amount',
    date: '2026-02-01',
    type: 'buy',
    accountId: 'fund-account',
    productId: 'active-fund',
    currency: 'CNY',
    quantity: 1
  });
  db.ledgerEvents.save({
    id: 'empty-opening-event',
    date: '2026-03-01',
    type: 'opening_position',
    accountId: 'fund-account',
    productId: 'empty-opening',
    currency: 'CNY',
    quantity: 0
  });
  db.ledgerEvents.save({
    id: 'empty-redeem-event',
    date: '2026-03-02',
    type: 'redeem',
    accountId: 'fund-account',
    productId: 'empty-opening',
    currency: 'CNY',
    quantity: 0
  });
  db.ledgerEvents.save({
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
  });
  db.ledgerEvents.save({
    id: 'redeem-closed',
    date: '2026-06-01',
    type: 'redeem',
    accountId: 'fund-account',
    productId: 'closed-fund',
    currency: 'CNY',
    amount: 80180,
    quantity: 100
  });
  db.baselineDataPoints.save({
    id: 'CSI300_CLOSE:2026-01-01',
    kind: 'CSI300_CLOSE',
    source: 'fixture',
    date: '2026-01-01',
    value: 3820.16,
    currency: 'CNY',
    providerTimestamp: '2026-01-01T15:00:00.000Z',
    fallback: false
  });
  db.baselineDataPoints.save({
    id: 'CSI300_CLOSE:2026-06-18',
    kind: 'CSI300_CLOSE',
    source: 'fixture',
    date: '2026-06-18',
    value: 3977.55,
    currency: 'CNY',
    providerTimestamp: '2026-06-18T15:00:00.000Z',
    fallback: false
  });
  db.baselineDataPoints.save({
    id: 'SP500_CLOSE:2026-01-01',
    kind: 'SP500_CLOSE',
    source: 'fixture',
    date: '2026-01-01',
    value: 4800,
    currency: 'USD',
    providerTimestamp: '2026-01-01T15:00:00.000Z',
    fallback: false
  });
  db.baselineDataPoints.save({
    id: 'SP500_CLOSE:2026-06-18',
    kind: 'SP500_CLOSE',
    source: 'fixture',
    date: '2026-06-18',
    value: 5200,
    currency: 'USD',
    providerTimestamp: '2026-06-18T15:00:00.000Z',
    fallback: false
  });
  db.baselineDataPoints.save({
    id: 'USD_CNY:2026-01-01',
    kind: 'USD_CNY',
    source: 'fixture',
    date: '2026-01-01',
    value: 7.1,
    currency: 'CNY',
    providerTimestamp: '2026-01-01T15:00:00.000Z',
    fallback: false
  });
  db.baselineDataPoints.save({
    id: 'USD_CNY:2026-06-18',
    kind: 'USD_CNY',
    source: 'fixture',
    date: '2026-06-18',
    value: 7.18,
    currency: 'CNY',
    providerTimestamp: '2026-06-18T15:00:00.000Z',
    fallback: false
  });
  db.baselineDataPoints.save({
    id: 'CN_SAVINGS_BOND_5Y:2026-06-10',
    kind: 'CN_SAVINGS_BOND_5Y',
    source: 'fixture',
    date: '2026-06-10',
    value: 0.017,
    currency: 'CNY',
    providerTimestamp: '2026-06-10T09:00:00.000Z',
    fallback: false
  });
  return db;
}
