// @vitest-environment node
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { createBackupSnapshot, restoreBackupSnapshot } from '../../src/server/backups';
import { createAppDatabase, type AppDatabase } from '../../src/server/database';
import { createAnalysisSnapshot, createPdfReport, createPdfReportModel } from '../../src/server/export';

let database: AppDatabase | undefined;

afterEach(() => {
  database?.close();
  database = undefined;
});

describe('backups and exports', () => {
  it('backs up a SQLite database file and stores restorable metadata', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'investment-ledger-'));
    const databasePath = join(dir, 'app.sqlite');
    await writeFile(databasePath, 'sqlite-bytes');
    database = createAppDatabase(':memory:');

    const backup = await createBackupSnapshot(database, {
      databasePath,
      backupDirectory: dir,
      now: '2026-06-18T10:00:00.000Z',
      trigger: 'manual'
    });

    expect((await stat(backup.path)).size).toBe('sqlite-bytes'.length);
    expect(database.backups.list()).toMatchObject([
      { id: backup.id, trigger: 'manual', status: 'available', sizeBytes: 'sqlite-bytes'.length }
    ]);
  });

  it('restores a backup after first creating a pre-restore safety backup', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'investment-ledger-'));
    const databasePath = join(dir, 'app.sqlite');
    const backupPath = join(dir, 'source.sqlite.bak');
    await writeFile(databasePath, 'current-db');
    await writeFile(backupPath, 'restored-db');
    database = createAppDatabase(':memory:');
    database.backups.save({
      id: 'backup-source',
      path: backupPath,
      createdAt: '2026-06-18T09:00:00.000Z',
      trigger: 'manual',
      databaseVersion: 1,
      sizeBytes: 'restored-db'.length,
      checksum: 'source',
      status: 'available'
    });

    const result = await restoreBackupSnapshot(database, {
      backupId: 'backup-source',
      databasePath,
      backupDirectory: dir,
      now: '2026-06-18T10:00:00.000Z'
    });

    expect(await readFile(databasePath, 'utf8')).toBe('restored-db');
    expect(result.restored.status).toBe('restored');
    expect(result.preRestore.trigger).toBe('pre_restore');
    expect(await readFile(result.preRestore.path, 'utf8')).toBe('current-db');
  });

  it('migrates restored older SQLite backups before the app reads new tables', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'investment-ledger-'));
    const databasePath = join(dir, 'app.sqlite');
    const backupPath = join(dir, 'old.sqlite.bak');
    database = createAppDatabase(databasePath);
    database.backups.save({
      id: 'old-backup',
      path: backupPath,
      createdAt: '2026-06-18T09:00:00.000Z',
      trigger: 'manual',
      databaseVersion: 1,
      sizeBytes: 0,
      checksum: 'old',
      status: 'available'
    });
    const oldDatabase = new DatabaseSync(backupPath);
    oldDatabase.exec(`
      CREATE TABLE accounts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        base_currency TEXT NOT NULL
      );
    `);
    oldDatabase.close();

    await restoreBackupSnapshot(database, {
      backupId: 'old-backup',
      databasePath,
      backupDirectory: dir,
      now: '2026-06-18T10:00:00.000Z'
    });

    expect(database.baselineDataPoints.list()).toEqual([]);
    expect(database.jobRuns.list()).toEqual([]);
  });

  it('fails clearly when restoring a missing backup', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'investment-ledger-'));
    const databasePath = join(dir, 'app.sqlite');
    await writeFile(databasePath, 'current-db');
    database = createAppDatabase(':memory:');

    await expect(
      restoreBackupSnapshot(database, {
        backupId: 'missing-backup',
        databasePath,
        backupDirectory: dir,
        now: '2026-06-18T10:00:00.000Z'
      })
    ).rejects.toThrow('Backup not found');
  });

  it('exports an analysis snapshot with baseline points and without secrets', () => {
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
      id: 'open-fund',
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1200,
      costBasis: 1000,
      dataQuality: 'opening_cost_known'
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
    database.baselineDataPoints.save({
      id: 'CSI300_CLOSE:2026-06-19',
      kind: 'CSI300_CLOSE',
      source: 'fixture',
      date: '2026-06-19',
      value: 4010,
      currency: 'CNY',
      providerTimestamp: '2026-06-19T15:00:00.000Z',
      fallback: false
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
        amount: 100
      }
    });
    const snapshot = createAnalysisSnapshot(database, '2026-06-18');
    const serialized = JSON.stringify(snapshot);

    expect(snapshot).toMatchObject({
      baseCurrency: 'CNY',
      totalMarketValue: 1200,
      returnScope: 'post-onboarding precise plus opening-cost estimates when available',
      exportRiskSummary: { fallbackFxCount: 0, providerTimeoutCount: 0, pendingEntryCount: 1 },
      baselineDataPoints: [{ kind: 'CSI300_CLOSE', value: 3977.55 }],
      analytics: {
        ranking: [
          {
            productId: 'fund-001',
            xirr: expect.any(Number),
            twr: expect.any(Number),
            annualizedReturn: expect.any(Number),
            maxDrawdown: expect.any(Number)
          }
        ]
      }
    });
    expect(snapshot.baselineDataPoints.map((point) => point.id)).toEqual(['CSI300_CLOSE:2026-06-18']);
    expect(serialized).not.toContain('token');
    expect(serialized).not.toContain('password');
  });

  it('exports analysis snapshots using revised ledger events', () => {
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
      id: 'open-fund',
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1200,
      costBasis: 1000
    });
    database.revisions.save({
      id: 'revision-open-fund-cost',
      targetEventId: 'open-fund',
      reason: '期初成本录错',
      revisedAt: '2026-06-19T10:00:00.000Z',
      replacement: { costBasis: 1100 }
    });

    const snapshot = createAnalysisSnapshot(database, '2026-06-18');

    expect(snapshot).toMatchObject({
      totalMarketValue: 1200,
      totalProfit: 100,
      ledgerEvents: [{ id: 'open-fund', costBasis: 1100 }],
      analytics: { ranking: [{ productId: 'fund-001', profit: 100 }] }
    });
  });

  it('exports cash product balances after account cash flows', () => {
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
      id: 'open-cash',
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
      id: 'withdraw-cash',
      date: '2026-06-19',
      type: 'withdrawal',
      accountId: 'cash-account',
      currency: 'CNY',
      amount: 2000
    });

    const snapshot = createAnalysisSnapshot(database, '2026-06-19');

    expect(snapshot).toMatchObject({
      totalMarketValue: 3000,
      totalProfit: 0
    });
  });

  it('exports analysis snapshots without future ledger events beyond as-of date', () => {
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
      id: 'future-redeem',
      date: '2026-07-01',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      amount: 1300,
      quantity: 100
    });

    const snapshot = createAnalysisSnapshot(database, '2026-06-18');
    const model = createPdfReportModel(snapshot);

    expect(snapshot).toMatchObject({
      totalMarketValue: 1200,
      totalProfit: 200,
      ledgerEvents: [{ id: 'open-fund' }, { id: 'value-fund' }]
    });
    expect(snapshot.ledgerEvents.map((event) => event.id)).not.toContain('future-redeem');
    expect(model.holdings[0]).toEqual(
      expect.arrayContaining(['fund-001', '指数基金', 'open', 'CNY', '2', '1200.00', '1000.00'])
    );
  });

  it('uses ledger-derived holding status in PDF holdings', () => {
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
      id: 'open-fund',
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
      id: 'redeem-fund',
      date: '2026-06-18',
      type: 'redeem',
      accountId: 'fund-account',
      productId: 'metadata-open-redeemed',
      currency: 'CNY',
      amount: 1200,
      quantity: 100
    });

    const model = createPdfReportModel(createAnalysisSnapshot(database, '2026-06-18'));

    expect(model.holdings[0]).toEqual(
      expect.arrayContaining(['metadata-open-redeemed', '元数据仍显示持仓的已赎回基金', 'closed', 'CNY', '2', '0.00', '0.00'])
    );
  });

  it('exports portfolio XIRR and TWR in analysis snapshot and PDF summary', () => {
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

    const snapshot = createAnalysisSnapshot(database, '2026-06-18');
    const model = createPdfReportModel(snapshot);

    expect(snapshot).toMatchObject({
      totalProfit: 200,
      portfolioXirr: expect.any(Number),
      portfolioTwr: 0.1524
    });
    expect(snapshot.portfolioXirr).toBeGreaterThan(snapshot.portfolioTwr);
    expect(model.summaryRows).toContainEqual(['Portfolio XIRR', `${(snapshot.portfolioXirr * 100).toFixed(2)}%`]);
    expect(model.summaryRows).toContainEqual(['Portfolio TWR', '15.24%']);
  });

  it('exports USD holdings with CNY-converted summary and analytics metrics', () => {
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

    const snapshot = createAnalysisSnapshot(database, '2026-06-18');
    const model = createPdfReportModel(snapshot);

    expect(snapshot).toMatchObject({
      baseCurrency: 'CNY',
      totalMarketValue: 7920,
      totalProfit: 820,
      analytics: {
        ranking: [
          {
            productId: 'usd-fund',
            currency: 'USD',
            profit: 820,
            marketValue: 7920,
            returnRate: 0.1155
          }
        ]
      }
    });
    expect(model.holdings[0]).toEqual(
      expect.arrayContaining(['usd-fund', '美元基金', 'open', 'USD', '2', '7920.00', '7100.00'])
    );
  });

  it('creates a structured PDF report model from an analysis snapshot', async () => {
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
      id: 'open-fund',
      date: '2026-06-18',
      type: 'opening_position',
      accountId: 'fund-account',
      productId: 'fund-001',
      currency: 'CNY',
      quantity: 100,
      marketValue: 1200,
      costBasis: 1000,
      dataQuality: 'opening_cost_known'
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
        amount: 100
      }
    });
    database.dataQualityIssues.save({
      id: 'missing-cost',
      type: 'missing_cost_basis',
      severity: 'warning',
      status: 'open',
      productId: 'fund-001',
      message: '缺失成本',
      suggestedAction: '补充期初成本',
      createdAt: '2026-06-18T09:00:00.000Z'
    });
    database.dataQualityIssues.save({
      id: 'fallback-fx',
      type: 'fallback_fx',
      severity: 'warning',
      status: 'open',
      message: 'fallback 汇率',
      suggestedAction: '刷新 USD/CNY 汇率',
      createdAt: '2026-06-18T09:00:00.000Z'
    });
    const snapshot = createAnalysisSnapshot(database, '2026-06-18');

    const model = createPdfReportModel(snapshot);
    const report = await createPdfReport(snapshot);

    expect(model.title).toBe('Investment Ledger Report');
    expect(model.summaryRows).toEqual([
      ['Base currency', 'CNY'],
      ['Report date', '2026-06-18'],
      ['Total market value', '1200.00'],
      ['Total profit', '200.00'],
      ['Realized profit', '0.00'],
      ['Unrealized profit', '200.00'],
      ['Portfolio XIRR', '20.00%'],
      ['Portfolio TWR', '20.00%']
    ]);
    expect(model.readinessChecks).toContain('Return scope: post-onboarding precise plus opening-cost estimates when available');
    expect(model.readinessChecks).toContain('Open data-quality issues: 2');
    expect(model.readinessChecks).toContain('Export risk summary: fallback FX 1, provider timeout 1, pending entries 1');
    expect(model.holdings).toEqual([
      ['fund-001', '易方达沪深300ETF联接', 'open', 'CNY', '1', '1200.00', '1000.00', 'opening_cost_known', expect.any(String), expect.any(String), expect.any(String), expect.any(String)]
    ]);
    expect(model.baselineRows).toEqual([
      ['CSI300_CLOSE', '2026-06-18', '3977.55 CNY', 'fixture', 'fallback: no'],
      ['USD_CNY', '2026-06-18', '7.18 CNY', 'fixture', 'fallback: yes']
    ]);
    expect(model.dataQualityRows).toEqual([
      ['warning', 'fallback 汇率', '刷新 USD/CNY 汇率'],
      ['warning', '缺失成本', '补充期初成本']
    ]);
    expect(model.footer).toContain('Generated from local SQLite snapshot');
    expect(report.contentType).toBe('application/pdf');
    expect(report.filename).toBe('investment-summary-2026-06-18.pdf');
    expect(report.bytes.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('counts fallback FX export risk from open data-quality issues', () => {
    database = createAppDatabase(':memory:');
    database.dataQualityIssues.save({
      id: 'fallback-fx-risk',
      type: 'fallback_fx',
      severity: 'warning',
      status: 'open',
      message: 'fallback 汇率',
      suggestedAction: '刷新 USD/CNY 汇率',
      createdAt: '2026-06-18T09:00:00.000Z'
    });

    const snapshot = createAnalysisSnapshot(database, '2026-06-18');
    const model = createPdfReportModel(snapshot);

    expect(snapshot.exportRiskSummary).toMatchObject({ fallbackFxCount: 1 });
    expect(model.readinessChecks).toContain('Export risk summary: fallback FX 1, provider timeout 0, pending entries 0');
  });

  it('carries accepted data-quality risks in export snapshots', () => {
    database = createAppDatabase(':memory:');
    database.dataQualityIssues.save({
      id: 'accepted-fallback-fx',
      type: 'fallback_fx',
      severity: 'warning',
      status: 'accepted',
      message: 'fallback 汇率',
      suggestedAction: '已接受使用上一交易日汇率',
      createdAt: '2026-06-18T09:00:00.000Z'
    });
    database.dataQualityIssues.save({
      id: 'resolved-provider-timeout',
      type: 'provider_timeout',
      severity: 'error',
      status: 'resolved',
      message: 'Provider 超时',
      suggestedAction: '已恢复',
      createdAt: '2026-06-18T09:01:00.000Z'
    });

    const snapshot = createAnalysisSnapshot(database, '2026-06-18');
    const model = createPdfReportModel(snapshot);

    expect(snapshot.dataQualityIssues).toMatchObject([
      { id: 'accepted-fallback-fx', status: 'accepted', type: 'fallback_fx' }
    ]);
    expect(snapshot.dataQualityIssues.map((issue) => issue.id)).not.toContain('resolved-provider-timeout');
    expect(snapshot.exportRiskSummary).toMatchObject({ fallbackFxCount: 1 });
    expect(model.dataQualityRows).toEqual([['warning', 'fallback 汇率', '已接受使用上一交易日汇率']]);
  });

  it('exports missing FX issues even before the background scan persists them', () => {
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

    const snapshot = createAnalysisSnapshot(database, '2026-06-18');
    const model = createPdfReportModel(snapshot);

    expect(snapshot.dataQualityIssues).toMatchObject([
      {
        id: 'missing_fx_rate:USD_CNY:2026-06-18',
        type: 'missing_fx_rate',
        severity: 'error',
        productId: 'usd-fund',
        message: '缺少 USD/CNY 汇率'
      }
    ]);
    expect(model.dataQualityRows).toEqual([['error', '缺少 USD/CNY 汇率', '刷新 USD/CNY 汇率']]);
    expect(database.dataQualityIssues.listOpen()).toEqual([]);
  });

  it('creates a PDF report for an empty portfolio with no quality or baseline data', async () => {
    database = createAppDatabase(':memory:');
    const snapshot = createAnalysisSnapshot(database, '2026-06-18');

    const model = createPdfReportModel(snapshot);
    const report = await createPdfReport(snapshot);

    expect(model.holdings).toEqual([['No holdings recorded', '', '', '', '', '', '', '']]);
    expect(model.dataQualityRows).toEqual([['ok', 'No open data quality issues', '']]);
    expect(model.baselineRows).toEqual([['No cached benchmark inputs', '', '', '', '']]);
    expect(report.bytes.subarray(0, 5).toString()).toBe('%PDF-');
  });
});
