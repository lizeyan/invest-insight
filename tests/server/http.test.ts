import { request } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAppDatabase, type AppDatabase } from '../../src/server/database';
import { createConfiguredDatabase, createNodeServer, createRequestUrl, createSeededDatabase, readBodyFromIncomingMessage, runStartupJobs, seedDemoData } from '../../src/server/http';

let database: AppDatabase | undefined;

afterEach(() => {
  database?.close();
  database = undefined;
});

describe('HTTP server helpers', () => {
  it('seeds demo data exactly once', () => {
    database = createAppDatabase(':memory:');

    seedDemoData(database);
    seedDemoData(database);

    expect(database.accounts.list().map((account) => account.id).sort()).toEqual(['bank', 'broker', 'fund-account']);
    expect(database.products.listForRecordDetails().map((product) => product.id)).toEqual(['fund-001', 'closed-fund']);
    expect(database.pendingEntries.listByStatus('pending')).toMatchObject([{ id: 'pending-demo' }]);
  });

  it('backfills demo baseline points even when account seed data already exists', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });

    seedDemoData(database);

    expect(database.accounts.list().map((account) => account.id)).toEqual(['fund-account']);
    expect(database.baselineDataPoints.list().map((point) => point.id).sort()).toEqual([
      'CN_SAVINGS_BOND_5Y:2026-06-10',
      'CSI300_CLOSE:2026-01-01',
      'CSI300_CLOSE:2026-06-18',
      'NASDAQ100_CLOSE:2026-01-01',
      'NASDAQ100_CLOSE:2026-06-18',
      'SP500_CLOSE:2026-01-01',
      'SP500_CLOSE:2026-06-18',
      'SSE50_CLOSE:2026-01-01',
      'SSE50_CLOSE:2026-06-18',
      'USD_CNY:2026-01-01',
      'USD_CNY:2026-06-18'
    ]);
  });

  it('passes POST JSON bodies through the Node server wrapper', async () => {
    database = createAppDatabase(':memory:');
    seedDemoData(database);
    const server = createNodeServer(database, { databasePath: ':memory:', backupDirectory: 'backups', port: 0 });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected TCP server address');
    }

    const response = await httpRequest(address.port, '/api/ledger-events', {
      id: 'http-buy',
      date: '2026-06-19',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 100,
      quantity: 90
    });

    server.close();
    expect(response.status).toBe(201);
    expect(database.ledgerEvents.listByProduct('fund-001')).toMatchObject([
      { id: 'open-fund' },
      { id: 'http-buy', amount: 100 }
    ]);
  });

  it('passes GET requests without body through the Node server wrapper', async () => {
    database = createAppDatabase(':memory:');
    seedDemoData(database);
    const server = createNodeServer(database, { databasePath: ':memory:', backupDirectory: 'backups', port: 0 });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected TCP server address');
    }

    const payload = await httpGet(address.port, '/api/health');

    server.close();
    expect(payload).toEqual({ status: 200, text: '{"ok":true}' });
  });

  it('returns undefined body for GET-like requests in the request-body helper', async () => {
    async function* emptyStream(): AsyncGenerator<Buffer, undefined, unknown> {
      yield* [];
      return undefined;
    }
    const body = await readBodyFromIncomingMessage(Object.assign(emptyStream(), { method: 'GET' }));

    expect(body).toBeUndefined();
  });

  it('returns undefined body for empty POST requests', async () => {
    async function* emptyPostStream(): AsyncGenerator<Buffer, undefined, unknown> {
      yield* [];
      return undefined;
    }
    const body = await readBodyFromIncomingMessage(Object.assign(emptyPostStream(), { method: 'POST' }));

    expect(body).toBeUndefined();
  });

  it('reads string chunks in the request-body helper', async () => {
    async function* stringStream(): AsyncGenerator<string, undefined, unknown> {
      yield 'hello';
      yield ' world';
      return undefined;
    }
    const body = await readBodyFromIncomingMessage(Object.assign(stringStream(), { method: 'POST' }));

    expect(body?.toString('utf8')).toBe('hello world');
  });

  it('creates and seeds a file-backed database', () => {
    const database = createSeededDatabase(':memory:');

    expect(database.products.listForRecordDetails()).toHaveLength(2);
    database.close();
  });

  it('does not seed demo investments unless explicitly requested for startup databases', () => {
    const emptyDatabase = createConfiguredDatabase(':memory:');
    const demoDatabase = createConfiguredDatabase(':memory:', { seedDemoData: true });

    expect(emptyDatabase.accounts.list()).toEqual([]);
    expect(emptyDatabase.products.listForRecordDetails()).toEqual([]);
    expect(demoDatabase.products.listForRecordDetails()).toHaveLength(2);

    emptyDatabase.close();
    demoDatabase.close();
  });

  it('runs startup catch-up jobs for FX, market data, baseline data, quality scan, and recurring plans', async () => {
    const database = createSeededDatabase(':memory:');
    database.recurringPlans.save({
      id: 'startup-sip',
      accountId: 'fund-account',
      productId: 'fund-001',
      amount: 1000,
      currency: 'CNY',
      frequency: 'monthly',
      nextRunDate: '2026-06-18',
      status: 'active'
    });
    await runStartupJobs(database, {
      now: '2026-06-18T09:00:00.000Z',
      baselineProvider: {
        async fetch(kind, date) {
          return {
            id: `${kind}:${date}`,
            kind,
            source: 'startup-fixture',
            date,
            value: kind === 'USD_CNY' ? 7.18 : kind === 'CN_SAVINGS_BOND_5Y' ? 0.017 : 3977.55,
            currency: kind === 'SP500_CLOSE' ? 'USD' : 'CNY',
            providerTimestamp: `${date}T09:00:00.000Z`,
            fallback: false
          };
        }
      }
    });

    expect(database.jobRuns.list().map((job) => job.type).sort()).toEqual([
      'baseline_data_refresh',
      'data_quality_scan',
      'fx_refresh',
      'market_refresh',
      'product_valuation_refresh',
      'recurring_investment_generation'
    ]);
    expect(database.pendingEntries.listByStatus('pending')).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'recurring:startup-sip:2026-06-18' })])
    );
    database.close();
  });

  it('records startup FX refresh failures separately without blocking market and baseline catch-up', async () => {
    const database = createSeededDatabase(':memory:');
    await runStartupJobs(database, {
      now: '2026-06-19T09:00:00.000Z',
      baselineProvider: {
        async fetch(kind, date) {
          if (kind === 'USD_CNY') {
            throw new Error('fx unavailable');
          }
          return {
            id: `${kind}:${date}`,
            kind,
            source: 'startup-fixture',
            date,
            value: kind === 'CN_SAVINGS_BOND_5Y' ? 0.017 : 3977.55,
            currency: kind === 'SP500_CLOSE' ? 'USD' : 'CNY',
            providerTimestamp: `${date}T09:00:00.000Z`,
            fallback: false
          };
        }
      }
    });

    expect(
      database.jobRuns
        .list()
        .map((job) => ({ type: job.type, status: job.status, generatedRecords: job.generatedRecords, error: job.error }))
        .sort((a, b) => a.type.localeCompare(b.type))
    ).toMatchObject([
      { type: 'baseline_data_refresh', status: 'success', generatedRecords: 1 },
      { type: 'data_quality_scan', status: 'success' },
      { type: 'fx_refresh', status: 'failed', error: 'fx unavailable' },
      { type: 'market_refresh', status: 'success', generatedRecords: 4 },
      { type: 'product_valuation_refresh', status: 'success', generatedRecords: 1 },
      { type: 'recurring_investment_generation', status: 'success' }
    ]);
    expect(database.baselineDataPoints.exists('USD_CNY:2026-06-19')).toBe(false);
    expect(database.baselineDataPoints.exists('SSE50_CLOSE:2026-06-19')).toBe(true);
    expect(database.baselineDataPoints.exists('CSI300_CLOSE:2026-06-19')).toBe(true);
    expect(database.baselineDataPoints.exists('SP500_CLOSE:2026-06-19')).toBe(true);
    expect(database.baselineDataPoints.exists('NASDAQ100_CLOSE:2026-06-19')).toBe(true);
    expect(database.baselineDataPoints.exists('CN_SAVINGS_BOND_5Y:2026-06-19')).toBe(true);
    database.close();
  });

  it('records failed startup baseline refresh without blocking other catch-up jobs', async () => {
    const database = createSeededDatabase(':memory:');
    await runStartupJobs(database, {
      now: '2026-06-18T09:00:00.000Z',
      baselineProvider: {
        async fetch() {
          throw new Error('provider unavailable');
        }
      }
    });

    expect(database.jobRuns.list().map((job) => ({ type: job.type, status: job.status, error: job.error })).sort((a, b) => a.type.localeCompare(b.type))).toMatchObject([
      { type: 'baseline_data_refresh', status: 'failed', error: 'provider unavailable' },
      { type: 'data_quality_scan', status: 'success' },
      { type: 'fx_refresh', status: 'success' },
      { type: 'market_refresh', status: 'success' },
      { type: 'product_valuation_refresh', status: 'success' },
      { type: 'recurring_investment_generation', status: 'success' }
    ]);
    database.close();
  });

  it('records unknown startup refresh errors without blocking catch-up jobs', async () => {
    const database = createSeededDatabase(':memory:');
    await runStartupJobs(database, {
      now: '2026-06-18T09:00:00.000Z',
      baselineProvider: {
        async fetch() {
          throw 'provider unavailable';
        }
      }
    });

    expect(database.jobRuns.list().map((job) => ({ type: job.type, status: job.status, error: job.error })).sort((a, b) => a.type.localeCompare(b.type))).toMatchObject([
      { type: 'baseline_data_refresh', status: 'failed', error: 'provider unavailable' },
      { type: 'data_quality_scan', status: 'success' },
      { type: 'fx_refresh', status: 'success' },
      { type: 'market_refresh', status: 'success' },
      { type: 'product_valuation_refresh', status: 'success' },
      { type: 'recurring_investment_generation', status: 'success' }
    ]);
    database.close();
  });

  it('uses the real provider when startup jobs are not given an override', async () => {
    const database = createSeededDatabase(':memory:');
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ rates: { CNY: 7.18 }, date: '2026-06-19' })))
      .mockResolvedValueOnce(new Response('Date,Open,High,Low,Close,Volume\n2026-06-19,3900,4000,3800,3977.55,0\n'))
      .mockResolvedValueOnce(new Response('Date,Open,High,Low,Close,Volume\n2026-06-19,6100,6200,6000,6184.2,0\n'))
      .mockResolvedValueOnce(new Response('Date,Open,High,Low,Close,Volume\n2026-06-19,2600,2700,2500,2650,0\n'))
      .mockResolvedValueOnce(new Response('Date,Open,High,Low,Close,Volume\n2026-06-19,17900,18100,17800,18000,0\n'))
      .mockResolvedValueOnce(new Response('第四期储蓄国债（电子式）期限五年，票面年利率为1.70%。'));
    vi.stubGlobal('fetch', fetch);

    await runStartupJobs(database, { now: '2026-06-19T09:00:00.000Z' });

    expect(database.baselineDataPoints.list().map((point) => point.source)).toEqual(
      expect.arrayContaining(['Frankfurter', 'Stooq', 'Savings bond announcement'])
    );
    database.close();
  });

  it('builds request URLs with a root fallback', () => {
    expect(createRequestUrl(3001, undefined)).toBe('http://127.0.0.1:3001/');
    expect(createRequestUrl(3001, '/api/health')).toBe('http://127.0.0.1:3001/api/health');
  });
});

function httpRequest(port: number, path: string, body: unknown): Promise<{ status: number; text: string }> {
  const payload = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload)
        }
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
      }
    );
    req.on('error', reject);
    req.end(payload);
  });
}

function httpGet(port: number, path: string): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port, path, method: 'GET' }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}
