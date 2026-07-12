import { createServer, type IncomingMessage } from 'node:http';
import { createApiHandler, type ApiOptions } from './api';
import { createAppDatabase, type AppDatabase } from './database';
import { createRealBaselineProvider, createRealProductValuationProvider } from './providers';
import { generateDueRecurringInvestments, refreshBaselineData, refreshFxRates, refreshMarketData, refreshProductValuations, RefreshDataPointJobError, scanDataQualityIssues, type BaselineProvider } from './jobs';

export interface NodeServerOptions extends ApiOptions {
  port: number;
}

export function createNodeServer(database: AppDatabase, options: NodeServerOptions) {
  const api = createApiHandler(database, options);

  return createServer(async (request, response) => {
    const body = await readBodyFromIncomingMessage(request);
    const apiResponse = await api(
      new Request(createRequestUrl(options.port, request.url), {
        method: request.method,
        headers: request.headers as HeadersInit,
        body: body === undefined ? undefined : new Uint8Array(body)
      })
    );
    response.writeHead(apiResponse.status, Object.fromEntries(apiResponse.headers.entries()));
    response.end(await apiResponse.text());
  });
}

export function seedDemoData(db: AppDatabase): void {
  if (db.accounts.list().length === 0) {
    db.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    db.accounts.save({ id: 'broker', name: '华泰证券', type: 'brokerage', baseCurrency: 'CNY' });
    db.accounts.save({ id: 'bank', name: '招商银行理财', type: 'bank_wealth', baseCurrency: 'CNY' });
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
      amount: 82180,
      quantity: 100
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
    db.pendingEntries.save({
      id: 'pending-demo',
      planId: 'sip-demo',
      status: 'pending',
      generatedAt: '2026-06-18T09:00:00.000Z',
      event: {
        id: 'sip-demo-buy',
        date: '2026-06-18',
        type: 'buy',
        accountId: 'fund-account',
        productId: 'fund-001',
        currency: 'CNY',
        amount: 1000,
        quantity: 900
      }
    });
    db.recurringPlans.save({
      id: 'sip-demo',
      accountId: 'fund-account',
      productId: 'fund-001',
      amount: 1000,
      currency: 'CNY',
      frequency: 'monthly',
      nextRunDate: '2026-07-18',
      status: 'active'
    });
  }

  db.baselineDataPoints.save({
    id: 'SSE50_CLOSE:2026-01-01',
    kind: 'SSE50_CLOSE',
    source: 'fixture',
    date: '2026-01-01',
    value: 2620,
    currency: 'CNY',
    providerTimestamp: '2026-01-01T15:00:00.000Z',
    fallback: false
  });
  db.baselineDataPoints.save({
    id: 'SSE50_CLOSE:2026-06-18',
    kind: 'SSE50_CLOSE',
    source: 'fixture',
    date: '2026-06-18',
    value: 2650,
    currency: 'CNY',
    providerTimestamp: '2026-06-18T15:00:00.000Z',
    fallback: false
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
    id: 'NASDAQ100_CLOSE:2026-01-01',
    kind: 'NASDAQ100_CLOSE',
    source: 'fixture',
    date: '2026-01-01',
    value: 17000,
    currency: 'USD',
    providerTimestamp: '2026-01-01T15:00:00.000Z',
    fallback: false
  });
  db.baselineDataPoints.save({
    id: 'NASDAQ100_CLOSE:2026-06-18',
    kind: 'NASDAQ100_CLOSE',
    source: 'fixture',
    date: '2026-06-18',
    value: 18000,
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
}

export async function runStartupJobs(
  db: AppDatabase,
  options: { now: string; baselineProvider?: BaselineProvider }
): Promise<void> {
  const date = options.now.slice(0, 10);
  const provider = options.baselineProvider ?? createRealBaselineProvider();
  const productValuationProvider = createRealProductValuationProvider();
  await runStartupRefreshJob(db, options.now, 'fx_refresh', () => refreshFxRates(db, provider, { dates: [date], now: options.now }));
  await runStartupRefreshJob(db, options.now, 'market_refresh', () => refreshMarketData(db, provider, { dates: [date], now: options.now }));
  await runStartupRefreshJob(db, options.now, 'product_valuation_refresh', () => refreshProductValuations(db, productValuationProvider, { dates: [date], now: options.now }));
  await runStartupRefreshJob(db, options.now, 'baseline_data_refresh', () =>
    refreshBaselineData(db, provider, { kinds: ['CN_SAVINGS_BOND_5Y'], dates: [date], now: options.now })
  );
  scanDataQualityIssues(db, options.now);
  generateDueRecurringInvestments(db, { date, now: options.now });
}

async function runStartupRefreshJob(
  db: AppDatabase,
  now: string,
  type: 'fx_refresh' | 'market_refresh' | 'product_valuation_refresh' | 'baseline_data_refresh',
  run: () => Promise<{ inserted: number; skipped: number }>
): Promise<void> {
  try {
    await run();
  } catch (error) {
    const refreshError = error as RefreshDataPointJobError;
    db.jobRuns.save({
      id: `${type}:${now}`,
      type,
      status: 'failed',
      startedAt: now,
      finishedAt: now,
      generatedRecords: refreshError.inserted,
      skippedRecords: refreshError.skipped,
      error: refreshError.message
    });
  }
}

export function createRequestUrl(port: number, url: string | undefined): string {
  return `http://127.0.0.1:${port}${url ?? '/'}`;
}

export async function readBodyFromIncomingMessage(
  request: Pick<IncomingMessage, 'method' | typeof Symbol.asyncIterator>
): Promise<Buffer | undefined> {
  if (request.method === 'GET' || request.method === 'HEAD') {
    return undefined;
  }

  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  return chunks.length === 0 ? undefined : Buffer.concat(chunks);
}

export function createSeededDatabase(path: string): AppDatabase {
  const database = createAppDatabase(path);
  seedDemoData(database);
  return database;
}

export function createConfiguredDatabase(path: string, options: { seedDemoData?: boolean } = {}): AppDatabase {
  const database = createAppDatabase(path);
  if (options.seedDemoData === true) {
    seedDemoData(database);
  }
  return database;
}
