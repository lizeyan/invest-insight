import { afterEach, describe, expect, it, vi } from 'vitest';
// @vitest-environment node
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApiHandler } from '../../src/server/api';
import { createAppDatabase, type AppDatabase } from '../../src/server/database';
import type { ProductValuationProvider } from '../../src/server/jobs';
import { calculatePortfolioTwr, calculatePortfolioXirr } from '../../src/server/portfolio-metrics';

let database: AppDatabase | undefined;

afterEach(() => {
  database?.close();
  database = undefined;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('local API handler', () => {
  it('returns health and not_found responses', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    await expect(api(new Request('http://127.0.0.1/api/health')).then((response) => response.json())).resolves.toEqual({
      ok: true
    });
    const missing = await api(new Request('http://127.0.0.1/api/missing'));

    expect(missing.status).toBe(404);
    await expect(missing.json()).resolves.toEqual({ error: 'not_found' });
  });

  it('backfills one hundred product valuation points after opening-position import without creating historical ledger valuations', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    const provider: ProductValuationProvider = {
      async fetch(product, date) {
        const day = Number(date.slice(-2));
        return {
          productId: product.id,
          date,
          unitValue: 1 + day / 1000,
          currency: product.currency,
          source: 'fixture-product-provider',
          providerTimestamp: `${date}T15:00:00.000Z`,
          fallback: false
        };
      }
    };
    const api = createApiHandler(database, {
      now: () => '2026-07-12T16:00:00.000Z',
      productValuationProvider: provider
    });

    const response = await api(
      jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', {
        products: [
          {
            id: 'new-fund',
            accountId: 'fund-account',
            name: '新导入基金',
            kind: 'off_exchange_fund',
            currency: 'CNY',
            status: 'open',
            code: '110020',
            market: 'CN_FUND',
            valuationSource: 'auto',
            providerSymbol: 'CN_FUND:110020'
          }
        ],
        events: [
          {
            id: 'open-new-fund',
            date: '2026-07-12',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'new-fund',
            currency: 'CNY',
            quantity: 100,
            marketValue: 120,
            costBasis: 100,
            dataQuality: 'opening_cost_known'
          }
        ]
      })
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      inserted: 1,
      valuationBackfill: { inserted: 100, skipped: 0 }
    });
    const points = database.productValuationPoints.list('new-fund');
    expect(points).toHaveLength(100);
    expect(points[0]).toMatchObject({ productId: 'new-fund', date: '2026-04-04', marketValue: 100.4 });
    expect(points[99]).toMatchObject({ productId: 'new-fund', date: '2026-07-12', marketValue: 101.2 });
    expect(database.ledgerEvents.listByProduct('new-fund')).toMatchObject([
      { id: 'open-new-fund', type: 'opening_position' }
    ]);
  });

  it('returns product valuation cache points and reports non-blocking backfill errors', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'existing-fund',
      accountId: 'fund-account',
      name: '已有基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.productValuationPoints.save({
      id: 'existing-fund:2026-07-12',
      productId: 'existing-fund',
      date: '2026-07-12',
      unitValue: 1.2,
      marketValue: 1200,
      currency: 'CNY',
      source: 'fixture',
      providerTimestamp: '2026-07-12T15:00:00.000Z',
      fallback: false
    });
    const api = createApiHandler(database, {
      now: () => '2026-07-12T16:00:00.000Z',
      productValuationProvider: {
        async fetch() {
          throw new Error('valuation provider unavailable');
        }
      }
    });

    await expect(api(new Request('http://127.0.0.1/api/data-sources/product-valuations')).then((response) => response.json())).resolves.toEqual({
      productValuationPoints: [
        {
          id: 'existing-fund:2026-07-12',
          productId: 'existing-fund',
          date: '2026-07-12',
          unitValue: 1.2,
          marketValue: 1200,
          currency: 'CNY',
          source: 'fixture',
          providerTimestamp: '2026-07-12T15:00:00.000Z',
          fallback: false
        }
      ]
    });
    const response = await api(
      jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', {
        products: [
          {
            id: 'new-stock',
            accountId: 'fund-account',
            name: '新股票',
            kind: 'stock',
            currency: 'CNY',
            status: 'open',
            code: '600036',
            market: 'SSE',
            valuationSource: 'auto',
            providerSymbol: 'SSE:600036'
          }
        ],
        events: [
          {
            id: 'open-new-stock',
            date: '2026-07-12',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'new-stock',
            currency: 'CNY',
            quantity: 100,
            marketValue: 120,
            costBasis: 100,
            dataQuality: 'opening_cost_known'
          }
        ]
      })
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      valuationBackfill: { inserted: 0, skipped: 0, error: 'valuation provider unavailable' }
    });
  });

  it('reports non-Error valuation backfill failures and handles empty import batches', async () => {
    database = createAppDatabase(':memory:');
    const api = createApiHandler(database, {
      now: () => '2026-07-12T16:00:00.000Z',
      productValuationProvider: {
        async fetch() {
          throw 'string provider failure';
        }
      }
    });

    const response = await api(jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', { events: [] }));

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({
      ok: true,
      inserted: 0,
      valuationBackfill: { inserted: 0, skipped: 0 }
    });

    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    const failedBackfillResponse = await api(
      jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', {
        products: [
          {
            id: 'string-failure-product',
            accountId: 'fund-account',
            name: '异常产品',
            kind: 'stock',
            currency: 'CNY',
            status: 'open',
            code: '600036',
            market: 'SSE',
            valuationSource: 'auto',
            providerSymbol: 'SSE:600036'
          }
        ],
        events: [
          {
            id: 'open-string-failure-product',
            date: '2026-07-12',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'string-failure-product',
            currency: 'CNY',
            quantity: 100,
            marketValue: 1000
          }
        ]
      })
    );

    expect(failedBackfillResponse.status).toBe(201);
    await expect(failedBackfillResponse.json()).resolves.toMatchObject({
      valuationBackfill: { inserted: 0, skipped: 0, error: 'string provider failure' }
    });
  });

  it('returns portfolio summary with next actions and data-quality issues', async () => {
    database = seededDatabase();
    database.pendingEntries.save({
      id: 'pending-summary',
      planId: 'sip-summary',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'sip-summary-buy',
        date: '2026-06-18',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000
      }
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      baseCurrency: 'CNY',
      totalMarketValue: 97511.36,
      totalProfit: 0,
      xirr: expect.any(Number),
      twr: 0,
      onboardingProgress: { confirmedProducts: 1, totalProducts: 2, percent: 50 },
      nextActions: [{ id: 'confirm-sip', label: '确认 1 笔定投' }],
      dataQualityIssues: [{ id: 'missing-cost', message: '缺失成本' }]
    });
  });

  it('omits recurring confirmation next actions when there are no pending entries', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.nextActions).toEqual([]);
  });

  it('includes current-month return in portfolio summary so the dashboard does not only show cumulative profit', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'fund-001',
      accountId: 'fund-account',
      name: '沪深300指数基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-before-month',
      date: '2026-05-20',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      quantity: 1000,
      marketValue: 1000,
      costBasis: 1000,
      dataQuality: 'opening_cost_known'
    });
    database.ledgerEvents.save({
      id: 'valuation-current-month',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      marketValue: 1100
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalMarketValue: 1100,
      totalProfit: 100,
      currentMonthProfit: 100,
      currentMonthReturnRate: 0.1
    });
  });

  it('does not treat opening-position cost gaps as dated investment returns in portfolio summary', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'known-cost-fund',
      accountId: 'fund-account',
      name: '有成本但无买入日基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.products.save({
      id: 'market-only-fund',
      accountId: 'fund-account',
      name: '只知道市值基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-known-cost-without-purchase-date',
      date: '2026-06-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'known-cost-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 5000,
      costBasis: 1000,
      dataQuality: 'opening_cost_known'
    });
    database.ledgerEvents.save({
      id: 'open-market-value-only',
      date: '2026-06-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'market-only-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 10000,
      dataQuality: 'market_value_only'
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalMarketValue: 15000,
      totalProfit: 0,
      realizedProfit: 0,
      unrealizedProfit: 0,
      currentMonthProfit: 0,
      currentMonthReturnRate: 0,
      xirr: 0,
      twr: 0
    });
  });

  it('rejects invalid as-of dates for core query endpoints', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const summary = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-02-31'));
    const ranking = await api(new Request('http://127.0.0.1/api/analytics/ranking?asOfDate=2026-02-31'));
    const monthly = await api(new Request('http://127.0.0.1/api/analytics/monthly?asOfDate=2026-02-31'));
    const issues = await api(new Request('http://127.0.0.1/api/data-quality/issues?asOfDate=2026-02-31'));
    const resolveIssue = await api(
      jsonRequest('http://127.0.0.1/api/data-quality/issues/missing-cost/resolve?asOfDate=2026-02-31', {
        status: 'resolved'
      })
    );
    const exportSnapshot = await api(new Request('http://127.0.0.1/api/export/analysis-snapshot?asOfDate=2026-02-31'));
    const pdfExport = await api(jsonRequest('http://127.0.0.1/api/export/pdf?asOfDate=2026-02-31', {}));

    expect(summary.status).toBe(400);
    expect(ranking.status).toBe(400);
    expect(monthly.status).toBe(400);
    expect(issues.status).toBe(400);
    expect(resolveIssue.status).toBe(400);
    expect(exportSnapshot.status).toBe(400);
    expect(pdfExport.status).toBe(400);
    await expect(summary.json()).resolves.toEqual({ error: 'invalid_date', field: 'asOfDate' });
    await expect(ranking.json()).resolves.toEqual({ error: 'invalid_date', field: 'asOfDate' });
    await expect(monthly.json()).resolves.toEqual({ error: 'invalid_date', field: 'asOfDate' });
    await expect(issues.json()).resolves.toEqual({ error: 'invalid_date', field: 'asOfDate' });
    await expect(resolveIssue.json()).resolves.toEqual({ error: 'invalid_date', field: 'asOfDate' });
    await expect(exportSnapshot.json()).resolves.toEqual({ error: 'invalid_date', field: 'asOfDate' });
    await expect(pdfExport.json()).resolves.toEqual({ error: 'invalid_date', field: 'asOfDate' });
  });

  it('rejects invalid valuation-readiness dates', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/products/fund-001/valuation-readiness?date=2026-02-31'));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_date', field: 'date' });
  });

  it('looks up product metadata by code for product creation forms', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/product-metadata?code=600519'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({
      metadata: {
        code: '600519',
        name: '贵州茅台',
        kind: 'stock',
        market: 'SSE',
        valuationSource: 'auto'
      }
    });
  });

  it('looks up China Merchants Bank wealth product metadata by code', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const cmbMonthly = await api(new Request('http://127.0.0.1/api/product-metadata?code=103554'));
    const cmbMonthlyBody = await cmbMonthly.json();
    const chaochaoBao = await api(new Request('http://127.0.0.1/api/product-metadata?code=8920'));
    const chaochaoBaoBody = await chaochaoBao.json();
    const distributedWealth = await api(new Request('http://127.0.0.1/api/product-metadata?code=GD040202'));
    const distributedWealthBody = await distributedWealth.json();

    expect(cmbMonthly.status).toBe(200);
    expect(cmbMonthlyBody).toEqual({
      metadata: {
        code: '103554',
        name: '招商理财招运添进一个月持有期',
        kind: 'bank_wealth',
        market: 'BANK_MANUAL',
        valuationSource: 'manual'
      }
    });
    expect(chaochaoBao.status).toBe(200);
    expect(chaochaoBaoBody).toEqual({
      metadata: {
        code: '8920',
        name: '朝朝宝',
        kind: 'bank_wealth',
        market: 'BANK_MANUAL',
        valuationSource: 'manual'
      }
    });
    expect(distributedWealth.status).toBe(200);
    expect(distributedWealthBody).toEqual({
      metadata: {
        code: 'GD040202',
        name: '光大理财阳光金乐享天天添7天持有D',
        kind: 'bank_wealth',
        market: 'BANK_MANUAL',
        valuationSource: 'manual'
      }
    });
  });

  it('returns not found when product metadata code is unknown', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/product-metadata?code=999999'));

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: 'product_metadata_not_found', code: '999999' });
  });

  it('deletes products that have no ledger records', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'mistake-fund',
      accountId: 'fund-account',
      name: '误建基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    const api = createApiHandler(database);

    const response = await api(deleteRequest('http://127.0.0.1/api/products/mistake-fund'));
    const products = await api(new Request('http://127.0.0.1/api/products')).then((result) => result.json());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true, productId: 'mistake-fund' });
    expect(products.products).toEqual([]);
  });

  it('rejects deleting products with ledger records and archives them instead', async () => {
    database = seededDatabase();
    database.products.save({
      id: 'unused-fund',
      accountId: 'fund-account',
      name: '误建未使用基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    const api = createApiHandler(database);

    const rejectedDelete = await api(deleteRequest('http://127.0.0.1/api/products/fund-001'));
    const archive = await api(patchJsonRequest('http://127.0.0.1/api/products/fund-001/archive', { archived: true }));
    const products = await api(new Request('http://127.0.0.1/api/products')).then((result) => result.json());

    expect(rejectedDelete.status).toBe(409);
    await expect(rejectedDelete.json()).resolves.toEqual({ error: 'product_has_ledger_records' });
    expect(archive.status).toBe(200);
    await expect(archive.json()).resolves.toMatchObject({ ok: true, product: { id: 'fund-001', archived: true } });
    expect(products.products.map((product: { id: string }) => product.id)).toEqual(['unused-fund', 'closed-fund', 'fund-001']);
    expect(products.products.at(-1)).toMatchObject({ id: 'fund-001', archived: true });
    expect(database.ledgerEvents.listByProduct('fund-001')).toHaveLength(1);
  });

  it('handles product delete/archive edge cases and blocks archived products from new records', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'archived-fund',
      accountId: 'fund-account',
      name: '已存档基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open',
      archived: true
    });
    database.products.save({
      id: 'unused-fund',
      accountId: 'fund-account',
      name: '未使用基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open',
      archived: true
    });
    database.pendingEntries.save({
      id: 'pending-archived',
      planId: 'sip-archived',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'pending-archived-buy',
        date: '2026-06-18',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'archived-fund',
        currency: 'CNY',
        amount: 1000,
        quantity: 100
      }
    });
    const api = createApiHandler(database);

    const missingMetadata = await api(new Request('http://127.0.0.1/api/product-metadata'));
    const missingDelete = await api(deleteRequest('http://127.0.0.1/api/products/missing-fund'));
    const invalidArchiveBody = await api(patchJsonRequest('http://127.0.0.1/api/products/archived-fund/archive', {}));
    const missingArchive = await api(patchJsonRequest('http://127.0.0.1/api/products/missing-fund/archive', { archived: true }));
    const unarchive = await api(patchJsonRequest('http://127.0.0.1/api/products/unused-fund/archive', { archived: false }));
    const invalidArchivedProduct = await api(
      rawJsonRequest('http://127.0.0.1/api/products', '{"id":"bad-archived","accountId":"fund-account","name":"坏产品","kind":"off_exchange_fund","currency":"CNY","status":"open","archived":"yes"}')
    );
    const archivedLedgerEvent = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'buy-archived',
        date: '2026-06-18',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'archived-fund',
        currency: 'CNY',
        amount: 1000,
        quantity: 100
      })
    );
    const archivedOpeningImport = await api(
      jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', {
        events: [
          {
            id: 'open-archived',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'archived-fund',
            currency: 'CNY',
            quantity: 100,
            marketValue: 1000,
            costBasis: 1000,
            dataQuality: 'opening_cost_known'
          }
        ]
      })
    );
    const archivedReconcile = await api(
      jsonRequest('http://127.0.0.1/api/products/archived-fund/reconcile-position', {
        id: 'reconcile-archived',
        date: '2026-06-18',
        accountId: 'fund-account',
        currency: 'CNY',
        quantity: 100,
        marketValue: 1000,
        costBasis: 1000,
        reason: '对账'
      })
    );
    const archivedPendingConfirm = await api(jsonRequest('http://127.0.0.1/api/pending-entries/pending-archived/confirm', {}));
    const archivedRecurringPlan = await api(
      jsonRequest('http://127.0.0.1/api/recurring-plans', {
        id: 'sip-archived',
        accountId: 'fund-account',
        productId: 'archived-fund',
        amount: 1000,
        currency: 'CNY',
        frequency: 'monthly',
        nextRunDate: '2026-07-18',
        status: 'active'
      })
    );

    expect(missingMetadata.status).toBe(400);
    await expect(missingMetadata.json()).resolves.toEqual({ error: 'invalid_product_metadata', field: 'code' });
    expect(missingDelete.status).toBe(404);
    await expect(missingDelete.json()).resolves.toEqual({ error: 'not_found' });
    expect(invalidArchiveBody.status).toBe(400);
    await expect(invalidArchiveBody.json()).resolves.toEqual({ error: 'invalid_product', field: 'archived' });
    expect(missingArchive.status).toBe(404);
    await expect(missingArchive.json()).resolves.toEqual({ error: 'not_found' });
    expect(unarchive.status).toBe(200);
    await expect(unarchive.json()).resolves.toMatchObject({ product: { id: 'unused-fund', archived: false } });
    expect(invalidArchivedProduct.status).toBe(400);
    await expect(invalidArchivedProduct.json()).resolves.toEqual({ error: 'invalid_product', field: 'archived' });
    for (const response of [archivedLedgerEvent, archivedOpeningImport, archivedReconcile, archivedPendingConfirm]) {
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    }
    expect(archivedRecurringPlan.status).toBe(400);
    await expect(archivedRecurringPlan.json()).resolves.toEqual({ error: 'invalid_recurring_plan', field: 'productId' });
  });

  it('uses saved revisions for portfolio market value without treating opening cost revisions as returns', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/open-fund', {
        id: 'revision-open-fund-cost',
        reason: '期初成本录错',
        revisedAt: '2026-06-19T10:00:00.000Z',
        replacement: { marketValue: 98000, costBasis: 90000 }
      })
    );

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalMarketValue: 98000,
      totalProfit: 0,
      unrealizedProfit: 0,
      twr: 0
    });
  });

  it('calculates portfolio summary XIRR from dated cash flows', async () => {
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
    database.ledgerEvents.save({
      id: 'open-fund',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'value-fund',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      marketValue: 1200
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalProfit: 200,
      twr: 0.2,
      xirr: 0.486
    });
  });

  it('includes idle account cash in portfolio total market value without creating profit', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.ledgerEvents.save({
      id: 'deposit-idle-cash',
      date: '2026-06-18',
      type: 'deposit',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 1000
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalMarketValue: 1000,
      totalCashBalance: 1000,
      totalProfit: 0,
      xirr: 0,
      twr: 0
    });
  });

  it('keeps idle USD account cash FX movement out of portfolio summary XIRR', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'usd-account', name: '美元账户', type: 'brokerage', baseCurrency: 'USD' });
    database.ledgerEvents.save({
      id: 'deposit-idle-usd-cash',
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
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalMarketValue: 7200,
      totalCashBalance: 7200,
      totalProfit: 0,
      xirr: 0,
      twr: 0
    });
  });

  it('keeps withdrawn idle USD account cash FX movement out of portfolio summary XIRR', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'usd-account', name: '美元账户', type: 'brokerage', baseCurrency: 'USD' });
    database.ledgerEvents.save({
      id: 'deposit-idle-usd-cash',
      date: '2026-01-01',
      type: 'deposit',
      accountId: 'usd-account',
      currency: 'USD',
      amount: 1000
    });
    database.ledgerEvents.save({
      id: 'withdraw-idle-usd-cash',
      date: '2026-06-18',
      type: 'withdrawal',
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
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalMarketValue: 0,
      totalCashBalance: 0,
      totalProfit: 0,
      xirr: 0,
      twr: 0
    });
  });

  it('keeps idle USD cash FX movement out of portfolio TWR between valuation anchors', async () => {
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
        id: 'deposit-idle-usd-between-anchors',
        date: '2026-03-01',
        type: 'deposit' as const,
        accountId: 'usd-account',
        currency: 'USD' as const,
        amount: 1000
      },
      {
        id: 'withdraw-idle-usd-between-anchors',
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
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalMarketValue: 1000,
      totalCashBalance: 0,
      totalProfit: 0,
      xirr: 0,
      twr: 0
    });
  });

  it('ignores future account cash flows when calculating current portfolio XIRR', async () => {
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
    database.ledgerEvents.save({
      id: 'open-fund',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'value-fund',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      marketValue: 1200
    });
    database.ledgerEvents.save({
      id: 'future-withdrawal',
      date: '2026-07-01',
      type: 'withdrawal',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 500
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalProfit: 200,
      xirr: 0.486
    });
  });

  it('uses account deposit timing for portfolio summary XIRR when external cash flows exist', async () => {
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
    database.ledgerEvents.save({
      id: 'deposit-fund-account',
      date: '2026-01-01',
      type: 'deposit',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 1000
    });
    database.ledgerEvents.save({
      id: 'withdraw-small-cash',
      date: '2026-05-01',
      type: 'withdrawal',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 100
    });
    database.ledgerEvents.save({
      id: 'zero-deposit',
      date: '2026-05-02',
      type: 'deposit',
      accountId: 'fund-account',
      currency: 'CNY'
    });
    database.ledgerEvents.save({
      id: 'zero-withdrawal',
      date: '2026-05-03',
      type: 'withdrawal',
      accountId: 'fund-account',
      currency: 'CNY'
    });
    database.ledgerEvents.save({
      id: 'buy-fund',
      date: '2026-06-01',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 1000,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'value-fund',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      marketValue: 1200
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalProfit: 200
    });
    expect(body.xirr).toBeLessThan(1);
    expect(body.xirr).toBeGreaterThan(0.4);
  });

  it('keeps buy cash flow in portfolio XIRR when account deposits only partially fund purchases', async () => {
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
    database.ledgerEvents.save({
      id: 'deposit-partial-funding',
      date: '2026-01-01',
      type: 'deposit',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 500
    });
    database.ledgerEvents.save({
      id: 'buy-more-than-deposit',
      date: '2026-01-01',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 1000,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'amountless-legacy-buy',
      date: '2026-01-02',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      quantity: 1
    });
    database.ledgerEvents.save({
      id: 'value-partially-funded-buy',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      marketValue: 1200
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalProfit: 200,
      xirr: 0.486
    });
  });

  it('includes product redemptions in portfolio XIRR when account cash flows exist', async () => {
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
    database.ledgerEvents.save({
      id: 'deposit-fund-account',
      date: '2026-01-01',
      type: 'deposit',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 1000
    });
    database.ledgerEvents.save({
      id: 'buy-fund',
      date: '2026-01-02',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 1000,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'redeem-fund',
      date: '2026-03-01',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 400,
      quantity: 40
    });
    database.ledgerEvents.save({
      id: 'value-fund',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      marketValue: 900
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalMarketValue: 1300,
      totalCashBalance: 400,
      totalProfit: 300,
      xirr: 0.7683
    });
  });

  it('does not double count redeemed cash that is later withdrawn from the same account in portfolio XIRR', async () => {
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
    database.ledgerEvents.save({
      id: 'deposit-fund-account',
      date: '2026-01-01',
      type: 'deposit',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 1000
    });
    database.ledgerEvents.save({
      id: 'buy-fund',
      date: '2026-01-02',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 1000,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'redeem-fund',
      date: '2026-03-01',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 1200,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'withdraw-redeemed-cash',
      date: '2026-06-18',
      type: 'withdrawal',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 1200
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalMarketValue: 0,
      totalProfit: 200,
      xirr: 0.486
    });
  });

  it('keeps USD cash FX movement after a product exit out of portfolio XIRR', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'usd-account', name: '美元账户', type: 'brokerage', baseCurrency: 'USD' });
    database.products.save({
      id: 'usd-stock',
      accountId: 'usd-account',
      name: '美元股票',
      kind: 'stock',
      currency: 'USD',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'buy-usd-stock',
      date: '2026-01-01',
      type: 'buy',
      accountId: 'usd-account',
      productId: 'usd-stock',
      currency: 'USD',
      amount: 1000,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'sell-usd-stock',
      date: '2026-03-01',
      type: 'sell',
      accountId: 'usd-account',
      productId: 'usd-stock',
      currency: 'USD',
      amount: 1000,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'withdraw-usd-sale-cash',
      date: '2026-06-18',
      type: 'withdrawal',
      accountId: 'usd-account',
      currency: 'USD',
      amount: 1000
    });
    for (const [date, value] of [
      ['2026-01-01', 7.1],
      ['2026-03-01', 7.2],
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
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalMarketValue: 0,
      totalProfit: 100
    });
    expect(body.xirr).toBeGreaterThan(0.03);
    expect(body.xirr).toBeLessThan(0.04);
  });

  it('matches same-day USD withdrawals after product exits before calculating portfolio returns', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'usd-account', name: '美元账户', type: 'brokerage', baseCurrency: 'USD' });
    database.products.save({
      id: 'usd-stock',
      accountId: 'usd-account',
      name: '美元股票',
      kind: 'stock',
      currency: 'USD',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'buy-usd-stock',
      date: '2026-01-01',
      type: 'buy',
      accountId: 'usd-account',
      productId: 'usd-stock',
      currency: 'USD',
      amount: 1000,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'a-withdraw-usd-sale-cash',
      date: '2026-03-01',
      type: 'withdrawal',
      accountId: 'usd-account',
      currency: 'USD',
      amount: 1000
    });
    database.ledgerEvents.save({
      id: 'z-sell-usd-stock',
      date: '2026-03-01',
      type: 'sell',
      accountId: 'usd-account',
      productId: 'usd-stock',
      currency: 'USD',
      amount: 1000,
      quantity: 100
    });
    for (const [date, value] of [
      ['2026-01-01', 7.1],
      ['2026-03-01', 7.2]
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
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-03-01'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalMarketValue: 0,
      totalProfit: 100
    });
    expect(body.xirr).toBe(0.0904);
    expect(body.twr).toBe(0);
  });

  it('keeps retained redemption cash in ending market value without double-counting it as XIRR cash flow', async () => {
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
    database.ledgerEvents.save({
      id: 'buy-fund',
      date: '2026-01-01',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 1000,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'redeem-to-cash',
      date: '2026-06-18',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 1200,
      quantity: 100
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalMarketValue: 1200,
      totalCashBalance: 1200,
      totalProfit: 200,
      xirr: 0.486
    });
  });

  it('does not treat redeemed cash reinvested from the same account as a new external XIRR flow', async () => {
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
    database.ledgerEvents.save({
      id: 'deposit-fund-account',
      date: '2026-01-01',
      type: 'deposit',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 1000
    });
    database.ledgerEvents.save({
      id: 'initial-buy',
      date: '2026-01-02',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 1000,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'redeem-to-account-cash',
      date: '2026-03-01',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 1200,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'reinvest-redeemed-cash',
      date: '2026-04-01',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 1200,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'value-reinvested-fund',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      marketValue: 1300
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalMarketValue: 1300,
      totalProfit: 300,
      xirr: 0.7683
    });
  });

  it('matches product rotation cash in portfolio XIRR even without explicit account cash-flow records', async () => {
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
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalMarketValue: 1300,
      totalProfit: 300,
      xirr: 0.7743
    });
  });

  it('matches USD account rotation cash by original currency before converting XIRR flows to CNY', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'usd-account', name: '美元券商', type: 'brokerage', baseCurrency: 'USD' });
    database.products.save({
      id: 'usd-stock-a',
      accountId: 'usd-account',
      name: '美元股票 A',
      kind: 'stock',
      currency: 'USD',
      status: 'open'
    });
    database.products.save({
      id: 'usd-stock-b',
      accountId: 'usd-account',
      name: '美元股票 B',
      kind: 'stock',
      currency: 'USD',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'buy-usd-stock-a',
      date: '2026-01-02',
      type: 'buy',
      accountId: 'usd-account',
      productId: 'usd-stock-a',
      currency: 'USD',
      amount: 1000,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'sell-usd-stock-a',
      date: '2026-03-01',
      type: 'sell',
      accountId: 'usd-account',
      productId: 'usd-stock-a',
      currency: 'USD',
      amount: 1000,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'buy-usd-stock-b',
      date: '2026-04-01',
      type: 'buy',
      accountId: 'usd-account',
      productId: 'usd-stock-b',
      currency: 'USD',
      amount: 1000,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'value-usd-stock-b',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'usd-account',
      productId: 'usd-stock-b',
      currency: 'USD',
      marketValue: 1100
    });
    for (const [date, value] of [
      ['2026-01-02', 7.1],
      ['2026-03-01', 7.2],
      ['2026-04-01', 7.3],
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
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalMarketValue: 8140,
      totalProfit: 940,
      xirr: 0.3482
    });
  });

  it('handles legacy amountless exits while matching account cash flows for portfolio XIRR', () => {
    const xirr = calculatePortfolioXirr(
      [
        {
          id: 'deposit-account',
          date: '2026-01-01',
          type: 'deposit',
          accountId: 'fund-account',
          currency: 'CNY',
          amount: 1000
        },
        {
          id: 'legacy-amountless-redeem',
          date: '2026-03-01',
          type: 'redeem',
          accountId: 'fund-account',
          productId: 'fund-001',
          currency: 'CNY',
          quantity: 10
        }
      ],
      1200,
      '2026-06-18',
      0.2,
      []
    );

    expect(xirr).toBe(0.486);
  });

  it('handles legacy amountless product exits before account withdrawals in portfolio XIRR', () => {
    const xirr = calculatePortfolioXirr(
      [
        {
          id: 'open-legacy-exit-product',
          date: '2026-01-01',
          type: 'opening_position',
          accountId: 'fund-account',
          productId: 'legacy-exit-product',
          currency: 'CNY',
          quantity: 100,
          marketValue: 1000,
          costBasis: 1000
        },
        {
          id: 'amountless-legacy-redeem',
          date: '2026-02-01',
          type: 'redeem',
          accountId: 'fund-account',
          productId: 'legacy-exit-product',
          currency: 'CNY'
        },
        {
          id: 'withdraw-after-amountless-exit',
          date: '2026-06-18',
          type: 'withdrawal',
          accountId: 'fund-account',
          currency: 'CNY',
          amount: 100
        }
      ],
      0,
      '2026-06-18',
      0,
      []
    );

    expect(Number.isFinite(xirr)).toBe(true);
  });

  it('does not match account internal cash across different currencies', () => {
    const xirr = calculatePortfolioXirr(
      [
        {
          id: 'buy-cny-product',
          date: '2026-01-02',
          type: 'buy',
          accountId: 'mixed-legacy-account',
          productId: 'cny-product',
          currency: 'CNY',
          amount: 1000,
          quantity: 100
        },
        {
          id: 'sell-cny-product',
          date: '2026-03-01',
          type: 'sell',
          accountId: 'mixed-legacy-account',
          productId: 'cny-product',
          currency: 'CNY',
          amount: 1200,
          quantity: 100
        },
        {
          id: 'buy-usd-product',
          date: '2026-04-01',
          type: 'buy',
          accountId: 'mixed-legacy-account',
          productId: 'usd-product',
          currency: 'USD',
          amount: 1000,
          quantity: 100
        }
      ],
      9340,
      '2026-06-18',
      0,
      [
        { date: '2026-04-01', from: 'USD', to: 'CNY', rate: 7.3, source: 'fixture' },
        { date: '2026-06-18', from: 'USD', to: 'CNY', rate: 7.4, source: 'fixture' }
      ]
    );

    expect(xirr).toBe(0.6202);
  });

  it('keeps standalone withdrawals external before later unfunded buys in portfolio XIRR', () => {
    const xirr = calculatePortfolioXirr(
      [
        {
          id: 'standalone-withdrawal',
          date: '2026-01-01',
          type: 'withdrawal',
          accountId: 'fund-account',
          currency: 'CNY',
          amount: 100
        },
        {
          id: 'later-unfunded-buy',
          date: '2026-01-02',
          type: 'buy',
          accountId: 'fund-account',
          productId: 'fund-001',
          currency: 'CNY',
          amount: 1000,
          quantity: 100
        }
      ],
      1200,
      '2026-06-18',
      0,
      []
    );

    expect(xirr).toBe(0.8761);
  });

  it('matches same-day account withdrawals after product exits before calculating portfolio XIRR', async () => {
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
    database.ledgerEvents.save({
      id: 'deposit-fund-account',
      date: '2026-01-01',
      type: 'deposit',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 1000
    });
    database.ledgerEvents.save({
      id: 'buy-fund',
      date: '2026-01-02',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 1000,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'z-redeem-fund',
      date: '2026-06-18',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 1200,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'a-withdraw-redeemed-cash',
      date: '2026-06-18',
      type: 'withdrawal',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 1200
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalMarketValue: 0,
      totalProfit: 200,
      xirr: 0.486
    });
  });

  it('keeps buys in accounts without account cash flows when calculating portfolio XIRR', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.accounts.save({ id: 'broker-account', name: '华泰证券', type: 'brokerage', baseCurrency: 'CNY' });
    database.products.save({
      id: 'fund-001',
      accountId: 'fund-account',
      name: '指数基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.products.save({
      id: 'stock-001',
      accountId: 'broker-account',
      name: '股票组合',
      kind: 'stock',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'deposit-fund-account',
      date: '2026-01-01',
      type: 'deposit',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 1000
    });
    database.ledgerEvents.save({
      id: 'buy-fund',
      date: '2026-01-02',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 1000,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'value-fund',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      marketValue: 1100
    });
    database.ledgerEvents.save({
      id: 'buy-stock',
      date: '2026-01-10',
      type: 'buy',
      accountId: 'broker-account',
      productId: 'stock-001',
      currency: 'CNY',
      amount: 1000,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'value-stock',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'broker-account',
      productId: 'stock-001',
      currency: 'CNY',
      marketValue: 1200
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalProfit: 300,
      xirr: 0.3661
    });
  });

  it('calculates portfolio summary TWR independently from mid-period cash flows', async () => {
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
    database.ledgerEvents.save({
      id: 'open-fund',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'fund-001',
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
      productId: 'fund-001',
      currency: 'CNY',
      marketValue: 1100
    });
    database.ledgerEvents.save({
      id: 'additional-buy',
      date: '2026-03-01',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 1000,
      quantity: 90
    });
    database.ledgerEvents.save({
      id: 'second-valuation',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      marketValue: 2200
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalProfit: 200,
      twr: 0.1524
    });
  });

  it('treats account deposits as external cash flows for portfolio TWR after valuation anchors', async () => {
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
    database.ledgerEvents.save({
      id: 'open-fund',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'fund-001',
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
      productId: 'fund-001',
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
    database.ledgerEvents.save({
      id: 'second-valuation',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      marketValue: 1100
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalMarketValue: 2100,
      totalCashBalance: 1000,
      totalProfit: 100,
      twr: 0.1
    });
  });

  it('treats account withdrawals as external cash flows for portfolio TWR after valuation anchors', async () => {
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
    database.ledgerEvents.save({
      id: 'open-fund',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'fund-001',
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
      productId: 'fund-001',
      currency: 'CNY',
      marketValue: 1100
    });
    database.ledgerEvents.save({
      id: 'account-withdrawal',
      date: '2026-03-01',
      type: 'withdrawal',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 100
    });
    database.ledgerEvents.save({
      id: 'second-valuation',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      marketValue: 1000
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalMarketValue: 1000,
      totalCashBalance: 0,
      totalProfit: 0,
      twr: 0.1
    });
  });

  it('treats amountless account cash flows as neutral in portfolio TWR', () => {
    expect(
      calculatePortfolioTwr(
        [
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
            id: 'amountless-deposit',
            date: '2026-02-01',
            type: 'deposit',
            accountId: 'fund-account',
            currency: 'CNY'
          },
          {
            id: 'amountless-withdrawal',
            date: '2026-03-01',
            type: 'withdrawal',
            accountId: 'fund-account',
            currency: 'CNY'
          },
          {
            id: 'value-fund',
            date: '2026-06-18',
            type: 'valuation',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            marketValue: 1000
          }
        ],
        '2026-06-18',
        0,
        []
      )
    ).toBe(0);
  });

  it('orders cash product snapshots correctly when calculating portfolio returns', () => {
    const cashProductIds = new Set(['cash-cny']);
    const sameDayOpeningEvents = [
      {
        id: 'same-day-withdraw',
        date: '2026-06-18',
        type: 'withdrawal' as const,
        accountId: 'cash-account',
        currency: 'CNY' as const,
        amount: 2000
      },
      {
        id: 'same-day-open-cash',
        date: '2026-06-18',
        type: 'opening_position' as const,
        accountId: 'cash-account',
        productId: 'cash-cny',
        currency: 'CNY' as const,
        marketValue: 5000,
        costBasis: 5000
      }
    ];
    const sameDayReconciledEvents = [
      ...sameDayOpeningEvents,
      {
        id: 'same-day-deposit',
        date: '2026-06-19',
        type: 'deposit' as const,
        accountId: 'cash-account',
        currency: 'CNY' as const,
        amount: 1000
      },
      {
        id: 'same-day-reconcile-cash',
        date: '2026-06-19',
        type: 'position_reconciliation' as const,
        accountId: 'cash-account',
        productId: 'cash-cny',
        currency: 'CNY' as const,
        marketValue: 4500,
        costBasis: 4500,
        reason: '现金余额校准',
        dataQuality: 'reconciled_snapshot' as const
      }
    ];

    expect(calculatePortfolioXirr(sameDayOpeningEvents, 3000, '2026-06-18', -1, [], { cashProductIds })).toBe(-1);
    expect(calculatePortfolioTwr(sameDayOpeningEvents, '2026-06-18', 0, [], { cashProductIds })).toBe(0);
    expect(calculatePortfolioXirr(sameDayReconciledEvents, 4500, '2026-06-19', -1, [], { cashProductIds })).toBe(0);
    expect(calculatePortfolioTwr(sameDayReconciledEvents, '2026-06-19', -1, [], { cashProductIds })).toBe(0);
  });

  it('handles sparse cash product snapshots defensively in portfolio returns', () => {
    const cashProductIds = new Set(['cash-cny']);
    const sparseCashEvents = [
      {
        id: 'sparse-cash-reconcile',
        date: '2026-06-18',
        type: 'position_reconciliation' as const,
        accountId: 'cash-account',
        productId: 'cash-cny',
        currency: 'CNY' as const,
        reason: '缺少现金快照金额',
        dataQuality: 'reconciled_snapshot' as const
      },
      {
        id: 'ignored-cash-valuation',
        date: '2026-06-19',
        type: 'valuation' as const,
        accountId: 'cash-account',
        productId: 'cash-cny',
        currency: 'CNY' as const,
        marketValue: 999
      }
    ];

    expect(calculatePortfolioXirr(sparseCashEvents, 0, '2026-06-19', 0, [], { cashProductIds })).toBe(0);
    expect(calculatePortfolioTwr(sparseCashEvents, '2026-06-19', 0, [], { cashProductIds })).toBe(0);
  });

  it('treats portfolio position reconciliation as a data anchor rather than investment return', async () => {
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
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalMarketValue: 2000,
      totalProfit: 0,
      xirr: 0,
      twr: 0
    });
  });

  it('uses cost-basis-only reconciliation as a non-return adjustment in portfolio XIRR', async () => {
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
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalMarketValue: 1000,
      totalProfit: 0,
      xirr: 0
    });
  });

  it('falls back when portfolio TWR has only zero-value periods', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'zero-fund',
      accountId: 'fund-account',
      name: '零值基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'zero-open',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'zero-fund',
      currency: 'CNY'
    });
    database.ledgerEvents.save({
      id: 'zero-additional-open',
      date: '2026-02-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'zero-fund',
      currency: 'CNY'
    });
    database.ledgerEvents.save({
      id: 'zero-buy',
      date: '2026-02-02',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'zero-fund',
      currency: 'CNY'
    });
    database.ledgerEvents.save({
      id: 'zero-value',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'zero-fund',
      currency: 'CNY'
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalProfit: 0,
      twr: 0
    });
  });

  it('calculates portfolio summary XIRR from buys, redemptions, and closed summaries', async () => {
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
    database.ledgerEvents.save({
      id: 'buy-fund',
      date: '2026-01-01',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 1000,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'redeem-fund',
      date: '2026-03-01',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 300,
      quantity: 30
    });
    database.ledgerEvents.save({
      id: 'value-fund',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      marketValue: 840
    });
    database.products.save({
      id: 'closed-summary',
      accountId: 'fund-account',
      name: '建账前已清仓',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'closed'
    });
    database.ledgerEvents.save({
      id: 'closed-summary-event',
      date: '2026-02-01',
      type: 'closed_position_summary',
      accountId: 'fund-account',
      productId: 'closed-summary',
      currency: 'CNY',
      amount: 550,
      costBasis: 500
    });
    database.ledgerEvents.save({
      id: 'zero-buy',
      date: '2026-02-02',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'zero-branch-product',
      currency: 'CNY'
    });
    database.ledgerEvents.save({
      id: 'zero-opening',
      date: '2026-02-02',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'zero-branch-product',
      currency: 'CNY'
    });
    database.ledgerEvents.save({
      id: 'zero-redeem',
      date: '2026-02-03',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'zero-branch-product',
      currency: 'CNY'
    });
    database.ledgerEvents.save({
      id: 'empty-closed-summary',
      date: '2026-02-04',
      type: 'closed_position_summary',
      accountId: 'fund-account',
      productId: 'zero-branch-product',
      currency: 'CNY'
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalProfit: 190,
      twr: 0.14
    });
  });

  it('uses imported closed-position cost as the portfolio fallback return basis', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'closed-summary-only',
      accountId: 'fund-account',
      name: '只导入的已清仓基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'closed'
    });
    database.ledgerEvents.save({
      id: 'closed-summary-only-event',
      date: '2026-03-01',
      type: 'closed_position_summary',
      accountId: 'fund-account',
      productId: 'closed-summary-only',
      currency: 'CNY',
      amount: 1200,
      costBasis: 1000
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalMarketValue: 0,
      totalProfit: 200,
      xirr: 0.2,
      twr: 0.2
    });
  });

  it('converts USD holdings to CNY in portfolio summary using cached FX rates', async () => {
    database = seededDatabase();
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
      id: 'open-usd-fund',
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
      id: 'value-usd-fund',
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
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalMarketValue: 105431.36,
      totalProfit: 820,
      usedFallbackFx: false
    });
  });

  it('keeps portfolio summary usable when USD holdings are missing cached FX rates', async () => {
    database = seededDatabase();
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
      id: 'open-usd-fund',
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'usd-account',
      productId: 'usd-fund',
      currency: 'USD',
      quantity: 10,
      marketValue: 1000,
      costBasis: 900
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalMarketValue: 97511.36,
      totalProfit: 0,
      usedFallbackFx: true,
      dataQualityIssues: [
        { id: 'missing-cost' },
        {
          id: 'missing_fx_rate:USD_CNY:2026-06-18',
          type: 'missing_fx_rate',
          severity: 'error',
          productId: 'usd-fund',
          message: '缺少 USD/CNY 汇率',
          suggestedAction: '刷新 USD/CNY 汇率'
        }
      ]
    });
  });

  it('surfaces fallback FX risk when only a prior USD/CNY rate is available', async () => {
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
    database.ledgerEvents.save({
      id: 'value-usd',
      date: '2026-06-19',
      type: 'valuation',
      accountId: 'usd-account',
      productId: 'usd-fund',
      currency: 'USD',
      marketValue: 1100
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
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-19'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      totalMarketValue: 7920,
      usedFallbackFx: true,
      dataQualityIssues: [
        {
          id: 'fallback_fx:USD_CNY:2026-06-19',
          type: 'fallback_fx',
          severity: 'warning',
          message: 'fallback 汇率',
          suggestedAction: '刷新 USD/CNY 汇率'
        }
      ]
    });
  });

  it('returns monthly and yearly analytics endpoints', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const monthly = await api(new Request('http://127.0.0.1/api/analytics/monthly?asOfDate=2026-06-18'));
    const yearly = await api(new Request('http://127.0.0.1/api/analytics/yearly?year=2026&asOfDate=2026-06-18'));
    const defaultMonthly = await api(new Request('http://127.0.0.1/api/analytics/monthly'));

    await expect(monthly.json()).resolves.toMatchObject({ period: { label: '本月' }, ranking: expect.any(Array), timeSeries: expect.any(Array) });
    await expect(yearly.json()).resolves.toMatchObject({ period: { label: '2026 年' }, ranking: expect.any(Array), timeSeries: expect.any(Array) });
    await expect(defaultMonthly.json()).resolves.toMatchObject({ period: { label: '本月' } });
  });

  it('returns zero onboarding progress for empty portfolios', async () => {
    database = createAppDatabase(':memory:');
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));

    await expect(response.json()).resolves.toMatchObject({
      onboardingProgress: { confirmedProducts: 0, totalProducts: 0, percent: 0 }
    });
  });

  it('does not count account-level cash flows as confirmed products', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.ledgerEvents.save({
      id: 'account-deposit',
      date: '2026-06-18',
      type: 'deposit',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 1000
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));

    await expect(response.json()).resolves.toMatchObject({
      onboardingProgress: { confirmedProducts: 0, totalProducts: 0, percent: 0 }
    });
  });

  it('does not count orphan legacy ledger product ids as confirmed visible products', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.ledgerEvents.save({
      id: 'orphan-open',
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'orphan-product',
      currency: 'CNY',
      quantity: 1,
      marketValue: 1000,
      costBasis: 900
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));

    await expect(response.json()).resolves.toMatchObject({
      onboardingProgress: { confirmedProducts: 0, totalProducts: 0, percent: 0 }
    });
  });

  it('counts onboarding progress only from product events on or before the summary date', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'future-fund',
      accountId: 'fund-account',
      name: '未来建账基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'future-open',
      date: '2026-06-19',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'future-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 900
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));

    await expect(response.json()).resolves.toMatchObject({
      totalMarketValue: 0,
      onboardingProgress: { confirmedProducts: 0, totalProducts: 1, percent: 0 }
    });
  });

  it('keeps closed products in record-detail product choices after open products', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/products'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.products.map((product: { id: string }) => product.id)).toEqual(['fund-001', 'closed-fund']);
  });

  it('derives product list status from ledger state without future events', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'ledger-closed-fund',
      accountId: 'fund-account',
      name: '账本已清仓基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.products.save({
      id: 'future-closed-fund',
      accountId: 'fund-account',
      name: '未来清仓基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.products.save({
      id: 'never-recorded-fund',
      accountId: 'fund-account',
      name: '未记录基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    for (const event of [
      {
        id: 'open-ledger-closed',
        date: '2026-01-01',
        type: 'opening_position' as const,
        accountId: 'fund-account',
        productId: 'ledger-closed-fund',
        currency: 'CNY' as const,
        quantity: 100,
        marketValue: 1000,
        costBasis: 1000
      },
      {
        id: 'redeem-ledger-closed',
        date: '2026-06-18',
        type: 'redeem' as const,
        accountId: 'fund-account',
        productId: 'ledger-closed-fund',
        currency: 'CNY' as const,
        amount: 1000,
        quantity: 100
      },
      {
        id: 'open-future-closed',
        date: '2026-01-01',
        type: 'opening_position' as const,
        accountId: 'fund-account',
        productId: 'future-closed-fund',
        currency: 'CNY' as const,
        quantity: 100,
        marketValue: 1000,
        costBasis: 1000
      },
      {
        id: 'future-redeem',
        date: '2026-06-30',
        type: 'redeem' as const,
        accountId: 'fund-account',
        productId: 'future-closed-fund',
        currency: 'CNY' as const,
        amount: 1000,
        quantity: 100
      }
    ]) {
      database.ledgerEvents.save(event);
    }
    const api = createApiHandler(database, { now: () => '2026-06-18T10:00:00.000Z' });

    const response = await api(new Request('http://127.0.0.1/api/products'));
    const body = await response.json();

    expect(body.products).toMatchObject([
      { id: 'future-closed-fund', status: 'open' },
      { id: 'never-recorded-fund', status: 'open' },
      { id: 'ledger-closed-fund', status: 'closed' }
    ]);
  });

  it('derives cash product list status from account cash balance', async () => {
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
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'cash-account',
      productId: 'cash-cny',
      currency: 'CNY',
      marketValue: 5000,
      costBasis: 5000,
      dataQuality: 'opening_cost_known'
    });
    database.ledgerEvents.save({
      id: 'withdraw-all-cash',
      date: '2026-06-19',
      type: 'withdrawal',
      accountId: 'cash-account',
      currency: 'CNY',
      amount: 5000
    });
    const api = createApiHandler(database, { now: () => '2026-06-19T10:00:00.000Z' });

    const response = await api(new Request('http://127.0.0.1/api/products'));
    const body = await response.json();

    expect(body.products).toMatchObject([
      { id: 'cash-cny', status: 'closed' }
    ]);
  });

  it('keeps cash product list status open while account cash remains positive', async () => {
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
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'cash-account',
      productId: 'cash-cny',
      currency: 'CNY',
      marketValue: 5000,
      costBasis: 5000,
      dataQuality: 'opening_cost_known'
    });
    database.ledgerEvents.save({
      id: 'withdraw-partial-cash',
      date: '2026-06-19',
      type: 'withdrawal',
      accountId: 'cash-account',
      currency: 'CNY',
      amount: 2000
    });
    const api = createApiHandler(database, { now: () => '2026-06-19T10:00:00.000Z' });

    const response = await api(new Request('http://127.0.0.1/api/products'));
    const body = await response.json();

    expect(body.products).toMatchObject([
      { id: 'cash-cny', status: 'open' }
    ]);
  });

  it('orders cash product list status snapshots around same-day account cash flows', async () => {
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
      id: 'same-day-withdraw',
      date: '2026-06-18',
      type: 'withdrawal',
      accountId: 'cash-account',
      currency: 'CNY',
      amount: 2000
    });
    database.ledgerEvents.save({
      id: 'same-day-open-cash',
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'cash-account',
      productId: 'cash-cny',
      currency: 'CNY',
      marketValue: 5000,
      costBasis: 5000
    });
    database.ledgerEvents.save({
      id: 'same-day-deposit',
      date: '2026-06-19',
      type: 'deposit',
      accountId: 'cash-account',
      currency: 'CNY',
      amount: 1000
    });
    database.ledgerEvents.save({
      id: 'same-day-ignored-valuation',
      date: '2026-06-19',
      type: 'valuation',
      accountId: 'cash-account',
      productId: 'cash-cny',
      currency: 'CNY',
      marketValue: 999
    });
    database.ledgerEvents.save({
      id: 'same-day-reconcile-cash',
      date: '2026-06-19',
      type: 'position_reconciliation',
      accountId: 'cash-account',
      productId: 'cash-cny',
      currency: 'CNY',
      marketValue: 0,
      costBasis: 0,
      reason: '现金清零校准',
      dataQuality: 'reconciled_snapshot'
    });
    const api = createApiHandler(database, { now: () => '2026-06-19T10:00:00.000Z' });

    const response = await api(new Request('http://127.0.0.1/api/products'));
    const body = await response.json();

    expect(body.products).toMatchObject([
      { id: 'cash-cny', status: 'closed' }
    ]);
  });

  it('ignores unrelated account cash flows when deriving cash product list status', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'cash-account', name: '现金账户', type: 'cash', baseCurrency: 'CNY' });
    database.accounts.save({ id: 'other-account', name: '其他账户', type: 'cash', baseCurrency: 'CNY' });
    database.products.save({
      id: 'cash-cny',
      accountId: 'cash-account',
      name: '账户现金',
      kind: 'cash',
      currency: 'CNY',
      status: 'open'
    });
    database.products.save({
      id: 'other-cash',
      accountId: 'other-account',
      name: '其他现金',
      kind: 'cash',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-cash-cny',
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'cash-account',
      productId: 'cash-cny',
      currency: 'CNY',
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'other-account-withdraw',
      date: '2026-06-19',
      type: 'withdrawal',
      accountId: 'other-account',
      currency: 'CNY',
      amount: 1000
    });
    database.ledgerEvents.save({
      id: 'same-account-usd-withdraw',
      date: '2026-06-19',
      type: 'withdrawal',
      accountId: 'cash-account',
      currency: 'USD',
      amount: 1000
    });
    database.ledgerEvents.save({
      id: 'same-account-amountless-deposit',
      date: '2026-06-19',
      type: 'deposit',
      accountId: 'cash-account',
      currency: 'CNY'
    });
    const api = createApiHandler(database, { now: () => '2026-06-19T10:00:00.000Z' });

    const response = await api(new Request('http://127.0.0.1/api/products'));
    const body = await response.json();

    expect(body.products).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'cash-cny', status: 'open' })
      ])
    );
  });

  it('treats sparse cash product list status records as zero balance', async () => {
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
      id: 'sparse-open-cash',
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'cash-account',
      productId: 'cash-cny',
      currency: 'CNY'
    });
    database.ledgerEvents.save({
      id: 'sparse-cash-withdrawal',
      date: '2026-06-19',
      type: 'withdrawal',
      accountId: 'cash-account',
      currency: 'CNY'
    });
    const api = createApiHandler(database, { now: () => '2026-06-19T10:00:00.000Z' });

    const response = await api(new Request('http://127.0.0.1/api/products'));
    const body = await response.json();

    expect(body.products).toMatchObject([
      { id: 'cash-cny', status: 'closed' }
    ]);
  });

  it('derives foreign-currency cash product list status without requiring FX rates', async () => {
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
    const api = createApiHandler(database, { now: () => '2026-06-19T10:00:00.000Z' });

    const response = await api(new Request('http://127.0.0.1/api/products'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.products).toMatchObject([
      { id: 'cash-usd', status: 'open' }
    ]);
  });

  it('creates accounts and products through API', async () => {
    database = createAppDatabase(':memory:');
    const api = createApiHandler(database);

    const accountResponse = await api(
      jsonRequest('http://127.0.0.1/api/accounts', {
        id: 'broker',
        name: '华泰证券',
        type: 'brokerage',
        baseCurrency: 'CNY',
        defaultFeeRule: 'brokerage_0.03%'
      })
    );
    const productResponse = await api(
      jsonRequest('http://127.0.0.1/api/products', {
        id: 'stock-001',
        accountId: 'broker',
        name: '贵州茅台',
        kind: 'stock',
        currency: 'CNY',
        status: 'open',
        code: '600519',
        market: 'SSE',
        valuationSource: 'auto',
        providerSymbol: 'SSE:600519',
        feeRule: 'manual_net'
      })
    );

    expect(accountResponse.status).toBe(201);
    await expect(accountResponse.clone().json()).resolves.toMatchObject({ account: { id: 'broker', defaultFeeRule: 'brokerage_0.03%' } });
    expect(productResponse.status).toBe(201);
    expect(database.accounts.list()).toMatchObject([{ id: 'broker', name: '华泰证券', defaultFeeRule: 'brokerage_0.03%' }]);
    expect(database.products.listForRecordDetails()).toMatchObject([
      { id: 'stock-001', name: '贵州茅台', kind: 'stock', code: '600519', market: 'SSE', valuationSource: 'auto', providerSymbol: 'SSE:600519', feeRule: 'manual_net' }
    ]);
  });

  it('updates existing accounts through API without creating a duplicate account', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({
      id: 'broker',
      name: '华泰证券',
      type: 'brokerage',
      baseCurrency: 'CNY',
      defaultFundFeeRule: 'fund_channel_0.12%',
      defaultStockFeeRule: 'brokerage_0.03%'
    });
    const api = createApiHandler(database);

    const response = await api(
      patchJsonRequest('http://127.0.0.1/api/accounts/broker', {
        id: 'broker',
        name: '华泰证券账户',
        type: 'brokerage',
        baseCurrency: 'CNY',
        defaultFundFeeRule: 'custom_rate',
        defaultFundFeeRate: 0.0015,
        defaultStockFeeRule: 'custom_rate',
        defaultStockFeeRate: 0.00025
      })
    );

    expect(response.status).toBe(200);
    await expect(response.clone().json()).resolves.toMatchObject({
      account: {
        id: 'broker',
        defaultFundFeeRule: 'custom_rate',
        defaultFundFeeRate: 0.0015,
        defaultStockFeeRule: 'custom_rate',
        defaultStockFeeRate: 0.00025
      }
    });
    expect(database.accounts.list()).toEqual([
      {
        id: 'broker',
        name: '华泰证券账户',
        type: 'brokerage',
        baseCurrency: 'CNY',
        defaultFeeRule: 'custom_rate',
        defaultFundFeeRule: 'custom_rate',
        defaultFundFeeRate: 0.0015,
        defaultStockFeeRule: 'custom_rate',
        defaultStockFeeRate: 0.00025
      }
    ]);
  });

  it('rejects invalid account update requests and invalid ledger fee snapshots', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'broker', name: '华泰证券', type: 'brokerage', baseCurrency: 'CNY' });
    database.products.save({ id: 'stock-001', accountId: 'broker', name: '贵州茅台', kind: 'stock', currency: 'CNY', status: 'open' });
    const api = createApiHandler(database);

    const mismatchedId = await api(patchJsonRequest('http://127.0.0.1/api/accounts/broker', { id: 'other', name: 'x', type: 'brokerage', baseCurrency: 'CNY' }));
    const missingAccount = await api(patchJsonRequest('http://127.0.0.1/api/accounts/missing', { id: 'missing', name: 'x', type: 'brokerage', baseCurrency: 'CNY' }));
    const invalidFundFee = await api(patchJsonRequest('http://127.0.0.1/api/accounts/broker', { id: 'broker', name: 'x', type: 'brokerage', baseCurrency: 'CNY', defaultFundFeeRule: 'bad' }));
    const invalidStockFeeRate = await api(patchJsonRequest('http://127.0.0.1/api/accounts/broker', { id: 'broker', name: 'x', type: 'brokerage', baseCurrency: 'CNY', defaultStockFeeRule: 'custom_rate' }));
    const invalidLedgerFeeRule = await api(jsonRequest('http://127.0.0.1/api/ledger-events', { id: 'bad-fee-rule', date: '2026-06-19', type: 'buy', accountId: 'broker', productId: 'stock-001', currency: 'CNY', amount: 1000, quantity: 1, feeRule: 'bad' }));
    const invalidLedgerFeeRate = await api(jsonRequest('http://127.0.0.1/api/ledger-events', { id: 'bad-fee-rate', date: '2026-06-19', type: 'buy', accountId: 'broker', productId: 'stock-001', currency: 'CNY', amount: 1000, quantity: 1, feeRule: 'custom_rate' }));
    const invalidLedgerFeeAmount = await api(jsonRequest('http://127.0.0.1/api/ledger-events', { id: 'bad-fee-amount', date: '2026-06-19', type: 'buy', accountId: 'broker', productId: 'stock-001', currency: 'CNY', amount: 1000, quantity: 1, feeAmount: -1 }));

    await expect(mismatchedId.json()).resolves.toEqual({ error: 'invalid_account', field: 'id' });
    await expect(missingAccount.json()).resolves.toEqual({ error: 'invalid_account', field: 'id' });
    await expect(invalidFundFee.json()).resolves.toEqual({ error: 'invalid_account', field: 'defaultFundFeeRule' });
    await expect(invalidStockFeeRate.json()).resolves.toEqual({ error: 'invalid_account', field: 'defaultStockFeeRate' });
    await expect(invalidLedgerFeeRule.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'feeRule' });
    await expect(invalidLedgerFeeRate.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'feeRate' });
    await expect(invalidLedgerFeeAmount.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'feeAmount' });
  });

  it('rejects invalid accounts and products before they enter record workflows', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'broker', name: '华泰证券', type: 'brokerage', baseCurrency: 'CNY' });
    const api = createApiHandler(database);
    const cases: Array<[Request, string, string]> = [
      [
        jsonRequest('http://127.0.0.1/api/accounts', {
          id: '',
          name: '空账户',
          type: 'brokerage',
          baseCurrency: 'CNY'
        }),
        'invalid_account',
        'id'
      ],
      [
        jsonRequest('http://127.0.0.1/api/accounts', {
          id: 'crypto-account',
          name: '加密账户',
          type: 'crypto',
          baseCurrency: 'CNY'
        }),
        'invalid_account',
        'type'
      ],
      [
        jsonRequest('http://127.0.0.1/api/accounts', {
          id: 'blank-name-account',
          name: '',
          type: 'brokerage',
          baseCurrency: 'CNY'
        }),
        'invalid_account',
        'name'
      ],
      [
        jsonRequest('http://127.0.0.1/api/accounts', {
          id: 'eur-account',
          name: '欧元账户',
          type: 'brokerage',
          baseCurrency: 'EUR'
        }),
        'invalid_account',
        'baseCurrency'
      ],
      [
        jsonRequest('http://127.0.0.1/api/accounts', {
          id: 'bad-fee-account',
          name: '坏费率账户',
          type: 'brokerage',
          baseCurrency: 'CNY',
          defaultFeeRule: 'free'
        }),
        'invalid_account',
        'defaultFeeRule'
      ],
      [
        jsonRequest('http://127.0.0.1/api/accounts', {
          id: 'bad-stock-fee-account',
          name: '坏股票费率账户',
          type: 'brokerage',
          baseCurrency: 'CNY',
          defaultStockFeeRule: 'free'
        }),
        'invalid_account',
        'defaultStockFeeRule'
      ],
      [
        jsonRequest('http://127.0.0.1/api/accounts', {
          id: 'bad-fund-custom-rate-account',
          name: '坏基金自定义费率账户',
          type: 'brokerage',
          baseCurrency: 'CNY',
          defaultFundFeeRule: 'custom_rate',
          defaultFundFeeRate: -0.1
        }),
        'invalid_account',
        'defaultFundFeeRate'
      ],
      [
        jsonRequest('http://127.0.0.1/api/products', {
          id: '',
          accountId: 'broker',
          name: '空产品',
          kind: 'stock',
          currency: 'CNY',
          status: 'open'
        }),
        'invalid_product',
        'id'
      ],
      [
        jsonRequest('http://127.0.0.1/api/products', {
          id: 'missing-account-product',
          accountId: 'missing-account',
          name: '账户不存在产品',
          kind: 'stock',
          currency: 'CNY',
          status: 'open'
        }),
        'invalid_product',
        'accountId'
      ],
      [
        jsonRequest('http://127.0.0.1/api/products', {
          id: 'blank-name-product',
          accountId: 'broker',
          name: '',
          kind: 'stock',
          currency: 'CNY',
          status: 'open'
        }),
        'invalid_product',
        'name'
      ],
      [
        jsonRequest('http://127.0.0.1/api/products', {
          id: 'bad-kind-product',
          accountId: 'broker',
          name: '坏类型产品',
          kind: 'crypto',
          currency: 'CNY',
          status: 'open'
        }),
        'invalid_product',
        'kind'
      ],
      [
        jsonRequest('http://127.0.0.1/api/products', {
          id: 'bad-currency-product',
          accountId: 'broker',
          name: '坏币种产品',
          kind: 'stock',
          currency: 'EUR',
          status: 'open'
        }),
        'invalid_product',
        'currency'
      ],
      [
        jsonRequest('http://127.0.0.1/api/products', {
          id: 'account-currency-mismatch-product',
          accountId: 'broker',
          name: '账户币种错配产品',
          kind: 'stock',
          currency: 'USD',
          status: 'open'
        }),
        'invalid_product',
        'currency'
      ],
      [
        jsonRequest('http://127.0.0.1/api/products', {
          id: 'bad-status-product',
          accountId: 'broker',
          name: '坏状态产品',
          kind: 'stock',
          currency: 'CNY',
          status: 'archived'
        }),
        'invalid_product',
        'status'
      ],
      [
        jsonRequest('http://127.0.0.1/api/products', {
          id: 'missing-auto-code-product',
          accountId: 'broker',
          name: '缺少代码产品',
          kind: 'stock',
          currency: 'CNY',
          status: 'open',
          valuationSource: 'auto',
          market: 'SSE'
        }),
        'invalid_product',
        'code'
      ],
      [
        jsonRequest('http://127.0.0.1/api/products', {
          id: 'missing-auto-etf-code-product',
          accountId: 'broker',
          name: '缺少 ETF 代码产品',
          kind: 'exchange_traded_fund',
          currency: 'CNY',
          status: 'open',
          valuationSource: 'auto',
          market: 'SSE'
        }),
        'invalid_product',
        'code'
      ],
      [
        jsonRequest('http://127.0.0.1/api/products', {
          id: 'missing-auto-fund-code-product',
          accountId: 'broker',
          name: '缺少基金代码产品',
          kind: 'off_exchange_fund',
          currency: 'CNY',
          status: 'open',
          valuationSource: 'auto',
          market: 'CN_FUND'
        }),
        'invalid_product',
        'code'
      ],
      [
        jsonRequest('http://127.0.0.1/api/products', {
          id: 'bad-market-product',
          accountId: 'broker',
          name: '坏市场产品',
          kind: 'stock',
          currency: 'CNY',
          status: 'open',
          code: '600519',
          market: 'A_SHARE',
          valuationSource: 'auto'
        }),
        'invalid_product',
        'market'
      ],
      [
        jsonRequest('http://127.0.0.1/api/products', {
          id: 'bad-valuation-source-product',
          accountId: 'broker',
          name: '坏估值来源产品',
          kind: 'stock',
          currency: 'CNY',
          status: 'open',
          code: '600519',
          market: 'SSE',
          valuationSource: 'realtime'
        }),
        'invalid_product',
        'valuationSource'
      ],
      [
        jsonRequest('http://127.0.0.1/api/products', {
          id: 'missing-auto-market-product',
          accountId: 'broker',
          name: '缺少市场产品',
          kind: 'stock',
          currency: 'CNY',
          status: 'open',
          code: '600519',
          valuationSource: 'auto'
        }),
        'invalid_product',
        'market'
      ],
      [
        jsonRequest('http://127.0.0.1/api/products', {
          id: 'bad-product-fee',
          accountId: 'broker',
          name: '坏产品费率',
          kind: 'stock',
          currency: 'CNY',
          status: 'open',
          code: '600519',
          market: 'SSE',
          valuationSource: 'auto',
          feeRule: 'free'
        }),
        'invalid_product',
        'feeRule'
      ],
      [
        jsonRequest('http://127.0.0.1/api/products', {
          id: 'bad-product-fee-rate',
          accountId: 'broker',
          name: '坏产品自定义费率',
          kind: 'stock',
          currency: 'CNY',
          status: 'open',
          code: '600519',
          market: 'SSE',
          valuationSource: 'auto',
          feeRule: 'custom_rate',
          feeRate: -0.01
        }),
        'invalid_product',
        'feeRate'
      ]
    ];

    for (const [request, error, field] of cases) {
      const response = await api(request);

      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({ error, field });
    }
    expect(database.accounts.list()).toEqual([
      {
        id: 'broker',
        name: '华泰证券',
        type: 'brokerage',
        baseCurrency: 'CNY',
        defaultFeeRule: 'fund_channel_0.12%',
        defaultFundFeeRule: 'fund_channel_0.12%',
        defaultFundFeeRate: undefined,
        defaultStockFeeRule: 'brokerage_0.03%',
        defaultStockFeeRate: undefined
      }
    ]);
    expect(database.products.listForRecordDetails()).toEqual([]);
  });

  it('rejects duplicate account and product creation ids instead of overwriting master data', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'broker', name: '华泰证券', type: 'brokerage', baseCurrency: 'CNY' });
    database.products.save({
      id: 'stock-001',
      accountId: 'broker',
      name: '贵州茅台',
      kind: 'stock',
      currency: 'CNY',
      status: 'open'
    });
    const api = createApiHandler(database);

    const duplicateAccount = await api(
      jsonRequest('http://127.0.0.1/api/accounts', {
        id: 'broker',
        name: '覆盖后的账户名',
        type: 'cash',
        baseCurrency: 'USD'
      })
    );
    const duplicateProduct = await api(
      jsonRequest('http://127.0.0.1/api/products', {
        id: 'stock-001',
        accountId: 'broker',
        name: '覆盖后的产品名',
        kind: 'bank_wealth',
        currency: 'CNY',
        status: 'closed'
      })
    );

    expect(duplicateAccount.status).toBe(400);
    expect(duplicateProduct.status).toBe(400);
    await expect(duplicateAccount.json()).resolves.toEqual({ error: 'invalid_account', field: 'id' });
    await expect(duplicateProduct.json()).resolves.toEqual({ error: 'invalid_product', field: 'id' });
    expect(database.accounts.list()).toEqual([
      {
        id: 'broker',
        name: '华泰证券',
        type: 'brokerage',
        baseCurrency: 'CNY',
        defaultFeeRule: 'fund_channel_0.12%',
        defaultFundFeeRule: 'fund_channel_0.12%',
        defaultFundFeeRate: undefined,
        defaultStockFeeRule: 'brokerage_0.03%',
        defaultStockFeeRate: undefined
      }
    ]);
    expect(database.products.listForRecordDetails()).toMatchObject([{ id: 'stock-001', name: '贵州茅台', kind: 'stock', status: 'open' }]);
  });

  it('lists accounts through API for account-level cash-flow entry', async () => {
    database = createAppDatabase(':memory:');
    const api = createApiHandler(database);
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });

    const response = await api(new Request('http://127.0.0.1/api/accounts'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.accounts).toEqual([
      {
        id: 'fund-account',
        name: '天天基金',
        type: 'fund_platform',
        baseCurrency: 'CNY',
        defaultFeeRule: 'fund_channel_0.12%',
        defaultFundFeeRule: 'fund_channel_0.12%',
        defaultStockFeeRule: 'fund_channel_0.12%'
      }
    ]);
  });

  it('returns operation details for a selected product', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/products/fund-001/ledger-events'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.events).toMatchObject([
      { id: 'open-fund', type: 'opening_position', productId: 'fund-001' }
    ]);
  });

  it('validates whether a product can receive a valuation snapshot', async () => {
    database = seededDatabase();
    const api = createApiHandler(database, { now: () => '2026-06-19T09:00:00.000Z' });

    const readyResponse = await api(new Request('http://127.0.0.1/api/products/fund-001/valuation-readiness?date=2026-06-18'));
    const readyBody = await readyResponse.json();

    expect(readyResponse.status).toBe(200);
    expect(readyBody).toMatchObject({
      productId: 'fund-001',
      date: '2026-06-18',
      ready: true,
      reasons: [],
      lastRecordedEvent: { id: 'open-fund', type: 'opening_position' }
    });

    await expect(api(new Request('http://127.0.0.1/api/products/fund-001/valuation-readiness')).then((response) => response.json())).resolves.toMatchObject({
      date: '2026-06-19',
      ready: true
    });
  });

  it('blocks valuation snapshots when cash-flow prerequisites are missing', async () => {
    database = seededDatabase();
    database.products.save({
      id: 'new-fund',
      accountId: 'fund-account',
      name: '未建账基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.pendingEntries.save({
      id: 'pending-valuation-blocker',
      planId: 'sip',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'sip-buy',
        date: '2026-06-18',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000,
        quantity: 900
      }
    });
    const api = createApiHandler(database);

    const pendingResponse = await api(new Request('http://127.0.0.1/api/products/fund-001/valuation-readiness?date=2026-06-18'));
    const pendingBody = await pendingResponse.json();
    const missingAnchorResponse = await api(new Request('http://127.0.0.1/api/products/new-fund/valuation-readiness?date=2026-06-18'));
    const missingAnchorBody = await missingAnchorResponse.json();

    expect(pendingBody).toMatchObject({
      ready: false,
      blockingPendingEntryIds: ['pending-valuation-blocker'],
      reasons: ['存在 1 笔待确认记录，请先确认或拒绝后再登记估值。']
    });
    expect(missingAnchorBody).toMatchObject({
      ready: false,
      blockingPendingEntryIds: [],
      reasons: ['该产品还没有期初、买入或校准记录，不能直接登记估值。']
    });
  });

  it('blocks valuation snapshots for cash products', async () => {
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
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'cash-account',
      productId: 'cash-cny',
      currency: 'CNY',
      marketValue: 5000,
      costBasis: 5000,
      dataQuality: 'opening_cost_known'
    });
    const api = createApiHandler(database);

    const readinessResponse = await api(new Request('http://127.0.0.1/api/products/cash-cny/valuation-readiness?date=2026-06-18'));
    const readinessBody = await readinessResponse.json();
    const directResponse = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'cash-valuation',
        date: '2026-06-18',
        type: 'valuation',
        accountId: 'cash-account',
        productId: 'cash-cny',
        currency: 'CNY',
        marketValue: 5000
      })
    );

    expect(readinessBody).toMatchObject({
      ready: false,
      reasons: ['现金类产品不需要登记估值；请使用入金或出金记录账户现金变化。']
    });
    expect(directResponse.status).toBe(400);
    await expect(directResponse.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toContain('cash-valuation');
  });

  it('allows cash position reconciliation without quantity and keeps it profit-neutral', async () => {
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
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'cash-account',
      productId: 'cash-cny',
      currency: 'CNY',
      marketValue: 5000,
      costBasis: 5000,
      dataQuality: 'opening_cost_known'
    });
    const api = createApiHandler(database);

    const reconcileResponse = await api(
      jsonRequest('http://127.0.0.1/api/products/cash-cny/reconcile-position', {
        id: 'reconcile-cash-cny',
        date: '2026-06-19',
        accountId: 'cash-account',
        currency: 'CNY',
        quantity: 999,
        marketValue: 6000,
        costBasis: 3000,
        reason: '现金余额对账'
      })
    );
    const summaryResponse = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-19'));

    expect(reconcileResponse.status).toBe(201);
    expect(database.ledgerEvents.listByProduct('cash-cny')).toMatchObject([
      { id: 'open-cash-cny' },
      {
        id: 'reconcile-cash-cny',
        quantity: undefined,
        marketValue: 6000,
        costBasis: 6000,
        dataQuality: 'reconciled_snapshot'
      }
    ]);
    await expect(summaryResponse.json()).resolves.toMatchObject({
      totalMarketValue: 6000,
      totalProfit: 0
    });
  });

  it('keeps revised cash reconciliation values profit-neutral', async () => {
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
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'cash-account',
      productId: 'cash-cny',
      currency: 'CNY',
      marketValue: 5000,
      costBasis: 5000,
      dataQuality: 'opening_cost_known'
    });
    database.ledgerEvents.save({
      id: 'reconcile-cash-cny',
      date: '2026-06-19',
      type: 'position_reconciliation',
      accountId: 'cash-account',
      productId: 'cash-cny',
      currency: 'CNY',
      marketValue: 6000,
      costBasis: 6000,
      dataQuality: 'reconciled_snapshot',
      reason: '现金余额对账'
    });
    const api = createApiHandler(database);

    const revisionResponse = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/reconcile-cash-cny', {
        id: 'revision-reconcile-cash-cny',
        reason: '现金校准金额录错',
        revisedAt: '2026-06-20T10:00:00.000Z',
        replacement: { marketValue: 7000 }
      })
    );
    const summaryResponse = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-20'));

    expect(revisionResponse.status).toBe(200);
    expect(database.revisions.listByEvent('reconcile-cash-cny')).toMatchObject([
      {
        id: 'revision-reconcile-cash-cny',
        replacement: {
          marketValue: 7000,
          costBasis: 7000,
          dataQuality: 'reconciled_snapshot'
        }
      }
    ]);
    await expect(summaryResponse.json()).resolves.toMatchObject({
      totalMarketValue: 7000,
      totalProfit: 0
    });
  });

  it('applies account withdrawals against cash opening balances in portfolio summary', async () => {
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
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'cash-account',
      productId: 'cash-cny',
      currency: 'CNY',
      marketValue: 5000,
      costBasis: 5000,
      dataQuality: 'opening_cost_known'
    });
    database.ledgerEvents.save({
      id: 'withdraw-cash-account',
      date: '2026-06-19',
      type: 'withdrawal',
      accountId: 'cash-account',
      currency: 'CNY',
      amount: 2000
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-19'));

    await expect(response.json()).resolves.toMatchObject({
      totalMarketValue: 3000,
      totalCashBalance: 3000,
      totalProfit: 0,
      xirr: 0,
      twr: 0
    });
  });

  it('blocks valuation readiness when same-account pending cash flows are unresolved', async () => {
    database = seededDatabase();
    database.pendingEntries.save({
      id: 'pending-account-deposit-before-valuation',
      planId: 'manual-account-flow',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'pending-account-deposit-ledger',
        date: '2026-06-18',
        type: 'deposit',
        accountId: 'fund-account',
        currency: 'CNY',
        amount: 1000
      }
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/products/fund-001/valuation-readiness?date=2026-06-18'));
    const body = await response.json();

    expect(body).toMatchObject({
      ready: false,
      blockingPendingEntryIds: ['pending-account-deposit-before-valuation'],
      reasons: ['存在 1 笔待确认现金流，请先确认或拒绝后再登记估值。']
    });
  });

  it('reports missing product metadata before valuation readiness checks other blockers', async () => {
    database = seededDatabase();
    database.ledgerEvents.save({
      id: 'committed-account-deposit-without-product',
      date: '2026-06-18',
      type: 'deposit',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 1000
    });
    database.pendingEntries.save({
      id: 'pending-account-deposit-without-product',
      planId: 'manual-account-flow',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'pending-account-deposit-without-product-ledger',
        date: '2026-06-18',
        type: 'deposit',
        accountId: 'fund-account',
        currency: 'CNY',
        amount: 1000
      }
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/products/missing-product/valuation-readiness?date=2026-06-18'));
    const body = await response.json();

    expect(body).toMatchObject({
      ready: false,
      blockingPendingEntryIds: [],
      reasons: ['缺少产品资料，不能登记估值；请先补充产品资料或清理孤儿流水。']
    });
  });

  it('does not block valuation readiness for pending cash flows in other accounts', async () => {
    database = seededDatabase();
    database.accounts.save({ id: 'broker', name: '华泰证券', type: 'brokerage', baseCurrency: 'CNY' });
    database.ledgerEvents.save({
      id: 'committed-other-account-deposit',
      date: '2026-06-18',
      type: 'deposit',
      accountId: 'broker',
      currency: 'CNY',
      amount: 1000
    });
    database.ledgerEvents.save({
      id: 'committed-same-account-other-date-deposit',
      date: '2026-06-17',
      type: 'deposit',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 1000
    });
    database.pendingEntries.save({
      id: 'pending-other-account-deposit',
      planId: 'manual-account-flow',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'pending-other-account-deposit-ledger',
        date: '2026-06-18',
        type: 'deposit',
        accountId: 'broker',
        currency: 'CNY',
        amount: 1000
      }
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/products/fund-001/valuation-readiness?date=2026-06-18'));
    const body = await response.json();

    expect(body).toMatchObject({
      ready: true,
      blockingPendingEntryIds: [],
      reasons: []
    });
  });

  it('blocks valuation readiness for same-account pending withdrawals', async () => {
    database = seededDatabase();
    database.pendingEntries.save({
      id: 'pending-account-withdrawal-before-valuation',
      planId: 'manual-account-flow',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'pending-account-withdrawal-ledger',
        date: '2026-06-18',
        type: 'withdrawal',
        accountId: 'fund-account',
        currency: 'CNY',
        amount: 1000
      }
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/products/fund-001/valuation-readiness?date=2026-06-18'));
    const body = await response.json();

    expect(body).toMatchObject({
      ready: false,
      blockingPendingEntryIds: ['pending-account-withdrawal-before-valuation'],
      reasons: ['存在 1 笔待确认现金流，请先确认或拒绝后再登记估值。']
    });
  });

  it('blocks valuation readiness when same-day committed cash flows or trades exist', async () => {
    database = seededDatabase();
    database.ledgerEvents.save({
      id: 'same-day-buy-before-valuation',
      date: '2026-06-18',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 1000,
      quantity: 900
    });
    database.ledgerEvents.save({
      id: 'same-day-deposit-before-valuation',
      date: '2026-06-18',
      type: 'deposit',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 1000
    });
    database.ledgerEvents.save({
      id: 'same-day-withdrawal-before-valuation',
      date: '2026-06-18',
      type: 'withdrawal',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 500
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/products/fund-001/valuation-readiness?date=2026-06-18'));
    const body = await response.json();

    expect(body).toMatchObject({
      ready: false,
      reasons: [
        '该日期已有 1 笔产品交易，请把估值日期调整到无买入/卖出/赎回的日期，或先核对交易后的真实市值。',
        '该日期已有 2 笔账户现金流，请把估值日期调整到无入金/出金的日期，或先核对现金流后的真实市值。'
      ]
    });
  });

  it('blocks valuation readiness when same-day committed state anchors exist', async () => {
    database = seededDatabase();
    database.ledgerEvents.save({
      id: 'same-day-reconcile-before-valuation',
      date: '2026-06-18',
      type: 'position_reconciliation',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      quantity: 82410.55,
      marketValue: 98000,
      costBasis: 88000,
      reason: '同日先校准真实状态',
      dataQuality: 'reconciled_snapshot'
    });
    const api = createApiHandler(database);

    const readinessResponse = await api(new Request('http://127.0.0.1/api/products/fund-001/valuation-readiness?date=2026-06-18'));
    const readinessBody = await readinessResponse.json();
    const directResponse = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'same-day-valuation-after-reconciliation',
        date: '2026-06-18',
        type: 'valuation',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        marketValue: 99000
      })
    );

    expect(readinessBody).toMatchObject({
      ready: false,
      reasons: ['该日期已有 1 笔状态校准记录，请把估值日期调整到无校准的日期，或直接把真实市值写入校准记录。']
    });
    expect(directResponse.status).toBe(400);
    await expect(directResponse.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    expect(database.ledgerEvents.listByProduct('fund-001').map((event) => event.id)).not.toContain('same-day-valuation-after-reconciliation');
  });

  it('rejects direct valuation snapshots when same-day committed cash flows or trades exist', async () => {
    database = seededDatabase();
    database.ledgerEvents.save({
      id: 'same-day-redeem-before-direct-valuation',
      date: '2026-06-18',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 100,
      quantity: 1
    });
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'same-day-direct-valuation',
        date: '2026-06-18',
        type: 'valuation',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        marketValue: 1200
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toContain('same-day-direct-valuation');
  });

  it('rejects same-day product trades, account cash flows, and reconciliations after a valuation snapshot', async () => {
    database = seededDatabase();
    database.ledgerEvents.save({
      id: 'same-day-valuation-first',
      date: '2026-06-19',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      marketValue: 99000
    });
    const api = createApiHandler(database);

    const buy = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'buy-after-same-day-valuation',
        date: '2026-06-19',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000,
        quantity: 900
      })
    );
    const deposit = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'deposit-after-same-day-valuation',
        date: '2026-06-19',
        type: 'deposit',
        accountId: 'fund-account',
        currency: 'CNY',
        amount: 1000
      })
    );
    const reconciliation = await api(
      jsonRequest('http://127.0.0.1/api/products/fund-001/reconcile-position', {
        id: 'reconcile-after-same-day-valuation',
        date: '2026-06-19',
        accountId: 'fund-account',
        currency: 'CNY',
        quantity: 82410.55,
        marketValue: 99000,
        costBasis: 88000,
        reason: '估值后又尝试同日校准'
      })
    );

    expect(buy.status).toBe(400);
    expect(deposit.status).toBe(400);
    expect(reconciliation.status).toBe(400);
    await expect(buy.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'date' });
    await expect(deposit.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'date' });
    await expect(reconciliation.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'date' });
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toEqual(
      expect.arrayContaining(['buy-after-same-day-valuation', 'deposit-after-same-day-valuation', 'reconcile-after-same-day-valuation'])
    );
  });

  it('rejects pending confirmation that would add same-day product trades after a valuation snapshot', async () => {
    database = seededDatabase();
    database.ledgerEvents.save({
      id: 'same-day-valuation-before-pending-confirm',
      date: '2026-06-19',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      marketValue: 99000
    });
    database.pendingEntries.save({
      id: 'pending-buy-after-same-day-valuation',
      planId: 'sip-after-valuation',
      status: 'pending',
      generatedAt: '2026-06-19T09:00:00.000Z',
      event: {
        id: 'pending-buy-after-same-day-valuation-ledger',
        date: '2026-06-19',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000,
        quantity: 900
      }
    });
    const api = createApiHandler(database);

    const response = await api(jsonRequest('http://127.0.0.1/api/pending-entries/pending-buy-after-same-day-valuation/confirm', {}));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'date' });
    expect(database.pendingEntries.listByStatus('pending')).toMatchObject([{ id: 'pending-buy-after-same-day-valuation' }]);
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toContain('pending-buy-after-same-day-valuation-ledger');
  });

  it('blocks valuation snapshots for products that are already fully redeemed', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'closed-fund',
      accountId: 'fund-account',
      name: '已赎回基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'closed'
    });
    database.ledgerEvents.save({
      id: 'open-closed',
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
      id: 'redeem-closed',
      date: '2026-06-01',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'closed-fund',
      currency: 'CNY',
      amount: 1200,
      quantity: 100
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/products/closed-fund/valuation-readiness?date=2026-06-18'));
    const body = await response.json();

    expect(body).toMatchObject({
      ready: false,
      blockingPendingEntryIds: [],
      reasons: ['该产品已无持仓，不能登记估值；如需调整请使用持仓状态校准。'],
      lastRecordedEvent: { id: 'redeem-closed', type: 'redeem' }
    });
  });

  it('blocks valuation snapshots for products marked closed in metadata even if legacy ledger state still has value', async () => {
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
      id: 'open-metadata-closed-valued',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'metadata-closed-valued',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    const api = createApiHandler(database);

    const readinessResponse = await api(new Request('http://127.0.0.1/api/products/metadata-closed-valued/valuation-readiness?date=2026-06-19'));
    const readinessBody = await readinessResponse.json();
    const directResponse = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'metadata-closed-valued-valuation',
        date: '2026-06-19',
        type: 'valuation',
        accountId: 'fund-account',
        productId: 'metadata-closed-valued',
        currency: 'CNY',
        marketValue: 1200
      })
    );

    expect(readinessBody).toMatchObject({
      ready: false,
      reasons: ['该产品已无持仓，不能登记估值；如需调整请使用持仓状态校准。'],
      lastRecordedEvent: { id: 'open-metadata-closed-valued', type: 'opening_position' }
    });
    expect(directResponse.status).toBe(400);
    await expect(directResponse.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toContain('metadata-closed-valued-valuation');
  });

  it('returns a Codex analysis snapshot without secrets', async () => {
    database = seededDatabase();
    database.baselineDataPoints.save({
      id: 'CSI300_CLOSE:2026-06-18',
      kind: 'CSI300_CLOSE',
      source: 'fixture',
      date: '2026-06-18',
      value: 3977.55,
      currency: 'CNY',
      providerTimestamp: '2026-06-18T15:00:00.000Z',
      fallback: false
    });
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/export/analysis-snapshot'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      baseCurrency: 'CNY',
      totalMarketValue: 97511.36,
      baselineDataPoints: [{ kind: 'CSI300_CLOSE', value: 3977.55 }],
      dataQualityIssues: [{ id: 'missing-cost' }]
    });
    expect(JSON.stringify(body)).not.toContain('token');
  });

  it('uses the requested as-of date for export snapshots and PDF filenames', async () => {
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
    database.ledgerEvents.save({
      id: 'open-fund',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'value-fund-18',
      date: '2026-06-18',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      marketValue: 1200
    });
    database.ledgerEvents.save({
      id: 'value-fund-19',
      date: '2026-06-19',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      marketValue: 1300
    });
    const api = createApiHandler(database);

    const snapshotResponse = await api(new Request('http://127.0.0.1/api/export/analysis-snapshot?asOfDate=2026-06-19'));
    const pdfResponse = await api(jsonRequest('http://127.0.0.1/api/export/pdf?asOfDate=2026-06-19', {}));
    const snapshot = await snapshotResponse.json();

    expect(snapshotResponse.status).toBe(200);
    expect(snapshot).toMatchObject({
      asOfDate: '2026-06-19',
      totalMarketValue: 1300,
      totalProfit: 300
    });
    expect(snapshot.ledgerEvents.map((event: { id: string }) => event.id)).toContain('value-fund-19');
    expect(pdfResponse.status).toBe(200);
    expect(pdfResponse.headers.get('content-disposition')).toContain('investment-summary-2026-06-19.pdf');
  });

  it('returns data-source baseline points and job runs', async () => {
    database = seededDatabase();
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
    database.jobRuns.save({
      id: 'baseline_data_refresh:2026-06-18T10:00:00.000Z',
      type: 'baseline_data_refresh',
      status: 'success',
      startedAt: '2026-06-18T10:00:00.000Z',
      finishedAt: '2026-06-18T10:00:00.000Z',
      generatedRecords: 1,
      skippedRecords: 0
    });
    const api = createApiHandler(database);

    const pointsResponse = await api(new Request('http://127.0.0.1/api/data-sources/baseline-points'));
    const jobsResponse = await api(new Request('http://127.0.0.1/api/jobs'));

    await expect(pointsResponse.json()).resolves.toMatchObject({
      baselineDataPoints: [{ kind: 'USD_CNY', value: 7.1842 }]
    });
    await expect(jobsResponse.json()).resolves.toMatchObject({
      jobs: [{ type: 'baseline_data_refresh', status: 'success' }]
    });
  });

  it('returns and updates provider configuration without secrets', async () => {
    database = seededDatabase();
    database.providerConfigs.save({
      id: 'fx-frankfurter',
      kind: 'fx',
      name: 'Frankfurter',
      enabled: true,
      envKeyName: '',
      notes: 'No API key required'
    });
    const api = createApiHandler(database);

    const listResponse = await api(new Request('http://127.0.0.1/api/providers'));
    const updateResponse = await api(
      jsonRequest('http://127.0.0.1/api/providers/market-provider', {
        kind: 'market',
        name: 'Market Provider',
        enabled: true,
        envKeyName: 'MARKET_DATA_API_KEY',
        notes: 'Token stays in environment'
      })
    );

    expect(listResponse.status).toBe(200);
    await expect(listResponse.json()).resolves.toMatchObject({
      providers: [{ id: 'fx-frankfurter', enabled: true }]
    });
    expect(updateResponse.status).toBe(200);
    expect(database.providerConfigs.list()).toEqual([
      {
        id: 'fx-frankfurter',
        kind: 'fx',
        name: 'Frankfurter',
        enabled: true,
        envKeyName: '',
        notes: 'No API key required'
      },
      {
        id: 'market-provider',
        kind: 'market',
        name: 'Market Provider',
        enabled: true,
        envKeyName: 'MARKET_DATA_API_KEY',
        notes: 'Token stays in environment'
      }
    ]);
    expect(JSON.stringify(await updateResponse.clone().json())).not.toContain('secret');
  });

  it('returns data-quality issues and backup list endpoints', async () => {
    database = seededDatabase();
    database.backups.save({
      id: 'backup-1',
      path: '/tmp/backup.sqlite',
      createdAt: '2026-06-18T09:00:00.000Z',
      trigger: 'manual',
      databaseVersion: 1,
      sizeBytes: 100,
      checksum: 'abc',
      status: 'available'
    });
    const api = createApiHandler(database);

    const issuesResponse = await api(new Request('http://127.0.0.1/api/data-quality/issues'));
    const backupsResponse = await api(new Request('http://127.0.0.1/api/backups'));

    await expect(issuesResponse.json()).resolves.toMatchObject({
      issues: [{ id: 'missing-cost', message: '缺失成本' }]
    });
    await expect(backupsResponse.json()).resolves.toMatchObject({
      backups: [{ id: 'backup-1', status: 'available' }]
    });
  });

  it('surfaces missing opening cost immediately before the background quality scan persists it', async () => {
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
    const api = createApiHandler(database);

    const issuesResponse = await api(new Request('http://127.0.0.1/api/data-quality/issues?asOfDate=2026-06-18'));
    const summaryResponse = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));

    await expect(issuesResponse.json()).resolves.toMatchObject({
      issues: [
        {
          id: 'missing_cost_basis:market-value-only-fund',
          type: 'missing_cost_basis',
          productId: 'market-value-only-fund',
          message: '缺失成本'
        }
      ]
    });
    await expect(summaryResponse.json()).resolves.toMatchObject({
      dataQualityIssues: [
        {
          id: 'missing_cost_basis:market-value-only-fund',
          type: 'missing_cost_basis',
          productId: 'market-value-only-fund',
          message: '缺失成本'
        }
      ]
    });
  });

  it('surfaces stale manual valuations immediately before the background quality scan persists them', async () => {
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
      marketValue: 1100
    });
    const api = createApiHandler(database);

    const issuesResponse = await api(new Request('http://127.0.0.1/api/data-quality/issues?asOfDate=2026-06-18'));
    const summaryResponse = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));

    await expect(issuesResponse.json()).resolves.toMatchObject({
      issues: [
        {
          id: 'stale_manual_valuation:stale-valued-fund',
          type: 'stale_manual_valuation',
          productId: 'stale-valued-fund',
          message: '手动估值过期'
        }
      ]
    });
    await expect(summaryResponse.json()).resolves.toMatchObject({
      dataQualityIssues: [
        {
          id: 'stale_manual_valuation:stale-valued-fund',
          type: 'stale_manual_valuation',
          productId: 'stale-valued-fund',
          message: '手动估值过期'
        }
      ]
    });
  });

  it('surfaces estimated quantity issues immediately before the background quality scan persists them', async () => {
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
    const api = createApiHandler(database);

    const issuesResponse = await api(new Request('http://127.0.0.1/api/data-quality/issues?asOfDate=2026-06-18'));
    const summaryResponse = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));

    await expect(issuesResponse.json()).resolves.toMatchObject({
      issues: [
        {
          id: 'estimated_quantity:estimated-buy',
          type: 'estimated_quantity',
          productId: 'estimated-fund',
          message: '估算数量'
        }
      ]
    });
    await expect(summaryResponse.json()).resolves.toMatchObject({
      dataQualityIssues: [
        {
          id: 'estimated_quantity:estimated-buy',
          type: 'estimated_quantity',
          productId: 'estimated-fund',
          message: '估算数量'
        }
      ]
    });
  });

  it('returns analytics ranking and baselines for requested period', async () => {
    database = seededDatabase();
    database.baselineDataPoints.save({
      id: 'CSI300_CLOSE:2026-01-01',
      kind: 'CSI300_CLOSE',
      source: 'fixture',
      date: '2026-01-01',
      value: 3820.16,
      currency: 'CNY',
      providerTimestamp: '2026-01-01T15:00:00.000Z',
      fallback: false
    });
    database.baselineDataPoints.save({
      id: 'CSI300_CLOSE:2026-06-18',
      kind: 'CSI300_CLOSE',
      source: 'fixture',
      date: '2026-06-18',
      value: 3977.55,
      currency: 'CNY',
      providerTimestamp: '2026-06-18T15:00:00.000Z',
      fallback: false
    });
    const api = createApiHandler(database);

    const rankingResponse = await api(new Request('http://127.0.0.1/api/analytics/ranking?period=ytd&asOfDate=2026-06-18'));
    const baselinesResponse = await api(new Request('http://127.0.0.1/api/analytics/baselines?period=ytd&asOfDate=2026-06-18'));

    await expect(rankingResponse.json()).resolves.toMatchObject({
      ranking: [{ productId: 'fund-001' }],
      timeSeries: expect.any(Array),
      chartSeries: expect.arrayContaining([
        expect.objectContaining({
          id: 'portfolio-profit',
          kind: 'portfolio',
          points: expect.any(Array)
        })
      ])
    });
    await expect(baselinesResponse.json()).resolves.toMatchObject({
      baselines: [{ kind: 'CSI300', returnRate: 0.0412 }]
    });
  });

  it('passes analysis filter and sorting query params into ranking response', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const response = await api(
      new Request(
        'http://127.0.0.1/api/analytics/ranking?period=trailing_year&asOfDate=2026-06-18&status=open&currency=CNY&kind=off_exchange_fund&sortBy=returnRate&sortDirection=asc'
      )
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      period: { label: '最近一年' },
      ranking: [{ productId: 'fund-001', status: 'open', currency: 'CNY', kind: 'off_exchange_fund' }],
      timeSeries: expect.any(Array)
    });
  });

  it('passes analysis return-scope query params into ranking response', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const response = await api(
      new Request('http://127.0.0.1/api/analytics/ranking?period=ytd&asOfDate=2026-06-18&returnScope=opening_cost_estimate')
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      returnScope: 'opening_cost_estimate',
      ranking: expect.any(Array)
    });
  });

  it('rejects unsupported analytics return-scope query parameters', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const rankingResponse = await api(new Request('http://127.0.0.1/api/analytics/ranking?period=ytd&asOfDate=2026-06-18&returnScope=total_history'));
    const baselinesResponse = await api(new Request('http://127.0.0.1/api/analytics/baselines?period=ytd&asOfDate=2026-06-18&returnScope=total_history'));

    expect(rankingResponse.status).toBe(400);
    expect(baselinesResponse.status).toBe(400);
    await expect(rankingResponse.json()).resolves.toEqual({ error: 'invalid_return_scope' });
    await expect(baselinesResponse.json()).resolves.toEqual({ error: 'invalid_return_scope' });
  });

  it('rejects unsupported analytics filter and sorting query parameters', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);
    const cases = [
      ['period', 'decade', 'invalid_period'],
      ['status', 'settled', 'invalid_status'],
      ['currency', 'EUR', 'invalid_currency'],
      ['kind', 'crypto', 'invalid_kind'],
      ['sortBy', 'sharpe', 'invalid_sort_by'],
      ['sortDirection', 'sideways', 'invalid_sort_direction']
    ] as const;

    for (const [field, value, error] of cases) {
      const response = await api(new Request(`http://127.0.0.1/api/analytics/ranking?${field}=${value}&asOfDate=2026-06-18`));
      expect(response.status, field).toBe(400);
      await expect(response.json()).resolves.toEqual({ error });
    }
  });

  it('accepts a specific analytics year query parameter', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/analytics/ranking?period=year&year=2025&asOfDate=2026-06-18'));

    await expect(response.json()).resolves.toMatchObject({
      period: { label: '2025 年', startDate: '2025-01-01', endDate: '2025-12-31' }
    });
  });

  it('rejects invalid analytics year query parameters before calculation', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const response = await api(new Request('http://127.0.0.1/api/analytics/ranking?period=year&year=bad&asOfDate=2026-06-18'));
    const yearlyResponse = await api(new Request('http://127.0.0.1/api/analytics/yearly?year=bad&asOfDate=2026-06-18'));
    const futureResponse = await api(new Request('http://127.0.0.1/api/analytics/ranking?period=year&year=2027&asOfDate=2026-06-18'));

    expect(response.status).toBe(400);
    expect(yearlyResponse.status).toBe(400);
    expect(futureResponse.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_year' });
    await expect(yearlyResponse.json()).resolves.toEqual({ error: 'invalid_year' });
    await expect(futureResponse.json()).resolves.toEqual({ error: 'invalid_year' });
  });

  it('uses default analytics query params and default backup options', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const ranking = await api(new Request('http://127.0.0.1/api/analytics/ranking'));
    const baselines = await api(new Request('http://127.0.0.1/api/analytics/baselines'));

    expect(ranking.status).toBe(200);
    expect(baselines.status).toBe(200);
    await expect(ranking.json()).resolves.toMatchObject({ period: { label: '今年年初至今' } });
    await expect(baselines.json()).resolves.toMatchObject({ baselines: [] });
  });

  it('uses the current server date as the default API cutoff date', async () => {
    database = seededDatabase();
    database.ledgerEvents.save({
      id: 'today-value',
      date: '2026-06-19',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      marketValue: 100000
    });
    const api = createApiHandler(database, { now: () => '2026-06-19T09:00:00.000Z' });

    const summaryResponse = await api(new Request('http://127.0.0.1/api/portfolio/summary'));
    const rankingResponse = await api(new Request('http://127.0.0.1/api/analytics/ranking'));
    const readinessResponse = await api(new Request('http://127.0.0.1/api/products/fund-001/valuation-readiness'));

    await expect(summaryResponse.json()).resolves.toMatchObject({
      totalMarketValue: 100000,
      totalProfit: 2488.64
    });
    await expect(rankingResponse.json()).resolves.toMatchObject({
      period: { label: '今年年初至今', endDate: '2026-06-19' },
      ranking: [{ productId: 'fund-001', marketValue: 100000 }]
    });
    await expect(readinessResponse.json()).resolves.toMatchObject({ date: '2026-06-19' });
  });

  it('uses the local server date rather than UTC as the default API cutoff date', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 5, 20, 4, 30, 0));
    database = seededDatabase();
    database.ledgerEvents.save({
      id: 'local-today-value',
      date: '2026-06-20',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      marketValue: 100000
    });
    const api = createApiHandler(database);

    const summaryResponse = await api(new Request('http://127.0.0.1/api/portfolio/summary'));
    const readinessResponse = await api(new Request('http://127.0.0.1/api/products/fund-001/valuation-readiness'));

    await expect(summaryResponse.json()).resolves.toMatchObject({
      totalMarketValue: 100000,
      totalProfit: 2488.64
    });
    await expect(readinessResponse.json()).resolves.toMatchObject({ date: '2026-06-20' });
  });

  it('creates ledger events and opening positions through write APIs', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const ledgerResponse = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'buy-more',
        date: '2026-06-19',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000,
        quantity: 888.88,
        dataQuality: 'exact_history',
        feeRule: 'fund_channel_0.12%',
        feeAmount: 1.2,
        grossAmount: 1001.2
      })
    );
    const openingResponse = await api(
      jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', {
        events: [
          {
            id: 'open-new-product',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'fund-002',
            currency: 'CNY',
            quantity: 100,
            marketValue: 1000,
            costBasis: 900,
            dataQuality: 'opening_cost_known'
          }
        ],
        products: [
          {
            id: 'fund-002',
            accountId: 'fund-account',
            name: '新基金',
            kind: 'off_exchange_fund',
            currency: 'CNY',
            status: 'open'
          }
        ]
      })
    );

    expect(ledgerResponse.status).toBe(201);
    expect(openingResponse.status).toBe(201);
    expect(database.ledgerEvents.listByProduct('fund-001')).toMatchObject([
      { id: 'open-fund' },
      { id: 'buy-more', type: 'buy', amount: 1000, dataQuality: 'exact_history', feeRule: 'fund_channel_0.12%', feeAmount: 1.2, grossAmount: 1001.2 }
    ]);
    expect(database.ledgerEvents.listByProduct('fund-002')).toMatchObject([
      { id: 'open-new-product', type: 'opening_position' }
    ]);
    expect(database.products.listForRecordDetails().map((product) => product.id)).toEqual(['fund-002', 'fund-001', 'closed-fund']);
  });

  it('decodes path ids when listing product events and revisions', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: '沪深300/增强',
      accountId: 'fund-account',
      name: '沪深300/增强',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open/沪深300',
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: '沪深300/增强',
      currency: 'CNY',
      quantity: 100,
      marketValue: 3000,
      costBasis: 2600,
      dataQuality: 'opening_cost_known'
    });
    database.revisions.save({
      id: 'revision/open/沪深300',
      targetEventId: 'open/沪深300',
      reason: '测试路径编码',
      revisedAt: '2026-06-19T10:00:00.000Z',
      replacement: { costBasis: 2700 }
    });
    const api = createApiHandler(database);

    const eventsResponse = await api(new Request(`http://127.0.0.1/api/products/${encodeURIComponent('沪深300/增强')}/ledger-events`));
    const revisionsResponse = await api(new Request(`http://127.0.0.1/api/ledger-events/${encodeURIComponent('open/沪深300')}/revisions`));

    await expect(eventsResponse.json()).resolves.toMatchObject({
      events: [{ id: 'open/沪深300', productId: '沪深300/增强', costBasis: 2700 }]
    });
    await expect(revisionsResponse.json()).resolves.toMatchObject({
      revisions: [{ id: 'revision/open/沪深300', targetEventId: 'open/沪深300' }]
    });
  });

  it('normalizes imported cash opening positions without explicit cost', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'cash-account', name: '现金账户', type: 'cash', baseCurrency: 'CNY' });
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', {
        products: [
          {
            id: 'cash-cny',
            accountId: 'cash-account',
            name: '账户现金',
            kind: 'cash',
            currency: 'CNY',
            status: 'open'
          }
        ],
        events: [
          {
            id: 'open-cash-cny',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'cash-account',
            productId: 'cash-cny',
            currency: 'CNY',
            quantity: 999,
            marketValue: 5000,
            dataQuality: 'market_value_only'
          }
        ]
      })
    );

    expect(response.status).toBe(201);
    expect(database.ledgerEvents.listByProduct('cash-cny')).toMatchObject([
      {
        id: 'open-cash-cny',
        quantity: undefined,
        costBasis: 5000,
        dataQuality: 'opening_cost_known'
      }
    ]);
  });

  it('normalizes direct cash opening writes without explicit cost', async () => {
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
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'direct-open-cash-cny',
        date: '2026-06-18',
        type: 'opening_position',
        accountId: 'cash-account',
        productId: 'cash-cny',
        currency: 'CNY',
        quantity: 999,
        marketValue: 5000,
        dataQuality: 'market_value_only'
      })
    );

    expect(response.status).toBe(201);
    expect(database.ledgerEvents.listByProduct('cash-cny')).toMatchObject([
      {
        id: 'direct-open-cash-cny',
        quantity: undefined,
        costBasis: 5000,
        dataQuality: 'opening_cost_known'
      }
    ]);
  });

  it('keeps revised cash opening value from creating investment profit', async () => {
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
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'cash-account',
      productId: 'cash-cny',
      currency: 'CNY',
      marketValue: 5000,
      costBasis: 5000,
      dataQuality: 'opening_cost_known'
    });
    const api = createApiHandler(database);

    const revisionResponse = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/open-cash-cny', {
        id: 'revision-open-cash-cny',
        reason: '现金起点金额录错',
        revisedAt: '2026-06-19T10:00:00.000Z',
        replacement: { marketValue: 6000 }
      })
    );
    const costRevisionResponse = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/open-cash-cny', {
        id: 'revision-open-cash-cost',
        reason: '现金起点再次核对',
        revisedAt: '2026-06-19T11:00:00.000Z',
        replacement: { costBasis: 7000 }
      })
    );
    const summaryResponse = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));

    expect(revisionResponse.status).toBe(200);
    expect(costRevisionResponse.status).toBe(200);
    expect(database.revisions.listByEvent('open-cash-cny')).toMatchObject([
      {
        id: 'revision-open-cash-cny',
        replacement: {
          marketValue: 6000,
          costBasis: 6000,
          dataQuality: 'opening_cost_known'
        }
      },
      {
        id: 'revision-open-cash-cost',
        replacement: {
          marketValue: 7000,
          costBasis: 7000,
          dataQuality: 'opening_cost_known'
        }
      }
    ]);
    await expect(summaryResponse.json()).resolves.toMatchObject({
      totalMarketValue: 7000,
      totalProfit: 0
    });
  });

  it('lists account-level deposits and withdrawals separately from product events', async () => {
    database = seededDatabase();
    database.accounts.save({ id: 'broker', name: '华泰证券', type: 'brokerage', baseCurrency: 'CNY' });
    const api = createApiHandler(database);

    await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'deposit-broker',
        date: '2026-06-18',
        type: 'deposit',
        accountId: 'broker',
        currency: 'CNY',
        amount: 5000
      })
    );
    await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'withdraw-broker',
        date: '2026-06-19',
        type: 'withdrawal',
        accountId: 'broker',
        currency: 'CNY',
        amount: 1200
      })
    );

    const response = await api(new Request('http://127.0.0.1/api/ledger-events?scope=account-cash-flows'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.events).toEqual([
      { id: 'deposit-broker', date: '2026-06-18', type: 'deposit', accountId: 'broker', currency: 'CNY', amount: 5000 },
      { id: 'withdraw-broker', date: '2026-06-19', type: 'withdrawal', accountId: 'broker', currency: 'CNY', amount: 1200 }
    ]);
  });

  it('keeps backwards-compatible opening import without product metadata for existing product records', async () => {
    database = seededDatabase();
    database.products.save({
      id: 'legacy-fund',
      accountId: 'fund-account',
      name: '已创建主数据基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', {
        events: [
          {
            id: 'legacy-open',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'legacy-fund',
            currency: 'CNY',
            quantity: 1,
            marketValue: 1,
            costBasis: 1
          }
        ]
      })
    );

    expect(response.status).toBe(201);
    expect(database.ledgerEvents.listByProduct('legacy-fund')).toMatchObject([{ id: 'legacy-open' }]);
  });

  it('rejects opening imports for unknown products when product metadata is omitted', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', {
        events: [
          {
            id: 'legacy-open-invisible',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'legacy-invisible-fund',
            currency: 'CNY',
            quantity: 1,
            marketValue: 1,
            costBasis: 1
          }
        ]
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    expect(database.ledgerEvents.listByProduct('legacy-invisible-fund')).toEqual([]);
  });

  it('rejects backwards-compatible opening imports that would add a second starting anchor for an existing product', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', {
        events: [
          {
            id: 'legacy-second-open-existing',
            date: '2026-06-19',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            quantity: 1,
            marketValue: 1,
            costBasis: 1
          }
        ]
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    expect(database.ledgerEvents.listByProduct('fund-001').map((event) => event.id)).toEqual(['open-fund']);
  });

  it('rejects opening imports that would overwrite an existing ledger event id', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', {
        events: [
          {
            id: 'open-fund',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'legacy-fund',
            currency: 'CNY',
            quantity: 1,
            marketValue: 1,
            costBasis: 1
          }
        ]
      })
    );
    const existingEvent = database.ledgerEvents.listAll().find((event) => event.id === 'open-fund');

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'id' });
    expect(existingEvent).toMatchObject({
      id: 'open-fund',
      productId: 'fund-001',
      marketValue: 97511.36
    });
    expect(database.ledgerEvents.listByProduct('legacy-fund')).toEqual([]);
  });

  it('rejects opening imports that would overwrite an existing product id', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', {
        products: [
          {
            id: 'fund-001',
            accountId: 'fund-account',
            name: '覆盖后的基金名称',
            kind: 'bank_wealth',
            currency: 'CNY',
            status: 'closed'
          }
        ],
        events: [
          {
            id: 'open-duplicate-product-import',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            quantity: 1,
            marketValue: 1,
            costBasis: 1
          }
        ]
      })
    );
    const existingProduct = database.products.listForRecordDetails().find((product) => product.id === 'fund-001');

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_product', field: 'id' });
    expect(existingProduct).toMatchObject({
      id: 'fund-001',
      name: '易方达沪深300ETF联接',
      kind: 'off_exchange_fund',
      status: 'open'
    });
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toContain('open-duplicate-product-import');
  });

  it('rejects opening imports with duplicate ids inside the same batch', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const duplicateEventResponse = await api(
      jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', {
        products: [
          {
            id: 'batch-fund',
            accountId: 'fund-account',
            name: '批量导入基金',
            kind: 'off_exchange_fund',
            currency: 'CNY',
            status: 'open'
          }
        ],
        events: [
          {
            id: 'open-batch-fund',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'batch-fund',
            currency: 'CNY',
            quantity: 1,
            marketValue: 100,
            costBasis: 90
          },
          {
            id: 'open-batch-fund',
            date: '2026-06-19',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'batch-fund',
            currency: 'CNY',
            quantity: 2,
            marketValue: 200,
            costBasis: 180
          }
        ]
      })
    );
    const duplicateProductResponse = await api(
      jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', {
        products: [
          {
            id: 'batch-fund-a',
            accountId: 'fund-account',
            name: '第一条产品资料',
            kind: 'off_exchange_fund',
            currency: 'CNY',
            status: 'open'
          },
          {
            id: 'batch-fund-a',
            accountId: 'fund-account',
            name: '第二条产品资料',
            kind: 'bank_wealth',
            currency: 'CNY',
            status: 'closed'
          }
        ],
        events: [
          {
            id: 'open-batch-fund-a',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'batch-fund-a',
            currency: 'CNY',
            quantity: 1,
            marketValue: 100,
            costBasis: 90
          }
        ]
      })
    );

    expect(duplicateEventResponse.status).toBe(400);
    await expect(duplicateEventResponse.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'id' });
    expect(duplicateProductResponse.status).toBe(400);
    await expect(duplicateProductResponse.json()).resolves.toEqual({ error: 'invalid_product', field: 'id' });
    expect(database.products.listForRecordDetails().map((product) => product.id)).not.toEqual(expect.arrayContaining(['batch-fund', 'batch-fund-a']));
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toEqual(expect.arrayContaining(['open-batch-fund', 'open-batch-fund-a']));
  });

  it('rolls back opening import when a runtime write fails after product validation', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'investment-ledger-'));
    const databasePath = join(dir, 'app.sqlite');
    database = createAppDatabase(databasePath);
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    const triggerDatabase = new DatabaseSync(databasePath);
    triggerDatabase.exec(`
      CREATE TRIGGER fail_runtime_opening_import
      BEFORE INSERT ON ledger_events
      WHEN NEW.id = 'open-runtime-bad'
      BEGIN
        SELECT RAISE(ABORT, 'simulated opening import write failure');
      END;
    `);
    triggerDatabase.close();
    const api = createApiHandler(database, { databasePath });

    const response = await api(
      jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', {
        products: [
          {
            id: 'runtime-good',
            accountId: 'fund-account',
            name: '运行时成功前产品',
            kind: 'off_exchange_fund',
            currency: 'CNY',
            status: 'open'
          },
          {
            id: 'runtime-bad',
            accountId: 'fund-account',
            name: '运行时失败产品',
            kind: 'off_exchange_fund',
            currency: 'CNY',
            status: 'open'
          }
        ],
        events: [
          {
            id: 'open-runtime-good',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'runtime-good',
            currency: 'CNY',
            quantity: 1,
            marketValue: 100,
            costBasis: 90
          },
          {
            id: 'open-runtime-bad',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'runtime-bad',
            currency: 'CNY',
            quantity: 2,
            marketValue: 200,
            costBasis: 180
          }
        ]
      })
    );

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: 'opening_import_failed' });
    expect(database.products.listForRecordDetails().map((product) => product.id)).not.toEqual(expect.arrayContaining(['runtime-good', 'runtime-bad']));
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toEqual(expect.arrayContaining(['open-runtime-good', 'open-runtime-bad']));
  });

  it('rejects multiple opening import events for the same product', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', {
        products: [
          {
            id: 'multi-anchor-fund',
            accountId: 'fund-account',
            name: '重复期初锚点基金',
            kind: 'off_exchange_fund',
            currency: 'CNY',
            status: 'open'
          }
        ],
        events: [
          {
            id: 'open-multi-anchor-a',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'multi-anchor-fund',
            currency: 'CNY',
            quantity: 1,
            marketValue: 100,
            costBasis: 90
          },
          {
            id: 'open-multi-anchor-b',
            date: '2026-06-19',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'multi-anchor-fund',
            currency: 'CNY',
            quantity: 2,
            marketValue: 200,
            costBasis: 180
          }
        ]
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    expect(database.products.listForRecordDetails().map((product) => product.id)).not.toContain('multi-anchor-fund');
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toEqual(expect.arrayContaining(['open-multi-anchor-a', 'open-multi-anchor-b']));
  });

  it('rejects opening import products that are not referenced by imported events', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', {
        products: [
          {
            id: 'unused-import-product',
            accountId: 'fund-account',
            name: '没有期初事件的产品',
            kind: 'off_exchange_fund',
            currency: 'CNY',
            status: 'open'
          }
        ],
        events: []
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_product', field: 'id' });
    expect(database.products.listForRecordDetails().map((product) => product.id)).not.toContain('unused-import-product');
  });

  it('rejects ordinary trade events in opening imports', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', {
        products: [
          {
            id: 'historical-buy-fund',
            accountId: 'fund-account',
            name: '伪装成期初的历史买入',
            kind: 'off_exchange_fund',
            currency: 'CNY',
            status: 'open'
          }
        ],
        events: [
          {
            id: 'buy-historical-fund',
            date: '2026-06-18',
            type: 'buy',
            accountId: 'fund-account',
            productId: 'historical-buy-fund',
            currency: 'CNY',
            amount: 1000,
            quantity: 100
          }
        ]
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'type' });
    expect(database.products.listForRecordDetails().map((product) => product.id)).not.toContain('historical-buy-fund');
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toContain('buy-historical-fund');
  });

  it('rejects invalid opening import product metadata atomically', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', {
        products: [
          {
            id: 'bad-import-product',
            accountId: 'missing-account',
            name: '坏导入产品',
            kind: 'off_exchange_fund',
            currency: 'CNY',
            status: 'open'
          }
        ],
        events: [
          {
            id: 'open-bad-import-product',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'bad-import-product',
            currency: 'CNY',
            quantity: 100,
            marketValue: 1000,
            costBasis: 900
          }
        ]
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_product', field: 'accountId' });
    expect(database.products.listForRecordDetails().map((product) => product.id)).not.toContain('bad-import-product');
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toContain('open-bad-import-product');
  });

  it('rejects opening imports whose events do not match supplied product metadata atomically', async () => {
    database = seededDatabase();
    database.accounts.save({ id: 'broker', name: '华泰证券', type: 'brokerage', baseCurrency: 'CNY' });
    const api = createApiHandler(database);

    const wrongAccount = await api(
      jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', {
        products: [
          {
            id: 'wrong-account-import',
            accountId: 'fund-account',
            name: '账户错配导入产品',
            kind: 'off_exchange_fund',
            currency: 'CNY',
            status: 'open'
          }
        ],
        events: [
          {
            id: 'open-wrong-account-import',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'broker',
            productId: 'wrong-account-import',
            currency: 'CNY',
            quantity: 100,
            marketValue: 1000,
            costBasis: 900
          }
        ]
      })
    );
    const wrongCurrency = await api(
      jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', {
        products: [
          {
            id: 'wrong-currency-import',
            accountId: 'fund-account',
            name: '币种错配导入产品',
            kind: 'off_exchange_fund',
            currency: 'CNY',
            status: 'open'
          }
        ],
        events: [
          {
            id: 'open-wrong-currency-import',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'wrong-currency-import',
            currency: 'USD',
            quantity: 100,
            marketValue: 1000,
            costBasis: 900
          }
        ]
      })
    );

    expect(wrongAccount.status).toBe(400);
    expect(wrongCurrency.status).toBe(400);
    await expect(wrongAccount.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'accountId' });
    await expect(wrongCurrency.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'currency' });
    expect(database.products.listForRecordDetails().map((product) => product.id)).not.toEqual(
      expect.arrayContaining(['wrong-account-import', 'wrong-currency-import'])
    );
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toEqual(
      expect.arrayContaining(['open-wrong-account-import', 'open-wrong-currency-import'])
    );
  });

  it('rejects opening imports that treat cash products as closed investment summaries', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'cash-account', name: '现金账户', type: 'cash', baseCurrency: 'CNY' });
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', {
        products: [
          {
            id: 'cash-closed-summary',
            accountId: 'cash-account',
            name: '现金清仓汇总',
            kind: 'cash',
            currency: 'CNY',
            status: 'closed'
          }
        ],
        events: [
          {
            id: 'cash-closed-summary-event',
            date: '2026-06-18',
            type: 'closed_position_summary',
            accountId: 'cash-account',
            productId: 'cash-closed-summary',
            currency: 'CNY',
            amount: 1000,
            costBasis: 1000
          }
        ]
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    expect(database.products.listForRecordDetails()).toEqual([]);
    expect(database.ledgerEvents.listAll()).toEqual([]);
  });

  it('rejects opening imports whose product status conflicts with the imported event type', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const closedProductWithOpenPosition = await api(
      jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', {
        products: [
          {
            id: 'closed-status-open-position',
            accountId: 'fund-account',
            name: '状态错误的期初产品',
            kind: 'off_exchange_fund',
            currency: 'CNY',
            status: 'closed'
          }
        ],
        events: [
          {
            id: 'open-closed-status-product',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'closed-status-open-position',
            currency: 'CNY',
            quantity: 100,
            marketValue: 1000,
            costBasis: 900
          }
        ]
      })
    );
    const openProductWithClosedSummary = await api(
      jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', {
        products: [
          {
            id: 'open-status-closed-summary',
            accountId: 'fund-account',
            name: '状态错误的已清仓产品',
            kind: 'off_exchange_fund',
            currency: 'CNY',
            status: 'open'
          }
        ],
        events: [
          {
            id: 'summary-open-status-product',
            date: '2026-06-18',
            type: 'closed_position_summary',
            accountId: 'fund-account',
            productId: 'open-status-closed-summary',
            currency: 'CNY',
            amount: 1200,
            costBasis: 1000
          }
        ]
      })
    );

    expect(closedProductWithOpenPosition.status).toBe(400);
    expect(openProductWithClosedSummary.status).toBe(400);
    await expect(closedProductWithOpenPosition.json()).resolves.toEqual({ error: 'invalid_product', field: 'status' });
    await expect(openProductWithClosedSummary.json()).resolves.toEqual({ error: 'invalid_product', field: 'status' });
    expect(database.products.listForRecordDetails().map((product) => product.id)).not.toEqual(
      expect.arrayContaining(['closed-status-open-position', 'open-status-closed-summary'])
    );
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toEqual(
      expect.arrayContaining(['open-closed-status-product', 'summary-open-status-product'])
    );
  });

  it('rejects invalid direct ledger writes before they can affect accounting', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const invalidDate = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'bad-date-buy',
        date: '2026-02-31',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000,
        quantity: 100
      })
    );
    const negativeAmount = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'negative-deposit',
        date: '2026-06-19',
        type: 'deposit',
        accountId: 'fund-account',
        currency: 'CNY',
        amount: -1000
      })
    );
    const invalidCurrency = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'bad-currency-buy',
        date: '2026-06-19',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'EUR',
        amount: 1000,
        quantity: 100
      })
    );

    expect(invalidDate.status).toBe(400);
    expect(negativeAmount.status).toBe(400);
    expect(invalidCurrency.status).toBe(400);
    await expect(invalidDate.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'date' });
    await expect(negativeAmount.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'amount' });
    await expect(invalidCurrency.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'currency' });
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toEqual(
      expect.arrayContaining(['bad-date-buy', 'negative-deposit', 'bad-currency-buy'])
    );
  });

  it('rejects direct ledger writes that reference missing or mismatched accounts and products', async () => {
    database = seededDatabase();
    database.accounts.save({ id: 'broker', name: '华泰证券', type: 'brokerage', baseCurrency: 'CNY' });
    const api = createApiHandler(database);

    const missingAccount = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'buy-missing-account',
        date: '2026-06-19',
        type: 'buy',
        accountId: 'missing-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000,
        quantity: 100
      })
    );
    const missingProduct = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'buy-missing-product',
        date: '2026-06-19',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'missing-product',
        currency: 'CNY',
        amount: 1000,
        quantity: 100
      })
    );
    const mismatchedProductAccount = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'buy-wrong-account',
        date: '2026-06-19',
        type: 'buy',
        accountId: 'broker',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000,
        quantity: 100
      })
    );
    const mismatchedProductCurrency = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'buy-wrong-currency',
        date: '2026-06-19',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'USD',
        amount: 1000,
        quantity: 100
      })
    );
    const cashFlowWithProduct = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'deposit-with-product',
        date: '2026-06-19',
        type: 'deposit',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000
      })
    );
    const cashFlowWrongCurrency = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'deposit-wrong-currency',
        date: '2026-06-19',
        type: 'deposit',
        accountId: 'fund-account',
        currency: 'USD',
        amount: 1000
      })
    );

    expect(missingAccount.status).toBe(400);
    expect(missingProduct.status).toBe(400);
    expect(mismatchedProductAccount.status).toBe(400);
    expect(mismatchedProductCurrency.status).toBe(400);
    expect(cashFlowWithProduct.status).toBe(400);
    expect(cashFlowWrongCurrency.status).toBe(400);
    await expect(missingAccount.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'accountId' });
    await expect(missingProduct.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    await expect(mismatchedProductAccount.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'accountId' });
    await expect(mismatchedProductCurrency.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'currency' });
    await expect(cashFlowWithProduct.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    await expect(cashFlowWrongCurrency.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'currency' });
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toEqual(
      expect.arrayContaining(['buy-missing-account', 'buy-missing-product', 'buy-wrong-account', 'buy-wrong-currency', 'deposit-with-product', 'deposit-wrong-currency'])
    );
  });

  it('rejects direct product trade writes for cash products', async () => {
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
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'cash-account',
      productId: 'cash-cny',
      currency: 'CNY',
      marketValue: 5000,
      costBasis: 5000,
      dataQuality: 'opening_cost_known'
    });
    const api = createApiHandler(database);

    const buy = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'cash-buy',
        date: '2026-06-19',
        type: 'buy',
        accountId: 'cash-account',
        productId: 'cash-cny',
        currency: 'CNY',
        amount: 1000
      })
    );
    const redeem = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'cash-redeem',
        date: '2026-06-19',
        type: 'redeem',
        accountId: 'cash-account',
        productId: 'cash-cny',
        currency: 'CNY',
        amount: 1000
      })
    );

    expect(buy.status).toBe(400);
    expect(redeem.status).toBe(400);
    await expect(buy.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    await expect(redeem.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toEqual(expect.arrayContaining(['cash-buy', 'cash-redeem']));
  });

  it('rejects direct ledger writes that would overwrite an existing event id', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'open-fund',
        date: '2026-06-19',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000,
        quantity: 100
      })
    );
    const existingEvent = database.ledgerEvents.listAll().find((event) => event.id === 'open-fund');

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'id' });
    expect(existingEvent).toMatchObject({
      id: 'open-fund',
      date: '2026-06-18',
      type: 'opening_position',
      marketValue: 97511.36
    });
  });

  it('rejects direct starting-anchor ledger writes for products that already have one', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const secondOpening = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'second-open-fund',
        date: '2026-06-19',
        type: 'opening_position',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        quantity: 100,
        marketValue: 1200,
        costBasis: 1000
      })
    );
    const closedSummaryAfterOpening = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'summary-after-open-fund',
        date: '2026-06-19',
        type: 'closed_position_summary',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1200,
        costBasis: 1000
      })
    );

    expect(secondOpening.status).toBe(400);
    expect(closedSummaryAfterOpening.status).toBe(400);
    await expect(secondOpening.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    await expect(closedSummaryAfterOpening.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    expect(database.ledgerEvents.listByProduct('fund-001').map((event) => event.id)).not.toEqual(
      expect.arrayContaining(['second-open-fund', 'summary-after-open-fund'])
    );
  });

  it('rejects direct closed-position summaries without proceeds or cost basis', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'closed-summary-product',
      accountId: 'fund-account',
      name: '已清仓历史基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'closed'
    });
    const api = createApiHandler(database);

    const missingAmount = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'closed-summary-missing-amount',
        date: '2026-06-19',
        type: 'closed_position_summary',
        accountId: 'fund-account',
        productId: 'closed-summary-product',
        currency: 'CNY',
        costBasis: 1000
      })
    );
    const missingCost = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'closed-summary-missing-cost',
        date: '2026-06-19',
        type: 'closed_position_summary',
        accountId: 'fund-account',
        productId: 'closed-summary-product',
        currency: 'CNY',
        amount: 1200
      })
    );

    expect(missingAmount.status).toBe(400);
    expect(missingCost.status).toBe(400);
    await expect(missingAmount.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'amount' });
    await expect(missingCost.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'costBasis' });
    expect(database.ledgerEvents.listAll()).toEqual([]);
  });

  it('rejects direct closed-position summaries for cash products', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'cash-account', name: '现金账户', type: 'cash', baseCurrency: 'CNY' });
    database.products.save({
      id: 'cash-cny',
      accountId: 'cash-account',
      name: '账户现金',
      kind: 'cash',
      currency: 'CNY',
      status: 'closed'
    });
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'cash-closed-summary',
        date: '2026-06-19',
        type: 'closed_position_summary',
        accountId: 'cash-account',
        productId: 'cash-cny',
        currency: 'CNY',
        amount: 1000,
        costBasis: 1000
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    expect(database.ledgerEvents.listAll()).toEqual([]);
  });

  it('rejects direct buy writes for products that are already closed', async () => {
    database = seededDatabase();
    database.ledgerEvents.save({
      id: 'redeem-before-direct-buy',
      date: '2026-06-18',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 97511.36,
      quantity: 82410.55
    });
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'direct-buy-after-close',
        date: '2026-06-19',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000,
        quantity: 100
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    expect(database.ledgerEvents.listByProduct('fund-001').map((event) => event.id)).not.toContain('direct-buy-after-close');
  });

  it('rejects direct sell and redeem writes for products that are already closed', async () => {
    database = seededDatabase();
    database.ledgerEvents.save({
      id: 'redeem-before-direct-exit',
      date: '2026-06-18',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 97511.36,
      quantity: 82410.55
    });
    const api = createApiHandler(database);

    const sellResponse = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'direct-sell-after-close',
        date: '2026-06-19',
        type: 'sell',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000,
        quantity: 100
      })
    );
    const redeemResponse = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'direct-redeem-after-close',
        date: '2026-06-19',
        type: 'redeem',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000,
        quantity: 100
      })
    );

    expect(sellResponse.status).toBe(400);
    expect(redeemResponse.status).toBe(400);
    await expect(sellResponse.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    await expect(redeemResponse.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    expect(database.ledgerEvents.listByProduct('fund-001').map((event) => event.id)).not.toEqual(
      expect.arrayContaining(['direct-sell-after-close', 'direct-redeem-after-close'])
    );
  });

  it('rejects direct sell and redeem writes whose quantity exceeds current holdings', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const sellResponse = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'direct-sell-over-held-quantity',
        date: '2026-06-19',
        type: 'sell',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000,
        quantity: 82410.56
      })
    );
    const redeemResponse = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'direct-redeem-over-held-quantity',
        date: '2026-06-19',
        type: 'redeem',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000,
        quantity: 82410.56
      })
    );

    expect(sellResponse.status).toBe(400);
    expect(redeemResponse.status).toBe(400);
    await expect(sellResponse.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'quantity' });
    await expect(redeemResponse.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'quantity' });
    expect(database.ledgerEvents.listByProduct('fund-001').map((event) => event.id)).not.toEqual(
      expect.arrayContaining(['direct-sell-over-held-quantity', 'direct-redeem-over-held-quantity'])
    );
  });

  it('rejects direct sell and redeem writes without an explicit quantity', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const sellResponse = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'direct-sell-missing-quantity',
        date: '2026-06-19',
        type: 'sell',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000
      })
    );
    const redeemResponse = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'direct-redeem-missing-quantity',
        date: '2026-06-19',
        type: 'redeem',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000
      })
    );

    expect(sellResponse.status).toBe(400);
    expect(redeemResponse.status).toBe(400);
    await expect(sellResponse.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'quantity' });
    await expect(redeemResponse.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'quantity' });
    expect(database.ledgerEvents.listByProduct('fund-001').map((event) => event.id)).not.toEqual(
      expect.arrayContaining(['direct-sell-missing-quantity', 'direct-redeem-missing-quantity'])
    );
  });

  it('allows amount-only bank wealth redemptions without writing fake quantities', async () => {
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
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'redeem-wealth',
        date: '2026-06-18',
        type: 'redeem',
        accountId: 'bank',
        productId: 'wealth-001',
        currency: 'CNY',
        amount: 1100
      })
    );
    const summaryResponse = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-18'));

    expect(response.status).toBe(201);
    expect(database.ledgerEvents.listByProduct('wealth-001')).toContainEqual(
      expect.objectContaining({ id: 'redeem-wealth', amount: 1100, quantity: undefined })
    );
    await expect(summaryResponse.json()).resolves.toMatchObject({
      totalMarketValue: 2200,
      totalProfit: 200,
      realizedProfit: 100
    });
  });

  it('checks direct exit quantity against same-day events that replay before exits', async () => {
    database = seededDatabase();
    database.products.save({
      id: 'same-day-reconciled',
      accountId: 'fund-account',
      name: '当日校准产品',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'same-day-reconcile',
      date: '2026-06-19',
      type: 'position_reconciliation',
      accountId: 'fund-account',
      productId: 'same-day-reconciled',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000,
      reason: '按平台状态校准',
      dataQuality: 'reconciled_snapshot'
    });
    database.products.save({
      id: 'same-day-bought',
      accountId: 'fund-account',
      name: '当日买入产品',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'same-day-buy-before-exit',
      date: '2026-06-19',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'same-day-bought',
      currency: 'CNY',
      amount: 1000,
      quantity: 100
    });
    const api = createApiHandler(database);

    const reconciledExit = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'same-day-exit-before-reconcile',
        date: '2026-06-19',
        type: 'redeem',
        accountId: 'fund-account',
        productId: 'same-day-reconciled',
        currency: 'CNY',
        amount: 1000,
        quantity: 100
      })
    );
    const boughtExit = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'same-day-exit-after-buy',
        date: '2026-06-19',
        type: 'redeem',
        accountId: 'fund-account',
        productId: 'same-day-bought',
        currency: 'CNY',
        amount: 600,
        quantity: 60
      })
    );

    expect(reconciledExit.status).toBe(400);
    await expect(reconciledExit.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'quantity' });
    expect(boughtExit.status).toBe(201);
    expect(database.ledgerEvents.listByProduct('same-day-reconciled').map((event) => event.id)).not.toContain('same-day-exit-before-reconcile');
    expect(database.ledgerEvents.listByProduct('same-day-bought').map((event) => event.id)).toContain('same-day-exit-after-buy');
  });

  it('rejects direct exits that rely on future-dated holdings', async () => {
    database = seededDatabase();
    database.products.save({
      id: 'future-bought',
      accountId: 'fund-account',
      name: '未来买入产品',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'future-buy',
      date: '2026-06-20',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'future-bought',
      currency: 'CNY',
      amount: 1000,
      quantity: 100
    });
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'exit-before-future-buy',
        date: '2026-06-19',
        type: 'redeem',
        accountId: 'fund-account',
        productId: 'future-bought',
        currency: 'CNY',
        amount: 500,
        quantity: 50
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'quantity' });
    expect(database.ledgerEvents.listByProduct('future-bought').map((event) => event.id)).not.toContain('exit-before-future-buy');
  });

  it('rejects direct valuation writes when valuation readiness fails', async () => {
    database = seededDatabase();
    database.ledgerEvents.save({
      id: 'redeem-before-direct-valuation',
      date: '2026-06-18',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 97511.36,
      quantity: 82410.55
    });
    database.products.save({
      id: 'new-fund',
      accountId: 'fund-account',
      name: '未建账基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    const api = createApiHandler(database);

    const closedProductValuation = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'direct-valuation-closed',
        date: '2026-06-19',
        type: 'valuation',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        marketValue: 1000
      })
    );
    const missingAnchorValuation = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'direct-valuation-missing-anchor',
        date: '2026-06-19',
        type: 'valuation',
        accountId: 'fund-account',
        productId: 'new-fund',
        currency: 'CNY',
        marketValue: 1000
      })
    );

    expect(closedProductValuation.status).toBe(400);
    expect(missingAnchorValuation.status).toBe(400);
    await expect(closedProductValuation.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    await expect(missingAnchorValuation.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toEqual(
      expect.arrayContaining(['direct-valuation-closed', 'direct-valuation-missing-anchor'])
    );
  });

  it('rejects structurally incomplete or non-finite ledger write payloads', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);
    const cases: Array<[string, Request, string]> = [
      [
        'id',
        jsonRequest('http://127.0.0.1/api/ledger-events', {
          id: '',
          date: '2026-06-19',
          type: 'buy',
          accountId: 'fund-account',
          productId: 'fund-001',
          currency: 'CNY',
          amount: 1000
        }),
        'id'
      ],
      [
        'type',
        jsonRequest('http://127.0.0.1/api/ledger-events', {
          id: 'bad-type',
          date: '2026-06-19',
          type: 'manual_note',
          accountId: 'fund-account',
          productId: 'fund-001',
          currency: 'CNY',
          amount: 1000
        }),
        'type'
      ],
      [
        'accountId',
        jsonRequest('http://127.0.0.1/api/ledger-events', {
          id: 'missing-account',
          date: '2026-06-19',
          type: 'buy',
          accountId: '',
          productId: 'fund-001',
          currency: 'CNY',
          amount: 1000
        }),
        'accountId'
      ],
      [
        'amount',
        jsonRequest('http://127.0.0.1/api/ledger-events', {
          id: 'zero-buy',
          date: '2026-06-19',
          type: 'buy',
          accountId: 'fund-account',
          productId: 'fund-001',
          currency: 'CNY',
          amount: 0
        }),
        'amount'
      ],
      [
        'productId',
        jsonRequest('http://127.0.0.1/api/ledger-events', {
          id: 'missing-product',
          date: '2026-06-19',
          type: 'buy',
          accountId: 'fund-account',
          currency: 'CNY',
          amount: 1000
        }),
        'productId'
      ],
      [
        'marketValue',
        jsonRequest('http://127.0.0.1/api/ledger-events', {
          id: 'valuation-without-value',
          date: '2026-06-19',
          type: 'valuation',
          accountId: 'fund-account',
          productId: 'fund-001',
          currency: 'CNY'
        }),
        'marketValue'
      ],
      [
        'quantity',
        jsonRequest('http://127.0.0.1/api/ledger-events', {
          id: 'null-quantity',
          date: '2026-06-19',
          type: 'buy',
          accountId: 'fund-account',
          productId: 'fund-001',
          currency: 'CNY',
          amount: 1000,
          quantity: null
        }),
        'quantity'
      ],
      [
        'quantity',
        jsonRequest('http://127.0.0.1/api/ledger-events', {
          id: 'zero-quantity-buy',
          date: '2026-06-19',
          type: 'buy',
          accountId: 'fund-account',
          productId: 'fund-001',
          currency: 'CNY',
          amount: 1000,
          quantity: 0
        }),
        'quantity'
      ],
      [
        'dataQuality',
        jsonRequest('http://127.0.0.1/api/ledger-events', {
          id: 'bad-data-quality',
          date: '2026-06-19',
          type: 'buy',
          accountId: 'fund-account',
          productId: 'fund-001',
          currency: 'CNY',
          amount: 1000,
          dataQuality: 'made_up_quality'
        }),
        'dataQuality'
      ],
      [
        'dataQuality',
        jsonRequest('http://127.0.0.1/api/ledger-events', {
          id: 'valuation-with-estimated-trade-quality',
          date: '2026-06-19',
          type: 'valuation',
          accountId: 'fund-account',
          productId: 'fund-001',
          currency: 'CNY',
          marketValue: 98000,
          dataQuality: 'manual_estimate'
        }),
        'dataQuality'
      ],
      [
        'dataQuality',
        jsonRequest('http://127.0.0.1/api/ledger-events', {
          id: 'valuation-with-exact-history-quality',
          date: '2026-06-19',
          type: 'valuation',
          accountId: 'fund-account',
          productId: 'fund-001',
          currency: 'CNY',
          marketValue: 98000,
          dataQuality: 'exact_history'
        }),
        'dataQuality'
      ],
      [
        'amount',
        rawJsonRequest(
          'http://127.0.0.1/api/ledger-events',
          '{"id":"infinite-amount","date":"2026-06-19","type":"buy","accountId":"fund-account","productId":"fund-001","currency":"CNY","amount":1e999}'
        ),
        'amount'
      ]
    ];

    for (const [id, request, field] of cases) {
      const response = await api(request);

      expect(response.status, id).toBe(400);
      await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field });
    }
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toEqual(
      expect.arrayContaining([
        'bad-type',
        'missing-account',
        'zero-buy',
        'missing-product',
        'valuation-without-value',
        'null-quantity',
        'zero-quantity-buy',
        'bad-data-quality',
        'valuation-with-estimated-trade-quality',
        'valuation-with-exact-history-quality',
        'infinite-amount'
      ])
    );
  });

  it('rejects invalid opening imports and reconciliation snapshots atomically', async () => {
    database = seededDatabase();
    database.accounts.save({ id: 'broker', name: '华泰证券', type: 'brokerage', baseCurrency: 'CNY' });
    const api = createApiHandler(database);

    const openingResponse = await api(
      jsonRequest('http://127.0.0.1/api/onboarding/opening-positions', {
        products: [
          {
            id: 'bad-import-fund',
            accountId: 'fund-account',
            name: '错误导入基金',
            kind: 'off_exchange_fund',
            currency: 'CNY',
            status: 'open'
          }
        ],
        events: [
          {
            id: 'bad-import-open',
            date: '2026-06-19',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'bad-import-fund',
            currency: 'CNY',
            quantity: 100,
            marketValue: -1000,
            costBasis: 900
          }
        ]
      })
    );
    const reconcileResponse = await api(
      jsonRequest('http://127.0.0.1/api/products/fund-001/reconcile-position', {
        id: 'bad-reconcile',
        date: 'not-a-date',
        accountId: 'fund-account',
        currency: 'CNY',
        quantity: 90,
        marketValue: 1200,
        costBasis: 1000,
        reason: '对账校准'
      })
    );
    const reconcileWrongAccount = await api(
      jsonRequest('http://127.0.0.1/api/products/fund-001/reconcile-position', {
        id: 'bad-reconcile-account',
        date: '2026-06-19',
        accountId: 'broker',
        currency: 'CNY',
        quantity: 90,
        marketValue: 1200,
        costBasis: 1000,
        reason: '账户错误'
      })
    );
    const reconcileMissingReason = await api(
      jsonRequest('http://127.0.0.1/api/products/fund-001/reconcile-position', {
        id: 'bad-reconcile-reason',
        date: '2026-06-19',
        accountId: 'fund-account',
        currency: 'CNY',
        quantity: 90,
        marketValue: 1200,
        costBasis: 1000
      })
    );
    const reconcileMissingQuantity = await api(
      jsonRequest('http://127.0.0.1/api/products/fund-001/reconcile-position', {
        id: 'bad-reconcile-quantity',
        date: '2026-06-19',
        accountId: 'fund-account',
        currency: 'CNY',
        marketValue: 1200,
        costBasis: 1000,
        reason: '缺少份额'
      })
    );
    const reconcileMissingMarketValue = await api(
      jsonRequest('http://127.0.0.1/api/products/fund-001/reconcile-position', {
        id: 'bad-reconcile-market-value',
        date: '2026-06-19',
        accountId: 'fund-account',
        currency: 'CNY',
        quantity: 90,
        costBasis: 1000,
        reason: '缺少市值'
      })
    );

    expect(openingResponse.status).toBe(400);
    expect(reconcileResponse.status).toBe(400);
    expect(reconcileWrongAccount.status).toBe(400);
    expect(reconcileMissingReason.status).toBe(400);
    expect(reconcileMissingQuantity.status).toBe(400);
    expect(reconcileMissingMarketValue.status).toBe(400);
    await expect(openingResponse.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'marketValue' });
    await expect(reconcileResponse.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'date' });
    await expect(reconcileWrongAccount.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'accountId' });
    await expect(reconcileMissingReason.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'reason' });
    await expect(reconcileMissingQuantity.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'quantity' });
    await expect(reconcileMissingMarketValue.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'marketValue' });
    expect(database.products.listForRecordDetails().map((product) => product.id)).not.toContain('bad-import-fund');
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toEqual(expect.arrayContaining(['bad-import-open', 'bad-reconcile', 'bad-reconcile-account', 'bad-reconcile-reason', 'bad-reconcile-quantity', 'bad-reconcile-market-value']));
  });

  it('rejects direct non-bank position reconciliation writes without quantity', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'direct-reconcile-missing-quantity',
        date: '2026-06-19',
        type: 'position_reconciliation',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        marketValue: 1200,
        costBasis: 1000,
        reason: '对账校准'
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'quantity' });
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toContain('direct-reconcile-missing-quantity');
  });

  it('normalizes direct position reconciliation writes with a data-quality marker', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'direct-reconcile-without-quality',
        date: '2026-06-19',
        type: 'position_reconciliation',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        quantity: 90000,
        marketValue: 120000,
        costBasis: 100000,
        reason: '对账校准'
      })
    );

    expect(response.status).toBe(201);
    expect(database.ledgerEvents.listByProduct('fund-001')).toContainEqual(
      expect.objectContaining({
        id: 'direct-reconcile-without-quality',
        dataQuality: 'reconciled_snapshot'
      })
    );
  });

  it('rejects position reconciliation that would overwrite an existing ledger event id', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/products/fund-001/reconcile-position', {
        id: 'open-fund',
        date: '2026-06-19',
        accountId: 'fund-account',
        currency: 'CNY',
        quantity: 90,
        marketValue: 1200,
        costBasis: 1000,
        reason: '重复编号校准'
      })
    );
    const existingEvent = database.ledgerEvents.listAll().find((event) => event.id === 'open-fund');

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'id' });
    expect(existingEvent).toMatchObject({
      id: 'open-fund',
      type: 'opening_position',
      marketValue: 97511.36
    });
  });

  it('rejects backdated position reconciliation that would make later exits exceed holdings', async () => {
    database = seededDatabase();
    database.ledgerEvents.save({
      id: 'later-large-redeem-after-calibration',
      date: '2026-06-19',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 97600,
      quantity: 82400
    });
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/products/fund-001/reconcile-position', {
        id: 'backdated-low-quantity-reconcile',
        date: '2026-06-18',
        accountId: 'fund-account',
        currency: 'CNY',
        quantity: 100,
        marketValue: 1200,
        costBasis: 1000,
        reason: '回填校准但会破坏后续赎回'
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'quantity' });
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toContain('backdated-low-quantity-reconcile');
  });

  it('rejects direct position reconciliation writes that would make later exits exceed holdings', async () => {
    database = seededDatabase();
    database.ledgerEvents.save({
      id: 'later-large-redeem-after-direct-calibration',
      date: '2026-06-19',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 97600,
      quantity: 82400
    });
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/ledger-events', {
        id: 'direct-backdated-low-quantity-reconcile',
        date: '2026-06-18',
        type: 'position_reconciliation',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        quantity: 100,
        marketValue: 1200,
        costBasis: 1000,
        reason: '直接写入校准但会破坏后续赎回',
        dataQuality: 'reconciled_snapshot'
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'quantity' });
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toContain('direct-backdated-low-quantity-reconcile');
  });

  it('refreshes configured provider data through API without live network', async () => {
    database = seededDatabase();
    const api = createApiHandler(database, {
      now: () => '2026-06-18T10:00:00.000Z',
      baselineProvider: {
        async fetch(kind, date) {
          return {
            id: `${kind}:${date}`,
            kind,
            source: 'fake-provider',
            date,
            value: kind === 'USD_CNY' ? 7.18 : kind === 'CN_SAVINGS_BOND_5Y' ? 0.017 : 3977.55,
            currency: 'CNY',
            providerTimestamp: `${date}T15:00:00.000Z`,
            fallback: false
          };
        }
      }
    });

    const response = await api(
      jsonRequest('http://127.0.0.1/api/providers/refresh', {
        kinds: ['USD_CNY', 'CSI300_CLOSE'],
        dates: ['2026-06-18']
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({ inserted: 2, skipped: 0 });
    expect(database.baselineDataPoints.list().map((point) => point.id)).toEqual(['CSI300_CLOSE:2026-06-18', 'USD_CNY:2026-06-18']);
    expect(database.jobRuns.list().map((job) => ({ type: job.type, generatedRecords: job.generatedRecords }))).toEqual(
      expect.arrayContaining([
        { type: 'fx_refresh', generatedRecords: 1 },
        { type: 'market_refresh', generatedRecords: 1 }
      ])
    );
  });

  it('uses default provider refresh request parameters', async () => {
    database = seededDatabase();
    const api = createApiHandler(database, {
      now: () => '2026-06-18T10:00:00.000Z',
      baselineProvider: {
        async fetch(kind, date) {
          return {
            id: `${kind}:${date}`,
            kind,
            source: 'default-provider',
            date,
            value: 1,
            currency: 'CNY',
            providerTimestamp: `${date}T15:00:00.000Z`,
            fallback: false
          };
        }
      }
    });

    const response = await api(jsonRequest('http://127.0.0.1/api/providers/refresh', {}));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ inserted: 6, skipped: 0 });
  });

  it('returns a failed provider refresh response and records the failed job', async () => {
    database = seededDatabase();
    const api = createApiHandler(database, {
      now: () => '2026-06-18T10:00:00.000Z',
      baselineProvider: {
        async fetch() {
          throw new Error('provider unavailable');
        }
      }
    });

    const response = await api(
      jsonRequest('http://127.0.0.1/api/providers/refresh', {
        kinds: ['USD_CNY'],
        dates: ['2026-06-18']
      })
    );

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({ error: 'provider_refresh_failed', message: 'provider unavailable', inserted: 0, skipped: 0 });
    expect(database.jobRuns.list()).toMatchObject([
      {
        id: 'fx_refresh:2026-06-18T10:00:00.000Z',
        type: 'fx_refresh',
        status: 'failed',
        generatedRecords: 0,
        skippedRecords: 0,
        error: 'provider unavailable'
      }
    ]);
  });

  it('records inserted and skipped counts when provider refresh fails after partial progress', async () => {
    database = seededDatabase();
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
    const api = createApiHandler(database, {
      now: () => '2026-06-18T10:00:00.000Z',
      baselineProvider: {
        async fetch(kind, date) {
          if (kind === 'SP500_CLOSE') {
            throw new Error('sp500 unavailable');
          }
          return {
            id: `${kind}:${date}`,
            kind,
            source: 'fake-provider',
            date,
            value: 1,
            currency: 'CNY',
            providerTimestamp: `${date}T15:00:00.000Z`,
            fallback: false
          };
        }
      }
    });

    const response = await api(
      jsonRequest('http://127.0.0.1/api/providers/refresh', {
        kinds: ['USD_CNY', 'CSI300_CLOSE', 'SP500_CLOSE'],
        dates: ['2026-06-18']
      })
    );

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toMatchObject({
      error: 'provider_refresh_failed',
      message: 'sp500 unavailable',
      inserted: 1,
      skipped: 1
    });
    expect(database.baselineDataPoints.exists('CSI300_CLOSE:2026-06-18')).toBe(true);
    expect(database.baselineDataPoints.exists('SP500_CLOSE:2026-06-18')).toBe(false);
    expect(database.jobRuns.list()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'fx_refresh',
          status: 'success',
          generatedRecords: 0,
          skippedRecords: 1
        }),
        expect.objectContaining({
          type: 'market_refresh',
          status: 'failed',
          generatedRecords: 1,
          skippedRecords: 0,
          error: 'sp500 unavailable'
        })
      ])
    );
  });

  it('rejects invalid provider refresh request parameters before calling providers', async () => {
    database = seededDatabase();
    let fetchCount = 0;
    const api = createApiHandler(database, {
      now: () => '2026-06-18T10:00:00.000Z',
      baselineProvider: {
        async fetch(kind, date) {
          fetchCount += 1;
          return {
            id: `${kind}:${date}`,
            kind,
            source: 'fake-provider',
            date,
            value: 1,
            currency: 'CNY',
            providerTimestamp: `${date}T15:00:00.000Z`,
            fallback: false
          };
        }
      }
    });

    const invalidKind = await api(
      jsonRequest('http://127.0.0.1/api/providers/refresh', {
        kinds: ['BAD_KIND'],
        dates: ['2026-06-18']
      })
    );
    const invalidDate = await api(
      jsonRequest('http://127.0.0.1/api/providers/refresh', {
        kinds: ['USD_CNY'],
        dates: ['2026-02-31']
      })
    );

    expect(invalidKind.status).toBe(400);
    expect(invalidDate.status).toBe(400);
    await expect(invalidKind.json()).resolves.toEqual({ error: 'invalid_provider_refresh', field: 'kinds' });
    await expect(invalidDate.json()).resolves.toEqual({ error: 'invalid_provider_refresh', field: 'dates' });
    expect(fetchCount).toBe(0);
    expect(database.baselineDataPoints.list()).toEqual([]);
    expect(database.jobRuns.list()).toEqual([]);
  });

  it('normalizes non-error provider refresh failures', async () => {
    database = seededDatabase();
    const api = createApiHandler(database, {
      now: () => '2026-06-18T10:00:00.000Z',
      baselineProvider: {
        async fetch() {
          throw 'provider unavailable';
        }
      }
    });

    const response = await api(
      jsonRequest('http://127.0.0.1/api/providers/refresh', {
        kinds: ['USD_CNY'],
        dates: ['2026-06-18']
      })
    );

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({ error: 'provider_refresh_failed', message: 'provider unavailable', inserted: 0, skipped: 0 });
    expect(database.jobRuns.list()).toMatchObject([{ status: 'failed', error: 'provider unavailable' }]);
  });

  it('uses the real provider factory when no provider is injected', async () => {
    database = seededDatabase();
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ rates: { CNY: 7.18 }, date: '2026-06-18' }), { status: 200 }))
        .mockResolvedValueOnce(new Response('第四期储蓄国债（电子式）期限五年，票面年利率为1.70%。', { status: 200 }))
    );
    const api = createApiHandler(database, { now: () => '2026-06-18T10:00:00.000Z' });

    const response = await api(
      jsonRequest('http://127.0.0.1/api/providers/refresh', {
        kinds: ['USD_CNY', 'CN_SAVINGS_BOND_5Y'],
        dates: ['2026-06-18']
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ inserted: 2, skipped: 0 });
  });

  it('creates position reconciliation and resolves data-quality issues', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const reconcileResponse = await api(
      jsonRequest('http://127.0.0.1/api/products/fund-001/reconcile-position', {
        id: 'reconcile-fund',
        date: '2026-06-19',
        accountId: 'fund-account',
        currency: 'CNY',
        quantity: 90,
        marketValue: 1200,
        costBasis: 1000,
        reason: '对账校准'
      })
    );
    const resolveResponse = await api(
      jsonRequest('http://127.0.0.1/api/data-quality/issues/missing-cost/resolve', {
        status: 'accepted'
      })
    );

    expect(reconcileResponse.status).toBe(201);
    expect(resolveResponse.status).toBe(200);
    expect(database.ledgerEvents.listByProduct('fund-001')).toMatchObject([
      { id: 'open-fund' },
      { id: 'reconcile-fund', type: 'position_reconciliation', reason: '对账校准' }
    ]);
    expect(database.dataQualityIssues.listOpen()).toEqual([]);
  });

  it('allows position reconciliation when only quantity and market value are known', async () => {
    database = seededDatabase();
    const api = createApiHandler(database, { now: () => '2026-06-19T10:00:00.000Z' });

    const reconcileResponse = await api(
      jsonRequest('http://127.0.0.1/api/products/fund-001/reconcile-position', {
        id: 'reconcile-without-cost',
        date: '2026-06-19',
        accountId: 'fund-account',
        currency: 'CNY',
        quantity: 90,
        marketValue: 1200,
        reason: '平台只显示份额和市值'
      })
    );
    const summaryResponse = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-19'));
    const issuesResponse = await api(new Request('http://127.0.0.1/api/data-quality/issues?asOfDate=2026-06-19'));

    expect(reconcileResponse.status).toBe(201);
    await expect(summaryResponse.json()).resolves.toMatchObject({
      totalMarketValue: 1200,
      totalProfit: 0
    });
    await expect(issuesResponse.json()).resolves.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          id: 'missing_cost_basis:fund-001',
          type: 'missing_cost_basis',
          message: '缺失校准成本'
        })
      ])
    });
  });

  it('allows bank wealth position reconciliation without quantity', async () => {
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
      id: 'open-wealth',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'bank',
      productId: 'wealth-001',
      currency: 'CNY',
      marketValue: 2000,
      costBasis: 2000
    });
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/products/wealth-001/reconcile-position', {
        id: 'reconcile-wealth',
        date: '2026-06-20',
        accountId: 'bank',
        currency: 'CNY',
        marketValue: 2300,
        costBasis: 2100,
        reason: '银行理财平台对账'
      })
    );

    expect(response.status).toBe(201);
    expect(database.ledgerEvents.listByProduct('wealth-001')).toContainEqual(
      expect.objectContaining({ id: 'reconcile-wealth', quantity: undefined, marketValue: 2300, costBasis: 2100 })
    );
  });

  it('resolves data-quality issues as resolved status', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const resolveResponse = await api(
      jsonRequest('http://127.0.0.1/api/data-quality/issues/missing-cost/resolve', {
        status: 'resolved'
      })
    );

    expect(resolveResponse.status).toBe(200);
    expect(database.dataQualityIssues.listOpen()).toEqual([]);
  });

  it('rejects invalid data-quality issue status updates', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/data-quality/issues/missing-cost/resolve', {
        status: 'ignored'
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_data_quality_status' });
    expect(database.dataQualityIssues.listOpen()).toMatchObject([{ id: 'missing-cost', status: 'open' }]);
  });

  it('returns not_found when resolving a missing data-quality issue', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/data-quality/issues/no-such-issue/resolve', {
        status: 'accepted'
      })
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: 'not_found' });
    expect(database.dataQualityIssues.listOpen()).toMatchObject([{ id: 'missing-cost', status: 'open' }]);
  });

  it('accepts derived missing FX issues before the background scan persists them', async () => {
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
    const api = createApiHandler(database);

    const beforeResponse = await api(new Request('http://127.0.0.1/api/data-quality/issues?asOfDate=2026-06-18'));
    const acceptResponse = await api(
      jsonRequest('http://127.0.0.1/api/data-quality/issues/missing_fx_rate:USD_CNY:2026-06-18/resolve', {
        status: 'accepted'
      })
    );
    const afterResponse = await api(new Request('http://127.0.0.1/api/data-quality/issues?asOfDate=2026-06-18'));

    await expect(beforeResponse.json()).resolves.toMatchObject({
      issues: [{ id: 'missing_fx_rate:USD_CNY:2026-06-18', type: 'missing_fx_rate' }]
    });
    expect(acceptResponse.status).toBe(200);
    await expect(afterResponse.json()).resolves.toEqual({ issues: [], acceptedRiskCount: 1 });
  });

  it('drops accepted derived risk count after the underlying missing cost is fixed', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'market-only-fund',
      accountId: 'fund-account',
      name: '只知道市值基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'market-only-open',
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'market-only-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 3000,
      dataQuality: 'market_value_only'
    });
    const api = createApiHandler(database);

    const acceptResponse = await api(
      jsonRequest('http://127.0.0.1/api/data-quality/issues/missing_cost_basis:market-only-fund/resolve?asOfDate=2026-06-18', {
        status: 'accepted'
      })
    );
    const beforeFixResponse = await api(new Request('http://127.0.0.1/api/data-quality/issues?asOfDate=2026-06-18'));
    database.revisions.save({
      id: 'revision-market-only-cost-after-accept',
      targetEventId: 'market-only-open',
      reason: '补充历史成本',
      revisedAt: '2026-06-18T10:00:00.000Z',
      replacement: {
        costBasis: 2600,
        dataQuality: 'opening_cost_known'
      }
    });
    const afterFixResponse = await api(new Request('http://127.0.0.1/api/data-quality/issues?asOfDate=2026-06-18'));

    expect(acceptResponse.status).toBe(200);
    await expect(beforeFixResponse.json()).resolves.toEqual({ issues: [], acceptedRiskCount: 1 });
    await expect(afterFixResponse.json()).resolves.toEqual({ issues: [], acceptedRiskCount: 0 });
  });

  it('drops accepted provider-timeout risk count after a later successful provider job', async () => {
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
    const api = createApiHandler(database);

    const beforeResponse = await api(new Request('http://127.0.0.1/api/data-quality/issues?asOfDate=2026-06-18'));
    database.jobRuns.save({
      id: 'market_refresh:2026-06-18T10:00:00.000Z',
      type: 'market_refresh',
      status: 'success',
      startedAt: '2026-06-18T10:00:00.000Z',
      finishedAt: '2026-06-18T10:01:00.000Z',
      generatedRecords: 1,
      skippedRecords: 0
    });
    const afterResponse = await api(new Request('http://127.0.0.1/api/data-quality/issues?asOfDate=2026-06-18'));

    await expect(beforeResponse.json()).resolves.toEqual({ issues: [], acceptedRiskCount: 1 });
    await expect(afterResponse.json()).resolves.toEqual({ issues: [], acceptedRiskCount: 0 });
  });

  it('creates revisions from existing operations and exposes revision history', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const patchResponse = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/open-fund', {
        id: 'revision-open-fund',
        reason: '期初成本录错',
        revisedAt: '2026-06-19T10:00:00.000Z',
        replacement: { costBasis: 89000 }
      })
    );
    const historyResponse = await api(new Request('http://127.0.0.1/api/ledger-events/open-fund/revisions'));
    const history = await historyResponse.json();

    expect(patchResponse.status).toBe(200);
    expect(historyResponse.status).toBe(200);
    expect(history).toMatchObject({
      revisions: [{ id: 'revision-open-fund', targetEventId: 'open-fund', reason: '期初成本录错' }]
    });
  });

  it('allows account cash-flow revisions without product replay checks', async () => {
    database = seededDatabase();
    database.accounts.save({ id: 'broker', name: '华泰证券', type: 'brokerage', baseCurrency: 'CNY' });
    database.ledgerEvents.save({
      id: 'deposit-broker',
      date: '2026-06-18',
      type: 'deposit',
      accountId: 'broker',
      currency: 'CNY',
      amount: 5000
    });
    const api = createApiHandler(database);

    const response = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/deposit-broker', {
        id: 'revision-deposit-broker',
        reason: '银行流水补正',
        revisedAt: '2026-06-19T10:00:00.000Z',
        replacement: { amount: 5200 }
      })
    );

    expect(response.status).toBe(200);
    expect(database.revisions.listByEvent('deposit-broker')).toMatchObject([
      {
        id: 'revision-deposit-broker',
        targetEventId: 'deposit-broker',
        replacement: { amount: 5200 }
      }
    ]);
  });

  it('clears estimated-quantity data-quality when a revision supplies the true trade quantity', async () => {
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
      dataQuality: 'manual_estimate'
    });
    const api = createApiHandler(database);

    const beforeResponse = await api(new Request('http://127.0.0.1/api/data-quality/issues?asOfDate=2026-06-18'));
    const patchResponse = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/estimated-buy', {
        id: 'revision-estimated-buy-quantity',
        reason: '补充真实成交份额',
        revisedAt: '2026-06-19T10:00:00.000Z',
        replacement: { quantity: 952.38 }
      })
    );
    const afterResponse = await api(new Request('http://127.0.0.1/api/data-quality/issues?asOfDate=2026-06-18'));

    await expect(beforeResponse.json()).resolves.toMatchObject({
      issues: [{ id: 'estimated_quantity:estimated-buy', message: '缺少成交份额' }]
    });
    expect(patchResponse.status).toBe(200);
    expect(database.revisions.listByEvent('estimated-buy')).toMatchObject([
      {
        id: 'revision-estimated-buy-quantity',
        replacement: { quantity: 952.38, dataQuality: 'exact_history' }
      }
    ]);
    await expect(afterResponse.json()).resolves.toEqual({ issues: [], acceptedRiskCount: 0 });
  });

  it('clears missing-cost data-quality when a revision supplies the opening cost basis', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'market-only-fund',
      accountId: 'fund-account',
      name: '只知道市值基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'market-only-open',
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'market-only-fund',
      currency: 'CNY',
      quantity: 100,
      marketValue: 3000,
      dataQuality: 'market_value_only'
    });
    const api = createApiHandler(database);

    const beforeResponse = await api(new Request('http://127.0.0.1/api/data-quality/issues?asOfDate=2026-06-18'));
    const patchResponse = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/market-only-open', {
        id: 'revision-market-only-cost',
        reason: '补充期初历史成本',
        revisedAt: '2026-06-19T10:00:00.000Z',
        replacement: { costBasis: 2600 }
      })
    );
    const afterResponse = await api(new Request('http://127.0.0.1/api/data-quality/issues?asOfDate=2026-06-18'));

    await expect(beforeResponse.json()).resolves.toMatchObject({
      issues: [{ id: 'missing_cost_basis:market-only-fund', message: '缺失成本' }]
    });
    expect(patchResponse.status).toBe(200);
    expect(database.revisions.listByEvent('market-only-open')).toMatchObject([
      {
        id: 'revision-market-only-cost',
        replacement: { costBasis: 2600, dataQuality: 'opening_cost_known' }
      }
    ]);
    await expect(afterResponse.json()).resolves.toEqual({ issues: [], acceptedRiskCount: 0 });
  });

  it('rejects duplicate revision ids instead of overwriting revision history', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const firstResponse = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/open-fund', {
        id: 'revision-open-fund',
        reason: '期初成本录错',
        revisedAt: '2026-06-19T10:00:00.000Z',
        replacement: { costBasis: 89000 }
      })
    );
    const duplicateResponse = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/open-fund', {
        id: 'revision-open-fund',
        reason: '试图覆盖原修订',
        revisedAt: '2026-06-19T11:00:00.000Z',
        replacement: { costBasis: 91000 }
      })
    );
    const history = database.revisions.listByEvent('open-fund');

    expect(firstResponse.status).toBe(200);
    expect(duplicateResponse.status).toBe(400);
    await expect(duplicateResponse.json()).resolves.toEqual({ error: 'invalid_revision', field: 'id' });
    expect(history).toMatchObject([
      {
        id: 'revision-open-fund',
        reason: '期初成本录错',
        revisedAt: '2026-06-19T10:00:00.000Z',
        replacement: { costBasis: 89000 }
      }
    ]);
  });

  it('rejects revisions that would make an exit quantity exceed holdings at the event date', async () => {
    database = seededDatabase();
    database.ledgerEvents.save({
      id: 'small-sell',
      date: '2026-06-19',
      type: 'sell',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 120,
      quantity: 100
    });
    const api = createApiHandler(database);

    const overQuantityRevision = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/small-sell', {
        id: 'revision-sell-over-held-quantity',
        reason: '卖出份额录错',
        revisedAt: '2026-06-19T10:00:00.000Z',
        replacement: { quantity: 82410.56, amount: 98000 }
      })
    );
    const validRevision = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/small-sell', {
        id: 'revision-sell-within-held-quantity',
        reason: '卖出份额录错',
        revisedAt: '2026-06-19T10:05:00.000Z',
        replacement: { quantity: 82400, amount: 97600 }
      })
    );

    expect(overQuantityRevision.status).toBe(400);
    await expect(overQuantityRevision.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'quantity' });
    expect(validRevision.status).toBe(200);
    expect(database.revisions.listByEvent('small-sell')).toMatchObject([
      {
        id: 'revision-sell-within-held-quantity',
        replacement: { quantity: 82400, amount: 97600 }
      }
    ]);
  });

  it('rejects historical anchor revisions that would make later exits exceed holdings', async () => {
    database = seededDatabase();
    database.ledgerEvents.save({
      id: 'later-large-redeem',
      date: '2026-06-19',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 97600,
      quantity: 82400
    });
    const api = createApiHandler(database);

    const invalidAnchorRevision = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/open-fund', {
        id: 'revision-open-fund-breaks-later-redeem',
        reason: '期初份额录错',
        revisedAt: '2026-06-19T10:00:00.000Z',
        replacement: { quantity: 100 }
      })
    );

    expect(invalidAnchorRevision.status).toBe(400);
    await expect(invalidAnchorRevision.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'quantity' });
    expect(database.revisions.listByEvent('open-fund')).toEqual([]);
  });

  it('rejects revisions that would move product activity onto an existing valuation date', async () => {
    database = seededDatabase();
    database.ledgerEvents.save({
      id: 'buy-before-valuation',
      date: '2026-06-19',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 1000,
      quantity: 900
    });
    database.ledgerEvents.save({
      id: 'valuation-after-buy',
      date: '2026-06-20',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      marketValue: 99000
    });
    const api = createApiHandler(database);

    const response = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/buy-before-valuation', {
        id: 'revision-buy-onto-valuation-date',
        reason: '把买入日期修到已有估值日',
        revisedAt: '2026-06-21T10:00:00.000Z',
        replacement: { date: '2026-06-20' }
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'date' });
    expect(database.revisions.listByEvent('buy-before-valuation')).toEqual([]);
  });

  it('rejects revisions that would move a valuation onto an existing product activity date', async () => {
    database = seededDatabase();
    database.ledgerEvents.save({
      id: 'buy-before-revised-valuation',
      date: '2026-06-19',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 1000,
      quantity: 900
    });
    database.ledgerEvents.save({
      id: 'valuation-to-revise',
      date: '2026-06-20',
      type: 'valuation',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      marketValue: 99000
    });
    const api = createApiHandler(database);

    const response = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/valuation-to-revise', {
        id: 'revision-valuation-onto-buy-date',
        reason: '把估值日期修到已有买入日',
        revisedAt: '2026-06-21T10:00:00.000Z',
        replacement: { date: '2026-06-19' }
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'date' });
    expect(database.revisions.listByEvent('valuation-to-revise')).toEqual([]);
  });

  it('rejects product-changing revisions that would break exits on the original product', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'fund-a',
      accountId: 'fund-account',
      name: '基金 A',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.products.save({
      id: 'fund-b',
      accountId: 'fund-account',
      name: '基金 B',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-fund-a',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'fund-a',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'buy-fund-a',
      date: '2026-02-01',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'fund-a',
      currency: 'CNY',
      amount: 1000,
      quantity: 100
    });
    database.ledgerEvents.save({
      id: 'redeem-fund-a',
      date: '2026-03-01',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'fund-a',
      currency: 'CNY',
      amount: 1500,
      quantity: 150
    });
    const api = createApiHandler(database);

    const response = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/buy-fund-a', {
        id: 'revision-moves-buy-to-fund-b',
        reason: '产品选错',
        revisedAt: '2026-06-19T10:00:00.000Z',
        replacement: { productId: 'fund-b' }
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'quantity' });
    expect(database.revisions.listByEvent('buy-fund-a')).toEqual([]);
  });

  it('rejects starting-anchor revisions that would create a second product opening anchor', async () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'fund-a',
      accountId: 'fund-account',
      name: '基金 A',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.products.save({
      id: 'fund-b',
      accountId: 'fund-account',
      name: '基金 B',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'open-fund-a',
      date: '2026-01-01',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'fund-a',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1000,
      costBasis: 1000
    });
    database.ledgerEvents.save({
      id: 'open-fund-b',
      date: '2026-01-02',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'fund-b',
      currency: 'CNY',
      quantity: 50,
      marketValue: 500,
      costBasis: 500
    });
    const api = createApiHandler(database);

    const response = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/open-fund-a', {
        id: 'revision-moves-opening-to-fund-b',
        reason: '期初持仓产品选错',
        revisedAt: '2026-06-19T10:00:00.000Z',
        replacement: { productId: 'fund-b' }
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    expect(database.revisions.listByEvent('open-fund-a')).toEqual([]);
  });

  it('rejects invalid revisions before they can affect replayed accounting', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const missingTarget = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/missing-event', {
        id: 'revision-missing',
        reason: '不存在的修订',
        revisedAt: '2026-06-19T10:00:00.000Z',
        replacement: { costBasis: 89000 }
      })
    );
    const invalidDate = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/open-fund', {
        id: 'revision-bad-date',
        reason: '日期录错',
        revisedAt: '2026-06-19T10:00:00.000Z',
        replacement: { date: '2026-02-31' }
      })
    );
    const negativeCost = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/open-fund', {
        id: 'revision-negative-cost',
        reason: '成本录错',
        revisedAt: '2026-06-19T10:00:00.000Z',
        replacement: { costBasis: -1 }
      })
    );
    const missingReason = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/open-fund', {
        id: 'revision-missing-reason',
        reason: '',
        revisedAt: '2026-06-19T10:00:00.000Z',
        replacement: { costBasis: 89000 }
      })
    );
    const missingId = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/open-fund', {
        id: '',
        reason: '修订编号为空',
        revisedAt: '2026-06-19T10:00:00.000Z',
        replacement: { costBasis: 89000 }
      })
    );
    const invalidRevisedAt = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/open-fund', {
        id: 'revision-bad-time',
        reason: '修订时间错误',
        revisedAt: 'not-a-date-time',
        replacement: { costBasis: 89000 }
      })
    );
    const impossibleRevisedAt = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/open-fund', {
        id: 'revision-impossible-time',
        reason: '修订时间不存在',
        revisedAt: '2026-02-31T10:00:00.000Z',
        replacement: { costBasis: 89000 }
      })
    );
    const invalidReplacement = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/open-fund', {
        id: 'revision-bad-replacement',
        reason: '修订内容错误',
        revisedAt: '2026-06-19T10:00:00.000Z',
        replacement: null
      })
    );
    const mismatchedAccount = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/open-fund', {
        id: 'revision-wrong-account',
        reason: '账户录错',
        revisedAt: '2026-06-19T10:00:00.000Z',
        replacement: { accountId: 'broker' }
      })
    );
    const changedEventId = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/open-fund', {
        id: 'revision-changes-event-id',
        reason: '试图改变事件身份',
        revisedAt: '2026-06-19T10:00:00.000Z',
        replacement: { id: 'changed-open-fund' }
      })
    );
    const changedEventType = await api(
      patchJsonRequest('http://127.0.0.1/api/ledger-events/open-fund', {
        id: 'revision-changes-event-type',
        reason: '试图改变事件类型',
        revisedAt: '2026-06-19T10:00:00.000Z',
        replacement: { type: 'valuation' }
      })
    );

    expect(missingTarget.status).toBe(404);
    expect(invalidDate.status).toBe(400);
    expect(negativeCost.status).toBe(400);
    expect(missingReason.status).toBe(400);
    expect(missingId.status).toBe(400);
    expect(invalidRevisedAt.status).toBe(400);
    expect(impossibleRevisedAt.status).toBe(400);
    expect(invalidReplacement.status).toBe(400);
    expect(mismatchedAccount.status).toBe(400);
    expect(changedEventId.status).toBe(400);
    expect(changedEventType.status).toBe(400);
    await expect(missingTarget.json()).resolves.toEqual({ error: 'not_found' });
    await expect(invalidDate.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'date' });
    await expect(negativeCost.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'costBasis' });
    await expect(missingReason.json()).resolves.toEqual({ error: 'invalid_revision', field: 'reason' });
    await expect(missingId.json()).resolves.toEqual({ error: 'invalid_revision', field: 'id' });
    await expect(invalidRevisedAt.json()).resolves.toEqual({ error: 'invalid_revision', field: 'revisedAt' });
    await expect(impossibleRevisedAt.json()).resolves.toEqual({ error: 'invalid_revision', field: 'revisedAt' });
    await expect(invalidReplacement.json()).resolves.toEqual({ error: 'invalid_revision', field: 'replacement' });
    await expect(mismatchedAccount.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'accountId' });
    await expect(changedEventId.json()).resolves.toEqual({ error: 'invalid_revision', field: 'replacement' });
    await expect(changedEventType.json()).resolves.toEqual({ error: 'invalid_revision', field: 'replacement' });
    expect(database.revisions.listByEvent('open-fund')).toEqual([]);
  });

  it('confirms and rejects pending entries through API', async () => {
    database = seededDatabase();
    database.pendingEntries.save({
      id: 'pending-confirm',
      planId: 'sip-001',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'sip-buy-001',
        date: '2026-06-18',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000,
        quantity: 900
      }
    });
    database.pendingEntries.save({
      id: 'pending-reject',
      planId: 'sip-002',
      status: 'pending',
      generatedAt: '2026-06-18T09:01:00.000Z',
      event: {
        id: 'sip-buy-002',
        date: '2026-06-18',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 500,
        quantity: 450
      }
    });
    const api = createApiHandler(database);

    const listResponse = await api(new Request('http://127.0.0.1/api/pending-entries'));
    const confirmResponse = await api(jsonRequest('http://127.0.0.1/api/pending-entries/pending-confirm/confirm', {}));
    const rejectResponse = await api(jsonRequest('http://127.0.0.1/api/pending-entries/pending-reject/reject', {}));

    expect(listResponse.status).toBe(200);
    await expect(listResponse.json()).resolves.toMatchObject({
      pendingEntries: [{ id: 'pending-confirm' }, { id: 'pending-reject' }]
    });
    expect(confirmResponse.status).toBe(200);
    expect(rejectResponse.status).toBe(200);
    expect(database.pendingEntries.listByStatus('pending')).toEqual([]);
    expect(database.pendingEntries.listByStatus('confirmed')).toMatchObject([{ id: 'pending-confirm' }]);
    expect(database.pendingEntries.listByStatus('rejected')).toMatchObject([{ id: 'pending-reject' }]);
    expect(database.ledgerEvents.listByProduct('fund-001')).toMatchObject([
      { id: 'open-fund' },
      { id: 'sip-buy-001', type: 'buy' }
    ]);
  });

  it('normalizes pending cash reconciliation when confirming it', async () => {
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
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'cash-account',
      productId: 'cash-cny',
      currency: 'CNY',
      marketValue: 5000,
      costBasis: 5000,
      dataQuality: 'opening_cost_known'
    });
    database.pendingEntries.save({
      id: 'pending-cash-reconcile',
      planId: 'manual-cash-reconcile',
      status: 'pending',
      generatedAt: '2026-06-19T09:00:00.000Z',
      event: {
        id: 'pending-cash-reconcile-ledger',
        date: '2026-06-19',
        type: 'position_reconciliation',
        accountId: 'cash-account',
        productId: 'cash-cny',
        currency: 'CNY',
        marketValue: 6000,
        costBasis: 3000,
        dataQuality: 'reconciled_snapshot',
        reason: '现金待确认校准'
      }
    });
    const api = createApiHandler(database);

    const confirmResponse = await api(jsonRequest('http://127.0.0.1/api/pending-entries/pending-cash-reconcile/confirm', {}));
    const summaryResponse = await api(new Request('http://127.0.0.1/api/portfolio/summary?asOfDate=2026-06-19'));

    expect(confirmResponse.status).toBe(200);
    expect(database.ledgerEvents.listByProduct('cash-cny')).toMatchObject([
      { id: 'open-cash-cny' },
      {
        id: 'pending-cash-reconcile-ledger',
        marketValue: 6000,
        costBasis: 6000,
        dataQuality: 'reconciled_snapshot'
      }
    ]);
    await expect(summaryResponse.json()).resolves.toMatchObject({
      totalMarketValue: 6000,
      totalProfit: 0
    });
  });

  it('normalizes legacy manual-estimate bank wealth pending buys when confirming them', async () => {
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
    database.pendingEntries.save({
      id: 'pending-legacy-wealth',
      planId: 'sip-wealth',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'legacy-wealth-buy',
        date: '2026-06-18',
        type: 'buy',
        accountId: 'wealth-account',
        productId: 'wealth-001',
        currency: 'CNY',
        amount: 1000,
        dataQuality: 'manual_estimate',
        reason: '旧版本定投自动生成，确认后请补充真实成交份额'
      }
    });
    const api = createApiHandler(database);

    const response = await api(jsonRequest('http://127.0.0.1/api/pending-entries/pending-legacy-wealth/confirm', {}));

    expect(response.status).toBe(200);
    expect(database.ledgerEvents.listByProduct('wealth-001')).toMatchObject([
      {
        id: 'legacy-wealth-buy',
        type: 'buy',
        amount: 1000,
        dataQuality: undefined,
        reason: '旧版本定投自动生成，确认后请补充真实成交份额'
      }
    ]);
  });

  it('rejects pending confirmation that would overwrite an existing ledger event id', async () => {
    database = seededDatabase();
    database.pendingEntries.save({
      id: 'pending-duplicate-ledger-id',
      planId: 'sip-duplicate',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'open-fund',
        date: '2026-06-18',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000,
        quantity: 900
      }
    });
    const api = createApiHandler(database);

    const response = await api(jsonRequest('http://127.0.0.1/api/pending-entries/pending-duplicate-ledger-id/confirm', {}));
    const existingEvent = database.ledgerEvents.listAll().find((event) => event.id === 'open-fund');

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'id' });
    expect(database.pendingEntries.listByStatus('pending')).toMatchObject([{ id: 'pending-duplicate-ledger-id' }]);
    expect(existingEvent).toMatchObject({
      id: 'open-fund',
      type: 'opening_position',
      marketValue: 97511.36
    });
  });

  it('rejects pending confirmation that would add a second product starting anchor', async () => {
    database = seededDatabase();
    database.pendingEntries.save({
      id: 'pending-second-anchor',
      planId: 'sip-corrupt',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'pending-second-open',
        date: '2026-06-19',
        type: 'opening_position',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        quantity: 100,
        marketValue: 1200,
        costBasis: 1000
      }
    });
    const api = createApiHandler(database);

    const response = await api(jsonRequest('http://127.0.0.1/api/pending-entries/pending-second-anchor/confirm', {}));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    expect(database.pendingEntries.listByStatus('pending')).toMatchObject([{ id: 'pending-second-anchor' }]);
    expect(database.ledgerEvents.listByProduct('fund-001').map((event) => event.id)).not.toContain('pending-second-open');
  });

  it('rolls back pending confirmation when status update fails after ledger write', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'investment-ledger-'));
    const databasePath = join(dir, 'app.sqlite');
    database = createAppDatabase(databasePath);
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'fund-001',
      accountId: 'fund-account',
      name: '指数基金',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.pendingEntries.save({
      id: 'pending-runtime-confirm',
      planId: 'sip-runtime',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'pending-runtime-ledger',
        date: '2026-06-18',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000,
        quantity: 900
      }
    });
    const triggerDatabase = new DatabaseSync(databasePath);
    triggerDatabase.exec(`
      CREATE TRIGGER fail_pending_confirm_status
      BEFORE UPDATE OF status ON pending_entries
      WHEN NEW.id = 'pending-runtime-confirm' AND NEW.status = 'confirmed'
      BEGIN
        SELECT RAISE(ABORT, 'simulated pending confirmation status failure');
      END;
    `);
    triggerDatabase.close();
    const api = createApiHandler(database, { databasePath });

    const response = await api(jsonRequest('http://127.0.0.1/api/pending-entries/pending-runtime-confirm/confirm', {}));

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: 'pending_confirmation_failed' });
    expect(database.pendingEntries.listByStatus('pending')).toMatchObject([{ id: 'pending-runtime-confirm' }]);
    expect(database.pendingEntries.listByStatus('confirmed')).toEqual([]);
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toContain('pending-runtime-ledger');
  });

  it('rejects invalid pending entries before confirmation writes to the ledger', async () => {
    database = seededDatabase();
    database.pendingEntries.save({
      id: 'pending-invalid',
      planId: 'sip-invalid',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'invalid-pending-buy',
        date: '2026-02-31',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000,
        quantity: 900
      }
    });
    const api = createApiHandler(database);

    const response = await api(jsonRequest('http://127.0.0.1/api/pending-entries/pending-invalid/confirm', {}));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'date' });
    expect(database.pendingEntries.listByStatus('pending')).toMatchObject([{ id: 'pending-invalid' }]);
    expect(database.ledgerEvents.listByProduct('fund-001').map((event) => event.id)).not.toContain('invalid-pending-buy');
  });

  it('rejects pending entries that reference missing products before confirmation writes to the ledger', async () => {
    database = seededDatabase();
    database.pendingEntries.save({
      id: 'pending-missing-product',
      planId: 'sip-invalid',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'pending-buy-missing-product',
        date: '2026-06-18',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'missing-product',
        currency: 'CNY',
        amount: 1000,
        quantity: 900
      }
    });
    const api = createApiHandler(database);

    const response = await api(jsonRequest('http://127.0.0.1/api/pending-entries/pending-missing-product/confirm', {}));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    expect(database.pendingEntries.listByStatus('pending')).toMatchObject([{ id: 'pending-missing-product' }]);
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toContain('pending-buy-missing-product');
  });

  it('rejects pending buy confirmation after the product is fully redeemed', async () => {
    database = seededDatabase();
    database.pendingEntries.save({
      id: 'pending-after-close',
      planId: 'sip-old',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'pending-buy-after-close',
        date: '2026-06-18',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000,
        quantity: 900
      }
    });
    database.ledgerEvents.save({
      id: 'redeem-before-confirm',
      date: '2026-06-18',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 97511.36,
      quantity: 82410.55
    });
    const api = createApiHandler(database);

    const response = await api(jsonRequest('http://127.0.0.1/api/pending-entries/pending-after-close/confirm', {}));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    expect(database.pendingEntries.listByStatus('pending')).toMatchObject([{ id: 'pending-after-close' }]);
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toContain('pending-buy-after-close');
  });

  it('rejects pending sell and redeem confirmation after the product is fully redeemed', async () => {
    database = seededDatabase();
    database.ledgerEvents.save({
      id: 'redeem-before-pending-exit',
      date: '2026-06-18',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 97511.36,
      quantity: 82410.55
    });
    database.pendingEntries.save({
      id: 'pending-sell-after-close',
      planId: 'sip-old',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'pending-sell-after-close-ledger',
        date: '2026-06-19',
        type: 'sell',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000,
        quantity: 100
      }
    });
    database.pendingEntries.save({
      id: 'pending-redeem-after-close',
      planId: 'sip-old',
      status: 'pending',
      generatedAt: '2026-06-18T09:01:00.000Z',
      event: {
        id: 'pending-redeem-after-close-ledger',
        date: '2026-06-19',
        type: 'redeem',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000,
        quantity: 100
      }
    });
    const api = createApiHandler(database);

    const sellResponse = await api(jsonRequest('http://127.0.0.1/api/pending-entries/pending-sell-after-close/confirm', {}));
    const redeemResponse = await api(jsonRequest('http://127.0.0.1/api/pending-entries/pending-redeem-after-close/confirm', {}));

    expect(sellResponse.status).toBe(400);
    expect(redeemResponse.status).toBe(400);
    await expect(sellResponse.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    await expect(redeemResponse.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    expect(database.pendingEntries.listByStatus('pending')).toMatchObject([
      { id: 'pending-sell-after-close' },
      { id: 'pending-redeem-after-close' }
    ]);
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toEqual(
      expect.arrayContaining(['pending-sell-after-close-ledger', 'pending-redeem-after-close-ledger'])
    );
  });

  it('rejects pending non-bank exits without explicit quantities', async () => {
    database = seededDatabase();
    database.pendingEntries.save({
      id: 'pending-redeem-missing-quantity',
      planId: 'manual-exit',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'pending-redeem-missing-quantity-ledger',
        date: '2026-06-18',
        type: 'redeem',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000
      }
    });
    const api = createApiHandler(database);

    const response = await api(jsonRequest('http://127.0.0.1/api/pending-entries/pending-redeem-missing-quantity/confirm', {}));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'quantity' });
    expect(database.pendingEntries.listByStatus('pending')).toMatchObject([{ id: 'pending-redeem-missing-quantity' }]);
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toContain('pending-redeem-missing-quantity-ledger');
  });

  it('rejects pending sell and redeem confirmation whose quantity exceeds current holdings', async () => {
    database = seededDatabase();
    database.pendingEntries.save({
      id: 'pending-sell-over-held-quantity',
      planId: 'sip-old',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'pending-sell-over-held-quantity-ledger',
        date: '2026-06-19',
        type: 'sell',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000,
        quantity: 82410.56
      }
    });
    database.pendingEntries.save({
      id: 'pending-redeem-over-held-quantity',
      planId: 'sip-old',
      status: 'pending',
      generatedAt: '2026-06-18T09:01:00.000Z',
      event: {
        id: 'pending-redeem-over-held-quantity-ledger',
        date: '2026-06-19',
        type: 'redeem',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000,
        quantity: 82410.56
      }
    });
    const api = createApiHandler(database);

    const sellResponse = await api(jsonRequest('http://127.0.0.1/api/pending-entries/pending-sell-over-held-quantity/confirm', {}));
    const redeemResponse = await api(jsonRequest('http://127.0.0.1/api/pending-entries/pending-redeem-over-held-quantity/confirm', {}));

    expect(sellResponse.status).toBe(400);
    expect(redeemResponse.status).toBe(400);
    await expect(sellResponse.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'quantity' });
    await expect(redeemResponse.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'quantity' });
    expect(database.pendingEntries.listByStatus('pending')).toMatchObject([
      { id: 'pending-sell-over-held-quantity' },
      { id: 'pending-redeem-over-held-quantity' }
    ]);
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toEqual(
      expect.arrayContaining(['pending-sell-over-held-quantity-ledger', 'pending-redeem-over-held-quantity-ledger'])
    );
  });

  it('rejects pending position reconciliation confirmation that would make later exits exceed holdings', async () => {
    database = seededDatabase();
    database.ledgerEvents.save({
      id: 'later-large-redeem-after-pending-calibration',
      date: '2026-06-19',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 97600,
      quantity: 82400
    });
    database.pendingEntries.save({
      id: 'pending-backdated-low-quantity-reconcile',
      planId: 'manual-reconcile',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'pending-backdated-low-quantity-reconcile-ledger',
        date: '2026-06-18',
        type: 'position_reconciliation',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        quantity: 100,
        marketValue: 1200,
        costBasis: 1000,
        reason: '待确认校准但会破坏后续赎回',
        dataQuality: 'reconciled_snapshot'
      }
    });
    const api = createApiHandler(database);

    const response = await api(jsonRequest('http://127.0.0.1/api/pending-entries/pending-backdated-low-quantity-reconcile/confirm', {}));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'quantity' });
    expect(database.pendingEntries.listByStatus('pending')).toMatchObject([{ id: 'pending-backdated-low-quantity-reconcile' }]);
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toContain('pending-backdated-low-quantity-reconcile-ledger');
  });

  it('rejects pending non-bank position reconciliation confirmation without quantity', async () => {
    database = seededDatabase();
    database.pendingEntries.save({
      id: 'pending-reconcile-missing-quantity',
      planId: 'manual-reconcile',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'pending-reconcile-missing-quantity-ledger',
        date: '2026-06-19',
        type: 'position_reconciliation',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        marketValue: 1200,
        costBasis: 1000,
        reason: '对账校准'
      }
    });
    const api = createApiHandler(database);

    const response = await api(jsonRequest('http://127.0.0.1/api/pending-entries/pending-reconcile-missing-quantity/confirm', {}));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'quantity' });
    expect(database.pendingEntries.listByStatus('pending')).toMatchObject([{ id: 'pending-reconcile-missing-quantity' }]);
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toContain('pending-reconcile-missing-quantity-ledger');
  });

  it('confirms pending valuation when no other readiness blockers exist', async () => {
    database = seededDatabase();
    database.pendingEntries.save({
      id: 'pending-valuation-ready',
      planId: 'manual-valuation',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'pending-valuation-ready-ledger',
        date: '2026-06-18',
        type: 'valuation',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        marketValue: 99000
      }
    });
    const api = createApiHandler(database);

    const response = await api(jsonRequest('http://127.0.0.1/api/pending-entries/pending-valuation-ready/confirm', {}));

    expect(response.status).toBe(200);
    expect(database.pendingEntries.listByStatus('confirmed')).toMatchObject([{ id: 'pending-valuation-ready' }]);
    expect(database.ledgerEvents.listByProduct('fund-001')).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'pending-valuation-ready-ledger', type: 'valuation', marketValue: 99000 })])
    );
  });

  it('rejects pending valuation confirmation when readiness blockers exist', async () => {
    database = seededDatabase();
    database.pendingEntries.save({
      id: 'pending-valuation-blocked-by-cash-flow',
      planId: 'manual-valuation',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'pending-valuation-blocked-ledger',
        date: '2026-06-18',
        type: 'valuation',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        marketValue: 99000
      }
    });
    database.pendingEntries.save({
      id: 'pending-account-deposit-before-pending-valuation',
      planId: 'manual-account-flow',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'pending-account-deposit-before-pending-valuation-ledger',
        date: '2026-06-18',
        type: 'deposit',
        accountId: 'fund-account',
        currency: 'CNY',
        amount: 1000
      }
    });
    const api = createApiHandler(database);

    const response = await api(jsonRequest('http://127.0.0.1/api/pending-entries/pending-valuation-blocked-by-cash-flow/confirm', {}));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    expect(database.pendingEntries.listByStatus('pending')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'pending-valuation-blocked-by-cash-flow' }),
        expect.objectContaining({ id: 'pending-account-deposit-before-pending-valuation' })
      ])
    );
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toContain('pending-valuation-blocked-ledger');
  });

  it('rejects pending buy confirmation for metadata-closed products', async () => {
    database = seededDatabase();
    database.pendingEntries.save({
      id: 'pending-metadata-closed',
      planId: 'sip-old',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'pending-buy-metadata-closed',
        date: '2026-06-18',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'closed-fund',
        currency: 'CNY',
        amount: 1000,
        quantity: 900
      }
    });
    const api = createApiHandler(database);

    const response = await api(jsonRequest('http://127.0.0.1/api/pending-entries/pending-metadata-closed/confirm', {}));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_ledger_event', field: 'productId' });
    expect(database.pendingEntries.listByStatus('pending')).toMatchObject([{ id: 'pending-metadata-closed' }]);
    expect(database.ledgerEvents.listAll().map((event) => event.id)).not.toContain('pending-buy-metadata-closed');
  });

  it('creates recurring plans and generates due pending entries through APIs', async () => {
    database = seededDatabase();
    const api = createApiHandler(database, { now: () => '2026-06-18T09:00:00.000Z' });

    const createResponse = await api(
      jsonRequest('http://127.0.0.1/api/recurring-plans', {
        id: 'sip-api',
        accountId: 'fund-account',
        productId: 'fund-001',
        amount: 1000,
        currency: 'CNY',
        frequency: 'monthly',
        nextRunDate: '2026-06-18',
        status: 'active'
      })
    );
    const listResponse = await api(new Request('http://127.0.0.1/api/recurring-plans'));
    const generateResponse = await api(jsonRequest('http://127.0.0.1/api/jobs/recurring-investments/generate', { date: '2026-06-18' }));
    const defaultGenerateResponse = await api(jsonRequest('http://127.0.0.1/api/jobs/recurring-investments/generate', {}));

    expect(createResponse.status).toBe(201);
    await expect(listResponse.json()).resolves.toMatchObject({
      recurringPlans: [{ id: 'sip-api', productId: 'fund-001', amount: 1000, nextRunDate: '2026-06-18' }]
    });
    await expect(generateResponse.json()).resolves.toEqual({ generated: 1, skipped: 0 });
    await expect(defaultGenerateResponse.json()).resolves.toEqual({ generated: 0, skipped: 0 });
    expect(database.pendingEntries.listByStatus('pending')).toMatchObject([
      { id: 'recurring:sip-api:2026-06-18', event: { type: 'buy', amount: 1000 } }
    ]);
  });

  it('rejects duplicate recurring plan ids instead of overwriting existing schedules', async () => {
    database = seededDatabase();
    const api = createApiHandler(database, { now: () => '2026-06-18T09:00:00.000Z' });
    await api(
      jsonRequest('http://127.0.0.1/api/recurring-plans', {
        id: 'sip-api',
        accountId: 'fund-account',
        productId: 'fund-001',
        amount: 1000,
        currency: 'CNY',
        frequency: 'monthly',
        nextRunDate: '2026-06-18',
        status: 'active'
      })
    );

    const duplicateResponse = await api(
      jsonRequest('http://127.0.0.1/api/recurring-plans', {
        id: 'sip-api',
        accountId: 'fund-account',
        productId: 'fund-001',
        amount: 5000,
        currency: 'CNY',
        frequency: 'daily',
        nextRunDate: '2026-06-19',
        status: 'paused'
      })
    );

    expect(duplicateResponse.status).toBe(400);
    await expect(duplicateResponse.json()).resolves.toEqual({ error: 'invalid_recurring_plan', field: 'id' });
    expect(database.recurringPlans.list()).toMatchObject([
      { id: 'sip-api', amount: 1000, frequency: 'monthly', nextRunDate: '2026-06-18', status: 'active' }
    ]);
  });

  it('updates recurring plan status without overwriting schedule details', async () => {
    database = seededDatabase();
    const api = createApiHandler(database, { now: () => '2026-06-18T09:00:00.000Z' });
    await api(
      jsonRequest('http://127.0.0.1/api/recurring-plans', {
        id: 'sip-api',
        accountId: 'fund-account',
        productId: 'fund-001',
        amount: 1000,
        currency: 'CNY',
        frequency: 'monthly',
        nextRunDate: '2026-06-18',
        status: 'active'
      })
    );

    const pauseResponse = await api(patchJsonRequest('http://127.0.0.1/api/recurring-plans/sip-api', { status: 'paused' }));

    expect(pauseResponse.status).toBe(200);
    await expect(pauseResponse.json()).resolves.toEqual({ ok: true });
    expect(database.recurringPlans.list()).toMatchObject([
      { id: 'sip-api', amount: 1000, frequency: 'monthly', nextRunDate: '2026-06-18', status: 'paused' }
    ]);
    const generatePausedResponse = await api(jsonRequest('http://127.0.0.1/api/jobs/recurring-investments/generate', { date: '2026-06-18' }));
    await expect(generatePausedResponse.json()).resolves.toEqual({ generated: 0, skipped: 0 });
    const resumeResponse = await api(patchJsonRequest('http://127.0.0.1/api/recurring-plans/sip-api', { status: 'active' }));
    expect(resumeResponse.status).toBe(200);
    expect(database.recurringPlans.list()).toMatchObject([
      { id: 'sip-api', amount: 1000, frequency: 'monthly', nextRunDate: '2026-06-18', status: 'active' }
    ]);
  });

  it('rejects invalid or missing recurring plan status updates', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const missing = await api(patchJsonRequest('http://127.0.0.1/api/recurring-plans/missing-plan', { status: 'paused' }));
    const invalid = await api(patchJsonRequest('http://127.0.0.1/api/recurring-plans/sip-demo', { status: 'deleted' }));

    expect(missing.status).toBe(404);
    expect(invalid.status).toBe(400);
    await expect(missing.json()).resolves.toEqual({ error: 'not_found' });
    await expect(invalid.json()).resolves.toEqual({ error: 'invalid_recurring_plan', field: 'status' });
  });

  it('rejects recurring plans for products that are ledger-closed by next run date', async () => {
    database = seededDatabase();
    database.ledgerEvents.save({
      id: 'redeem-before-sip',
      date: '2026-06-18',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 97511.36,
      quantity: 82410.55
    });
    const api = createApiHandler(database, { now: () => '2026-06-18T09:00:00.000Z' });

    const response = await api(
      jsonRequest('http://127.0.0.1/api/recurring-plans', {
        id: 'bad-sip-ledger-closed',
        accountId: 'fund-account',
        productId: 'fund-001',
        amount: 1000,
        currency: 'CNY',
        frequency: 'monthly',
        nextRunDate: '2026-06-18',
        status: 'active'
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_recurring_plan', field: 'productId' });
    expect(database.recurringPlans.list()).toEqual([]);
  });

  it('rejects recurring plans for cash products', async () => {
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
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'cash-account',
      productId: 'cash-cny',
      currency: 'CNY',
      marketValue: 5000,
      costBasis: 5000,
      dataQuality: 'opening_cost_known'
    });
    const api = createApiHandler(database);

    const response = await api(
      jsonRequest('http://127.0.0.1/api/recurring-plans', {
        id: 'cash-sip',
        accountId: 'cash-account',
        productId: 'cash-cny',
        amount: 1000,
        currency: 'CNY',
        frequency: 'monthly',
        nextRunDate: '2026-06-18',
        status: 'active'
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'invalid_recurring_plan', field: 'productId' });
    expect(database.recurringPlans.list()).toEqual([]);
  });

  it('rejects invalid recurring plans and generation calendar requests', async () => {
    database = seededDatabase();
    database.accounts.save({ id: 'broker', name: '华泰证券', type: 'brokerage', baseCurrency: 'CNY' });
    const api = createApiHandler(database, { now: () => '2026-06-18T09:00:00.000Z' });
    const cases: Array<[Request, string, string]> = [
      [
        jsonRequest('http://127.0.0.1/api/recurring-plans', {
          id: '',
          accountId: 'fund-account',
          productId: 'fund-001',
          amount: 1000,
          currency: 'CNY',
          frequency: 'monthly',
          nextRunDate: '2026-06-18',
          status: 'active'
        }),
        'invalid_recurring_plan',
        'id'
      ],
      [
        jsonRequest('http://127.0.0.1/api/recurring-plans', {
          id: 'bad-sip-amount',
          accountId: 'fund-account',
          productId: 'fund-001',
          amount: -1000,
          currency: 'CNY',
          frequency: 'monthly',
          nextRunDate: '2026-06-18',
          status: 'active'
        }),
        'invalid_recurring_plan',
        'amount'
      ],
      [
        jsonRequest('http://127.0.0.1/api/recurring-plans', {
          id: 'bad-sip-date',
          accountId: 'fund-account',
          productId: 'fund-001',
          amount: 1000,
          currency: 'CNY',
          frequency: 'monthly',
          nextRunDate: '2026-02-31',
          status: 'active'
        }),
        'invalid_recurring_plan',
        'nextRunDate'
      ],
      [
        jsonRequest('http://127.0.0.1/api/recurring-plans', {
          id: 'bad-sip-account',
          accountId: '',
          productId: 'fund-001',
          amount: 1000,
          currency: 'CNY',
          frequency: 'monthly',
          nextRunDate: '2026-06-18',
          status: 'active'
        }),
        'invalid_recurring_plan',
        'accountId'
      ],
      [
        jsonRequest('http://127.0.0.1/api/recurring-plans', {
          id: 'bad-sip-product',
          accountId: 'fund-account',
          productId: '',
          amount: 1000,
          currency: 'CNY',
          frequency: 'monthly',
          nextRunDate: '2026-06-18',
          status: 'active'
        }),
        'invalid_recurring_plan',
        'productId'
      ],
      [
        jsonRequest('http://127.0.0.1/api/recurring-plans', {
          id: 'bad-sip-currency',
          accountId: 'fund-account',
          productId: 'fund-001',
          amount: 1000,
          currency: 'EUR',
          frequency: 'monthly',
          nextRunDate: '2026-06-18',
          status: 'active'
        }),
        'invalid_recurring_plan',
        'currency'
      ],
      [
        jsonRequest('http://127.0.0.1/api/recurring-plans', {
          id: 'bad-sip-frequency',
          accountId: 'fund-account',
          productId: 'fund-001',
          amount: 1000,
          currency: 'CNY',
          frequency: 'quarterly',
          nextRunDate: '2026-06-18',
          status: 'active'
        }),
        'invalid_recurring_plan',
        'frequency'
      ],
      [
        jsonRequest('http://127.0.0.1/api/recurring-plans', {
          id: 'bad-sip-status',
          accountId: 'fund-account',
          productId: 'fund-001',
          amount: 1000,
          currency: 'CNY',
          frequency: 'monthly',
          nextRunDate: '2026-06-18',
          status: 'done'
        }),
        'invalid_recurring_plan',
        'status'
      ],
      [
        jsonRequest('http://127.0.0.1/api/recurring-plans', {
          id: 'bad-sip-missing-account',
          accountId: 'missing-account',
          productId: 'fund-001',
          amount: 1000,
          currency: 'CNY',
          frequency: 'monthly',
          nextRunDate: '2026-06-18',
          status: 'active'
        }),
        'invalid_recurring_plan',
        'accountId'
      ],
      [
        jsonRequest('http://127.0.0.1/api/recurring-plans', {
          id: 'bad-sip-missing-product',
          accountId: 'fund-account',
          productId: 'missing-product',
          amount: 1000,
          currency: 'CNY',
          frequency: 'monthly',
          nextRunDate: '2026-06-18',
          status: 'active'
        }),
        'invalid_recurring_plan',
        'productId'
      ],
      [
        jsonRequest('http://127.0.0.1/api/recurring-plans', {
          id: 'bad-sip-wrong-account',
          accountId: 'broker',
          productId: 'fund-001',
          amount: 1000,
          currency: 'CNY',
          frequency: 'monthly',
          nextRunDate: '2026-06-18',
          status: 'active'
        }),
        'invalid_recurring_plan',
        'accountId'
      ],
      [
        jsonRequest('http://127.0.0.1/api/recurring-plans', {
          id: 'bad-sip-product-currency',
          accountId: 'fund-account',
          productId: 'fund-001',
          amount: 1000,
          currency: 'USD',
          frequency: 'monthly',
          nextRunDate: '2026-06-18',
          status: 'active'
        }),
        'invalid_recurring_plan',
        'currency'
      ],
      [
        jsonRequest('http://127.0.0.1/api/recurring-plans', {
          id: 'bad-sip-closed-product',
          accountId: 'fund-account',
          productId: 'closed-fund',
          amount: 1000,
          currency: 'CNY',
          frequency: 'monthly',
          nextRunDate: '2026-06-18',
          status: 'active'
        }),
        'invalid_recurring_plan',
        'productId'
      ],
      [
        jsonRequest('http://127.0.0.1/api/jobs/recurring-investments/generate', {
          date: 'bad-date'
        }),
        'invalid_recurring_generation',
        'date'
      ],
      [
        jsonRequest('http://127.0.0.1/api/jobs/recurring-investments/generate', {
          date: '2026-06-18',
          tradingCalendar: {
            nonTradingDates: ['2026-06-19'],
            tradingDates: ['2026-13-01']
          }
        }),
        'invalid_recurring_generation',
        'tradingCalendar'
      ]
    ];

    for (const [request, error, field] of cases) {
      const response = await api(request);

      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({ error, field });
    }
    expect(database.recurringPlans.list()).toEqual([]);
    expect(database.pendingEntries.listByStatus('pending')).toEqual([]);
  });

  it('passes trading calendar overrides to recurring generation API', async () => {
    database = seededDatabase();
    const api = createApiHandler(database, { now: () => '2026-06-22T09:00:00.000Z' });
    await api(
      jsonRequest('http://127.0.0.1/api/recurring-plans', {
        id: 'sip-calendar-api',
        accountId: 'fund-account',
        productId: 'fund-001',
        amount: 1000,
        currency: 'CNY',
        frequency: 'daily',
        nextRunDate: '2026-06-19',
        status: 'active'
      })
    );

    const generateResponse = await api(
      jsonRequest('http://127.0.0.1/api/jobs/recurring-investments/generate', {
        date: '2026-06-22',
        tradingCalendar: {
          nonTradingDates: ['2026-06-19'],
          tradingDates: ['2026-06-20']
        }
      })
    );

    await expect(generateResponse.json()).resolves.toEqual({
      generated: 2,
      skipped: 2,
      skipReasons: [{ reason: 'non_trading_day', count: 2 }]
    });
    expect(database.pendingEntries.listByStatus('pending')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'recurring:sip-calendar-api:2026-06-20' }),
        expect.objectContaining({ id: 'recurring:sip-calendar-api:2026-06-22' })
      ])
    );
  });

  it('returns not_found when confirming or rejecting a missing pending entry', async () => {
    database = seededDatabase();
    const api = createApiHandler(database);

    const confirmResponse = await api(jsonRequest('http://127.0.0.1/api/pending-entries/nope/confirm', {}));
    const rejectResponse = await api(jsonRequest('http://127.0.0.1/api/pending-entries/nope/reject', {}));

    expect(confirmResponse.status).toBe(404);
    await expect(confirmResponse.json()).resolves.toEqual({ error: 'not_found' });
    expect(rejectResponse.status).toBe(404);
    await expect(rejectResponse.json()).resolves.toEqual({ error: 'not_found' });
  });

  it('creates backups, restores backups, and exports a PDF through APIs', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'investment-ledger-api-'));
    const databasePath = join(dir, 'app.sqlite');
    const backupPath = join(dir, 'seed.sqlite.bak');
    await writeFile(databasePath, 'current-db');
    await writeFile(backupPath, 'restore-db');
    database = seededDatabase();
    database.backups.save({
      id: 'seed-backup',
      path: backupPath,
      createdAt: '2026-06-18T09:00:00.000Z',
      trigger: 'manual',
      databaseVersion: 1,
      sizeBytes: 'restore-db'.length,
      checksum: 'seed',
      status: 'available'
    });
    const api = createApiHandler(database, {
      databasePath,
      backupDirectory: dir,
      now: () => '2026-06-18T10:00:00.000Z'
    });

    const backupResponse = await api(jsonRequest('http://127.0.0.1/api/backups', {}));
    const restoreResponse = await api(jsonRequest('http://127.0.0.1/api/backups/seed-backup/restore', {}));
    const pdfResponse = await api(jsonRequest('http://127.0.0.1/api/export/pdf', {}));

    expect(backupResponse.status).toBe(201);
    expect(restoreResponse.status).toBe(200);
    expect(pdfResponse.status).toBe(200);
    expect(pdfResponse.headers.get('content-type')).toBe('application/pdf');
    expect(Buffer.from(await pdfResponse.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('returns stable errors when backup creation or restore cannot complete', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'investment-ledger-api-backup-errors-'));
    const databasePath = join(dir, 'missing.sqlite');
    database = seededDatabase();
    database.backups.save({
      id: 'missing-file-backup',
      path: join(dir, 'missing-backup.sqlite.bak'),
      createdAt: '2026-06-18T09:00:00.000Z',
      trigger: 'manual',
      databaseVersion: 1,
      sizeBytes: 0,
      checksum: 'missing',
      status: 'available'
    });
    const api = createApiHandler(database, {
      databasePath,
      backupDirectory: dir,
      now: () => '2026-06-18T10:00:00.000Z'
    });

    const backupResponse = await api(jsonRequest('http://127.0.0.1/api/backups', {}));
    const missingBackupResponse = await api(jsonRequest('http://127.0.0.1/api/backups/not-found/restore', {}));
    const missingFileRestoreResponse = await api(jsonRequest('http://127.0.0.1/api/backups/missing-file-backup/restore', {}));

    expect(backupResponse.status).toBe(500);
    expect(missingBackupResponse.status).toBe(404);
    expect(missingFileRestoreResponse.status).toBe(500);
    await expect(backupResponse.json()).resolves.toEqual({ error: 'backup_failed' });
    await expect(missingBackupResponse.json()).resolves.toEqual({ error: 'not_found' });
    await expect(missingFileRestoreResponse.json()).resolves.toEqual({ error: 'backup_restore_failed' });
  });

  it('uses default now and backup directory when creating backups', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'investment-ledger-default-api-'));
    const databasePath = join(dir, 'app.sqlite');
    await writeFile(databasePath, 'current-db');
    database = seededDatabase();
    const api = createApiHandler(database, { databasePath, backupDirectory: dir });

    const response = await api(jsonRequest('http://127.0.0.1/api/backups', {}));

    expect(response.status).toBe(201);
    expect(database.backups.list()[0]?.trigger).toBe('manual');
  });
});

function seededDatabase(): AppDatabase {
  const db = createAppDatabase(':memory:');
  db.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
  db.products.save({
    id: 'fund-001',
    accountId: 'fund-account',
    name: '易方达沪深300ETF联接',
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
  db.ledgerEvents.save({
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
  });
  db.dataQualityIssues.save({
    id: 'missing-cost',
    type: 'missing_cost_basis',
    severity: 'warning',
    status: 'open',
    productId: 'closed-fund',
    message: '缺失成本',
    suggestedAction: '补充期初成本',
    createdAt: '2026-06-18T09:00:00.000Z'
  });

  return db;
}

function jsonRequest(url: string, body: unknown): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
}


function rawJsonRequest(url: string, body: string): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body
  });
}

function patchJsonRequest(url: string, body: unknown): Request {
  return new Request(url, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
}

function deleteRequest(url: string): Request {
  return new Request(url, { method: 'DELETE' });
}
