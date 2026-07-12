import { calculateProductState } from '../shared/ledger';
import type { LedgerEvent } from '../shared/ledger';
import type { AppDatabase, BaselineDataPointRecord, DataQualityIssueRecord, JobRunRecord, ProductRecord, ProductValuationPointRecord, RecurringPlanRecord } from './database';
import { listEffectiveLedgerEvents } from './effective-ledger';

export interface BaselineProvider {
  fetch(kind: BaselineDataPointRecord['kind'], date: string): Promise<BaselineDataPointRecord>;
}

export interface ProductValuationQuote {
  productId: string;
  date: string;
  unitValue: number;
  currency: ProductRecord['currency'];
  source: string;
  providerTimestamp: string;
  fallback?: boolean;
}

export interface ProductValuationProvider {
  fetch(product: ProductRecord, date: string): Promise<ProductValuationQuote>;
}

export class RefreshDataPointJobError extends Error {
  constructor(
    message: string,
    readonly inserted: number,
    readonly skipped: number
  ) {
    super(message);
    this.name = 'RefreshDataPointJobError';
  }
}

export async function refreshBaselineData(
  database: AppDatabase,
  provider: BaselineProvider,
  options: {
    kinds: BaselineDataPointRecord['kind'][];
    dates: string[];
    now: string;
  }
): Promise<{ inserted: number; skipped: number }> {
  return refreshDataPoints(database, provider, { ...options, type: 'baseline_data_refresh' });
}

export async function refreshFxRates(
  database: AppDatabase,
  provider: BaselineProvider,
  options: {
    dates: string[];
    now: string;
  }
): Promise<{ inserted: number; skipped: number }> {
  return refreshDataPoints(database, provider, { ...options, kinds: ['USD_CNY'], type: 'fx_refresh' });
}

export async function refreshMarketData(
  database: AppDatabase,
  provider: BaselineProvider,
  options: {
    dates: string[];
    now: string;
  }
): Promise<{ inserted: number; skipped: number }> {
  return refreshDataPoints(database, provider, { ...options, kinds: ['SSE50_CLOSE', 'CSI300_CLOSE', 'SP500_CLOSE', 'NASDAQ100_CLOSE'], type: 'market_refresh' });
}

export async function refreshProductValuations(
  database: AppDatabase,
  provider: ProductValuationProvider,
  options: {
    dates: string[];
    now: string;
  }
): Promise<{ inserted: number; skipped: number }> {
  const products = database.products.listForRecordDetails().filter((product) => product.status === 'open' && product.archived !== true && product.kind !== 'cash');
  return refreshProductValuationPoints(database, provider, {
    dates: options.dates,
    now: options.now,
    products,
    type: 'product_valuation_refresh',
    writeProviderLedgerValuation: true
  });
}

export async function backfillProductValuations(
  database: AppDatabase,
  provider: ProductValuationProvider,
  options: {
    productIds: string[];
    endDate: string;
    days?: number;
    now: string;
  }
): Promise<{ inserted: number; skipped: number }> {
  const productIds = new Set(options.productIds);
  const products = database.products.listForRecordDetails().filter((product) => productIds.has(product.id) && product.kind !== 'cash');
  return refreshProductValuationPoints(database, provider, {
    dates: productBackfillDates(options.endDate, options.days ?? 100),
    now: options.now,
    products,
    type: 'product_valuation_backfill',
    writeProviderLedgerValuation: false
  });
}

export async function refreshDataPoints(
  database: AppDatabase,
  provider: BaselineProvider,
  options: {
    kinds: BaselineDataPointRecord['kind'][];
    dates: string[];
    now: string;
    type: JobRunRecord['type'];
  }
): Promise<{ inserted: number; skipped: number }> {
  let inserted = 0;
  let skipped = 0;

  try {
    for (const kind of options.kinds) {
      for (const date of options.dates) {
        const id = `${kind}:${date}`;
        if (database.baselineDataPoints.exists(id)) {
          skipped += 1;
        } else {
          database.baselineDataPoints.save(await provider.fetch(kind, date));
          inserted += 1;
        }
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    database.jobRuns.save({
      id: `${options.type}:${options.now}`,
      type: options.type,
      status: 'failed',
      startedAt: options.now,
      finishedAt: options.now,
      generatedRecords: inserted,
      skippedRecords: skipped,
      error: message
    });
    throw new RefreshDataPointJobError(message, inserted, skipped);
  }

  database.jobRuns.save({
    id: `${options.type}:${options.now}`,
    type: options.type,
    status: 'success',
    startedAt: options.now,
    finishedAt: options.now,
    generatedRecords: inserted,
    skippedRecords: skipped
  });

  return { inserted, skipped };
}

async function refreshProductValuationPoints(
  database: AppDatabase,
  provider: ProductValuationProvider,
  options: {
    dates: string[];
    now: string;
    products: ProductRecord[];
    type: Extract<JobRunRecord['type'], 'product_valuation_refresh' | 'product_valuation_backfill'>;
    writeProviderLedgerValuation: boolean;
  }
): Promise<{ inserted: number; skipped: number }> {
  const allEvents = listEffectiveLedgerEvents(database);
  let inserted = 0;
  let skipped = 0;

  for (const product of options.products) {
    for (const date of options.dates) {
      const id = `${product.id}:${date}`;
      if (database.productValuationPoints.exists(id)) {
        skipped += 1;
        continue;
      }
      const point = await createProductValuationPoint(product, date, allEvents, provider);
      if (point === undefined) {
        skipped += 1;
        continue;
      }
      database.productValuationPoints.save(point);
      inserted += 1;
      if (options.writeProviderLedgerValuation && !point.fallback && providerLedgerValuationAllowed(product.id, date, allEvents)) {
        database.ledgerEvents.save({
          id: `provider-valuation:${product.id}:${date}`,
          date,
          type: 'valuation',
          accountId: product.accountId,
          productId: product.id,
          currency: product.currency,
          marketValue: point.marketValue,
          dataQuality: 'provider_imported',
          reason: `${point.source} 自动刷新`
        });
      }
    }
  }

  database.jobRuns.save({
    id: `${options.type}:${options.now}`,
    type: options.type,
    status: 'success',
    startedAt: options.now,
    finishedAt: options.now,
    generatedRecords: inserted,
    skippedRecords: skipped
  });

  return { inserted, skipped };
}

async function createProductValuationPoint(
  product: ProductRecord,
  date: string,
  allEvents: ReturnType<typeof listEffectiveLedgerEvents>,
  provider: ProductValuationProvider
): Promise<ProductValuationPointRecord | undefined> {
  const eventsToDate = allEvents.filter((event) => event.date <= date);
  const state = calculateProductState(product.id, eventsToDate, []);
  const fallbackState = fallbackProductState(product, allEvents, date);
  const quantity = state.hasOpeningPosition ? state.quantity : fallbackState.quantity;
  const baseMarketValue = state.hasOpeningPosition ? state.marketValue : fallbackState.marketValue;
  if (quantity <= 0 && baseMarketValue <= 0) {
    return undefined;
  }
  if (productSupportsExternalValuation(product)) {
    const quote = await provider.fetch(product, date);
    const marketValue = quantity > 0 ? roundJobMoney(quote.unitValue * quantity) : roundJobMoney(baseMarketValue);
    return {
      id: `${product.id}:${date}`,
      productId: product.id,
      date,
      unitValue: roundJobQuantity(quote.unitValue),
      marketValue,
      currency: product.currency,
      source: quote.source,
      providerTimestamp: quote.providerTimestamp,
      fallback: quote.fallback === true
    };
  }
  const unitValue = quantity > 0 ? baseMarketValue / quantity : baseMarketValue;
  return {
    id: `${product.id}:${date}`,
    productId: product.id,
    date,
    unitValue: roundJobQuantity(unitValue),
    marketValue: roundJobMoney(baseMarketValue),
    currency: product.currency,
    source: 'manual carry-forward',
    providerTimestamp: `${date}T00:00:00.000Z`,
    fallback: true
  };
}

function fallbackProductState(product: ProductRecord, allEvents: ReturnType<typeof listEffectiveLedgerEvents>, date: string): { quantity: number; marketValue: number } {
  const productEvents = allEvents.filter((event) => event.productId === product.id);
  const firstAnchor = productEvents.find((event) => (event.type === 'opening_position' || event.type === 'position_reconciliation') && event.marketValue !== undefined);
  const latestAnchor = [...productEvents].reverse().find((event) => event.date <= date && (event.type === 'opening_position' || event.type === 'position_reconciliation' || event.type === 'valuation') && event.marketValue !== undefined);
  const anchor = latestAnchor ?? firstAnchor;
  return {
    quantity: anchor?.quantity ?? 0,
    marketValue: anchor?.marketValue ?? 0
  };
}

function productSupportsExternalValuation(product: ProductRecord): boolean {
  return product.valuationSource === 'auto' && product.providerSymbol !== undefined && product.market !== 'BANK_MANUAL' && product.market !== 'MANUAL';
}

function providerLedgerValuationAllowed(productId: string, date: string, allEvents: ReturnType<typeof listEffectiveLedgerEvents>): boolean {
  return !allEvents.some(
    (event) =>
      event.productId === productId &&
      event.date === date &&
      (event.type === 'opening_position' || event.type === 'buy' || event.type === 'sell' || event.type === 'redeem' || event.type === 'position_reconciliation' || event.type === 'valuation')
  );
}

function productBackfillDates(endDate: string, days: number): string[] {
  return Array.from({ length: days }, (_, index) => daysBefore(endDate, days - 1 - index));
}

export function scanDataQualityIssues(
  database: AppDatabase,
  now: string
): { created: number } {
  const existingIds = activeOrAcceptedIssueIds(database);
  const events = listEffectiveLedgerEvents(database);
  const nowDate = now.slice(0, 10);
  const cashProductIds = new Set(database.products.listForRecordDetails().filter((product) => product.kind === 'cash').map((product) => product.id));
  const quantityFreeProductIds = new Set(database.products.listForRecordDetails().filter((product) => product.kind === 'bank_wealth').map((product) => product.id));
  const costAnchoredProductIds = productIdsWithTrustedReconciliationCost(events, nowDate);
  let created = 0;

  for (const issue of deriveOrphanProductEventIssues(database, now)) {
    if (!existingIds.has(issue.id)) {
      database.dataQualityIssues.save(issue);
      existingIds.add(issue.id);
      created += 1;
    }
  }

  for (const event of events) {
    if (event.date > nowDate) {
      continue;
    }
    if (
      event.type === 'opening_position' &&
      !cashProductIds.has(event.productId as string) &&
      !costAnchoredProductIds.has(event.productId as string) &&
      (event.costBasis === undefined || event.dataQuality === 'market_value_only')
    ) {
      const id = `missing_cost_basis:${event.productId}`;
      if (!existingIds.has(id)) {
        database.dataQualityIssues.save({
          id,
          type: 'missing_cost_basis',
          severity: 'warning',
          status: 'open',
          productId: event.productId,
          message: '缺失成本',
          suggestedAction: '补充期初成本',
          createdAt: now
        });
        existingIds.add(id);
        created += 1;
      }
    }
    if (event.type === 'buy' && event.dataQuality === 'manual_estimate' && !quantityFreeProductIds.has(event.productId as string)) {
      const issue = estimatedQuantityIssue(event, now);
      const id = issue.id;
      if (!existingIds.has(id)) {
        database.dataQualityIssues.save(issue);
        existingIds.add(id);
        created += 1;
      }
    }
  }

  for (const issue of deriveStaleManualValuationIssues(database, now)) {
    if (!existingIds.has(issue.id)) {
      database.dataQualityIssues.save(issue);
      existingIds.add(issue.id);
      created += 1;
    }
  }

  for (const point of database.baselineDataPoints.list().filter((candidate) => candidate.kind === 'USD_CNY' && candidate.fallback && candidate.date <= nowDate)) {
    const id = `fallback_fx:${point.id}`;
    if (!existingIds.has(id)) {
      database.dataQualityIssues.save({
        id,
        type: 'fallback_fx',
        severity: 'warning',
        status: 'open',
        message: 'fallback 汇率',
        suggestedAction: '刷新 USD/CNY 汇率',
        createdAt: now
      });
      existingIds.add(id);
      created += 1;
    }
  }

  for (const issue of deriveFxRateIssues(database, now)) {
    if (!existingIds.has(issue.id)) {
      database.dataQualityIssues.save(issue);
      existingIds.add(issue.id);
      created += 1;
    }
  }

  const jobRuns = database.jobRuns.list();
  for (const job of jobRuns.filter((candidate) => candidate.status === 'failed' && !providerFailureWasRecovered(jobRuns, candidate))) {
    const id = `provider_timeout:${job.id}`;
    if (!existingIds.has(id)) {
      database.dataQualityIssues.save({
        id,
        type: 'provider_timeout',
        severity: 'error',
        status: 'open',
        message: 'Provider 超时',
        suggestedAction: '检查 provider 配置或网络后重试',
        createdAt: now
      });
      existingIds.add(id);
      created += 1;
    }
  }

  database.jobRuns.save({
    id: `data_quality_scan:${now}`,
    type: 'data_quality_scan',
    status: 'success',
    startedAt: now,
    finishedAt: now,
    generatedRecords: created,
    skippedRecords: 0
  });

  return { created };
}

export function listCurrentDataQualityIssues(database: AppDatabase, now: string): DataQualityIssueRecord[] {
  const activeDerivedIssues = deriveCurrentDataQualityIssues(database, now);
  const activeDerivedIssueIds = new Set(activeDerivedIssues.map((issue) => issue.id));
  const jobRuns = database.jobRuns.list();
  const openIssues = filterInactiveDataQualityIssues(database.dataQualityIssues.listOpen(), activeDerivedIssueIds, jobRuns);
  const suppressedIds = activeOrAcceptedIssueIds(database);
  return [
    ...openIssues,
    ...activeDerivedIssues.filter((issue) => !suppressedIds.has(issue.id))
  ];
}

export function listExportDataQualityIssues(database: AppDatabase, now: string): DataQualityIssueRecord[] {
  const activeDerivedIssues = deriveCurrentDataQualityIssues(database, now);
  const activeDerivedIssueIds = new Set(activeDerivedIssues.map((issue) => issue.id));
  const jobRuns = database.jobRuns.list();
  const carriedIssues = filterInactiveDataQualityIssues(
    database.dataQualityIssues.listAll().filter((issue) => issue.status === 'open' || issue.status === 'accepted'),
    activeDerivedIssueIds,
    jobRuns
  );
  const carriedIds = new Set(carriedIssues.map((issue) => issue.id));
  return [
    ...carriedIssues,
    ...activeDerivedIssues.filter((issue) => !carriedIds.has(issue.id))
  ];
}

function activeOrAcceptedIssueIds(database: AppDatabase): Set<string> {
  return new Set(
    database.dataQualityIssues
      .listAll()
      .filter((issue) => issue.status === 'open' || issue.status === 'accepted')
      .map((issue) => issue.id)
  );
}

function deriveCurrentDataQualityIssues(database: AppDatabase, now: string): DataQualityIssueRecord[] {
  return [
    ...deriveOrphanProductEventIssues(database, now),
    ...deriveOpeningCostIssues(database, now),
    ...deriveEstimatedQuantityIssues(database, now),
    ...deriveStaleManualValuationIssues(database, now),
    ...deriveFxRateIssues(database, now)
  ];
}

function filterInactiveDataQualityIssues(
  issues: DataQualityIssueRecord[],
  activeDerivedIssueIds: Set<string>,
  jobRuns: JobRunRecord[]
): DataQualityIssueRecord[] {
  return issues.filter((issue) => {
    if (isDerivedDataQualityIssue(issue)) {
      return activeDerivedIssueIds.has(issue.id);
    }
    return !isRecoveredProviderTimeoutIssue(issue, jobRuns);
  });
}

function isDerivedDataQualityIssue(issue: DataQualityIssueRecord): boolean {
  return ['orphan_product_event:', 'missing_cost_basis:', 'estimated_quantity:', 'stale_manual_valuation:', 'missing_fx_rate:', 'fallback_fx:'].some((prefix) =>
    issue.id.startsWith(prefix)
  );
}

function isRecoveredProviderTimeoutIssue(issue: DataQualityIssueRecord, jobRuns: JobRunRecord[]): boolean {
  if (issue.type !== 'provider_timeout' || !issue.id.startsWith('provider_timeout:')) {
    return false;
  }
  const jobId = issue.id.slice('provider_timeout:'.length);
  const failedJob = jobRuns.find((job) => job.id === jobId && job.status === 'failed');
  return failedJob !== undefined && providerFailureWasRecovered(jobRuns, failedJob);
}

function providerFailureWasRecovered(jobRuns: JobRunRecord[], failedJob: JobRunRecord): boolean {
  const failedAt = failedJob.finishedAt;
  return jobRuns.some(
    (job) =>
      job.type === failedJob.type &&
      job.status === 'success' &&
      job.finishedAt.localeCompare(failedAt) > 0 &&
      job.generatedRecords > 0
  );
}

function deriveOrphanProductEventIssues(database: AppDatabase, now: string): DataQualityIssueRecord[] {
  const nowDate = now.slice(0, 10);
  const productIds = new Set(database.products.listForRecordDetails().map((product) => product.id));
  const issues = listEffectiveLedgerEvents(database)
    .filter((event) => event.date <= nowDate)
    .filter((event) => event.productId !== undefined && !productIds.has(event.productId))
    .map((event) => ({
      id: `orphan_product_event:${event.productId}`,
      type: 'orphan_product_event' as const,
      severity: 'error' as const,
      status: 'open' as const,
      productId: event.productId,
      message: '缺少产品资料',
      suggestedAction: '补充产品资料或清理孤儿流水',
      createdAt: now
    }));
  return [...new Map(issues.map((issue) => [issue.id, issue])).values()];
}

function deriveOpeningCostIssues(database: AppDatabase, now: string): DataQualityIssueRecord[] {
  const nowDate = now.slice(0, 10);
  const effectiveEvents = listEffectiveLedgerEvents(database);
  const cashProductIds = new Set(database.products.listForRecordDetails().filter((product) => product.kind === 'cash').map((product) => product.id));
  const costAnchoredProductIds = productIdsWithTrustedReconciliationCost(effectiveEvents, nowDate);
  const latestTrustedCostDates = latestTrustedReconciliationCostDatesByProduct(effectiveEvents, nowDate);
  const issues = effectiveEvents
    .filter((event) => event.date <= nowDate)
    .flatMap((event) => {
      if (
        event.type === 'opening_position' &&
        !cashProductIds.has(event.productId as string) &&
        !costAnchoredProductIds.has(event.productId as string) &&
        (event.costBasis === undefined || event.dataQuality === 'market_value_only')
      ) {
        return [{
          event,
          message: '缺失成本',
          suggestedAction: '补充期初成本'
        }];
      }
      if (
        event.type === 'position_reconciliation' &&
        event.productId !== undefined &&
        event.costBasis === undefined &&
        !hasLaterTrustedReconciliationCost(event.productId, event.date, latestTrustedCostDates)
      ) {
        return [{
          event,
          message: '缺失校准成本',
          suggestedAction: '补充校准成本'
        }];
      }
      return [];
    })
    .map(({ event, message, suggestedAction }) => ({
      id: `missing_cost_basis:${event.productId}`,
      type: 'missing_cost_basis' as const,
      severity: 'warning' as const,
      status: 'open' as const,
      productId: event.productId,
      message,
      suggestedAction,
      createdAt: now
    }));
  return [...new Map(issues.map((issue) => [issue.id, issue])).values()];
}

function productIdsWithTrustedReconciliationCost(events: LedgerEvent[], asOfDate: string): Set<string> {
  return new Set(
    events
      .filter((event) => event.type === 'position_reconciliation' && event.costBasis !== undefined && event.date <= asOfDate)
      .map((event) => event.productId)
      .filter((productId): productId is string => Boolean(productId))
  );
}

function latestTrustedReconciliationCostDatesByProduct(events: LedgerEvent[], asOfDate: string): Map<string, string> {
  const dates = new Map<string, string>();
  for (const event of events.filter((candidate) => candidate.type === 'position_reconciliation' && candidate.costBasis !== undefined && candidate.date <= asOfDate)) {
    const productId = event.productId;
    if (productId === undefined) {
      continue;
    }
    const currentDate = dates.get(productId);
    if (currentDate === undefined || event.date > currentDate) {
      dates.set(productId, event.date);
    }
  }
  return dates;
}

function hasLaterTrustedReconciliationCost(productId: string, eventDate: string, trustedCostDates: Map<string, string>): boolean {
  return (trustedCostDates.get(productId) ?? '') > eventDate;
}

function deriveEstimatedQuantityIssues(database: AppDatabase, now: string): DataQualityIssueRecord[] {
  const nowDate = now.slice(0, 10);
  const quantityFreeProductIds = new Set(database.products.listForRecordDetails().filter((product) => product.kind === 'bank_wealth').map((product) => product.id));
  return listEffectiveLedgerEvents(database)
    .filter((event) => event.date <= nowDate)
    .filter((event) => event.type === 'buy' && event.dataQuality === 'manual_estimate')
    .filter((event) => !quantityFreeProductIds.has(event.productId as string))
    .map((event) => estimatedQuantityIssue(event, now));
}

function estimatedQuantityIssue(event: LedgerEvent, now: string): DataQualityIssueRecord {
  return {
    id: `estimated_quantity:${event.id}`,
    type: 'estimated_quantity' as const,
    severity: 'info' as const,
    status: 'open' as const,
    productId: event.productId,
    message: event.quantity === undefined ? '缺少成交份额' : '估算数量',
    suggestedAction: event.quantity === undefined ? '在记录明细中修订这笔买入，补充真实成交份额' : '补充真实成交份额',
    createdAt: now
  };
}

function deriveStaleManualValuationIssues(database: AppDatabase, now: string): DataQualityIssueRecord[] {
  const nowDate = now.slice(0, 10);
  const events = listEffectiveLedgerEvents(database);
  const productsById = new Map(database.products.listForRecordDetails().map((product) => [product.id, product]));
  const cashProductIds = new Set([...productsById.values()].filter((product) => product.kind === 'cash').map((product) => product.id));
  const productsWithMissingCost = new Set(deriveOpeningCostIssues(database, now).map((issue) => issue.productId).filter(Boolean));
  const latestValuationAnchorByProduct = new Map<string, LedgerEvent>();
  for (const event of events) {
    if (!isValuationFreshnessAnchor(event) || !event.productId || event.date > nowDate) {
      continue;
    }
    const current = latestValuationAnchorByProduct.get(event.productId);
    if (event.type === 'buy' && current !== undefined) {
      continue;
    }
    if (!current || event.type !== 'buy' && current.type === 'buy' || current.date < event.date) {
      latestValuationAnchorByProduct.set(event.productId, event);
    }
  }
  return [...latestValuationAnchorByProduct.values()]
    .filter((event) => productsById.has(event.productId as string))
    .filter((event) => event.date < daysBefore(nowDate, valuationFreshnessDays(productsById.get(event.productId as string)?.kind)))
    .filter((event) => !cashProductIds.has(event.productId as string))
    .filter((event) => productsById.get(event.productId as string)?.status !== 'closed')
    .filter((event) => !productsWithMissingCost.has(event.productId))
    .filter((event) => calculateProductState(event.productId as string, events.filter((candidate) => candidate.date <= nowDate), []).status === 'open')
    .map((event) => ({
      id: `stale_manual_valuation:${event.productId}`,
      type: 'stale_manual_valuation' as const,
      severity: 'info' as const,
      status: 'open' as const,
      productId: event.productId,
      message: '手动估值过期',
      suggestedAction: '刷新行情或手动登记当前市值',
      createdAt: now
    }));
}

function valuationFreshnessDays(kind: string | undefined): number {
  return kind === 'bank_wealth' ? 90 : 30;
}

function isValuationFreshnessAnchor(event: LedgerEvent): boolean {
  return event.type === 'opening_position' || event.type === 'buy' || event.type === 'valuation' || event.type === 'position_reconciliation';
}

function deriveFxRateIssues(database: AppDatabase, now: string): DataQualityIssueRecord[] {
  const nowDate = now.slice(0, 10);
  const usdRates = database.baselineDataPoints.list('USD_CNY');
  const usdRateDates = usdRates.map((point) => point.date);
  const issuesById = new Map<string, DataQualityIssueRecord>();
  const events = listEffectiveLedgerEvents(database).filter((event) => event.date <= nowDate);
  const cashProductIds = new Set(database.products.listForRecordDetails().filter((product) => product.kind === 'cash').map((product) => product.id));
  const currentUsdExposure = findCurrentUsdExposure(events, cashProductIds);
  const requiredDates = new Set([
    ...events.filter(eventRequiresUsdFx).map((event) => event.date),
    ...(currentUsdExposure.hasExposure ? [nowDate] : [])
  ]);

  for (const date of [...requiredDates].sort()) {
    if (!usdRateDates.some((rateDate) => rateDate <= date)) {
      const id = `missing_fx_rate:USD_CNY:${date}`;
      issuesById.set(id, {
        id,
        type: 'missing_fx_rate',
        severity: 'error',
        status: 'open',
        productId: fxIssueProductId(events, date, currentUsdExposure.productId),
        message: '缺少 USD/CNY 汇率',
        suggestedAction: '刷新 USD/CNY 汇率',
        createdAt: now
      });
      continue;
    }

    const exactRate = usdRates.find((rate) => rate.date === date);
    if (exactRate?.fallback === true || exactRate === undefined) {
      const id = `fallback_fx:USD_CNY:${date}`;
      issuesById.set(id, {
        id,
        type: 'fallback_fx',
        severity: 'warning',
        status: 'open',
        productId: fxIssueProductId(events, date, currentUsdExposure.productId),
        message: 'fallback 汇率',
        suggestedAction: '刷新 USD/CNY 汇率',
        createdAt: now
      });
    }
  }

  return [...issuesById.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

function eventRequiresUsdFx(event: LedgerEvent): boolean {
  return event.currency === 'USD' && [event.amount, event.marketValue, event.costBasis].some((value) => value !== undefined && value > 0);
}

function fxIssueProductId(events: LedgerEvent[], date: string, currentExposureProductId?: string): string | undefined {
  return events.find((event) => event.currency === 'USD' && event.date === date && eventRequiresUsdFx(event))?.productId ?? currentExposureProductId;
}

function findCurrentUsdExposure(events: LedgerEvent[], cashProductIds: Set<string>): { hasExposure: boolean; productId?: string } {
  const productIds = [
    ...new Set(events.map((event) => event.productId).filter((productId): productId is string => productId !== undefined && !cashProductIds.has(productId)))
  ];
  for (const productId of productIds) {
    const state = calculateProductState(productId, events, []);
    if (state.currency === 'USD' && state.marketValue > 0) {
      return { hasExposure: true, productId };
    }
  }
  return { hasExposure: hasCurrentUsdAccountCash(events, cashProductIds) };
}

function hasCurrentUsdAccountCash(events: LedgerEvent[], cashProductIds: Set<string>): boolean {
  const balances = new Map<string, number>();
  const setCash = (accountId: string, amount: number) => {
    balances.set(accountId, roundJobMoney(amount));
  };
  const addCash = (accountId: string, amount: number) => {
    balances.set(accountId, roundJobMoney((balances.get(accountId) ?? 0) + amount));
  };
  const spendCash = (accountId: string, amount: number) => {
    balances.set(accountId, roundJobMoney(Math.max(0, (balances.get(accountId) ?? 0) - amount)));
  };

  for (const event of [...events]
    .filter((candidate) => candidate.currency === 'USD')
    .sort((a, b) => a.date.localeCompare(b.date) || fxCashEventOrder(a, cashProductIds) - fxCashEventOrder(b, cashProductIds) || a.id.localeCompare(b.id))) {
    if (event.productId !== undefined && cashProductIds.has(event.productId)) {
      if (event.type === 'opening_position' || event.type === 'position_reconciliation') {
        setCash(event.accountId, event.marketValue ?? 0);
      }
      continue;
    }
    if (event.type === 'deposit' || event.type === 'sell' || event.type === 'redeem') {
      addCash(event.accountId, event.amount ?? 0);
    }
    if (event.type === 'withdrawal' || event.type === 'buy') {
      spendCash(event.accountId, event.amount ?? 0);
    }
  }
  return [...balances.values()].some((balance) => balance > 0);
}

function fxCashEventOrder(event: LedgerEvent, cashProductIds: Set<string>): number {
  if (event.productId !== undefined && cashProductIds.has(event.productId) && event.type === 'opening_position') {
    return 0;
  }
  if (event.productId !== undefined && cashProductIds.has(event.productId) && event.type === 'position_reconciliation') {
    return 4;
  }
  const type = event.type;
  if (type === 'deposit') {
    return 1;
  }
  if (type === 'sell' || type === 'redeem') {
    return 1;
  }
  if (type === 'withdrawal') {
    return 2;
  }
  if (type === 'buy') {
    return 3;
  }
  return 4;
}

function roundJobMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function roundJobQuantity(value: number): number {
  return Math.round((value + Number.EPSILON) * 1_000_000) / 1_000_000;
}

function daysBefore(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() - days);
  return value.toISOString().slice(0, 10);
}

export function generateDueRecurringInvestments(
  database: AppDatabase,
  options: { date: string; now: string; tradingCalendar?: TradingCalendar }
): RecurringGenerationResult {
  let generated = 0;
  let skipped = 0;
  const skipReasonCounts = new Map<RecurringSkipReason, number>();
  const skip = (reason: RecurringSkipReason) => {
    skipped += 1;
    skipReasonCounts.set(reason, (skipReasonCounts.get(reason) ?? 0) + 1);
  };

  for (const plan of database.recurringPlans.list().filter((candidate) => candidate.status === 'active' && candidate.nextRunDate <= options.date)) {
    let currentPlan = plan;

    while (currentPlan.nextRunDate <= options.date) {
      const scheduledDate = currentPlan.nextRunDate;
      const executionDate = recurringExecutionDate(scheduledDate, currentPlan.frequency, options.date, options.tradingCalendar);
      let shouldAdvancePlan = true;
      if (executionDate === undefined) {
        skip('non_trading_day');
        if (currentPlan.frequency !== 'daily') {
          break;
        }
      } else {
        const planSkipReason = recurringPlanSkipReason(database, currentPlan);
        if (planSkipReason) {
          skip(planSkipReason);
        } else if (isRecurringProductClosed(database, currentPlan.productId, executionDate)) {
          skip('product_closed');
          shouldAdvancePlan = executionDate === scheduledDate || currentPlan.frequency === 'daily';
        } else {
          const product = database.products.listForRecordDetails().find((candidate) => candidate.id === currentPlan.productId);
          const requiresTradeQuantity = product?.kind !== 'bank_wealth';
          const pendingId = `recurring:${currentPlan.id}:${executionDate}`;
          if (database.pendingEntries.exists(pendingId)) {
            skip('duplicate_pending');
          } else {
            database.pendingEntries.save({
              id: pendingId,
              planId: currentPlan.id,
              status: 'pending',
              generatedAt: options.now,
              event: {
                id: `recurring-buy:${currentPlan.id}:${executionDate}`,
                date: executionDate,
                type: 'buy',
                accountId: currentPlan.accountId,
                productId: currentPlan.productId,
                currency: currentPlan.currency,
                amount: currentPlan.amount,
                ...(requiresTradeQuantity
                  ? {
                      dataQuality: 'manual_estimate' as const,
                      reason: '定投自动生成，确认后请补充真实成交份额'
                    }
                  : {
                      reason: '定投自动生成，确认后入账'
                    })
              }
            });
            generated += 1;
          }
        }
      }

      if (!shouldAdvancePlan) {
        break;
      }

      currentPlan = {
        ...currentPlan,
        nextRunDate: nextRunDate(scheduledDate, currentPlan.frequency)
      };
      database.recurringPlans.save(currentPlan);
    }
  }

  database.jobRuns.save({
    id: `recurring_investment_generation:${options.now}`,
    type: 'recurring_investment_generation',
    status: 'success',
    startedAt: options.now,
    finishedAt: options.now,
    generatedRecords: generated,
    skippedRecords: skipped
  });

  const skipReasons = (['non_trading_day', 'product_closed', 'duplicate_pending', 'missing_reference', 'invalid_plan'] as const)
    .map((reason) => ({ reason, count: skipReasonCounts.get(reason) ?? 0 }))
    .filter((reason) => reason.count > 0);
  return skipReasons.length > 0 ? { generated, skipped, skipReasons } : { generated, skipped };
}

function isRecurringProductClosed(database: AppDatabase, productId: string, date: string): boolean {
  const product = database.products.listForRecordDetails().find((candidate) => candidate.id === productId);
  if (product?.status === 'closed' || product?.archived === true) {
    return true;
  }
  const eventsToDate = listEffectiveLedgerEvents(database).filter((event) => event.date <= date);
  return eventsToDate.some((event) => event.productId === productId) && calculateProductState(productId, eventsToDate, []).status === 'closed';
}

function recurringPlanSkipReason(database: AppDatabase, plan: RecurringPlanRecord): RecurringSkipReason | undefined {
  const account = database.accounts.list().find((candidate) => candidate.id === plan.accountId);
  const product = database.products.listForRecordDetails().find((candidate) => candidate.id === plan.productId);
  if (account === undefined || product === undefined || product.accountId !== account.id) {
    return 'missing_reference';
  }
  if (product.kind === 'cash' || product.currency !== account.baseCurrency || product.currency !== plan.currency || plan.amount <= 0) {
    return 'invalid_plan';
  }
  return undefined;
}

export interface TradingCalendar {
  nonTradingDates?: string[];
  tradingDates?: string[];
}

export type RecurringSkipReason = 'non_trading_day' | 'product_closed' | 'duplicate_pending' | 'missing_reference' | 'invalid_plan';

export interface RecurringGenerationResult {
  generated: number;
  skipped: number;
  skipReasons?: Array<{ reason: RecurringSkipReason; count: number }>;
}

function isTradingDay(date: string, calendar: TradingCalendar = {}): boolean {
  if (calendar.tradingDates?.includes(date)) {
    return true;
  }
  if (calendar.nonTradingDates?.includes(date)) {
    return false;
  }
  const day = new Date(`${date}T00:00:00.000Z`).getUTCDay();
  return day !== 0 && day !== 6;
}

function recurringExecutionDate(
  scheduledDate: string,
  frequency: 'daily' | 'weekly' | 'monthly',
  upToDate: string,
  calendar: TradingCalendar | undefined
): string | undefined {
  if (isTradingDay(scheduledDate, calendar)) {
    return scheduledDate;
  }
  if (frequency === 'daily') {
    return undefined;
  }
  let candidate = addDays(scheduledDate, 1);
  while (candidate <= upToDate) {
    if (isTradingDay(candidate, calendar)) {
      return candidate;
    }
    candidate = addDays(candidate, 1);
  }
  return undefined;
}

function addDays(date: string, days: number): string {
  const next = new Date(`${date}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

function nextRunDate(date: string, frequency: 'daily' | 'weekly' | 'monthly'): string {
  const next = new Date(`${date}T00:00:00.000Z`);
  if (frequency === 'daily') {
    next.setUTCDate(next.getUTCDate() + 1);
  } else if (frequency === 'weekly') {
    next.setUTCDate(next.getUTCDate() + 7);
  } else {
    const dayOfMonth = next.getUTCDate();
    const wasMonthEnd = dayOfMonth === lastDayOfMonth(next.getUTCFullYear(), next.getUTCMonth());
    next.setUTCDate(1);
    next.setUTCMonth(next.getUTCMonth() + 1);
    next.setUTCDate(wasMonthEnd ? lastDayOfMonth(next.getUTCFullYear(), next.getUTCMonth()) : Math.min(dayOfMonth, lastDayOfMonth(next.getUTCFullYear(), next.getUTCMonth())));
  }
  return next.toISOString().slice(0, 10);
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}
