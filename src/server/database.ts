import { DatabaseSync } from 'node:sqlite';
import type { Currency, DataQuality, FeeRule, LedgerEvent, LedgerEventType, Revision } from '../shared/ledger';

export type AccountType = 'bank_wealth' | 'fund_platform' | 'brokerage' | 'cash';
export type ProductKind = 'bank_wealth' | 'off_exchange_fund' | 'exchange_traded_fund' | 'stock' | 'cash';
export type ProductStatus = 'open' | 'closed';
export type ProductMarket = 'CN_FUND' | 'SSE' | 'SZSE' | 'HKEX' | 'NASDAQ' | 'NYSE' | 'BANK_MANUAL' | 'MANUAL';
export type ValuationSource = 'auto' | 'manual';

export interface AccountRecord {
  id: string;
  name: string;
  type: AccountType;
  baseCurrency: Currency;
  defaultFeeRule?: FeeRule;
  defaultFundFeeRule?: FeeRule;
  defaultFundFeeRate?: number;
  defaultStockFeeRule?: FeeRule;
  defaultStockFeeRate?: number;
}

export interface ProductRecord {
  id: string;
  accountId: string;
  name: string;
  kind: ProductKind;
  currency: Currency;
  status: ProductStatus;
  archived?: boolean;
  code?: string;
  market?: ProductMarket;
  valuationSource?: ValuationSource;
  providerSymbol?: string;
  feeRule?: FeeRule;
  feeRate?: number;
}

export interface DataQualityIssueRecord {
  id: string;
  type: 'missing_cost_basis' | 'fallback_fx' | 'missing_fx_rate' | 'provider_timeout' | 'estimated_quantity' | 'stale_manual_valuation' | 'orphan_product_event';
  severity: 'info' | 'warning' | 'error';
  status: 'open' | 'resolved' | 'accepted';
  productId?: string;
  message: string;
  suggestedAction: string;
  createdAt: string;
}

export interface BackupSnapshotRecord {
  id: string;
  path: string;
  createdAt: string;
  trigger: 'manual' | 'automatic' | 'pre_restore';
  databaseVersion: number;
  sizeBytes: number;
  checksum: string;
  status: 'available' | 'restored' | 'failed';
}

export interface BaselineDataPointRecord {
  id: string;
  kind: 'SSE50_CLOSE' | 'CSI300_CLOSE' | 'SP500_CLOSE' | 'NASDAQ100_CLOSE' | 'USD_CNY' | 'CN_SAVINGS_BOND_5Y';
  source: string;
  date: string;
  value: number;
  currency: Currency;
  providerTimestamp: string;
  fallback: boolean;
}

export interface ProductValuationPointRecord {
  id: string;
  productId: string;
  date: string;
  unitValue: number;
  marketValue: number;
  currency: Currency;
  source: string;
  providerTimestamp: string;
  fallback: boolean;
}

export interface JobRunRecord {
  id: string;
  type: 'baseline_data_refresh' | 'data_quality_scan' | 'fx_refresh' | 'market_refresh' | 'product_valuation_refresh' | 'product_valuation_backfill' | 'recurring_investment_generation';
  status: 'success' | 'failed' | 'skipped';
  startedAt: string;
  finishedAt: string;
  generatedRecords: number;
  skippedRecords: number;
  error?: string;
}

export interface PendingEntryRecord {
  id: string;
  planId: string;
  status: 'pending' | 'confirmed' | 'rejected';
  generatedAt: string;
  event: LedgerEvent;
}

export interface RecurringPlanRecord {
  id: string;
  accountId: string;
  productId: string;
  amount: number;
  currency: Currency;
  frequency: 'daily' | 'weekly' | 'monthly';
  nextRunDate: string;
  status: 'active' | 'paused';
}

export interface ProviderConfigRecord {
  id: string;
  kind: 'fx' | 'market' | 'baseline';
  name: string;
  enabled: boolean;
  envKeyName: string;
  notes: string;
}

export interface AppDatabase {
  migrate(): void;
  transaction<T>(work: () => T): T;
  accounts: {
    save(record: AccountRecord): void;
    list(): AccountRecord[];
  };
  products: {
    save(record: ProductRecord): void;
    delete(id: string): boolean;
    setArchived(id: string, archived: boolean): ProductRecord | undefined;
    listForRecordDetails(): ProductRecord[];
  };
  ledgerEvents: {
    save(record: LedgerEvent): void;
    listAll(): LedgerEvent[];
    listByProduct(productId: string): LedgerEvent[];
  };
  dataQualityIssues: {
    save(record: DataQualityIssueRecord): void;
    listAll(): DataQualityIssueRecord[];
    listOpen(): DataQualityIssueRecord[];
    resolve(id: string, status: Extract<DataQualityIssueRecord['status'], 'resolved' | 'accepted'>): void;
  };
  backups: {
    save(record: BackupSnapshotRecord): void;
    list(): BackupSnapshotRecord[];
  };
  baselineDataPoints: {
    save(record: BaselineDataPointRecord): void;
    exists(id: string): boolean;
    list(kind?: BaselineDataPointRecord['kind']): BaselineDataPointRecord[];
  };
  productValuationPoints: {
    save(record: ProductValuationPointRecord): void;
    exists(id: string): boolean;
    list(productId?: string): ProductValuationPointRecord[];
  };
  jobRuns: {
    save(record: JobRunRecord): void;
    list(): JobRunRecord[];
  };
  revisions: {
    save(record: Revision): void;
    listByEvent(targetEventId: string): Revision[];
  };
  pendingEntries: {
    save(record: PendingEntryRecord): void;
    listByStatus(status: PendingEntryRecord['status']): PendingEntryRecord[];
    updateStatus(id: string, status: PendingEntryRecord['status']): void;
    exists(id: string): boolean;
  };
  recurringPlans: {
    save(record: RecurringPlanRecord): void;
    list(): RecurringPlanRecord[];
  };
  providerConfigs: {
    save(record: ProviderConfigRecord): void;
    list(): ProviderConfigRecord[];
  };
  close(): void;
}

interface AccountRow {
  id: string;
  name: string;
  type: AccountType;
  base_currency: Currency;
  default_fee_rule: FeeRule;
  default_fund_fee_rule: FeeRule;
  default_fund_fee_rate: number | null;
  default_stock_fee_rule: FeeRule;
  default_stock_fee_rate: number | null;
}

interface ProductRow {
  id: string;
  account_id: string;
  name: string;
  kind: ProductKind;
  currency: Currency;
  status: ProductStatus;
  archived: 0 | 1;
  code: string | null;
  market: ProductMarket | null;
  valuation_source: ValuationSource;
  provider_symbol: string | null;
  fee_rule: FeeRule | null;
  fee_rate: number | null;
}

interface LedgerEventRow {
  id: string;
  date: string;
  type: LedgerEventType;
  account_id: string;
  product_id: string | null;
  currency: Currency;
  amount: number | null;
  quantity: number | null;
  market_value: number | null;
  cost_basis: number | null;
  data_quality: DataQuality | null;
  reason: string | null;
  fee_rule: FeeRule | null;
  fee_rate: number | null;
  fee_amount: number | null;
  gross_amount: number | null;
}

interface DataQualityIssueRow {
  id: string;
  type: DataQualityIssueRecord['type'];
  severity: DataQualityIssueRecord['severity'];
  status: DataQualityIssueRecord['status'];
  product_id: string | null;
  message: string;
  suggested_action: string;
  created_at: string;
}

interface BackupSnapshotRow {
  id: string;
  path: string;
  created_at: string;
  trigger: BackupSnapshotRecord['trigger'];
  database_version: number;
  size_bytes: number;
  checksum: string;
  status: BackupSnapshotRecord['status'];
}

interface BaselineDataPointRow {
  id: string;
  kind: BaselineDataPointRecord['kind'];
  source: string;
  date: string;
  value: number;
  currency: Currency;
  provider_timestamp: string;
  fallback: 0 | 1;
}

interface ProductValuationPointRow {
  id: string;
  product_id: string;
  date: string;
  unit_value: number;
  market_value: number;
  currency: Currency;
  source: string;
  provider_timestamp: string;
  fallback: 0 | 1;
}

interface JobRunRow {
  id: string;
  type: JobRunRecord['type'];
  status: JobRunRecord['status'];
  started_at: string;
  finished_at: string;
  generated_records: number;
  skipped_records: number;
  error: string | null;
}

interface RevisionRow {
  id: string;
  target_event_id: string;
  reason: string;
  revised_at: string;
  replacement_json: string;
}

interface PendingEntryRow {
  id: string;
  plan_id: string;
  status: PendingEntryRecord['status'];
  generated_at: string;
  event_json: string;
}

interface RecurringPlanRow {
  id: string;
  account_id: string;
  product_id: string;
  amount: number;
  currency: Currency;
  frequency: RecurringPlanRecord['frequency'];
  next_run_date: string;
  status: RecurringPlanRecord['status'];
}

interface ProviderConfigRow {
  id: string;
  kind: ProviderConfigRecord['kind'];
  name: string;
  enabled: 0 | 1;
  env_key_name: string;
  notes: string;
}

export function createAppDatabase(path: string): AppDatabase {
  const database = new DatabaseSync(path);
  migrate(database);

  return {
    migrate: () => migrate(database),
    transaction: (work) => runTransaction(database, work),
    accounts: createAccountRepository(database),
    products: createProductRepository(database),
    ledgerEvents: createLedgerEventRepository(database),
    dataQualityIssues: createDataQualityIssueRepository(database),
    backups: createBackupRepository(database),
    baselineDataPoints: createBaselineDataPointRepository(database),
    productValuationPoints: createProductValuationPointRepository(database),
    jobRuns: createJobRunRepository(database),
    revisions: createRevisionRepository(database),
    pendingEntries: createPendingEntryRepository(database),
    recurringPlans: createRecurringPlanRepository(database),
    providerConfigs: createProviderConfigRepository(database),
    close: () => database.close()
  };
}

function runTransaction<T>(database: DatabaseSync, work: () => T): T {
  database.exec('BEGIN');
  try {
    const result = work();
    database.exec('COMMIT');
    return result;
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

function migrate(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      base_currency TEXT NOT NULL,
      default_fee_rule TEXT NOT NULL DEFAULT 'fund_channel_0.12%',
      default_fund_fee_rule TEXT NOT NULL DEFAULT 'fund_channel_0.12%',
      default_fund_fee_rate REAL,
      default_stock_fee_rule TEXT NOT NULL DEFAULT 'brokerage_0.03%',
      default_stock_fee_rate REAL
    );

    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES accounts(id),
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      currency TEXT NOT NULL,
      status TEXT NOT NULL,
      archived INTEGER NOT NULL DEFAULT 0,
      code TEXT,
      market TEXT,
      valuation_source TEXT NOT NULL DEFAULT 'manual',
      provider_symbol TEXT,
      fee_rule TEXT,
      fee_rate REAL
    );

    CREATE TABLE IF NOT EXISTS ledger_events (
      id TEXT PRIMARY KEY,
      date TEXT NOT NULL,
      type TEXT NOT NULL,
      account_id TEXT NOT NULL,
      product_id TEXT,
      currency TEXT NOT NULL,
      amount REAL,
      quantity REAL,
      market_value REAL,
      cost_basis REAL,
      data_quality TEXT,
      reason TEXT,
      fee_rule TEXT,
      fee_rate REAL,
      fee_amount REAL,
      gross_amount REAL
    );

    CREATE TABLE IF NOT EXISTS data_quality_issues (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      severity TEXT NOT NULL,
      status TEXT NOT NULL,
      product_id TEXT,
      message TEXT NOT NULL,
      suggested_action TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS backup_snapshots (
      id TEXT PRIMARY KEY,
      path TEXT NOT NULL,
      created_at TEXT NOT NULL,
      trigger TEXT NOT NULL,
      database_version INTEGER NOT NULL,
      size_bytes INTEGER NOT NULL,
      checksum TEXT NOT NULL,
      status TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS baseline_data_points (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      source TEXT NOT NULL,
      date TEXT NOT NULL,
      value REAL NOT NULL,
      currency TEXT NOT NULL,
      provider_timestamp TEXT NOT NULL,
      fallback INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS product_valuation_points (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL REFERENCES products(id),
      date TEXT NOT NULL,
      unit_value REAL NOT NULL,
      market_value REAL NOT NULL,
      currency TEXT NOT NULL,
      source TEXT NOT NULL,
      provider_timestamp TEXT NOT NULL,
      fallback INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS job_runs (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      status TEXT NOT NULL,
      started_at TEXT NOT NULL,
      finished_at TEXT NOT NULL,
      generated_records INTEGER NOT NULL,
      skipped_records INTEGER NOT NULL,
      error TEXT
    );

    CREATE TABLE IF NOT EXISTS revisions (
      id TEXT PRIMARY KEY,
      target_event_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      revised_at TEXT NOT NULL,
      replacement_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pending_entries (
      id TEXT PRIMARY KEY,
      plan_id TEXT NOT NULL,
      status TEXT NOT NULL,
      generated_at TEXT NOT NULL,
      event_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS recurring_plans (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      amount REAL NOT NULL,
      currency TEXT NOT NULL,
      frequency TEXT NOT NULL,
      next_run_date TEXT NOT NULL,
      status TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS provider_configs (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      enabled INTEGER NOT NULL,
      env_key_name TEXT NOT NULL,
      notes TEXT NOT NULL
    );
  `);
  migrateAdditionalMetadataColumns(database);
  migrateNullableLedgerProductId(database);
}

function migrateAdditionalMetadataColumns(database: DatabaseSync): void {
  addColumnIfMissing(database, 'accounts', 'default_fee_rule', "TEXT NOT NULL DEFAULT 'fund_channel_0.12%'");
  addColumnIfMissing(database, 'accounts', 'default_fund_fee_rule', "TEXT NOT NULL DEFAULT 'fund_channel_0.12%'");
  addColumnIfMissing(database, 'accounts', 'default_fund_fee_rate', 'REAL');
  addColumnIfMissing(database, 'accounts', 'default_stock_fee_rule', "TEXT NOT NULL DEFAULT 'brokerage_0.03%'");
  addColumnIfMissing(database, 'accounts', 'default_stock_fee_rate', 'REAL');
  addColumnIfMissing(database, 'products', 'code', 'TEXT');
  addColumnIfMissing(database, 'products', 'archived', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(database, 'products', 'market', 'TEXT');
  addColumnIfMissing(database, 'products', 'valuation_source', "TEXT NOT NULL DEFAULT 'manual'");
  addColumnIfMissing(database, 'products', 'provider_symbol', 'TEXT');
  addColumnIfMissing(database, 'products', 'fee_rule', 'TEXT');
  addColumnIfMissing(database, 'products', 'fee_rate', 'REAL');
  addColumnIfMissing(database, 'ledger_events', 'fee_rule', 'TEXT');
  addColumnIfMissing(database, 'ledger_events', 'fee_rate', 'REAL');
  addColumnIfMissing(database, 'ledger_events', 'fee_amount', 'REAL');
  addColumnIfMissing(database, 'ledger_events', 'gross_amount', 'REAL');
}

function addColumnIfMissing(database: DatabaseSync, table: string, column: string, definition: string): void {
  const existingColumns = database
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .map((row) => asRow<{ name: string }>(row).name);
  if (!existingColumns.includes(column)) {
    database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

function migrateNullableLedgerProductId(database: DatabaseSync): void {
  const productIdColumn = database
    .prepare('PRAGMA table_info(ledger_events)')
    .all()
    .map((row) => asRow<{ name: string; notnull: number }>(row))
    .find((column) => column.name === 'product_id');
  if (productIdColumn?.notnull !== 1) {
    return;
  }
  database.exec(`
    ALTER TABLE ledger_events RENAME TO ledger_events_legacy_product_required;
    CREATE TABLE ledger_events (
      id TEXT PRIMARY KEY,
      date TEXT NOT NULL,
      type TEXT NOT NULL,
      account_id TEXT NOT NULL,
      product_id TEXT,
      currency TEXT NOT NULL,
      amount REAL,
      quantity REAL,
      market_value REAL,
      cost_basis REAL,
      data_quality TEXT,
      reason TEXT,
      fee_rule TEXT,
      fee_rate REAL,
      fee_amount REAL,
      gross_amount REAL
    );
    INSERT INTO ledger_events (
      id, date, type, account_id, product_id, currency, amount, quantity,
      market_value, cost_basis, data_quality, reason, fee_rule, fee_rate, fee_amount, gross_amount
    )
    SELECT
      id, date, type, account_id, product_id, currency, amount, quantity,
      market_value, cost_basis, data_quality, reason, fee_rule, fee_rate, fee_amount, gross_amount
    FROM ledger_events_legacy_product_required;
    DROP TABLE ledger_events_legacy_product_required;
  `);
}

function createAccountRepository(database: DatabaseSync): AppDatabase['accounts'] {
  return {
    save(record) {
      database
        .prepare(
          `INSERT INTO accounts (
             id, name, type, base_currency, default_fee_rule,
             default_fund_fee_rule, default_fund_fee_rate,
             default_stock_fee_rule, default_stock_fee_rate
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             type = excluded.type,
             base_currency = excluded.base_currency,
             default_fee_rule = excluded.default_fee_rule,
             default_fund_fee_rule = excluded.default_fund_fee_rule,
             default_fund_fee_rate = excluded.default_fund_fee_rate,
             default_stock_fee_rule = excluded.default_stock_fee_rule,
             default_stock_fee_rate = excluded.default_stock_fee_rate`
        )
        .run(
          record.id,
          record.name,
          record.type,
          record.baseCurrency,
          record.defaultFeeRule ?? record.defaultFundFeeRule ?? defaultFundFeeRuleForAccountType(record.type),
          record.defaultFundFeeRule ?? record.defaultFeeRule ?? defaultFundFeeRuleForAccountType(record.type),
          record.defaultFundFeeRate ?? null,
          record.defaultStockFeeRule ?? defaultStockFeeRuleForAccountType(record.type),
          record.defaultStockFeeRate ?? null
        );
    },
    list() {
      return database
        .prepare(
          `SELECT id, name, type, base_currency, default_fee_rule,
                  default_fund_fee_rule, default_fund_fee_rate,
                  default_stock_fee_rule, default_stock_fee_rate
           FROM accounts
           ORDER BY name`
        )
        .all()
        .map((row) => mapAccount(asRow<AccountRow>(row)));
    }
  };
}

function createProductRepository(database: DatabaseSync): AppDatabase['products'] {
  return {
    save(record) {
      database
        .prepare(
          `INSERT INTO products (id, account_id, name, kind, currency, status, archived, code, market, valuation_source, provider_symbol, fee_rule, fee_rate)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             account_id = excluded.account_id,
             name = excluded.name,
             kind = excluded.kind,
             currency = excluded.currency,
             status = excluded.status,
             archived = excluded.archived,
             code = excluded.code,
             market = excluded.market,
             valuation_source = excluded.valuation_source,
             provider_symbol = excluded.provider_symbol,
             fee_rule = excluded.fee_rule,
             fee_rate = excluded.fee_rate`
        )
        .run(
          record.id,
          record.accountId,
          record.name,
          record.kind,
          record.currency,
          record.status,
          record.archived === true ? 1 : 0,
          emptyToNull(record.code),
          record.market ?? null,
          record.valuationSource ?? defaultValuationSourceForKind(record.kind),
          emptyToNull(record.providerSymbol),
          record.feeRule ?? null,
          record.feeRate ?? null
        );
    },
    delete(id) {
      const result = database.prepare('DELETE FROM products WHERE id = ?').run(id) as { changes: number };
      return result.changes > 0;
    },
    setArchived(id, archived) {
      database.prepare('UPDATE products SET archived = ? WHERE id = ?').run(archived ? 1 : 0, id);
      const row = database
        .prepare(
          `SELECT id, account_id, name, kind, currency, status, archived, code, market, valuation_source, provider_symbol, fee_rule, fee_rate
           FROM products
           WHERE id = ?`
        )
        .get(id);
      return row === undefined ? undefined : mapProduct(asRow<ProductRow>(row));
    },
    listForRecordDetails() {
      return database
        .prepare(
          `SELECT id, account_id, name, kind, currency, status, archived, code, market, valuation_source, provider_symbol, fee_rule, fee_rate
           FROM products
           ORDER BY archived, CASE status WHEN 'open' THEN 0 ELSE 1 END, name`
        )
        .all()
        .map((row) => mapProduct(asRow<ProductRow>(row)));
    }
  };
}

function createLedgerEventRepository(database: DatabaseSync): AppDatabase['ledgerEvents'] {
  return {
    save(record) {
      database
        .prepare(
          `INSERT INTO ledger_events (
             id, date, type, account_id, product_id, currency, amount, quantity,
             market_value, cost_basis, data_quality, reason, fee_rule, fee_rate, fee_amount, gross_amount
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             date = excluded.date,
             type = excluded.type,
             account_id = excluded.account_id,
             product_id = excluded.product_id,
             currency = excluded.currency,
             amount = excluded.amount,
             quantity = excluded.quantity,
             market_value = excluded.market_value,
             cost_basis = excluded.cost_basis,
             data_quality = excluded.data_quality,
             reason = excluded.reason,
             fee_rule = excluded.fee_rule,
             fee_rate = excluded.fee_rate,
             fee_amount = excluded.fee_amount,
             gross_amount = excluded.gross_amount`
        )
        .run(
          record.id,
          record.date,
          record.type,
          record.accountId,
          record.productId ?? null,
          record.currency,
          record.amount ?? null,
          record.quantity ?? null,
          record.marketValue ?? null,
          record.costBasis ?? null,
          record.dataQuality ?? null,
          record.reason ?? null,
          record.feeRule ?? null,
          record.feeRate ?? null,
          record.feeAmount ?? null,
          record.grossAmount ?? null
        );
    },
    listAll() {
      return database
        .prepare(
          `SELECT id, date, type, account_id, product_id, currency, amount, quantity,
                  market_value, cost_basis, data_quality, reason, fee_rule, fee_rate, fee_amount, gross_amount
           FROM ledger_events
           ORDER BY date, id`
        )
        .all()
        .map((row) => mapLedgerEvent(asRow<LedgerEventRow>(row)));
    },
    listByProduct(productId) {
      return database
        .prepare(
          `SELECT id, date, type, account_id, product_id, currency, amount, quantity,
                  market_value, cost_basis, data_quality, reason, fee_rule, fee_rate, fee_amount, gross_amount
           FROM ledger_events
           WHERE product_id = ?
           ORDER BY date, id`
        )
        .all(productId)
        .map((row) => mapLedgerEvent(asRow<LedgerEventRow>(row)));
    }
  };
}

function createDataQualityIssueRepository(database: DatabaseSync): AppDatabase['dataQualityIssues'] {
  return {
    save(record) {
      database
        .prepare(
          `INSERT INTO data_quality_issues (
             id, type, severity, status, product_id, message, suggested_action, created_at
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             type = excluded.type,
             severity = excluded.severity,
             status = excluded.status,
             product_id = excluded.product_id,
             message = excluded.message,
             suggested_action = excluded.suggested_action,
             created_at = excluded.created_at`
        )
        .run(
          record.id,
          record.type,
          record.severity,
          record.status,
          record.productId ?? null,
          record.message,
          record.suggestedAction,
          record.createdAt
        );
    },
    listAll() {
      return database
        .prepare(
          `SELECT id, type, severity, status, product_id, message, suggested_action, created_at
           FROM data_quality_issues
           ORDER BY created_at, id`
        )
        .all()
        .map((row) => mapDataQualityIssue(asRow<DataQualityIssueRow>(row)));
    },
    listOpen() {
      return database
        .prepare(
          `SELECT id, type, severity, status, product_id, message, suggested_action, created_at
           FROM data_quality_issues
           WHERE status = 'open'
           ORDER BY created_at, id`
        )
        .all()
        .map((row) => mapDataQualityIssue(asRow<DataQualityIssueRow>(row)));
    },
    resolve(id, status) {
      database.prepare('UPDATE data_quality_issues SET status = ? WHERE id = ?').run(status, id);
    }
  };
}

function createBackupRepository(database: DatabaseSync): AppDatabase['backups'] {
  return {
    save(record) {
      database
        .prepare(
          `INSERT INTO backup_snapshots (
             id, path, created_at, trigger, database_version, size_bytes, checksum, status
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             path = excluded.path,
             created_at = excluded.created_at,
             trigger = excluded.trigger,
             database_version = excluded.database_version,
             size_bytes = excluded.size_bytes,
             checksum = excluded.checksum,
             status = excluded.status`
        )
        .run(
          record.id,
          record.path,
          record.createdAt,
          record.trigger,
          record.databaseVersion,
          record.sizeBytes,
          record.checksum,
          record.status
        );
    },
    list() {
      return database
        .prepare(
          `SELECT id, path, created_at, trigger, database_version, size_bytes, checksum, status
           FROM backup_snapshots
           ORDER BY created_at DESC, id`
        )
        .all()
        .map((row) => mapBackup(asRow<BackupSnapshotRow>(row)));
    }
  };
}

function createBaselineDataPointRepository(database: DatabaseSync): AppDatabase['baselineDataPoints'] {
  return {
    save(record) {
      database
        .prepare(
          `INSERT INTO baseline_data_points (
             id, kind, source, date, value, currency, provider_timestamp, fallback
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             kind = excluded.kind,
             source = excluded.source,
             date = excluded.date,
             value = excluded.value,
             currency = excluded.currency,
             provider_timestamp = excluded.provider_timestamp,
             fallback = excluded.fallback`
        )
        .run(
          record.id,
          record.kind,
          record.source,
          record.date,
          record.value,
          record.currency,
          record.providerTimestamp,
          record.fallback ? 1 : 0
        );
    },
    exists(id) {
      const row = database.prepare('SELECT 1 AS found FROM baseline_data_points WHERE id = ?').get(id);
      return row !== undefined;
    },
    list(kind) {
      const query = kind
        ? database.prepare(
            `SELECT id, kind, source, date, value, currency, provider_timestamp, fallback
             FROM baseline_data_points
             WHERE kind = ?
             ORDER BY date, id`
          )
        : database.prepare(
            `SELECT id, kind, source, date, value, currency, provider_timestamp, fallback
             FROM baseline_data_points
             ORDER BY kind, date, id`
          );
      const rows = kind ? query.all(kind) : query.all();
      return rows.map((row) => mapBaselineDataPoint(asRow<BaselineDataPointRow>(row)));
    }
  };
}

function createProductValuationPointRepository(database: DatabaseSync): AppDatabase['productValuationPoints'] {
  return {
    save(record) {
      database
        .prepare(
          `INSERT INTO product_valuation_points (
             id, product_id, date, unit_value, market_value, currency, source, provider_timestamp, fallback
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             product_id = excluded.product_id,
             date = excluded.date,
             unit_value = excluded.unit_value,
             market_value = excluded.market_value,
             currency = excluded.currency,
             source = excluded.source,
             provider_timestamp = excluded.provider_timestamp,
             fallback = excluded.fallback`
        )
        .run(
          record.id,
          record.productId,
          record.date,
          record.unitValue,
          record.marketValue,
          record.currency,
          record.source,
          record.providerTimestamp,
          record.fallback ? 1 : 0
        );
    },
    exists(id) {
      const row = database.prepare('SELECT 1 AS found FROM product_valuation_points WHERE id = ?').get(id);
      return row !== undefined;
    },
    list(productId) {
      const query = productId
        ? database.prepare(
            `SELECT id, product_id, date, unit_value, market_value, currency, source, provider_timestamp, fallback
             FROM product_valuation_points
             WHERE product_id = ?
             ORDER BY date, id`
          )
        : database.prepare(
            `SELECT id, product_id, date, unit_value, market_value, currency, source, provider_timestamp, fallback
             FROM product_valuation_points
             ORDER BY product_id, date, id`
          );
      const rows = productId ? query.all(productId) : query.all();
      return rows.map((row) => mapProductValuationPoint(asRow<ProductValuationPointRow>(row)));
    }
  };
}

function createJobRunRepository(database: DatabaseSync): AppDatabase['jobRuns'] {
  return {
    save(record) {
      database
        .prepare(
          `INSERT INTO job_runs (
             id, type, status, started_at, finished_at, generated_records, skipped_records, error
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             type = excluded.type,
             status = excluded.status,
             started_at = excluded.started_at,
             finished_at = excluded.finished_at,
             generated_records = excluded.generated_records,
             skipped_records = excluded.skipped_records,
             error = excluded.error`
        )
        .run(
          record.id,
          record.type,
          record.status,
          record.startedAt,
          record.finishedAt,
          record.generatedRecords ?? 0,
          record.skippedRecords ?? 0,
          record.error ?? null
        );
    },
    list() {
      return database
        .prepare(
          `SELECT id, type, status, started_at, finished_at, generated_records, skipped_records, error
           FROM job_runs
           ORDER BY started_at DESC, id`
        )
        .all()
        .map((row) => mapJobRun(asRow<JobRunRow>(row)));
    }
  };
}

function createRevisionRepository(database: DatabaseSync): AppDatabase['revisions'] {
  return {
    save(record) {
      database
        .prepare(
          `INSERT INTO revisions (id, target_event_id, reason, revised_at, replacement_json)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             target_event_id = excluded.target_event_id,
             reason = excluded.reason,
             revised_at = excluded.revised_at,
             replacement_json = excluded.replacement_json`
        )
        .run(record.id, record.targetEventId, record.reason, record.revisedAt, JSON.stringify(record.replacement));
    },
    listByEvent(targetEventId) {
      return database
        .prepare(
          `SELECT id, target_event_id, reason, revised_at, replacement_json
           FROM revisions
           WHERE target_event_id = ?
           ORDER BY revised_at, id`
        )
        .all(targetEventId)
        .map((row) => mapRevision(asRow<RevisionRow>(row)));
    }
  };
}

function createPendingEntryRepository(database: DatabaseSync): AppDatabase['pendingEntries'] {
  return {
    save(record) {
      database
        .prepare(
          `INSERT INTO pending_entries (id, plan_id, status, generated_at, event_json)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             plan_id = excluded.plan_id,
             status = excluded.status,
             generated_at = excluded.generated_at,
             event_json = excluded.event_json`
        )
        .run(record.id, record.planId, record.status, record.generatedAt, JSON.stringify(record.event));
    },
    listByStatus(status) {
      return database
        .prepare(
          `SELECT id, plan_id, status, generated_at, event_json
           FROM pending_entries
           WHERE status = ?
           ORDER BY generated_at, id`
        )
        .all(status)
        .map((row) => mapPendingEntry(asRow<PendingEntryRow>(row)));
    },
    updateStatus(id, status) {
      database.prepare('UPDATE pending_entries SET status = ? WHERE id = ?').run(status, id);
    },
    exists(id) {
      const row = database.prepare('SELECT 1 AS found FROM pending_entries WHERE id = ?').get(id);
      return row !== undefined;
    }
  };
}

function createRecurringPlanRepository(database: DatabaseSync): AppDatabase['recurringPlans'] {
  return {
    save(record) {
      database
        .prepare(
          `INSERT INTO recurring_plans (id, account_id, product_id, amount, currency, frequency, next_run_date, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             account_id = excluded.account_id,
             product_id = excluded.product_id,
             amount = excluded.amount,
             currency = excluded.currency,
             frequency = excluded.frequency,
             next_run_date = excluded.next_run_date,
             status = excluded.status`
        )
        .run(record.id, record.accountId, record.productId, record.amount, record.currency, record.frequency, record.nextRunDate, record.status);
    },
    list() {
      return database
        .prepare(
          `SELECT id, account_id, product_id, amount, currency, frequency, next_run_date, status
           FROM recurring_plans
           ORDER BY next_run_date, id`
        )
        .all()
        .map((row) => mapRecurringPlan(asRow<RecurringPlanRow>(row)));
    }
  };
}

function createProviderConfigRepository(database: DatabaseSync): AppDatabase['providerConfigs'] {
  return {
    save(record) {
      database
        .prepare(
          `INSERT INTO provider_configs (id, kind, name, enabled, env_key_name, notes)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             kind = excluded.kind,
             name = excluded.name,
             enabled = excluded.enabled,
             env_key_name = excluded.env_key_name,
             notes = excluded.notes`
        )
        .run(record.id, record.kind, record.name, record.enabled ? 1 : 0, record.envKeyName, record.notes);
    },
    list() {
      return database
        .prepare(
          `SELECT id, kind, name, enabled, env_key_name, notes
           FROM provider_configs
           ORDER BY kind, id`
        )
        .all()
        .map((row) => mapProviderConfig(asRow<ProviderConfigRow>(row)));
    }
  };
}

function mapAccount(row: AccountRow): AccountRecord {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    baseCurrency: row.base_currency,
    defaultFeeRule: row.default_fee_rule,
    defaultFundFeeRule: row.default_fund_fee_rule,
    defaultFundFeeRate: row.default_fund_fee_rate ?? undefined,
    defaultStockFeeRule: row.default_stock_fee_rule,
    defaultStockFeeRate: row.default_stock_fee_rate ?? undefined
  };
}

function asRow<T>(row: unknown): T {
  return row as T;
}

function mapProduct(row: ProductRow): ProductRecord {
  return {
    id: row.id,
    accountId: row.account_id,
    name: row.name,
    kind: row.kind,
    currency: row.currency,
    status: row.status,
    archived: row.archived === 1,
    code: row.code ?? undefined,
    market: row.market ?? undefined,
    valuationSource: row.valuation_source,
    providerSymbol: row.provider_symbol ?? undefined,
    feeRule: row.fee_rule ?? undefined,
    feeRate: row.fee_rate ?? undefined
  };
}

function mapLedgerEvent(row: LedgerEventRow): LedgerEvent {
  return {
    id: row.id,
    date: row.date,
    type: row.type,
    accountId: row.account_id,
    productId: row.product_id ?? undefined,
    currency: row.currency,
    amount: row.amount ?? undefined,
    quantity: row.quantity ?? undefined,
    marketValue: row.market_value ?? undefined,
    costBasis: row.cost_basis ?? undefined,
    dataQuality: row.data_quality ?? undefined,
    reason: row.reason ?? undefined,
    feeRule: row.fee_rule ?? undefined,
    feeRate: row.fee_rate ?? undefined,
    feeAmount: row.fee_amount ?? undefined,
    grossAmount: row.gross_amount ?? undefined
  };
}

function defaultFundFeeRuleForAccountType(type: AccountType): FeeRule {
  if (type === 'bank_wealth' || type === 'cash') {
    return 'manual_net';
  }
  return 'fund_channel_0.12%';
}

function defaultStockFeeRuleForAccountType(type: AccountType): FeeRule {
  if (type === 'brokerage') {
    return 'brokerage_0.03%';
  }
  if (type === 'bank_wealth' || type === 'cash') {
    return 'manual_net';
  }
  return 'fund_channel_0.12%';
}

function defaultValuationSourceForKind(kind: ProductKind): ValuationSource {
  return kind === 'cash' || kind === 'bank_wealth' ? 'manual' : 'auto';
}

function emptyToNull(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

function mapDataQualityIssue(row: DataQualityIssueRow): DataQualityIssueRecord {
  return {
    id: row.id,
    type: row.type,
    severity: row.severity,
    status: row.status,
    productId: row.product_id ?? undefined,
    message: row.message,
    suggestedAction: row.suggested_action,
    createdAt: row.created_at
  };
}

function mapBackup(row: BackupSnapshotRow): BackupSnapshotRecord {
  return {
    id: row.id,
    path: row.path,
    createdAt: row.created_at,
    trigger: row.trigger,
    databaseVersion: row.database_version,
    sizeBytes: row.size_bytes,
    checksum: row.checksum,
    status: row.status
  };
}

function mapBaselineDataPoint(row: BaselineDataPointRow): BaselineDataPointRecord {
  return {
    id: row.id,
    kind: row.kind,
    source: row.source,
    date: row.date,
    value: row.value,
    currency: row.currency,
    providerTimestamp: row.provider_timestamp,
    fallback: row.fallback === 1
  };
}

function mapProductValuationPoint(row: ProductValuationPointRow): ProductValuationPointRecord {
  return {
    id: row.id,
    productId: row.product_id,
    date: row.date,
    unitValue: row.unit_value,
    marketValue: row.market_value,
    currency: row.currency,
    source: row.source,
    providerTimestamp: row.provider_timestamp,
    fallback: row.fallback === 1
  };
}

function mapJobRun(row: JobRunRow): JobRunRecord {
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    generatedRecords: row.generated_records,
    skippedRecords: row.skipped_records,
    error: row.error ?? undefined
  };
}

function mapRevision(row: RevisionRow): Revision {
  return {
    id: row.id,
    targetEventId: row.target_event_id,
    reason: row.reason,
    revisedAt: row.revised_at,
    replacement: JSON.parse(row.replacement_json) as Revision['replacement']
  };
}

function mapPendingEntry(row: PendingEntryRow): PendingEntryRecord {
  return {
    id: row.id,
    planId: row.plan_id,
    status: row.status,
    generatedAt: row.generated_at,
    event: JSON.parse(row.event_json) as LedgerEvent
  };
}

function mapRecurringPlan(row: RecurringPlanRow): RecurringPlanRecord {
  return {
    id: row.id,
    accountId: row.account_id,
    productId: row.product_id,
    amount: row.amount,
    currency: row.currency,
    frequency: row.frequency,
    nextRunDate: row.next_run_date,
    status: row.status
  };
}

function mapProviderConfig(row: ProviderConfigRow): ProviderConfigRecord {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    enabled: row.enabled === 1,
    envKeyName: row.env_key_name,
    notes: row.notes
  };
}
