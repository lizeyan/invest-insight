import { afterEach, describe, expect, it } from 'vitest';
import { createAppDatabase, type AppDatabase } from '../../src/server/database';
import {
  generateDueRecurringInvestments,
  listCurrentDataQualityIssues,
  listExportDataQualityIssues,
  refreshBaselineData,
  refreshProductValuations,
  RefreshDataPointJobError,
  scanDataQualityIssues,
  type BaselineProvider,
  type ProductValuationProvider
} from '../../src/server/jobs';

let database: AppDatabase | undefined;

afterEach(() => {
  database?.close();
  database = undefined;
});

function seedRecurringFundReferences(target: AppDatabase): void {
  target.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
  target.products.save({
    id: 'fund-001',
    accountId: 'fund-account',
    name: '指数基金',
    kind: 'off_exchange_fund',
    currency: 'CNY',
    status: 'open'
  });
}

describe('background jobs', () => {
  it('refreshes only missing baseline data points and records a job run', async () => {
    database = createAppDatabase(':memory:');
    database.baselineDataPoints.save({
      id: 'CSI300_CLOSE:2026-06-17',
      kind: 'CSI300_CLOSE',
      source: 'fixture',
      date: '2026-06-17',
      value: 3900,
      currency: 'CNY',
      providerTimestamp: '2026-06-17T15:00:00.000Z',
      fallback: false
    });
    const provider: BaselineProvider = {
      async fetch(kind, date) {
        return {
          id: `${kind}:${date}`,
          kind,
          source: 'fixture',
          date,
          value: date === '2026-06-17' ? 3900 : 3977.55,
          currency: 'CNY',
          providerTimestamp: `${date}T15:00:00.000Z`,
          fallback: false
        };
      }
    };

    const result = await refreshBaselineData(database, provider, {
      kinds: ['CSI300_CLOSE'],
      dates: ['2026-06-17', '2026-06-18'],
      now: '2026-06-18T10:00:00.000Z'
    });

    expect(result).toEqual({ inserted: 1, skipped: 1 });
    expect(database.baselineDataPoints.list('CSI300_CLOSE').map((point) => point.date)).toEqual([
      '2026-06-17',
      '2026-06-18'
    ]);
    expect(database.jobRuns.list()).toMatchObject([
      { type: 'baseline_data_refresh', status: 'success', generatedRecords: 1, skippedRecords: 1 }
    ]);
  });

  it('refreshes current product valuation points for every open holding and writes provider valuations to the ledger', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'broker', name: '华泰证券', type: 'brokerage', baseCurrency: 'CNY' });
    database.accounts.save({ id: 'bank', name: '招商银行', type: 'bank_wealth', baseCurrency: 'CNY' });
    database.products.save({
      id: 'stock-001',
      accountId: 'broker',
      name: '招商银行',
      kind: 'stock',
      currency: 'CNY',
      status: 'open',
      code: '600036',
      market: 'SSE',
      valuationSource: 'auto',
      providerSymbol: 'SSE:600036'
    });
    database.products.save({
      id: 'wealth-001',
      accountId: 'bank',
      name: '银行理财',
      kind: 'bank_wealth',
      currency: 'CNY',
      status: 'open',
      code: '103554',
      market: 'BANK_MANUAL',
      valuationSource: 'manual'
    });
    database.ledgerEvents.save({
      id: 'open-stock',
      date: '2026-07-10',
      type: 'opening_position',
      accountId: 'broker',
      productId: 'stock-001',
      currency: 'CNY',
      quantity: 100,
      marketValue: 3000,
      costBasis: 2800
    });
    database.ledgerEvents.save({
      id: 'open-wealth',
      date: '2026-07-10',
      type: 'opening_position',
      accountId: 'bank',
      productId: 'wealth-001',
      currency: 'CNY',
      quantity: 1000,
      marketValue: 1200,
      costBasis: 1000
    });
    const provider: ProductValuationProvider = {
      async fetch(product, date) {
        return {
          productId: product.id,
          date,
          unitValue: 32.5,
          currency: product.currency,
          source: 'fixture-product-provider',
          providerTimestamp: `${date}T15:00:00.000Z`,
          fallback: false
        };
      }
    };

    const result = await refreshProductValuations(database, provider, {
      dates: ['2026-07-12'],
      now: '2026-07-12T16:00:00.000Z'
    });

    expect(result).toEqual({ inserted: 2, skipped: 0 });
    expect(database.productValuationPoints.list('stock-001')).toMatchObject([
      {
        id: 'stock-001:2026-07-12',
        productId: 'stock-001',
        date: '2026-07-12',
        unitValue: 32.5,
        marketValue: 3250,
        source: 'fixture-product-provider',
        fallback: false
      }
    ]);
    expect(database.productValuationPoints.list('wealth-001')).toMatchObject([
      {
        id: 'wealth-001:2026-07-12',
        productId: 'wealth-001',
        date: '2026-07-12',
        unitValue: 1.2,
        marketValue: 1200,
        source: 'manual carry-forward',
        fallback: true
      }
    ]);
    expect(database.ledgerEvents.listByProduct('stock-001')).toMatchObject([
      { id: 'open-stock', type: 'opening_position' },
      {
        id: 'provider-valuation:stock-001:2026-07-12',
        type: 'valuation',
        marketValue: 3250,
        dataQuality: 'provider_imported',
        reason: 'fixture-product-provider 自动刷新'
      }
    ]);
    expect(database.ledgerEvents.listByProduct('wealth-001').map((event) => event.id)).toEqual(['open-wealth']);
    expect(database.jobRuns.list()).toMatchObject([
      { type: 'product_valuation_refresh', status: 'success', generatedRecords: 2, skippedRecords: 0 }
    ]);
  });

  it('skips existing or unanchored product valuation points and avoids same-day provider ledger conflicts', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'broker', name: '华泰证券', type: 'brokerage', baseCurrency: 'CNY' });
    database.products.save({
      id: 'stock-001',
      accountId: 'broker',
      name: '招商银行',
      kind: 'stock',
      currency: 'CNY',
      status: 'open',
      code: '600036',
      market: 'SSE',
      valuationSource: 'auto',
      providerSymbol: 'SSE:600036'
    });
    database.products.save({
      id: 'unanchored',
      accountId: 'broker',
      name: '未建仓产品',
      kind: 'stock',
      currency: 'CNY',
      status: 'open',
      code: '600519',
      market: 'SSE',
      valuationSource: 'auto',
      providerSymbol: 'SSE:600519'
    });
    database.ledgerEvents.save({
      id: 'open-stock',
      date: '2026-07-12',
      type: 'opening_position',
      accountId: 'broker',
      productId: 'stock-001',
      currency: 'CNY',
      quantity: 100,
      marketValue: 3000,
      costBasis: 2800
    });
    database.productValuationPoints.save({
      id: 'stock-001:2026-07-11',
      productId: 'stock-001',
      date: '2026-07-11',
      unitValue: 30,
      marketValue: 3000,
      currency: 'CNY',
      source: 'fixture',
      providerTimestamp: '2026-07-11T15:00:00.000Z',
      fallback: false
    });
    const provider: ProductValuationProvider = {
      async fetch(product, date) {
        return {
          productId: product.id,
          date,
          unitValue: 31,
          currency: product.currency,
          source: 'fixture-product-provider',
          providerTimestamp: `${date}T15:00:00.000Z`,
          fallback: false
        };
      }
    };

    const result = await refreshProductValuations(database, provider, {
      dates: ['2026-07-11', '2026-07-12'],
      now: '2026-07-12T16:00:00.000Z'
    });

    expect(result).toEqual({ inserted: 1, skipped: 3 });
    expect(database.productValuationPoints.list()).toHaveLength(2);
    expect(database.ledgerEvents.listByProduct('stock-001').map((event) => event.id)).toEqual(['open-stock']);
  });

  it('uses base market value when provider products have no quantity and preserves provider fallback flags', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'broker', name: '华泰证券', type: 'brokerage', baseCurrency: 'CNY' });
    database.products.save({
      id: 'amount-only-stock',
      accountId: 'broker',
      name: '金额产品',
      kind: 'stock',
      currency: 'CNY',
      status: 'open',
      code: '600036',
      market: 'SSE',
      valuationSource: 'auto',
      providerSymbol: 'SSE:600036'
    });
    database.ledgerEvents.save({
      id: 'open-amount-only',
      date: '2026-07-10',
      type: 'opening_position',
      accountId: 'broker',
      productId: 'amount-only-stock',
      currency: 'CNY',
      marketValue: 888,
      costBasis: 800
    });
    const provider: ProductValuationProvider = {
      async fetch(product, date) {
        return {
          productId: product.id,
          date,
          unitValue: 9.99,
          currency: product.currency,
          source: 'fallback-provider',
          providerTimestamp: `${date}T15:00:00.000Z`,
          fallback: true
        };
      }
    };

    expect(await refreshProductValuations(database, provider, { dates: ['2026-07-12'], now: '2026-07-12T16:00:00.000Z' })).toEqual({ inserted: 1, skipped: 0 });
    expect(database.productValuationPoints.list('amount-only-stock')).toMatchObject([
      { unitValue: 9.99, marketValue: 888, fallback: true }
    ]);
    expect(database.ledgerEvents.listByProduct('amount-only-stock').map((event) => event.id)).toEqual(['open-amount-only']);
  });

  it('carries forward manual products without quantity and ignores same-day events from other products', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'broker', name: '华泰证券', type: 'brokerage', baseCurrency: 'CNY' });
    database.accounts.save({ id: 'bank', name: '招商银行', type: 'bank_wealth', baseCurrency: 'CNY' });
    database.products.save({
      id: 'auto-stock',
      accountId: 'broker',
      name: '自动股票',
      kind: 'stock',
      currency: 'CNY',
      status: 'open',
      code: '600036',
      market: 'SSE',
      valuationSource: 'auto',
      providerSymbol: 'SSE:600036'
    });
    database.products.save({
      id: 'manual-wealth',
      accountId: 'bank',
      name: '手动理财',
      kind: 'bank_wealth',
      currency: 'CNY',
      status: 'open',
      market: 'BANK_MANUAL',
      valuationSource: 'manual'
    });
    database.products.save({
      id: 'manual-reconciled',
      accountId: 'bank',
      name: '校准理财',
      kind: 'bank_wealth',
      currency: 'CNY',
      status: 'open',
      market: 'BANK_MANUAL',
      valuationSource: 'manual'
    });
    database.ledgerEvents.save({
      id: 'open-auto-stock',
      date: '2026-07-10',
      type: 'opening_position',
      accountId: 'broker',
      productId: 'auto-stock',
      currency: 'CNY',
      quantity: 10,
      marketValue: 100,
      costBasis: 90
    });
    database.ledgerEvents.save({
      id: 'open-manual-wealth',
      date: '2026-07-10',
      type: 'opening_position',
      accountId: 'bank',
      productId: 'manual-wealth',
      currency: 'CNY',
      marketValue: 5000,
      costBasis: 5000
    });
    database.ledgerEvents.save({
      id: 'prior-auto-stock-buy',
      date: '2026-07-11',
      type: 'buy',
      accountId: 'broker',
      productId: 'auto-stock',
      currency: 'CNY',
      amount: 100,
      quantity: 1
    });
    database.ledgerEvents.save({
      id: 'same-day-other-product-valuation',
      date: '2026-07-12',
      type: 'valuation',
      accountId: 'bank',
      productId: 'manual-wealth',
      currency: 'CNY',
      marketValue: 5000
    });
    database.ledgerEvents.save({
      id: 'reconcile-manual',
      date: '2026-07-10',
      type: 'position_reconciliation',
      accountId: 'bank',
      productId: 'manual-reconciled',
      currency: 'CNY',
      quantity: 50,
      marketValue: 1250,
      reason: '对账'
    });
    const provider: ProductValuationProvider = {
      async fetch(product, date) {
        return {
          productId: product.id,
          date,
          unitValue: 12,
          currency: product.currency,
          source: 'fixture-product-provider',
          providerTimestamp: `${date}T15:00:00.000Z`,
          fallback: false
        };
      }
    };

    expect(await refreshProductValuations(database, provider, { dates: ['2026-07-12'], now: '2026-07-12T16:00:00.000Z' })).toEqual({ inserted: 3, skipped: 0 });
    expect(database.productValuationPoints.list('manual-wealth')).toMatchObject([
      { unitValue: 5000, marketValue: 5000, fallback: true }
    ]);
    expect(database.ledgerEvents.listByProduct('auto-stock').map((event) => event.id)).toEqual([
      'open-auto-stock',
      'prior-auto-stock-buy',
      'provider-valuation:auto-stock:2026-07-12'
    ]);
    expect(database.productValuationPoints.list('manual-reconciled')).toMatchObject([
      { unitValue: 25, marketValue: 1250, fallback: true }
    ]);
  });

  it('records a failed job run when a direct baseline refresh fails after partial progress', async () => {
    database = createAppDatabase(':memory:');
    database.baselineDataPoints.save({
      id: 'CSI300_CLOSE:2026-06-17',
      kind: 'CSI300_CLOSE',
      source: 'fixture',
      date: '2026-06-17',
      value: 3900,
      currency: 'CNY',
      providerTimestamp: '2026-06-17T15:00:00.000Z',
      fallback: false
    });
    const provider: BaselineProvider = {
      async fetch(kind, date) {
        if (date === '2026-06-19') {
          throw new Error('provider unavailable');
        }
        return {
          id: `${kind}:${date}`,
          kind,
          source: 'fixture',
          date,
          value: 3977.55,
          currency: 'CNY',
          providerTimestamp: `${date}T15:00:00.000Z`,
          fallback: false
        };
      }
    };

    await expect(
      refreshBaselineData(database, provider, {
        kinds: ['CSI300_CLOSE'],
        dates: ['2026-06-17', '2026-06-18', '2026-06-19'],
        now: '2026-06-18T10:00:00.000Z'
      })
    ).rejects.toMatchObject(new RefreshDataPointJobError('provider unavailable', 1, 1));

    expect(database.baselineDataPoints.exists('CSI300_CLOSE:2026-06-18')).toBe(true);
    expect(database.baselineDataPoints.exists('CSI300_CLOSE:2026-06-19')).toBe(false);
    expect(database.jobRuns.list()).toMatchObject([
      {
        id: 'baseline_data_refresh:2026-06-18T10:00:00.000Z',
        type: 'baseline_data_refresh',
        status: 'failed',
        generatedRecords: 1,
        skippedRecords: 1,
        error: 'provider unavailable'
      }
    ]);
  });

  it('creates actionable data-quality issues for missing opening costs without duplicates', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'fund-001',
      accountId: 'fund-account',
      name: '未知成本基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-no-cost',
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      dataQuality: 'market_value_only'
    });

    const first = scanDataQualityIssues(database, '2026-06-18T10:00:00.000Z');
    const second = scanDataQualityIssues(database, '2026-06-18T10:01:00.000Z');

    expect(first.created).toBe(1);
    expect(second.created).toBe(0);
    expect(database.dataQualityIssues.listOpen()).toMatchObject([
      {
        id: 'missing_cost_basis:fund-001',
        type: 'missing_cost_basis',
        message: '缺失成本',
        suggestedAction: '补充期初成本'
      }
    ]);
  });

  it('carries immediate missing-cost issues into export-quality checks before scan persistence', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'market-value-only-fund',
      accountId: 'fund-account',
      name: '只知道当前市值基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-market-value-only',
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'market-value-only-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      dataQuality: 'market_value_only'
    });

    expect(listExportDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toMatchObject([
      {
        id: 'missing_cost_basis:market-value-only-fund',
        type: 'missing_cost_basis',
        productId: 'market-value-only-fund',
        message: '缺失成本'
      }
    ]);
  });

  it('stops reporting missing opening cost after a later reconciliation supplies a trusted cost basis', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'market-value-only-fund',
      accountId: 'fund-account',
      name: '只知道当前市值基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-market-value-only',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'market-value-only-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      dataQuality: 'market_value_only'
    });
    database.ledgerEvents.save({
      id: 'reconcile-with-cost',
      date: '2026-06-01',
      type: 'position_reconciliation',
      accountId: 'fund-account',
      productId: 'market-value-only-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1200,
      costBasis: 900,
      reason: '补充平台确认的真实成本',
      dataQuality: 'reconciled_snapshot'
    });

    expect(listCurrentDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual([]);
    expect(listExportDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual([]);
    expect(scanDataQualityIssues(database, '2026-06-18T10:01:00.000Z')).toEqual({ created: 0 });
  });

  it('keeps missing-cost risk active until the reconciliation cost effective date arrives', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'future-cost-fund',
      accountId: 'fund-account',
      name: '未来补成本基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-future-cost',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'future-cost-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      dataQuality: 'market_value_only'
    });
    database.ledgerEvents.save({
      id: 'future-reconcile-with-cost',
      date: '2026-07-01',
      type: 'position_reconciliation',
      accountId: 'fund-account',
      productId: 'future-cost-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1200,
      costBasis: 900,
      reason: '未来补充平台确认的真实成本',
      dataQuality: 'reconciled_snapshot'
    });

    expect(listCurrentDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toMatchObject([
      { id: 'missing_cost_basis:future-cost-fund', type: 'missing_cost_basis', productId: 'future-cost-fund' }
    ]);
    expect(scanDataQualityIssues(database, '2026-06-18T10:01:00.000Z')).toEqual({ created: 1 });
    expect(listCurrentDataQualityIssues(database, '2026-07-02T10:00:00.000Z')).toEqual([]);
    expect(listExportDataQualityIssues(database, '2026-07-02T10:00:00.000Z')).toEqual([]);
  });

  it('stops reporting missing calibration cost after a later reconciliation supplies trusted cost', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'calibration-cost-fund',
      accountId: 'fund-account',
      name: '校准补成本基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-calibration-cost',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'calibration-cost-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'reconcile-without-cost',
      date: '2026-06-01',
      type: 'position_reconciliation',
      accountId: 'fund-account',
      productId: 'calibration-cost-fund',
      currency: 'CNY',
      quantity: 120,
      marketValue: 1200,
      reason: '只知道平台当前市值',
      dataQuality: 'reconciled_snapshot'
    });
    database.ledgerEvents.save({
      id: 'reconcile-with-later-cost',
      date: '2026-06-10',
      type: 'position_reconciliation',
      accountId: 'fund-account',
      productId: 'calibration-cost-fund',
      currency: 'CNY',
      quantity: 120,
      marketValue: 1210,
      costBasis: 980,
      reason: '补充平台确认成本',
      dataQuality: 'reconciled_snapshot'
    });
    database.ledgerEvents.save({
      id: 'reconcile-with-earlier-trusted-cost',
      date: '2026-06-08',
      type: 'position_reconciliation',
      accountId: 'fund-account',
      productId: 'calibration-cost-fund',
      currency: 'CNY',
      quantity: 120,
      marketValue: 1205,
      costBasis: 990,
      reason: '较早的成本校准记录',
      dataQuality: 'reconciled_snapshot'
    });
    database.ledgerEvents.save({
      id: 'reconcile-with-same-day-cost',
      date: '2026-06-10',
      type: 'position_reconciliation',
      accountId: 'fund-account',
      productId: 'calibration-cost-fund',
      currency: 'CNY',
      quantity: 120,
      marketValue: 1210,
      costBasis: 980,
      reason: '同日重复成本校准记录',
      dataQuality: 'reconciled_snapshot'
    });

    expect(listCurrentDataQualityIssues(database, '2026-06-05T10:00:00.000Z')).toMatchObject([
      { id: 'missing_cost_basis:calibration-cost-fund', message: '缺失校准成本' }
    ]);
    expect(listCurrentDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual([]);
    expect(listExportDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual([]);
  });

  it('ignores orphaned reconciliation cost records when deriving missing-cost recovery', () => {
    database = createAppDatabase(':memory:');
    database.ledgerEvents.save({
      id: 'orphan-reconcile-with-cost',
      date: '2026-06-10',
      type: 'position_reconciliation',
      accountId: 'legacy-account',
      currency: 'CNY',
      marketValue: 100,
      costBasis: 90,
      reason: 'legacy import without product'
    });
    database.ledgerEvents.save({
      id: 'orphan-reconcile-without-cost',
      date: '2026-06-01',
      type: 'position_reconciliation',
      accountId: 'legacy-account',
      currency: 'CNY',
      marketValue: 80,
      reason: 'legacy import without product'
    });

    expect(listCurrentDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual([]);
  });

  it('reports ledger product events whose product master record is missing', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'legacy-account', name: '旧账户', type: 'fund_platform', baseCurrency: 'CNY' });
    database.ledgerEvents.save({
      id: 'orphan-open-product',
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'legacy-account',
      productId: 'orphan-product',
      currency: 'CNY',
      quantity: 1,
      marketValue: 1000,
      costBasis: 900
    });

    expect(listCurrentDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toMatchObject([
      {
        id: 'orphan_product_event:orphan-product',
        type: 'orphan_product_event',
        severity: 'error',
        productId: 'orphan-product',
        message: '缺少产品资料',
        suggestedAction: '补充产品资料或清理孤儿流水'
      }
    ]);
    expect(listExportDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toMatchObject([
      { id: 'orphan_product_event:orphan-product', status: 'open' }
    ]);
    expect(scanDataQualityIssues(database, '2026-06-18T10:01:00.000Z')).toEqual({ created: 1 });
    expect(scanDataQualityIssues(database, '2026-06-18T10:02:00.000Z')).toEqual({ created: 0 });
  });

  it('does not stack stale valuation on products whose master record is missing', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'legacy-account', name: '旧账户', type: 'fund_platform', baseCurrency: 'CNY' });
    database.ledgerEvents.save({
      id: 'orphan-old-valuation',
      date: '2026-04-01',
      type: 'valuation',
      accountId: 'legacy-account',
      productId: 'orphan-product',
      currency: 'CNY',
      marketValue: 1000
    });

    expect(listCurrentDataQualityIssues(database, '2026-06-18T10:00:00.000Z').map((issue) => issue.id)).toEqual([
      'orphan_product_event:orphan-product'
    ]);
    expect(scanDataQualityIssues(database, '2026-06-18T10:01:00.000Z')).toEqual({ created: 1 });
    expect(database.dataQualityIssues.listOpen().map((issue) => issue.id)).toEqual(['orphan_product_event:orphan-product']);
  });

  it('does not report stale valuation for products marked closed in metadata', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'metadata-closed-valued',
      accountId: 'fund-account',
      name: '元数据已关闭但遗留有市值',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'closed'
    });
    database.ledgerEvents.save({
      id: 'old-valuation-metadata-closed',
      date: '2026-04-01',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'metadata-closed-valued',
      currency: 'CNY',
      marketValue: 1000
    });

    expect(listCurrentDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual([]);
    expect(scanDataQualityIssues(database, '2026-06-18T10:01:00.000Z')).toEqual({ created: 0 });
    expect(database.dataQualityIssues.listOpen()).toEqual([]);
  });

  it('carries immediate stale manual valuation issues into export-quality checks before scan persistence', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'stale-valued-fund',
      accountId: 'fund-account',
      name: '估值过期基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'stale-valuation',
      date: '2026-05-01',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'stale-valued-fund',
      currency: 'CNY',
      marketValue: 1100
    });

    expect(listExportDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toMatchObject([
      {
        id: 'stale_manual_valuation:stale-valued-fund',
        type: 'stale_manual_valuation',
        productId: 'stale-valued-fund',
        message: '手动估值过期'
      }
    ]);
  });

  it('does not report stale bank wealth valuation inside a quarterly valuation window', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'wealth-account', name: '招商银行', type: 'bank_wealth', baseCurrency: 'CNY' });
    database.products.save({
      id: 'quiet-wealth',
      accountId: 'wealth-account',
      name: '长期未估值理财',
      kind: 'bank_wealth',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-quiet-wealth',
      date: '2026-04-01',
      type: 'opening_position',
      accountId: 'wealth-account',
      productId: 'quiet-wealth',
      currency: 'CNY',
      marketValue: 1000,
      costBasis: 1000,
      dataQuality: 'opening_cost_known'
    });

    expect(listCurrentDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual([]);
    expect(scanDataQualityIssues(database, '2026-06-18T10:01:00.000Z')).toEqual({ created: 0 });
  });

  it('reports stale valuation for bank wealth after a quarterly valuation window', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'wealth-account', name: '招商银行', type: 'bank_wealth', baseCurrency: 'CNY' });
    database.products.save({
      id: 'quarterly-wealth',
      accountId: 'wealth-account',
      name: '季度估值理财',
      kind: 'bank_wealth',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-quarterly-wealth',
      date: '2026-02-01',
      type: 'opening_position',
      accountId: 'wealth-account',
      productId: 'quarterly-wealth',
      currency: 'CNY',
      marketValue: 1000,
      costBasis: 1000,
      dataQuality: 'opening_cost_known'
    });

    expect(listCurrentDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toMatchObject([
      {
        id: 'stale_manual_valuation:quarterly-wealth',
        type: 'stale_manual_valuation',
        productId: 'quarterly-wealth',
        message: '手动估值过期',
        suggestedAction: '刷新行情或手动登记当前市值'
      }
    ]);
    expect(scanDataQualityIssues(database, '2026-06-18T10:01:00.000Z')).toEqual({ created: 1 });
  });

  it('does not report stale valuation for cash products', () => {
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
      date: '2026-04-01',
      type: 'opening_position',
      accountId: 'cash-account',
      productId: 'cash-cny',
      currency: 'CNY',
      marketValue: 5000,
      costBasis: 5000,
      dataQuality: 'opening_cost_known'
    });

    expect(listCurrentDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual([]);
    expect(scanDataQualityIssues(database, '2026-06-18T10:01:00.000Z')).toEqual({ created: 0 });
  });

  it('does not report missing cost for cash products whose opening cost is omitted', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'cash-account', name: '现金账户', type: 'cash', baseCurrency: 'CNY' });
    database.products.save({
      id: 'cash-no-cost',
      accountId: 'cash-account',
      name: '账户现金',
      kind: 'cash',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-cash-no-cost',
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'cash-account',
      productId: 'cash-no-cost',
      currency: 'CNY',
      marketValue: 5000,
      dataQuality: 'market_value_only'
    });

    expect(listCurrentDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual([]);
    expect(scanDataQualityIssues(database, '2026-06-18T10:01:00.000Z')).toEqual({ created: 0 });
  });

  it('does not report stale valuation when the latest valuation is fresh or the product is closed', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'fresh-after-old-fund',
      accountId: 'fund-account',
      name: '已补新估值基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-fresh-after-old',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'fresh-after-old-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'old-valuation-before-fresh',
      date: '2026-05-01',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'fresh-after-old-fund',
      currency: 'CNY',
      marketValue: 1050
    });
    database.ledgerEvents.save({
      id: 'fresh-valuation',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'fresh-after-old-fund',
      currency: 'CNY',
      marketValue: 1100
    });
    database.products.save({
      id: 'closed-after-old-fund',
      accountId: 'fund-account',
      name: '已赎回旧估值基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'closed'
    });
    database.ledgerEvents.save({
      id: 'open-closed-after-old',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'closed-after-old-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'old-valuation-before-close',
      date: '2026-05-01',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'closed-after-old-fund',
      currency: 'CNY',
      marketValue: 1050
    });
    database.ledgerEvents.save({
      id: 'redeem-closed-after-old',
      date: '2026-06-01',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'closed-after-old-fund',
      currency: 'CNY',
      amount: 1100,
      quantity: 100
    });

    expect(listCurrentDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual([]);
    expect(listExportDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual([]);
    expect(scanDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual({ created: 0 });
  });

  it('hides persisted derived issues after the underlying data is fixed', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'stale-valued-fund',
      accountId: 'fund-account',
      name: '估值已补基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-stale-valued',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'stale-valued-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'stale-valuation',
      date: '2026-05-01',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'stale-valued-fund',
      currency: 'CNY',
      marketValue: 1050
    });
    expect(scanDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual({ created: 1 });

    database.ledgerEvents.save({
      id: 'fresh-valuation-after-scan',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'stale-valued-fund',
      currency: 'CNY',
      marketValue: 1100
    });

    expect(database.dataQualityIssues.listOpen()).toMatchObject([
      { id: 'stale_manual_valuation:stale-valued-fund', status: 'open' }
    ]);
    expect(listCurrentDataQualityIssues(database, '2026-06-18T10:01:00.000Z')).toEqual([]);
    expect(listExportDataQualityIssues(database, '2026-06-18T10:01:00.000Z')).toEqual([]);
  });

  it('shows active derived data-quality issues again after a prior resolved record', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'fund-001',
      accountId: 'fund-account',
      name: '再次缺失成本基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-no-cost',
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      dataQuality: 'market_value_only'
    });
    database.dataQualityIssues.save({
      id: 'missing_cost_basis:fund-001',
      type: 'missing_cost_basis',
      severity: 'warning',
      status: 'resolved',
      productId: 'fund-001',
      message: '缺失成本',
      suggestedAction: '补充期初成本',
      createdAt: '2026-06-17T10:00:00.000Z'
    });

    expect(listCurrentDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toMatchObject([
      { id: 'missing_cost_basis:fund-001', type: 'missing_cost_basis', status: 'open', productId: 'fund-001' }
    ]);
    expect(listExportDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toMatchObject([
      { id: 'missing_cost_basis:fund-001', type: 'missing_cost_basis', status: 'open', productId: 'fund-001' }
    ]);
    expect(scanDataQualityIssues(database, '2026-06-18T10:01:00.000Z')).toEqual({ created: 1 });
    expect(database.dataQualityIssues.listOpen()).toMatchObject([
      { id: 'missing_cost_basis:fund-001', type: 'missing_cost_basis', status: 'open' }
    ]);
  });

  it('hides missing-cost issues after a revision supplies the opening cost', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'revised-cost-fund',
      accountId: 'fund-account',
      name: '已修订成本基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-without-cost',
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'revised-cost-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      dataQuality: 'market_value_only'
    });
    expect(scanDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual({ created: 1 });

    database.revisions.save({
      id: 'revision-opening-cost',
      targetEventId: 'open-without-cost',
      reason: '补充历史成本',
      revisedAt: '2026-06-18T10:01:00.000Z',
      replacement: {
        costBasis: 900,
        dataQuality: 'opening_cost_known'
      }
    });

    expect(database.dataQualityIssues.listOpen()).toMatchObject([
      { id: 'missing_cost_basis:revised-cost-fund', status: 'open' }
    ]);
    expect(listCurrentDataQualityIssues(database, '2026-06-18T10:02:00.000Z')).toEqual([]);
    expect(listExportDataQualityIssues(database, '2026-06-18T10:02:00.000Z')).toEqual([]);
  });

  it('carries immediate estimated quantity issues into export-quality checks before scan persistence', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'estimated-fund',
      accountId: 'fund-account',
      name: '估算份额基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'estimated-buy',
      date: '2026-06-18',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'estimated-fund',
      currency: 'CNY',
      amount: 1000,
      quantity: 952.38,
      dataQuality: 'manual_estimate'
    });

    expect(listExportDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toMatchObject([
      {
        id: 'estimated_quantity:estimated-buy',
        type: 'estimated_quantity',
        productId: 'estimated-fund',
        message: '估算数量'
      }
    ]);
  });

  it('labels amount-only manual-estimate buys as missing trade quantity', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'recurring-fund',
      accountId: 'fund-account',
      name: '定投基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'recurring-buy-without-quantity',
      date: '2026-06-18',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'recurring-fund',
      currency: 'CNY',
      amount: 1000,
      dataQuality: 'manual_estimate'
    });

    expect(listCurrentDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toMatchObject([
      {
        id: 'estimated_quantity:recurring-buy-without-quantity',
        type: 'estimated_quantity',
        productId: 'recurring-fund',
        message: '缺少成交份额',
        suggestedAction: '在记录明细中修订这笔买入，补充真实成交份额'
      }
    ]);
  });

  it('persists amount-only manual-estimate buys as missing trade quantity', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'recurring-fund',
      accountId: 'fund-account',
      name: '定投基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'recurring-buy-without-quantity',
      date: '2026-06-18',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'recurring-fund',
      currency: 'CNY',
      amount: 1000,
      dataQuality: 'manual_estimate'
    });

    expect(scanDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual({ created: 1 });
    expect(listCurrentDataQualityIssues(database, '2026-06-18T10:01:00.000Z')).toMatchObject([
      {
        id: 'estimated_quantity:recurring-buy-without-quantity',
        type: 'estimated_quantity',
        productId: 'recurring-fund',
        message: '缺少成交份额',
        suggestedAction: '在记录明细中修订这笔买入，补充真实成交份额'
      }
    ]);
  });

  it('does not misclassify manual-estimate valuation snapshots as estimated trade quantities', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'valuation-fund',
      accountId: 'fund-account',
      name: '估值基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'manual-estimate-valuation',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'valuation-fund',
      currency: 'CNY',
      marketValue: 1100,
      dataQuality: 'manual_estimate'
    });

    expect(listCurrentDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual([]);
    expect(scanDataQualityIssues(database, '2026-06-18T10:01:00.000Z')).toEqual({ created: 0 });
    expect(database.dataQualityIssues.listOpen()).toEqual([]);
  });

  it('does not ask for trade quantity on legacy manual-estimate bank wealth buys', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'wealth-account', name: '招商银行理财', type: 'bank_wealth', baseCurrency: 'CNY' });
    database.products.save({
      id: 'legacy-wealth',
      accountId: 'wealth-account',
      name: '历史理财定投',
      kind: 'bank_wealth',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'legacy-wealth-buy',
      date: '2026-06-18',
      type: 'buy',
      accountId: 'wealth-account',
      productId: 'legacy-wealth',
      currency: 'CNY',
      amount: 1000,
      dataQuality: 'manual_estimate',
      reason: '旧版本定投自动生成'
    });

    expect(listCurrentDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual([]);
    expect(scanDataQualityIssues(database, '2026-06-18T10:01:00.000Z')).toEqual({ created: 0 });
    expect(database.dataQualityIssues.listOpen()).toEqual([]);
  });

  it('does not report future estimated quantities or FX gaps before the future event date', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'usd-account', name: '美元券商', type: 'brokerage', baseCurrency: 'USD' });
    database.products.save({
      id: 'future-usd-stock',
      accountId: 'usd-account',
      name: '未来美元股票',
      kind: 'stock',
      currency: 'USD',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'future-estimated-usd-buy',
      date: '2026-07-01',
      type: 'buy',
      accountId: 'usd-account',
      productId: 'future-usd-stock',
      currency: 'USD',
      amount: 1000,
      dataQuality: 'manual_estimate'
    });

    expect(listCurrentDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual([]);
    expect(listExportDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual([]);
    expect(scanDataQualityIssues(database, '2026-06-18T10:01:00.000Z')).toEqual({ created: 0 });
  });

  it('does not persist future fallback FX cache points as current data-quality risks', () => {
    database = createAppDatabase(':memory:');
    database.baselineDataPoints.save({
      id: 'USD_CNY:2026-07-01',
      kind: 'USD_CNY',
      source: 'fixture',
      date: '2026-07-01',
      value: 7.2,
      currency: 'CNY',
      providerTimestamp: '2026-07-01T15:00:00.000Z',
      fallback: true
    });

    expect(scanDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual({ created: 0 });
    expect(database.dataQualityIssues.listAll()).toEqual([]);
  });

  it('does not create data-quality issues for complete opening positions', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'fund-001',
      accountId: 'fund-account',
      name: '完整成本基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-cost',
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 900,
      dataQuality: 'opening_cost_known'
    });
    database.ledgerEvents.save({
      id: 'recent-valuation',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      marketValue: 1000
    });

    expect(scanDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual({ created: 0 });
    expect(database.dataQualityIssues.listOpen()).toEqual([]);
  });

  it('creates actionable data-quality issues for estimated quantities, fallback FX, provider failures, and stale manual valuations', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'fund-001',
      accountId: 'fund-account',
      name: '估算份额基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'estimated-buy',
      date: '2026-06-01',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 1000,
      quantity: 900,
      dataQuality: 'manual_estimate'
    });
    database.ledgerEvents.save({
      id: 'old-valuation',
      date: '2026-04-01',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      marketValue: 1000
    });
    database.baselineDataPoints.save({
      id: 'USD_CNY:2026-06-18',
      kind: 'USD_CNY',
      source: 'fixture',
      date: '2026-06-18',
      value: 7.18,
      currency: 'CNY',
      providerTimestamp: '2026-06-18T15:00:00.000Z',
      fallback: true
    });
    database.jobRuns.save({
      id: 'market_refresh:2026-06-18T09:00:00.000Z',
      type: 'market_refresh',
      status: 'failed',
      startedAt: '2026-06-18T09:00:00.000Z',
      finishedAt: '2026-06-18T09:01:00.000Z',
      generatedRecords: 0,
      skippedRecords: 0,
      error: 'timeout'
    });

    expect(scanDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual({ created: 4 });
    expect(scanDataQualityIssues(database, '2026-06-18T10:01:00.000Z')).toEqual({ created: 0 });
    expect(database.dataQualityIssues.listOpen()).toMatchObject([
      {
        id: 'estimated_quantity:estimated-buy',
        type: 'estimated_quantity',
        severity: 'info',
        message: '估算数量',
        suggestedAction: '补充真实成交份额'
      },
      {
        id: 'fallback_fx:USD_CNY:2026-06-18',
        type: 'fallback_fx',
        severity: 'warning',
        message: 'fallback 汇率'
      },
      {
        id: 'provider_timeout:market_refresh:2026-06-18T09:00:00.000Z',
        type: 'provider_timeout',
        severity: 'error',
        message: 'Provider 超时',
        suggestedAction: '检查 provider 配置或网络后重试'
      },
      {
        id: 'stale_manual_valuation:fund-001',
        type: 'stale_manual_valuation',
        severity: 'info',
        message: '手动估值过期',
        suggestedAction: '刷新行情或手动登记当前市值'
      }
    ]);
  });

  it('stops carrying provider timeout risks after a later successful provider job', () => {
    database = createAppDatabase(':memory:');
    database.jobRuns.save({
      id: 'market_refresh:2026-06-18T09:00:00.000Z',
      type: 'market_refresh',
      status: 'failed',
      startedAt: '2026-06-18T09:00:00.000Z',
      finishedAt: '2026-06-18T09:01:00.000Z',
      generatedRecords: 0,
      skippedRecords: 0,
      error: 'timeout'
    });

    expect(scanDataQualityIssues(database, '2026-06-18T09:02:00.000Z')).toEqual({ created: 1 });
    database.dataQualityIssues.resolve('provider_timeout:market_refresh:2026-06-18T09:00:00.000Z', 'accepted');
    expect(listExportDataQualityIssues(database, '2026-06-18T09:03:00.000Z')).toMatchObject([
      { id: 'provider_timeout:market_refresh:2026-06-18T09:00:00.000Z', status: 'accepted' }
    ]);

    database.jobRuns.save({
      id: 'market_refresh:2026-06-18T10:00:00.000Z',
      type: 'market_refresh',
      status: 'success',
      startedAt: '2026-06-18T10:00:00.000Z',
      finishedAt: '2026-06-18T10:01:00.000Z',
      generatedRecords: 1,
      skippedRecords: 0
    });

    expect(listCurrentDataQualityIssues(database, '2026-06-18T10:02:00.000Z')).toEqual([]);
    expect(listExportDataQualityIssues(database, '2026-06-18T10:02:00.000Z')).toEqual([]);
    expect(scanDataQualityIssues(database, '2026-06-18T10:03:00.000Z')).toEqual({ created: 0 });
  });

  it('keeps accepted provider timeout risks when the later provider job did no refresh work', () => {
    database = createAppDatabase(':memory:');
    database.jobRuns.save({
      id: 'market_refresh:2026-06-18T09:00:00.000Z',
      type: 'market_refresh',
      status: 'failed',
      startedAt: '2026-06-18T09:00:00.000Z',
      finishedAt: '2026-06-18T09:01:00.000Z',
      generatedRecords: 0,
      skippedRecords: 0,
      error: 'timeout'
    });
    database.dataQualityIssues.save({
      id: 'provider_timeout:market_refresh:2026-06-18T09:00:00.000Z',
      type: 'provider_timeout',
      severity: 'error',
      status: 'accepted',
      message: 'Provider 超时',
      suggestedAction: '检查 provider 配置或网络后重试',
      createdAt: '2026-06-18T09:02:00.000Z'
    });
    database.jobRuns.save({
      id: 'market_refresh:2026-06-18T10:00:00.000Z',
      type: 'market_refresh',
      status: 'success',
      startedAt: '2026-06-18T10:00:00.000Z',
      finishedAt: '2026-06-18T10:01:00.000Z',
      generatedRecords: 0,
      skippedRecords: 0
    });

    expect(listCurrentDataQualityIssues(database, '2026-06-18T10:02:00.000Z')).toEqual([]);
    expect(listExportDataQualityIssues(database, '2026-06-18T10:02:00.000Z')).toMatchObject([
      { id: 'provider_timeout:market_refresh:2026-06-18T09:00:00.000Z', status: 'accepted' }
    ]);
    expect(scanDataQualityIssues(database, '2026-06-18T10:03:00.000Z')).toEqual({ created: 0 });
  });

  it('keeps accepted provider timeout risks when the later successful provider job only skips cached data', () => {
    database = createAppDatabase(':memory:');
    database.jobRuns.save({
      id: 'fx_refresh:2026-06-18T09:00:00.000Z',
      type: 'fx_refresh',
      status: 'failed',
      startedAt: '2026-06-18T09:00:00.000Z',
      finishedAt: '2026-06-18T09:01:00.000Z',
      generatedRecords: 0,
      skippedRecords: 0,
      error: 'timeout'
    });
    database.dataQualityIssues.save({
      id: 'provider_timeout:fx_refresh:2026-06-18T09:00:00.000Z',
      type: 'provider_timeout',
      severity: 'error',
      status: 'accepted',
      message: 'Provider 超时',
      suggestedAction: '检查 provider 配置或网络后重试',
      createdAt: '2026-06-18T09:02:00.000Z'
    });
    database.jobRuns.save({
      id: 'fx_refresh:2026-06-18T10:00:00.000Z',
      type: 'fx_refresh',
      status: 'success',
      startedAt: '2026-06-18T10:00:00.000Z',
      finishedAt: '2026-06-18T10:01:00.000Z',
      generatedRecords: 0,
      skippedRecords: 1
    });

    expect(listCurrentDataQualityIssues(database, '2026-06-18T10:02:00.000Z')).toEqual([]);
    expect(listExportDataQualityIssues(database, '2026-06-18T10:02:00.000Z')).toMatchObject([
      { id: 'provider_timeout:fx_refresh:2026-06-18T09:00:00.000Z', status: 'accepted' }
    ]);
    expect(scanDataQualityIssues(database, '2026-06-18T10:03:00.000Z')).toEqual({ created: 0 });
  });

  it('filters many provider timeout risks without rereading job history for every issue', () => {
    database = createAppDatabase(':memory:');
    for (let index = 0; index < 40; index += 1) {
      const type = index % 2 === 0 ? 'market_refresh' : 'fx_refresh';
      const minute = String(index).padStart(2, '0');
      const id = `${type}:2026-06-18T09:${minute}:00.000Z`;
      database.jobRuns.save({
        id,
        type,
        status: 'failed',
        startedAt: `2026-06-18T09:${minute}:00.000Z`,
        finishedAt: `2026-06-18T09:${minute}:30.000Z`,
        generatedRecords: 0,
        skippedRecords: 0,
        error: 'timeout'
      });
      database.dataQualityIssues.save({
        id: `provider_timeout:${id}`,
        type: 'provider_timeout',
        severity: 'error',
        status: 'open',
        message: 'Provider 超时',
        suggestedAction: '检查 provider 配置或网络后重试',
        createdAt: `2026-06-18T09:${minute}:31.000Z`
      });
    }
    database.jobRuns.save({
      id: 'market_refresh:2026-06-18T10:00:00.000Z',
      type: 'market_refresh',
      status: 'success',
      startedAt: '2026-06-18T10:00:00.000Z',
      finishedAt: '2026-06-18T10:01:00.000Z',
      generatedRecords: 1,
      skippedRecords: 0
    });
    const originalJobList = database.jobRuns.list;
    let jobListCalls = 0;
    database.jobRuns.list = () => {
      jobListCalls += 1;
      return originalJobList();
    };

    const issues = listCurrentDataQualityIssues(database, '2026-06-18T10:02:00.000Z');

    expect(issues.map((issue) => issue.id).every((id) => id.startsWith('provider_timeout:fx_refresh:'))).toBe(true);
    expect(issues).toHaveLength(20);
    expect(jobListCalls).toBeLessThanOrEqual(2);
  });

  it('creates an actionable data-quality issue when USD holdings have no cached FX rate', () => {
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
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'usd-account',
      productId: 'usd-fund',
      currency: 'USD',
      quantity: 10,
      marketValue: 1000,
      costBasis: 900
    });

    expect(scanDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual({ created: 1 });
    expect(scanDataQualityIssues(database, '2026-06-18T10:01:00.000Z')).toEqual({ created: 0 });
    expect(database.dataQualityIssues.listOpen()).toMatchObject([
      {
        id: 'missing_fx_rate:USD_CNY:2026-06-18',
        type: 'missing_fx_rate',
        severity: 'error',
        productId: 'usd-fund',
        message: '缺少 USD/CNY 汇率',
        suggestedAction: '刷新 USD/CNY 汇率'
      }
    ]);
  });

  it('creates fallback FX issues when only a prior USD/CNY rate is cached', () => {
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
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'usd-account',
      productId: 'usd-fund',
      currency: 'USD',
      quantity: 10,
      marketValue: 1000,
      costBasis: 900
    });
    database.baselineDataPoints.save({
      id: 'USD_CNY:2026-06-17',
      kind: 'USD_CNY',
      source: 'fixture',
      date: '2026-06-17',
      value: 7.18,
      currency: 'CNY',
      providerTimestamp: '2026-06-17T15:00:00.000Z',
      fallback: false
    });

    expect(scanDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual({ created: 1 });
    expect(database.dataQualityIssues.listOpen()).toMatchObject([
      {
        id: 'fallback_fx:USD_CNY:2026-06-18',
        type: 'fallback_fx',
        severity: 'warning',
        message: 'fallback 汇率',
        suggestedAction: '刷新 USD/CNY 汇率'
      }
    ]);
  });

  it('does not create FX issues when an exact USD/CNY rate is cached', () => {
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
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'usd-account',
      productId: 'usd-fund',
      currency: 'USD',
      quantity: 10,
      marketValue: 1000,
      costBasis: 900
    });
    database.baselineDataPoints.save({
      id: 'USD_CNY:2026-06-18',
      kind: 'USD_CNY',
      source: 'fixture',
      date: '2026-06-18',
      value: 7.18,
      currency: 'CNY',
      providerTimestamp: '2026-06-18T15:00:00.000Z',
      fallback: false
    });

    expect(scanDataQualityIssues(database, '2026-06-18T10:00:00.000Z')).toEqual({ created: 0 });
  });

  it('does not create current-date FX issues after USD holdings and cash are fully closed', () => {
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
    for (const event of [
      {
        id: 'open-usd-wealth',
        date: '2026-01-01',
        type: 'opening_position' as const,
        accountId: 'usd-account',
        productId: 'usd-wealth',
        currency: 'USD' as const,
        marketValue: 1000,
        costBasis: 1000
      },
      {
        id: 'redeem-usd-wealth',
        date: '2026-06-18',
        type: 'redeem' as const,
        accountId: 'usd-account',
        productId: 'usd-wealth',
        currency: 'USD' as const,
        amount: 1000
      },
      {
        id: 'withdraw-usd-cash',
        date: '2026-06-18',
        type: 'withdrawal' as const,
        accountId: 'usd-account',
        currency: 'USD' as const,
        amount: 1000
      }
    ]) {
      database.ledgerEvents.save(event);
    }
    for (const date of ['2026-01-01', '2026-06-18']) {
      database.baselineDataPoints.save({
        id: `USD_CNY:${date}`,
        kind: 'USD_CNY',
        source: 'fixture',
        date,
        value: date === '2026-01-01' ? 7.1 : 7.1842,
        currency: 'CNY',
        providerTimestamp: `${date}T15:00:00.000Z`,
        fallback: false
      });
    }

    expect(scanDataQualityIssues(database, '2026-06-19T10:00:00.000Z')).toEqual({ created: 0 });
    expect(database.dataQualityIssues.listOpen()).toEqual([]);
  });

  it('requires current-date FX when USD account cash remains', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'usd-account', name: '美元账户', type: 'brokerage', baseCurrency: 'USD' });
    database.ledgerEvents.save({
      id: 'deposit-usd-cash',
      date: '2026-06-18',
      type: 'deposit',
      accountId: 'usd-account',
      currency: 'USD',
      amount: 1000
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

    expect(scanDataQualityIssues(database, '2026-06-19T10:00:00.000Z')).toEqual({ created: 1 });
    expect(database.dataQualityIssues.listOpen()).toMatchObject([
      { id: 'fallback_fx:USD_CNY:2026-06-19', type: 'fallback_fx', severity: 'warning' }
    ]);
  });

  it('does not require current-date FX after same-day USD cash is fully recycled', () => {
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
    for (const event of [
      {
        id: 'same-day-open-zero-usd',
        date: '2026-06-18',
        type: 'opening_position' as const,
        accountId: 'usd-account',
        productId: 'usd-wealth',
        currency: 'USD' as const,
        marketValue: 0,
        costBasis: 0
      },
      {
        id: 'same-day-deposit-usd',
        date: '2026-06-18',
        type: 'deposit' as const,
        accountId: 'usd-account',
        currency: 'USD' as const,
        amount: 1000
      },
      {
        id: 'same-day-buy-usd',
        date: '2026-06-18',
        type: 'buy' as const,
        accountId: 'usd-account',
        productId: 'usd-wealth',
        currency: 'USD' as const,
        amount: 1000
      },
      {
        id: 'same-day-redeem-usd',
        date: '2026-06-18',
        type: 'redeem' as const,
        accountId: 'usd-account',
        productId: 'usd-wealth',
        currency: 'USD' as const,
        amount: 1000
      },
      {
        id: 'same-day-withdraw-usd',
        date: '2026-06-18',
        type: 'withdrawal' as const,
        accountId: 'usd-account',
        currency: 'USD' as const,
        amount: 1000
      }
    ]) {
      database.ledgerEvents.save(event);
    }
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

    expect(scanDataQualityIssues(database, '2026-06-19T10:00:00.000Z')).toEqual({ created: 0 });
    expect(database.dataQualityIssues.listOpen()).toEqual([]);
  });

  it('does not require current-date FX after a USD cash product is fully withdrawn', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'usd-cash-account', name: '美元现金账户', type: 'cash', baseCurrency: 'USD' });
    database.products.save({
      id: 'cash-usd',
      accountId: 'usd-cash-account',
      name: '美元现金',
      kind: 'cash',
      currency: 'USD',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-cash-usd',
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'usd-cash-account',
      productId: 'cash-usd',
      currency: 'USD',
      marketValue: 1000,
      costBasis: 1000,
      dataQuality: 'opening_cost_known'
    });
    database.ledgerEvents.save({
      id: 'withdraw-cash-usd',
      date: '2026-06-18',
      type: 'withdrawal',
      accountId: 'usd-cash-account',
      currency: 'USD',
      amount: 1000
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

    expect(scanDataQualityIssues(database, '2026-06-19T10:00:00.000Z')).toEqual({ created: 0 });
    expect(database.dataQualityIssues.listOpen()).toEqual([]);
  });

  it('requires current-date FX while a USD cash product has balance', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'usd-cash-account', name: '美元现金账户', type: 'cash', baseCurrency: 'USD' });
    database.products.save({
      id: 'cash-usd',
      accountId: 'usd-cash-account',
      name: '美元现金',
      kind: 'cash',
      currency: 'USD',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-cash-usd',
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'usd-cash-account',
      productId: 'cash-usd',
      currency: 'USD',
      marketValue: 1000,
      costBasis: 1000,
      dataQuality: 'opening_cost_known'
    });
    database.ledgerEvents.save({
      id: 'ignored-cash-usd-valuation',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'usd-cash-account',
      productId: 'cash-usd',
      currency: 'USD',
      marketValue: 999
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

    expect(scanDataQualityIssues(database, '2026-06-19T10:00:00.000Z')).toEqual({ created: 1 });
    expect(database.dataQualityIssues.listOpen()).toMatchObject([
      { id: 'fallback_fx:USD_CNY:2026-06-19', type: 'fallback_fx' }
    ]);
  });

  it('does not require current-date FX after a USD cash product is reconciled to zero', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'usd-cash-account', name: '美元现金账户', type: 'cash', baseCurrency: 'USD' });
    database.products.save({
      id: 'cash-usd',
      accountId: 'usd-cash-account',
      name: '美元现金',
      kind: 'cash',
      currency: 'USD',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'deposit-usd-cash',
      date: '2026-06-18',
      type: 'deposit',
      accountId: 'usd-cash-account',
      currency: 'USD',
      amount: 1000
    });
    database.ledgerEvents.save({
      id: 'reconcile-usd-cash-zero',
      date: '2026-06-18',
      type: 'position_reconciliation',
      accountId: 'usd-cash-account',
      productId: 'cash-usd',
      currency: 'USD',
      marketValue: 0,
      costBasis: 0,
      dataQuality: 'reconciled_snapshot',
      reason: '美元现金已清零'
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

    expect(scanDataQualityIssues(database, '2026-06-19T10:00:00.000Z')).toEqual({ created: 0 });
    expect(database.dataQualityIssues.listOpen()).toEqual([]);
  });

  it('treats sparse USD cash product snapshots as zero exposure', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'usd-cash-account', name: '美元现金账户', type: 'cash', baseCurrency: 'USD' });
    database.products.save({
      id: 'cash-usd',
      accountId: 'usd-cash-account',
      name: '美元现金',
      kind: 'cash',
      currency: 'USD',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'sparse-open-cash-usd',
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'usd-cash-account',
      productId: 'cash-usd',
      currency: 'USD'
    });
    database.ledgerEvents.save({
      id: 'sparse-reconcile-cash-usd',
      date: '2026-06-19',
      type: 'position_reconciliation',
      accountId: 'usd-cash-account',
      productId: 'cash-usd',
      currency: 'USD',
      reason: '缺少美元现金快照金额'
    });

    expect(scanDataQualityIssues(database, '2026-06-19T10:00:00.000Z')).toEqual({ created: 0 });
    expect(database.dataQualityIssues.listOpen()).toEqual([]);
  });

  it('ignores amountless legacy USD cash events when deriving current exposure', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'usd-account', name: '美元账户', type: 'brokerage', baseCurrency: 'USD' });
    for (const event of [
      {
        id: 'legacy-empty-withdrawal-before-balance',
        date: '2026-06-17',
        type: 'withdrawal' as const,
        accountId: 'usd-account',
        currency: 'USD' as const
      },
      {
        id: 'legacy-empty-deposit-b',
        date: '2026-06-18',
        type: 'deposit' as const,
        accountId: 'usd-account',
        currency: 'USD' as const
      },
      {
        id: 'legacy-empty-deposit-a',
        date: '2026-06-18',
        type: 'deposit' as const,
        accountId: 'usd-account',
        currency: 'USD' as const
      },
      {
        id: 'legacy-empty-withdrawal',
        date: '2026-06-18',
        type: 'withdrawal' as const,
        accountId: 'usd-account',
        currency: 'USD' as const
      }
    ]) {
      database.ledgerEvents.save(event);
    }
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

    expect(scanDataQualityIssues(database, '2026-06-19T10:00:00.000Z')).toEqual({ created: 0 });
    expect(database.dataQualityIssues.listOpen()).toEqual([]);
  });

  it('deduplicates and orders current missing FX issues before they are persisted', () => {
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
    for (const event of [
      {
        id: 'usd-value-later',
        date: '2026-06-18',
        type: 'valuation' as const,
        accountId: 'usd-account',
        productId: 'usd-fund',
        currency: 'USD' as const,
        marketValue: 1000
      },
      {
        id: 'usd-value-earlier',
        date: '2026-06-17',
        type: 'valuation' as const,
        accountId: 'usd-account',
        productId: 'usd-fund',
        currency: 'USD' as const,
        marketValue: 900
      },
      {
        id: 'usd-duplicate-later',
        date: '2026-06-18',
        type: 'valuation' as const,
        accountId: 'usd-account',
        productId: 'usd-fund',
        currency: 'USD' as const,
        marketValue: 1100
      }
    ]) {
      database.ledgerEvents.save(event);
    }

    expect(listCurrentDataQualityIssues(database, '2026-06-18T10:00:00.000Z').map((issue) => issue.id)).toEqual([
      'missing_fx_rate:USD_CNY:2026-06-17',
      'missing_fx_rate:USD_CNY:2026-06-18'
    ]);
  });

  it('generates due recurring investment entries once and advances the plan date', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'fund-001',
      accountId: 'fund-account',
      name: '指数基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.recurringPlans.save({
      id: 'sip-001',
      accountId: 'fund-account',
      productId: 'fund-001',
      amount: 1000,
      currency: 'CNY',
      frequency: 'monthly',
      nextRunDate: '2026-06-18',
      status: 'active'
    });

    const first = generateDueRecurringInvestments(database, {
      date: '2026-06-18',
      now: '2026-06-18T09:00:00.000Z'
    });
    const second = generateDueRecurringInvestments(database, {
      date: '2026-06-18',
      now: '2026-06-18T09:01:00.000Z'
    });

    expect(first).toEqual({ generated: 1, skipped: 0 });
    expect(second).toEqual({ generated: 0, skipped: 0 });
    expect(database.pendingEntries.listByStatus('pending')).toMatchObject([
      {
        id: 'recurring:sip-001:2026-06-18',
        planId: 'sip-001',
        event: {
          id: 'recurring-buy:sip-001:2026-06-18',
          type: 'buy',
          productId: 'fund-001',
          amount: 1000,
          dataQuality: 'manual_estimate',
          reason: '定投自动生成，确认后请补充真实成交份额'
        }
      }
    ]);
    expect(database.recurringPlans.list()).toMatchObject([{ id: 'sip-001', nextRunDate: '2026-07-18' }]);
    expect(database.jobRuns.list()).toMatchObject([
      { type: 'recurring_investment_generation', status: 'success', generatedRecords: 0 },
      { type: 'recurring_investment_generation', status: 'success', generatedRecords: 1 }
    ]);
  });

  it('generates bank wealth recurring entries without asking for trade quantity', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'wealth-account', name: '招商银行理财', type: 'bank_wealth', baseCurrency: 'CNY' });
    database.products.save({
      id: 'wealth-001',
      accountId: 'wealth-account',
      name: '稳健理财',
      kind: 'bank_wealth',
      currency: 'CNY',
      status: 'open'
    });
    database.recurringPlans.save({
      id: 'sip-wealth',
      accountId: 'wealth-account',
      productId: 'wealth-001',
      amount: 1000,
      currency: 'CNY',
      frequency: 'monthly',
      nextRunDate: '2026-06-18',
      status: 'active'
    });

    expect(generateDueRecurringInvestments(database, { date: '2026-06-18', now: '2026-06-18T09:00:00.000Z' })).toEqual({ generated: 1, skipped: 0 });
    expect(database.pendingEntries.listByStatus('pending')).toMatchObject([
      {
        id: 'recurring:sip-wealth:2026-06-18',
        event: {
          id: 'recurring-buy:sip-wealth:2026-06-18',
          type: 'buy',
          productId: 'wealth-001',
          amount: 1000,
          reason: '定投自动生成，确认后入账'
        }
      }
    ]);
    expect(database.pendingEntries.listByStatus('pending')[0]!.event).not.toHaveProperty('quantity');
    expect(database.pendingEntries.listByStatus('pending')[0]!.event).not.toHaveProperty('dataQuality');
  });

  it('skips recurring investment generation for closed products and advances the plan date', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'closed-fund',
      accountId: 'fund-account',
      name: '已清仓基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-closed-fund',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'closed-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'redeem-closed-fund',
      date: '2026-06-01',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'closed-fund',
      currency: 'CNY',
      amount: 1000,
      quantity: 100
    });
    database.recurringPlans.save({
      id: 'sip-closed',
      accountId: 'fund-account',
      productId: 'closed-fund',
      amount: 1000,
      currency: 'CNY',
      frequency: 'monthly',
      nextRunDate: '2026-06-18',
      status: 'active'
    });

    expect(generateDueRecurringInvestments(database, { date: '2026-06-18', now: '2026-06-18T09:00:00.000Z' })).toEqual({
      generated: 0,
      skipped: 1,
      skipReasons: [{ reason: 'product_closed', count: 1 }]
    });
    expect(database.pendingEntries.listByStatus('pending')).toEqual([]);
    expect(database.recurringPlans.list()).toMatchObject([{ id: 'sip-closed', nextRunDate: '2026-07-18' }]);
  });

  it('skips recurring investment generation for products marked closed in metadata', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'metadata-closed-fund',
      accountId: 'fund-account',
      name: '元数据已关闭基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'closed'
    });
    database.recurringPlans.save({
      id: 'sip-metadata-closed',
      accountId: 'fund-account',
      productId: 'metadata-closed-fund',
      amount: 1000,
      currency: 'CNY',
      frequency: 'monthly',
      nextRunDate: '2026-06-18',
      status: 'active'
    });

    expect(generateDueRecurringInvestments(database, { date: '2026-06-18', now: '2026-06-18T09:00:00.000Z' })).toEqual({
      generated: 0,
      skipped: 1,
      skipReasons: [{ reason: 'product_closed', count: 1 }]
    });
    expect(database.pendingEntries.listByStatus('pending')).toEqual([]);
    expect(database.recurringPlans.list()).toMatchObject([{ id: 'sip-metadata-closed', nextRunDate: '2026-07-18' }]);
  });

  it('skips recurring investment generation for plans with missing references', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'fund-001',
      accountId: 'fund-account',
      name: '指数基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.recurringPlans.save({
      id: 'sip-missing-product',
      accountId: 'fund-account',
      productId: 'missing-product',
      amount: 1000,
      currency: 'CNY',
      frequency: 'monthly',
      nextRunDate: '2026-06-18',
      status: 'active'
    });
    database.recurringPlans.save({
      id: 'sip-missing-account',
      accountId: 'missing-account',
      productId: 'fund-001',
      amount: 1000,
      currency: 'CNY',
      frequency: 'monthly',
      nextRunDate: '2026-06-18',
      status: 'active'
    });

    expect(generateDueRecurringInvestments(database, { date: '2026-06-18', now: '2026-06-18T09:00:00.000Z' })).toEqual({
      generated: 0,
      skipped: 2,
      skipReasons: [{ reason: 'missing_reference', count: 2 }]
    });
    expect(database.pendingEntries.listByStatus('pending')).toEqual([]);
    expect(database.recurringPlans.list().sort((a, b) => a.id.localeCompare(b.id))).toMatchObject([
      { id: 'sip-missing-account', nextRunDate: '2026-07-18' },
      { id: 'sip-missing-product', nextRunDate: '2026-07-18' }
    ]);
  });

  it('skips recurring investment generation for invalid stale plan configuration', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'fund-001',
      accountId: 'fund-account',
      name: '指数基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.recurringPlans.save({
      id: 'sip-wrong-currency',
      accountId: 'fund-account',
      productId: 'fund-001',
      amount: 1000,
      currency: 'USD',
      frequency: 'monthly',
      nextRunDate: '2026-06-18',
      status: 'active'
    });
    database.recurringPlans.save({
      id: 'sip-zero-amount',
      accountId: 'fund-account',
      productId: 'fund-001',
      amount: 0,
      currency: 'CNY',
      frequency: 'monthly',
      nextRunDate: '2026-06-18',
      status: 'active'
    });

    expect(generateDueRecurringInvestments(database, { date: '2026-06-18', now: '2026-06-18T09:00:00.000Z' })).toEqual({
      generated: 0,
      skipped: 2,
      skipReasons: [{ reason: 'invalid_plan', count: 2 }]
    });
    expect(database.pendingEntries.listByStatus('pending')).toEqual([]);
    expect(database.recurringPlans.list().sort((a, b) => a.id.localeCompare(b.id))).toMatchObject([
      { id: 'sip-wrong-currency', nextRunDate: '2026-07-18' },
      { id: 'sip-zero-amount', nextRunDate: '2026-07-18' }
    ]);
  });

  it('skips duplicate recurring pending entries and supports daily and weekly advances', () => {
    database = createAppDatabase(':memory:');
    seedRecurringFundReferences(database);
    for (const plan of [
      {
        id: 'sip-daily',
        accountId: 'fund-account',
        productId: 'fund-001',
        amount: 100,
        currency: 'CNY' as const,
        frequency: 'daily' as const,
        nextRunDate: '2026-06-18',
        status: 'active' as const
      },
      {
        id: 'sip-weekly',
        accountId: 'fund-account',
        productId: 'fund-001',
        amount: 200,
        currency: 'CNY' as const,
        frequency: 'weekly' as const,
        nextRunDate: '2026-06-18',
        status: 'active' as const
      }
    ]) {
      database.recurringPlans.save(plan);
    }
    database.pendingEntries.save({
      id: 'recurring:sip-daily:2026-06-18',
      planId: 'sip-daily',
      status: 'pending',
      generatedAt: '2026-06-18T08:00:00.000Z',
      event: {
        id: 'duplicate',
        date: '2026-06-18',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 100
      }
    });

    expect(generateDueRecurringInvestments(database, { date: '2026-06-18', now: '2026-06-18T09:00:00.000Z' })).toEqual({
      generated: 1,
      skipped: 1,
      skipReasons: [{ reason: 'duplicate_pending', count: 1 }]
    });
    expect(database.recurringPlans.list()).toMatchObject([
      { id: 'sip-daily', nextRunDate: '2026-06-19' },
      { id: 'sip-weekly', nextRunDate: '2026-06-25' }
    ]);
  });

  it('advances recurring plans past configured non-trading dates without generating entries', () => {
    database = createAppDatabase(':memory:');
    database.recurringPlans.save({
      id: 'sip-holiday',
      accountId: 'fund-account',
      productId: 'fund-001',
      amount: 1000,
      currency: 'CNY',
      frequency: 'daily',
      nextRunDate: '2026-06-19',
      status: 'active'
    });

    expect(
      generateDueRecurringInvestments(database, {
        date: '2026-06-19',
        now: '2026-06-19T09:00:00.000Z',
        tradingCalendar: { nonTradingDates: ['2026-06-19'] }
      })
    ).toEqual({ generated: 0, skipped: 1, skipReasons: [{ reason: 'non_trading_day', count: 1 }] });
    expect(database.pendingEntries.listByStatus('pending')).toEqual([]);
    expect(database.recurringPlans.list()).toMatchObject([{ id: 'sip-holiday', nextRunDate: '2026-06-20' }]);
  });

  it('catches up missed daily recurring investments across holidays and adjusted trading days', () => {
    database = createAppDatabase(':memory:');
    seedRecurringFundReferences(database);
    database.recurringPlans.save({
      id: 'sip-daily-catchup',
      accountId: 'fund-account',
      productId: 'fund-001',
      amount: 1000,
      currency: 'CNY',
      frequency: 'daily',
      nextRunDate: '2026-06-19',
      status: 'active'
    });

    expect(
      generateDueRecurringInvestments(database, {
        date: '2026-06-22',
        now: '2026-06-22T09:00:00.000Z',
        tradingCalendar: {
          nonTradingDates: ['2026-06-19'],
          tradingDates: ['2026-06-20']
        }
      })
    ).toEqual({ generated: 2, skipped: 2, skipReasons: [{ reason: 'non_trading_day', count: 2 }] });
    expect(database.pendingEntries.listByStatus('pending')).toMatchObject([
      { id: 'recurring:sip-daily-catchup:2026-06-20', event: { date: '2026-06-20', amount: 1000 } },
      { id: 'recurring:sip-daily-catchup:2026-06-22', event: { date: '2026-06-22', amount: 1000 } }
    ]);
    expect(database.recurringPlans.list()).toMatchObject([{ id: 'sip-daily-catchup', nextRunDate: '2026-06-23' }]);
  });

  it('defers weekly and monthly recurring plans from non-trading scheduled dates to the next trading day', () => {
    database = createAppDatabase(':memory:');
    seedRecurringFundReferences(database);
    database.recurringPlans.save({
      id: 'sip-weekly-holiday',
      accountId: 'fund-account',
      productId: 'fund-001',
      amount: 1000,
      currency: 'CNY',
      frequency: 'weekly',
      nextRunDate: '2026-06-19',
      status: 'active'
    });
    database.recurringPlans.save({
      id: 'sip-monthly-weekend',
      accountId: 'fund-account',
      productId: 'fund-001',
      amount: 2000,
      currency: 'CNY',
      frequency: 'monthly',
      nextRunDate: '2026-06-20',
      status: 'active'
    });

    expect(
      generateDueRecurringInvestments(database, {
        date: '2026-06-22',
        now: '2026-06-22T09:00:00.000Z',
        tradingCalendar: { nonTradingDates: ['2026-06-19'] }
      })
    ).toEqual({ generated: 2, skipped: 0 });
    expect(database.pendingEntries.listByStatus('pending')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'recurring:sip-weekly-holiday:2026-06-22', event: expect.objectContaining({ date: '2026-06-22', amount: 1000 }) }),
        expect.objectContaining({ id: 'recurring:sip-monthly-weekend:2026-06-22', event: expect.objectContaining({ date: '2026-06-22', amount: 2000 }) })
      ])
    );
    expect(database.recurringPlans.list()).toMatchObject([
      { id: 'sip-weekly-holiday', nextRunDate: '2026-06-26' },
      { id: 'sip-monthly-weekend', nextRunDate: '2026-07-20' }
    ]);
  });

  it('keeps weekly and monthly recurring plans pending when their non-trading dates have not reached the next trading day', () => {
    database = createAppDatabase(':memory:');
    database.recurringPlans.save({
      id: 'sip-weekly-waiting',
      accountId: 'fund-account',
      productId: 'fund-001',
      amount: 1000,
      currency: 'CNY',
      frequency: 'weekly',
      nextRunDate: '2026-06-29',
      status: 'active'
    });
    database.recurringPlans.save({
      id: 'sip-monthly-waiting',
      accountId: 'fund-account',
      productId: 'fund-001',
      amount: 2000,
      currency: 'CNY',
      frequency: 'monthly',
      nextRunDate: '2026-06-29',
      status: 'active'
    });

    expect(
      generateDueRecurringInvestments(database, {
        date: '2026-06-29',
        now: '2026-06-29T09:00:00.000Z',
        tradingCalendar: { nonTradingDates: ['2026-06-29'] }
      })
    ).toEqual({ generated: 0, skipped: 2, skipReasons: [{ reason: 'non_trading_day', count: 2 }] });
    expect(database.pendingEntries.listByStatus('pending')).toEqual([]);
    expect(database.recurringPlans.list()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'sip-weekly-waiting', nextRunDate: '2026-06-29' }),
        expect.objectContaining({ id: 'sip-monthly-waiting', nextRunDate: '2026-06-29' })
      ])
    );
  });

  it('keeps deferred weekly and monthly recurring plans pending when the next trading day finds the product closed', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'temporarily-closed-fund',
      accountId: 'fund-account',
      name: '交易日已关闭基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'closed'
    });
    database.recurringPlans.save({
      id: 'sip-weekly-product-closed-on-deferred-day',
      accountId: 'fund-account',
      productId: 'temporarily-closed-fund',
      amount: 1000,
      currency: 'CNY',
      frequency: 'weekly',
      nextRunDate: '2026-06-19',
      status: 'active'
    });
    database.recurringPlans.save({
      id: 'sip-monthly-product-closed-on-deferred-day',
      accountId: 'fund-account',
      productId: 'temporarily-closed-fund',
      amount: 2000,
      currency: 'CNY',
      frequency: 'monthly',
      nextRunDate: '2026-06-20',
      status: 'active'
    });

    expect(
      generateDueRecurringInvestments(database, {
        date: '2026-06-22',
        now: '2026-06-22T09:00:00.000Z',
        tradingCalendar: { nonTradingDates: ['2026-06-19'] }
      })
    ).toEqual({ generated: 0, skipped: 2, skipReasons: [{ reason: 'product_closed', count: 2 }] });
    expect(database.pendingEntries.listByStatus('pending')).toEqual([]);
    expect(database.recurringPlans.list()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'sip-weekly-product-closed-on-deferred-day', nextRunDate: '2026-06-19' }),
        expect.objectContaining({ id: 'sip-monthly-product-closed-on-deferred-day', nextRunDate: '2026-06-20' })
      ])
    );
  });

  it('reports recurring skip reasons separately for non-trading days, closed products, and duplicates', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'closed-fund',
      accountId: 'fund-account',
      name: '已关闭基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'closed'
    });
    database.products.save({
      id: 'fund-001',
      accountId: 'fund-account',
      name: '指数基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.recurringPlans.save({
      id: 'sip-holiday',
      accountId: 'fund-account',
      productId: 'fund-001',
      amount: 1000,
      currency: 'CNY',
      frequency: 'daily',
      nextRunDate: '2026-06-19',
      status: 'active'
    });
    database.recurringPlans.save({
      id: 'sip-closed',
      accountId: 'fund-account',
      productId: 'closed-fund',
      amount: 1000,
      currency: 'CNY',
      frequency: 'monthly',
      nextRunDate: '2026-06-18',
      status: 'active'
    });
    database.recurringPlans.save({
      id: 'sip-duplicate',
      accountId: 'fund-account',
      productId: 'fund-001',
      amount: 1000,
      currency: 'CNY',
      frequency: 'weekly',
      nextRunDate: '2026-06-18',
      status: 'active'
    });
    database.pendingEntries.save({
      id: 'recurring:sip-duplicate:2026-06-18',
      planId: 'sip-duplicate',
      status: 'pending',
      generatedAt: '2026-06-18T08:00:00.000Z',
      event: {
        id: 'recurring-buy:sip-duplicate:2026-06-18',
        date: '2026-06-18',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000
      }
    });

    expect(
      generateDueRecurringInvestments(database, {
        date: '2026-06-19',
        now: '2026-06-19T09:00:00.000Z',
        tradingCalendar: { nonTradingDates: ['2026-06-19'] }
      })
    ).toEqual({
      generated: 0,
      skipped: 3,
      skipReasons: [
        { reason: 'non_trading_day', count: 1 },
        { reason: 'product_closed', count: 1 },
        { reason: 'duplicate_pending', count: 1 }
      ]
    });
  });

  it('advances monthly recurring plans from month end without skipping short months', () => {
    database = createAppDatabase(':memory:');
    seedRecurringFundReferences(database);
    database.recurringPlans.save({
      id: 'sip-month-end',
      accountId: 'fund-account',
      productId: 'fund-001',
      amount: 1000,
      currency: 'CNY',
      frequency: 'monthly',
      nextRunDate: '2026-01-31',
      status: 'active'
    });

    expect(
      generateDueRecurringInvestments(database, {
        date: '2026-01-31',
        now: '2026-01-31T09:00:00.000Z',
        tradingCalendar: { tradingDates: ['2026-01-31'] }
      })
    ).toEqual({ generated: 1, skipped: 0 });
    expect(database.recurringPlans.list()).toMatchObject([{ id: 'sip-month-end', nextRunDate: '2026-02-28' }]);

    expect(
      generateDueRecurringInvestments(database, {
        date: '2026-02-28',
        now: '2026-02-28T09:00:00.000Z',
        tradingCalendar: { tradingDates: ['2026-02-28'] }
      })
    ).toEqual({ generated: 1, skipped: 0 });
    expect(database.recurringPlans.list()).toMatchObject([{ id: 'sip-month-end', nextRunDate: '2026-03-31' }]);
  });
});
