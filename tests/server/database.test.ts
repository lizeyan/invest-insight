import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  createAppDatabase,
  type AppDatabase,
  type DataQualityIssueRecord,
  type ProductRecord
} from '../../src/server/database';

let database: AppDatabase | undefined;
let tempDir: string | undefined;

afterEach(() => {
  database?.close();
  database = undefined;
  if (tempDir !== undefined) {
    rmSync(tempDir, { recursive: true, force: true });
    tempDir = undefined;
  }
});

describe('SQLite database repositories', () => {
  it('persists accounts, products, and ledger events', () => {
    database = createAppDatabase(':memory:');

    database.accounts.save({
      id: 'fund-account',
      name: '天天基金',
      type: 'fund_platform',
      baseCurrency: 'CNY',
      defaultFeeRule: 'fund_channel_0.12%',
      defaultFundFeeRule: 'custom_rate',
      defaultFundFeeRate: 0.0015,
      defaultStockFeeRule: 'brokerage_0.03%',
      defaultStockFeeRate: 0.0003
    });
    database.products.save({
      id: 'fund-001',
      accountId: 'fund-account',
      name: '易方达沪深300ETF联接',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open',
      code: '110020',
      market: 'CN_FUND',
      valuationSource: 'auto',
      providerSymbol: 'CN_FUND:110020',
      feeRule: 'custom_rate',
      feeRate: 0.002
    });
    database.ledgerEvents.save({
      id: 'open-fund',
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      quantity: 82410.55,
      marketValue: 97511.36,
      costBasis: 88000,
      dataQuality: 'opening_cost_known',
      feeRule: 'manual_net',
      feeRate: 0,
      feeAmount: 12.34,
      grossAmount: 97523.7
    });

    expect(database.accounts.list()).toEqual([
      {
        id: 'fund-account',
        name: '天天基金',
        type: 'fund_platform',
        baseCurrency: 'CNY',
        defaultFeeRule: 'fund_channel_0.12%',
        defaultFundFeeRule: 'custom_rate',
        defaultFundFeeRate: 0.0015,
        defaultStockFeeRule: 'brokerage_0.03%',
        defaultStockFeeRate: 0.0003
      }
    ]);
    expect(database.products.listForRecordDetails()).toMatchObject([
      {
        id: 'fund-001',
        name: '易方达沪深300ETF联接',
        status: 'open',
        code: '110020',
        market: 'CN_FUND',
        valuationSource: 'auto',
        providerSymbol: 'CN_FUND:110020',
        feeRule: 'custom_rate',
        feeRate: 0.002
      }
    ]);
    expect(database.ledgerEvents.listByProduct('fund-001')).toMatchObject([
      {
        id: 'open-fund',
        type: 'opening_position',
        quantity: 82410.55,
        dataQuality: 'opening_cost_known',
        feeRule: 'manual_net',
        feeRate: 0,
        feeAmount: 12.34,
        grossAmount: 97523.7
      }
    ]);
  });

  it('persists archived products and orders them after active and closed products', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });

    const products: ProductRecord[] = [
      { id: 'archived-fund', accountId: 'fund-account', name: '误建产品', kind: 'off_exchange_fund', currency: 'CNY', status: 'open', archived: true },
      { id: 'closed-fund', accountId: 'fund-account', name: '已赎回基金', kind: 'off_exchange_fund', currency: 'CNY', status: 'closed' },
      { id: 'open-fund', accountId: 'fund-account', name: '当前基金', kind: 'off_exchange_fund', currency: 'CNY', status: 'open' }
    ];
    products.forEach((product) => database!.products.save(product));

    expect(database.products.listForRecordDetails()).toMatchObject([
      { id: 'open-fund', archived: false },
      { id: 'closed-fund', archived: false },
      { id: 'archived-fund', archived: true }
    ]);
  });

  it('deletes products only from the product repository without touching ledger records', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({ id: 'unused-fund', accountId: 'fund-account', name: '误建基金', kind: 'off_exchange_fund', currency: 'CNY', status: 'open', archived: true });

    expect(database.products.setArchived('unused-fund', false)).toMatchObject({ id: 'unused-fund', archived: false });
    expect(database.products.setArchived('missing-fund', true)).toBeUndefined();
    expect(database.products.delete('unused-fund')).toBe(true);
    expect(database.products.listForRecordDetails()).toEqual([]);
    expect(database.products.delete('unused-fund')).toBe(false);
  });

  it('stores account-only cash-flow events without a product id', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.ledgerEvents.save({
      id: 'account-deposit',
      date: '2026-06-18',
      type: 'deposit',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 1000
    } as Parameters<typeof database.ledgerEvents.save>[0]);

    expect(database.ledgerEvents.listAll()).toMatchObject([
      { id: 'account-deposit', type: 'deposit', accountId: 'fund-account', productId: undefined, amount: 1000 }
    ]);
  });

  it('migrates legacy ledger events so account-only cash flows can omit product id', () => {
    tempDir = mkdtempSync(join(tmpdir(), 'investment-ledger-'));
    const databasePath = join(tempDir, 'legacy.sqlite');
    const legacy = new DatabaseSync(databasePath);
    legacy.exec(`
      CREATE TABLE ledger_events (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        type TEXT NOT NULL,
        account_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        currency TEXT NOT NULL,
        amount REAL,
        quantity REAL,
        market_value REAL,
        cost_basis REAL,
        data_quality TEXT,
        reason TEXT
      );
    `);
    legacy.close();
    database = createAppDatabase(databasePath);
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });

    database.ledgerEvents.save({
      id: 'account-deposit',
      date: '2026-06-18',
      type: 'deposit',
      accountId: 'fund-account',
      currency: 'CNY',
      amount: 1000
    } as Parameters<typeof database.ledgerEvents.save>[0]);

    expect(database.ledgerEvents.listAll()).toMatchObject([
      { id: 'account-deposit', type: 'deposit', productId: undefined, amount: 1000 }
    ]);
  });

  it('sorts currently held products before redeemed products while retaining closed products', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });

    const products: ProductRecord[] = [
      {
        id: 'closed-fund',
        accountId: 'fund-account',
        name: '已赎回短债基金',
        kind: 'off_exchange_fund',
        currency: 'CNY',
        status: 'closed'
      },
      {
        id: 'active-fund',
        accountId: 'fund-account',
        name: '纳斯达克100指数',
        kind: 'off_exchange_fund',
        currency: 'USD',
        status: 'open'
      }
    ];
    products.forEach((product) => database!.products.save(product));

    expect(database.products.listForRecordDetails().map((product) => product.id)).toEqual([
      'active-fund',
      'closed-fund'
    ]);
  });

  it('persists data-quality issues and backup metadata', () => {
    database = createAppDatabase(':memory:');
    const issue: DataQualityIssueRecord = {
      id: 'missing-cost',
      type: 'missing_cost_basis',
      severity: 'warning',
      status: 'open',
      productId: 'fund-001',
      message: '缺失成本',
      suggestedAction: '补充期初成本',
      createdAt: '2026-06-18T09:00:00.000Z'
    };

    database.dataQualityIssues.save(issue);
    database.dataQualityIssues.save({ ...issue, id: 'accepted-risk', status: 'accepted', productId: undefined });
    database.backups.save({
      id: 'backup-1',
      path: '/tmp/investment-ledger.sqlite.bak',
      createdAt: '2026-06-18T09:00:00.000Z',
      trigger: 'manual',
      databaseVersion: 1,
      sizeBytes: 1024,
      checksum: 'abc123',
      status: 'available'
    });

    expect(database.dataQualityIssues.listOpen()).toEqual([issue]);
    expect(database.dataQualityIssues.listAll()).toEqual([
      { ...issue, id: 'accepted-risk', status: 'accepted', productId: undefined },
      issue
    ]);
    expect(database.backups.list()).toEqual([
      {
        id: 'backup-1',
        path: '/tmp/investment-ledger.sqlite.bak',
        createdAt: '2026-06-18T09:00:00.000Z',
        trigger: 'manual',
        databaseVersion: 1,
        sizeBytes: 1024,
        checksum: 'abc123',
        status: 'available'
      }
    ]);
  });

  it('updates data-quality issues, backups, and baseline points on conflict and maps null product ids', () => {
    database = createAppDatabase(':memory:');
    database.dataQualityIssues.save({
      id: 'global-issue',
      type: 'fallback_fx',
      severity: 'info',
      status: 'open',
      message: 'fallback 汇率',
      suggestedAction: '检查汇率',
      createdAt: '2026-06-18T09:00:00.000Z'
    });
    database.dataQualityIssues.save({
      id: 'global-issue',
      type: 'fallback_fx',
      severity: 'warning',
      status: 'open',
      message: 'fallback 汇率已更新',
      suggestedAction: '刷新汇率',
      createdAt: '2026-06-18T10:00:00.000Z'
    });
    database.backups.save({
      id: 'backup-1',
      path: '/tmp/old.sqlite',
      createdAt: '2026-06-18T09:00:00.000Z',
      trigger: 'manual',
      databaseVersion: 1,
      sizeBytes: 100,
      checksum: 'old',
      status: 'available'
    });
    database.backups.save({
      id: 'backup-1',
      path: '/tmp/new.sqlite',
      createdAt: '2026-06-18T10:00:00.000Z',
      trigger: 'pre_restore',
      databaseVersion: 2,
      sizeBytes: 200,
      checksum: 'new',
      status: 'restored'
    });
    database.baselineDataPoints.save({
      id: 'CSI300_CLOSE:2026-06-18',
      kind: 'CSI300_CLOSE',
      source: 'fixture',
      date: '2026-06-18',
      value: 3977,
      currency: 'CNY',
      providerTimestamp: '2026-06-18T15:00:00.000Z',
      fallback: false
    });
    database.baselineDataPoints.save({
      id: 'CSI300_CLOSE:2026-06-18',
      kind: 'CSI300_CLOSE',
      source: 'fixture-new',
      date: '2026-06-18',
      value: 3978,
      currency: 'CNY',
      providerTimestamp: '2026-06-18T16:00:00.000Z',
      fallback: true
    });

    expect(database.dataQualityIssues.listOpen()).toEqual([
      {
        id: 'global-issue',
        type: 'fallback_fx',
        severity: 'warning',
        status: 'open',
        message: 'fallback 汇率已更新',
        suggestedAction: '刷新汇率',
        createdAt: '2026-06-18T10:00:00.000Z'
      }
    ]);
    expect(database.backups.list()).toMatchObject([
      { id: 'backup-1', path: '/tmp/new.sqlite', trigger: 'pre_restore', status: 'restored' }
    ]);
    expect(database.baselineDataPoints.list('CSI300_CLOSE')).toMatchObject([
      { id: 'CSI300_CLOSE:2026-06-18', source: 'fixture-new', value: 3978, fallback: true }
    ]);
  });

  it('stores failed job runs with missing counters as zero', () => {
    database = createAppDatabase(':memory:');

    database.jobRuns.save({
      id: 'fx_refresh:plain-error',
      type: 'fx_refresh',
      status: 'failed',
      startedAt: '2026-06-18T09:00:00.000Z',
      finishedAt: '2026-06-18T09:00:00.000Z',
      error: 'plain provider failure'
    } as Parameters<typeof database.jobRuns.save>[0]);

    expect(database.jobRuns.list()).toMatchObject([
      {
        id: 'fx_refresh:plain-error',
        status: 'failed',
        generatedRecords: 0,
        skippedRecords: 0,
        error: 'plain provider failure'
      }
    ]);
  });

  it('persists revisions, recurring plans, and pending recurring entries', () => {
    database = createAppDatabase(':memory:');
    database.accounts.save({ id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' });
    database.products.save({
      id: 'fund-001',
      accountId: 'fund-account',
      name: '易方达沪深300ETF联接',
      kind: 'off_exchange_fund',
      currency: 'CNY',
      status: 'open'
    });
    database.ledgerEvents.save({
      id: 'buy-001',
      date: '2026-06-18',
      type: 'buy',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 1000,
      quantity: 888.88
    });
    database.revisions.save({
      id: 'revision-001',
      targetEventId: 'buy-001',
      reason: '金额录错',
      revisedAt: '2026-06-18T10:00:00.000Z',
      replacement: { amount: 1200, quantity: 1000 }
    });
    database.pendingEntries.save({
      id: 'pending-001',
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
    database.recurringPlans.save({
      id: 'sip-001',
      accountId: 'fund-account',
      productId: 'fund-001',
      amount: 1000,
      currency: 'CNY',
      frequency: 'monthly',
      nextRunDate: '2026-07-18',
      status: 'active'
    });

    expect(database.revisions.listByEvent('buy-001')).toMatchObject([
      { id: 'revision-001', targetEventId: 'buy-001', replacement: { amount: 1200, quantity: 1000 } }
    ]);
    expect(database.recurringPlans.list()).toMatchObject([
      { id: 'sip-001', accountId: 'fund-account', productId: 'fund-001', amount: 1000, frequency: 'monthly', nextRunDate: '2026-07-18', status: 'active' }
    ]);
    expect(database.pendingEntries.listByStatus('pending')).toMatchObject([
      { id: 'pending-001', status: 'pending', event: { id: 'sip-buy-001', type: 'buy' } }
    ]);
    expect(database.pendingEntries.exists('pending-001')).toBe(true);
  });

  it('persists provider configuration without storing secrets', () => {
    database = createAppDatabase(':memory:');

    database.providerConfigs.save({
      id: 'fx-frankfurter',
      kind: 'fx',
      name: 'Frankfurter',
      enabled: true,
      envKeyName: '',
      notes: 'No API key required'
    });
    database.providerConfigs.save({
      id: 'market-provider',
      kind: 'market',
      name: 'Market Provider',
      enabled: false,
      envKeyName: 'MARKET_DATA_API_KEY',
      notes: 'Token stays in environment'
    });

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
        enabled: false,
        envKeyName: 'MARKET_DATA_API_KEY',
        notes: 'Token stays in environment'
      }
    ]);
  });
});
