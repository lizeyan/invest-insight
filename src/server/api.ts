import { applyRevisions, calculatePortfolioSummary, calculateProductState } from '../shared/ledger';
import type { DataQuality, FeeRule, LedgerEvent, Revision } from '../shared/ledger';
import { createAnalyticsSnapshot, normalizeOpeningCostsForReturnScope, type AnalyticsPeriod, type RankingSortBy, type ReturnScope, type SortDirection } from './analytics';
import type { AccountRecord, AccountType, AppDatabase, BaselineDataPointRecord, ProductKind, ProductMarket, ProductRecord, ProductStatus, ValuationSource } from './database';
import { createBackupSnapshot, restoreBackupSnapshot } from './backups';
import { createAnalysisSnapshot, createPdfReport } from './export';
import { backfillProductValuations, generateDueRecurringInvestments, listCurrentDataQualityIssues, listExportDataQualityIssues, refreshDataPoints, RefreshDataPointJobError, type BaselineProvider, type ProductValuationProvider, type TradingCalendar } from './jobs';
import { createRealBaselineProvider, createRealProductValuationProvider } from './providers';
import type { RecurringPlanRecord } from './database';
import { fxRatesFromBaselineDataPoints } from './fx';
import { listEffectiveLedgerEvents, listEffectiveLedgerEventsByProduct } from './effective-ledger';
import { calculatePortfolioFallbackReturn, calculatePortfolioTwr, calculatePortfolioXirr } from './portfolio-metrics';
import { lookupProductMetadataByCode, normalizeProductMetadataCode } from './product-metadata';
import { localTimestampString } from './time';

export type ApiHandler = (request: Request) => Promise<Response>;

export interface ApiOptions {
  databasePath?: string;
  backupDirectory?: string;
  now?: () => string;
  baselineProvider?: BaselineProvider;
  productValuationProvider?: ProductValuationProvider;
}

export function createApiHandler(database: AppDatabase, options: ApiOptions = {}): ApiHandler {
  const now = options.now ?? localTimestampString;
  const databasePath = options.databasePath ?? '.data/investment-ledger.sqlite';
  const backupDirectory = options.backupDirectory ?? 'backups';

  return async (request) => {
    const url = new URL(request.url);
    const defaultDate = now().slice(0, 10);

    if (request.method === 'GET' && url.pathname === '/api/health') {
      return json({ ok: true });
    }

    if (request.method === 'GET' && url.pathname === '/api/portfolio/summary') {
      const asOfDate = getAsOfDate(url, defaultDate);
      if (!asOfDate) {
        return json(invalidDate('asOfDate'), 400);
      }
      const products = database.products.listForRecordDetails();
      const events = listEffectiveLedgerEvents(database);
      const fxRates = fxRatesFromBaselineDataPoints(database.baselineDataPoints.list(), {
        events,
        asOfDate
      });
      const returnEvents = normalizeOpeningCostsForReturnScope(events, 'post_onboarding');
      const summary = calculatePortfolioSummary(returnEvents, fxRates, asOfDate, { cashProductIds: cashProductIdsFromProducts(products) });
      const fallbackReturn = calculatePortfolioFallbackReturn(returnEvents, summary, asOfDate, fxRates);
      const cashProductIds = cashProductIdsFromProducts(products);
      const currentMonth = createAnalyticsSnapshot(database, {
        period: 'month',
        asOfDate,
        returnScope: 'post_onboarding'
      }).timeSeries.at(-1)!;
      const visibleProductIds = new Set(products.map((product) => product.id));
      const confirmedProducts = new Set(
        events
          .filter((event) => event.date <= asOfDate)
          .map((event) => event.productId)
          .filter((productId): productId is string => productId !== undefined && visibleProductIds.has(productId))
      ).size;
      const totalProducts = products.length;
      const pendingEntryCount = database.pendingEntries.listByStatus('pending').length;

      return json({
        baseCurrency: 'CNY',
        totalMarketValue: summary.marketValue,
        totalCashBalance: summary.cashBalance,
        totalProfit: summary.totalProfit,
        currentMonthProfit: currentMonth.profit,
        currentMonthReturnRate: currentMonth.returnRate,
        realizedProfit: summary.realizedProfit,
        unrealizedProfit: summary.unrealizedProfit,
        usedFallbackFx: summary.usedFallbackFx,
        xirr: calculatePortfolioXirr(returnEvents, summary.marketValue, asOfDate, fallbackReturn, fxRates, { cashProductIds }),
        twr: calculatePortfolioTwr(returnEvents, asOfDate, fallbackReturn, fxRates, { cashProductIds }),
        onboardingProgress: {
          confirmedProducts,
          totalProducts,
          percent: totalProducts === 0 ? 0 : Math.round((confirmedProducts / totalProducts) * 100)
        },
        nextActions: pendingEntryCount > 0 ? [{ id: 'confirm-sip', label: `确认 ${pendingEntryCount} 笔定投` }] : [],
        dataQualityIssues: listCurrentDataQualityIssues(database, `${asOfDate}T00:00:00.000Z`)
      });
    }

    if (request.method === 'GET' && url.pathname === '/api/products') {
      return json({ products: listPublicProducts(database, defaultDate) });
    }

    if (request.method === 'GET' && url.pathname === '/api/product-metadata') {
      const code = url.searchParams.get('code') ?? '';
      const normalizedCode = normalizeProductMetadataCode(code);
      if (normalizedCode === undefined) {
        return json({ error: 'invalid_product_metadata', field: 'code' }, 400);
      }
      const metadata = lookupProductMetadataByCode(normalizedCode);
      if (metadata === undefined) {
        return json({ error: 'product_metadata_not_found', code: normalizedCode }, 404);
      }
      return json({ metadata });
    }

    if (request.method === 'GET' && url.pathname === '/api/accounts') {
      return json({ accounts: database.accounts.list() });
    }

    if (request.method === 'GET' && url.pathname === '/api/data-sources/product-valuations') {
      return json({ productValuationPoints: database.productValuationPoints.list() });
    }

    if (request.method === 'POST' && url.pathname === '/api/accounts') {
      const account = (await request.json()) as AccountRecord;
      const invalidAccountUpdate = validateAccount(account);
      if (invalidAccountUpdate) {
        return json(invalidAccountUpdate, 400);
      }
      if (accountIdExists(database, account.id)) {
        return json(invalidAccountId(), 400);
      }
      database.accounts.save(account);
      return json({ ok: true, account }, 201);
    }

    const accountMatch = url.pathname.match(/^\/api\/accounts\/([^/]+)$/);
    if (request.method === 'PATCH' && accountMatch) {
      const accountId = pathParam(accountMatch[1]!);
      const account = (await request.json()) as AccountRecord;
      if (account.id !== accountId) {
        return json(invalidAccount('id'), 400);
      }
      if (!accountIdExists(database, accountId)) {
        return json(invalidAccount('id'), 400);
      }
      const invalidAccountUpdate = validateAccount(account);
      if (invalidAccountUpdate) {
        return json(invalidAccountUpdate, 400);
      }
      database.accounts.save(account);
      return json({ ok: true, account });
    }

    if (request.method === 'POST' && url.pathname === '/api/products') {
      const product = (await request.json()) as ProductRecord;
      const invalidProduct = validateProduct(product, database);
      if (invalidProduct) {
        return json(invalidProduct, 400);
      }
      if (productIdExists(database, product.id)) {
        return json(invalidProductId(), 400);
      }
      database.products.save(product);
      return json({ ok: true }, 201);
    }

    const productMatch = url.pathname.match(/^\/api\/products\/([^/]+)$/);
    if (request.method === 'DELETE' && productMatch) {
      const productId = pathParam(productMatch[1]!);
      if (!productIdExists(database, productId)) {
        return json({ error: 'not_found' }, 404);
      }
      if (database.ledgerEvents.listByProduct(productId).length > 0) {
        return json({ error: 'product_has_ledger_records' }, 409);
      }
      database.products.delete(productId);
      return json({ ok: true, productId });
    }

    const productArchiveMatch = url.pathname.match(/^\/api\/products\/([^/]+)\/archive$/);
    if (request.method === 'PATCH' && productArchiveMatch) {
      const productId = pathParam(productArchiveMatch[1]!);
      const body = (await request.json()) as { archived?: boolean };
      if (typeof body.archived !== 'boolean') {
        return json(invalidProduct('archived'), 400);
      }
      if (!productIdExists(database, productId)) {
        return json({ error: 'not_found' }, 404);
      }
      const product = database.products.setArchived(productId, body.archived);
      return json({ ok: true, product });
    }

    const valuationReadinessMatch = url.pathname.match(/^\/api\/products\/([^/]+)\/valuation-readiness$/);
    if (request.method === 'GET' && valuationReadinessMatch) {
      const date = url.searchParams.get('date') ?? defaultDate;
      if (!isValidIsoDate(date)) {
        return json(invalidDate('date'), 400);
      }
      return json(createValuationReadiness(database, pathParam(valuationReadinessMatch[1]!), date));
    }

    if (request.method === 'POST' && url.pathname === '/api/ledger-events') {
      const event = (await request.json()) as LedgerEvent;
      const invalidEvent = validateLedgerEvent(event);
      if (invalidEvent) {
        return json(invalidEvent, 400);
      }
      const invalidReferences = validateLedgerEventReferences(event, database);
      if (invalidReferences) {
        return json(invalidReferences, 400);
      }
      if (ledgerEventUsesArchivedProduct(event, database)) {
        return json(invalidLedgerEvent('productId'), 400);
      }
      if (reconciliationRequiresQuantity(event, database)) {
        return json(invalidLedgerEvent('quantity'), 400);
      }
      if (exitRequiresQuantity(event, database)) {
        return json(invalidLedgerEvent('quantity'), 400);
      }
      if (ledgerEventIdExists(database, event.id)) {
        return json(invalidLedgerEvent('id'), 400);
      }
      if (isStartingAnchorEvent(event) && productStartingAnchorExists(database, event.productId as string)) {
        return json(invalidLedgerEvent('productId'), 400);
      }
      if ((event.type === 'buy' || event.type === 'sell' || event.type === 'redeem') && isProductClosedAt(database, event.productId as string, event.date)) {
        return json(invalidLedgerEvent('productId'), 400);
      }
      if ((event.type === 'sell' || event.type === 'redeem') && event.quantity !== undefined && exitsMoreThanCurrentHoldings(database, event)) {
        return json(invalidLedgerEvent('quantity'), 400);
      }
      if (event.type === 'position_reconciliation' && ledgerEventWouldBreakExitReplay(database, event)) {
        return json(invalidLedgerEvent('quantity'), 400);
      }
      if (eventConflictsWithSameDayValuation(database, event)) {
        return json(invalidLedgerEvent('date'), 400);
      }
      if (event.type === 'valuation' && !createValuationReadiness(database, event.productId as string, event.date).ready) {
        return json(invalidLedgerEvent('productId'), 400);
      }
      database.ledgerEvents.save(normalizeLedgerEventForProduct(event, database));
      return json({ ok: true }, 201);
    }

    if (request.method === 'GET' && url.pathname === '/api/ledger-events' && url.searchParams.get('scope') === 'account-cash-flows') {
      return json({
        events: listEffectiveLedgerEvents(database).filter((event) => event.productId === undefined && (event.type === 'deposit' || event.type === 'withdrawal'))
      });
    }

    if (request.method === 'POST' && url.pathname === '/api/onboarding/opening-positions') {
      const body = (await request.json()) as { events: LedgerEvent[]; products?: ProductRecord[] };
      const invalidEvent = body.events.map(validateLedgerEvent).find((issue) => issue !== undefined);
      if (invalidEvent) {
        return json(invalidEvent, 400);
      }
      const invalidOpeningEventType = body.events.find((event) => !openingImportEventTypes.includes(event.type));
      if (invalidOpeningEventType) {
        return json(invalidLedgerEvent('type'), 400);
      }
      const invalidProductIssue = (body.products ?? []).map((product) => validateProduct(product, database)).find((issue) => issue !== undefined);
      if (invalidProductIssue) {
        return json(invalidProductIssue, 400);
      }
      if (hasDuplicateTextValues(body.events.map((event) => event.id))) {
        return json(invalidLedgerEvent('id'), 400);
      }
      if (hasDuplicateTextValues((body.products ?? []).map((product) => product.id))) {
        return json(invalidProductId(), 400);
      }
      if (hasDuplicateTextValues(body.events.map((event) => event.productId).filter((productId): productId is string => productId !== undefined))) {
        return json(invalidLedgerEvent('productId'), 400);
      }
      const duplicateEventId = body.events.find((event) => ledgerEventIdExists(database, event.id));
      if (duplicateEventId) {
        return json(invalidLedgerEvent('id'), 400);
      }
      const importedProductIds = new Set(body.events.map((event) => event.productId).filter((productId): productId is string => productId !== undefined));
      const unreferencedProduct = (body.products ?? []).find((product) => !importedProductIds.has(product.id));
      if (unreferencedProduct) {
        return json(invalidProductId(), 400);
      }
      const duplicateProductId = (body.products ?? []).find((product) =>
        database.products.listForRecordDetails().some((existingProduct) => existingProduct.id === product.id)
      );
      if (duplicateProductId) {
        return json(invalidProductId(), 400);
      }
      const invalidProductStatus = (body.products ?? []).find((product) =>
        body.events.some((event) => event.productId === product.id && !isOpeningImportStatusCompatible(product.status, event.type))
      );
      if (invalidProductStatus) {
        return json(invalidProduct('status'), 400);
      }
      const invalidReferences = body.events
        .map((event) =>
          validateLedgerEventReferences(event, database, {
            stagedProducts: body.products ?? []
          })
        )
        .find((issue) => issue !== undefined);
      if (invalidReferences) {
        return json(invalidReferences, 400);
      }
      const archivedProductEvent = body.events.find((event) => ledgerEventUsesArchivedProduct(event, database));
      if (archivedProductEvent) {
        return json(invalidLedgerEvent('productId'), 400);
      }
      const duplicateStartingAnchor = body.events.find(
        (event) => isStartingAnchorEvent(event) && productStartingAnchorExists(database, event.productId as string)
      );
      if (duplicateStartingAnchor) {
        return json(invalidLedgerEvent('productId'), 400);
      }
      let valuationBackfill: { inserted: number; skipped: number; error?: string } = { inserted: 0, skipped: 0 };
      try {
        database.transaction(() => {
          for (const product of body.products ?? []) {
            database.products.save(product);
          }
          for (const event of body.events) {
            database.ledgerEvents.save(normalizeLedgerEventForProduct(event, database, body.products));
          }
        });
      } catch {
        return json({ error: 'opening_import_failed' }, 500);
      }
      try {
        valuationBackfill = await backfillProductValuations(database, options.productValuationProvider ?? createRealProductValuationProvider(), {
          productIds: body.events.map((event) => event.productId).filter((productId): productId is string => productId !== undefined),
          endDate: body.events.map((event) => event.date).sort().at(-1) ?? defaultDate,
          now: now()
        });
      } catch (error) {
        valuationBackfill = { inserted: 0, skipped: 0, error: error instanceof Error ? error.message : String(error) };
      }
      return json({ ok: true, inserted: body.events.length, valuationBackfill }, 201);
    }

    const productEventsMatch = url.pathname.match(/^\/api\/products\/([^/]+)\/ledger-events$/);
    if (request.method === 'GET' && productEventsMatch) {
      return json({ events: listEffectiveLedgerEventsByProduct(database, pathParam(productEventsMatch[1]!)) });
    }

    const eventRevisionHistoryMatch = url.pathname.match(/^\/api\/ledger-events\/([^/]+)\/revisions$/);
    if (request.method === 'GET' && eventRevisionHistoryMatch) {
      return json({ revisions: database.revisions.listByEvent(pathParam(eventRevisionHistoryMatch[1]!)) });
    }

    const eventRevisionMatch = url.pathname.match(/^\/api\/ledger-events\/([^/]+)$/);
    if (request.method === 'PATCH' && eventRevisionMatch) {
      const targetEventId = pathParam(eventRevisionMatch[1]!);
      const body = (await request.json()) as {
        id: string;
        reason: string;
        revisedAt: string;
        replacement: Partial<LedgerEvent>;
      };
      const targetEvent = database.ledgerEvents.listAll().find((event) => event.id === targetEventId);
      if (!targetEvent) {
        return json({ error: 'not_found' }, 404);
      }
      const invalidRevision = validateRevisionRequest(body, targetEvent, database);
      if (invalidRevision) {
        return json(invalidRevision, 400);
      }
      database.revisions.save({
        ...body,
        targetEventId,
        replacement: normalizeRevisionReplacement(body.replacement, targetEvent, database)
      });
      return json({ ok: true });
    }

    const reconcileMatch = url.pathname.match(/^\/api\/products\/([^/]+)\/reconcile-position$/);
    if (request.method === 'POST' && reconcileMatch) {
      const body = (await request.json()) as Omit<LedgerEvent, 'type' | 'productId' | 'dataQuality'>;
      const event = {
        ...body,
        type: 'position_reconciliation',
        productId: pathParam(reconcileMatch[1]!),
        dataQuality: 'reconciled_snapshot'
      } as LedgerEvent;
      const invalidEvent = validateLedgerEvent(event);
      if (invalidEvent) {
        return json(invalidEvent, 400);
      }
      const invalidReferences = validateLedgerEventReferences(event, database);
      if (invalidReferences) {
        return json(invalidReferences, 400);
      }
      if (ledgerEventUsesArchivedProduct(event, database)) {
        return json(invalidLedgerEvent('productId'), 400);
      }
      if (reconciliationRequiresQuantity(event, database)) {
        return json(invalidLedgerEvent('quantity'), 400);
      }
      if (ledgerEventIdExists(database, event.id)) {
        return json(invalidLedgerEvent('id'), 400);
      }
      if (ledgerEventWouldBreakExitReplay(database, event)) {
        return json(invalidLedgerEvent('quantity'), 400);
      }
      if (eventConflictsWithSameDayValuation(database, event)) {
        return json(invalidLedgerEvent('date'), 400);
      }
      database.ledgerEvents.save(normalizeLedgerEventForProduct(event, database));
      return json({ ok: true }, 201);
    }

    if (request.method === 'GET' && url.pathname === '/api/data-quality/issues') {
      const asOfDate = getAsOfDate(url, defaultDate);
      if (!asOfDate) {
        return json(invalidDate('asOfDate'), 400);
      }
      const nowForAsOfDate = `${asOfDate}T00:00:00.000Z`;
      return json({
        issues: listCurrentDataQualityIssues(database, nowForAsOfDate),
        acceptedRiskCount: listExportDataQualityIssues(database, nowForAsOfDate).filter((issue) => issue.status === 'accepted').length
      });
    }

    const resolveIssueMatch = url.pathname.match(/^\/api\/data-quality\/issues\/([^/]+)\/resolve$/);
    if (request.method === 'POST' && resolveIssueMatch) {
      const body = (await request.json()) as { status: 'resolved' | 'accepted' };
      if (body.status !== 'resolved' && body.status !== 'accepted') {
        return json({ error: 'invalid_data_quality_status' }, 400);
      }
      const issueId = pathParam(resolveIssueMatch[1]!);
      const existingIssue = database.dataQualityIssues.listAll().find((issue) => issue.id === issueId);
      const asOfDate = getAsOfDate(url, defaultDate);
      if (!asOfDate) {
        return json(invalidDate('asOfDate'), 400);
      }
      const currentIssue = existingIssue ?? listCurrentDataQualityIssues(database, `${asOfDate}T00:00:00.000Z`).find((issue) => issue.id === issueId);
      if (!currentIssue) {
        return json({ error: 'not_found' }, 404);
      }
      if (currentIssue && !existingIssue) {
        database.dataQualityIssues.save({ ...currentIssue, status: body.status });
      } else {
        database.dataQualityIssues.resolve(issueId, body.status);
      }
      return json({ ok: true });
    }

    if (request.method === 'GET' && url.pathname === '/api/data-sources/baseline-points') {
      return json({ baselineDataPoints: database.baselineDataPoints.list() });
    }

    if (request.method === 'GET' && url.pathname === '/api/providers') {
      return json({ providers: database.providerConfigs.list() });
    }

    if (request.method === 'POST' && url.pathname === '/api/providers/refresh') {
      const body = (await request.json()) as {
        kinds?: BaselineDataPointRecord['kind'][];
        dates?: string[];
      };
      const invalidRefresh = validateProviderRefreshRequest(body);
      if (invalidRefresh) {
        return json(invalidRefresh, 400);
      }
      const refreshStartedAt = now();
      return refreshProviderData(database, options.baselineProvider ?? createRealBaselineProvider(), {
        kinds: body.kinds ?? ['USD_CNY', 'SSE50_CLOSE', 'CSI300_CLOSE', 'SP500_CLOSE', 'NASDAQ100_CLOSE', 'CN_SAVINGS_BOND_5Y'],
        dates: body.dates ?? [defaultDate],
        now: refreshStartedAt,
        finishedAt: now
      });
    }

    const providerConfigMatch = url.pathname.match(/^\/api\/providers\/([^/]+)$/);
    if (request.method === 'POST' && providerConfigMatch) {
      const body = (await request.json()) as {
        kind: 'fx' | 'market' | 'baseline';
        name: string;
        enabled: boolean;
        envKeyName: string;
        notes: string;
      };
      database.providerConfigs.save({ id: pathParam(providerConfigMatch[1]!), ...body });
      return json({ ok: true });
    }

    if (request.method === 'GET' && url.pathname === '/api/jobs') {
      return json({ jobs: database.jobRuns.list() });
    }

    if (
      request.method === 'GET' &&
      (url.pathname === '/api/analytics/ranking' || url.pathname === '/api/analytics/baselines')
    ) {
      const asOfDate = getAsOfDate(url, defaultDate);
      if (!asOfDate) {
        return json(invalidDate('asOfDate'), 400);
      }
      const year = parseYearParameter(url, asOfDate);
      if (year === null) {
        return json({ error: 'invalid_year' }, 400);
      }
      const returnScope = parseReturnScopeParameter(url);
      if (returnScope === null) {
        return json({ error: 'invalid_return_scope' }, 400);
      }
      const analyticsQuery = parseAnalyticsQueryParameters(url);
      if ('error' in analyticsQuery) {
        return json({ error: analyticsQuery.error }, 400);
      }
      const snapshot = createAnalyticsSnapshot(database, {
        period: analyticsQuery.period,
        year,
        asOfDate,
        accountId: url.searchParams.get('accountId') ?? undefined,
        status: analyticsQuery.status,
        currency: analyticsQuery.currency,
        kind: analyticsQuery.kind,
        sortBy: analyticsQuery.sortBy,
        sortDirection: analyticsQuery.sortDirection,
        returnScope
      });
      return url.pathname.endsWith('/ranking')
        ? json({ returnScope: snapshot.returnScope, period: snapshot.period, ranking: snapshot.ranking, timeSeries: snapshot.timeSeries, chartSeries: snapshot.chartSeries })
        : json({ returnScope: snapshot.returnScope, period: snapshot.period, baselines: snapshot.baselines });
    }

    if (request.method === 'GET' && (url.pathname === '/api/analytics/monthly' || url.pathname === '/api/analytics/yearly')) {
      const asOfDate = getAsOfDate(url, defaultDate);
      if (!asOfDate) {
        return json(invalidDate('asOfDate'), 400);
      }
      const year = parseYearParameter(url, asOfDate);
      if (year === null) {
        return json({ error: 'invalid_year' }, 400);
      }
      const snapshot = createAnalyticsSnapshot(database, {
        period: url.pathname.endsWith('/monthly') ? 'month' : 'year',
        year,
        asOfDate
      });
      return json(snapshot);
    }

    if (request.method === 'GET' && url.pathname === '/api/pending-entries') {
      return json({ pendingEntries: database.pendingEntries.listByStatus('pending') });
    }

    if (request.method === 'GET' && url.pathname === '/api/recurring-plans') {
      return json({ recurringPlans: database.recurringPlans.list() });
    }

    if (request.method === 'POST' && url.pathname === '/api/recurring-plans') {
      const plan = (await request.json()) as RecurringPlanRecord;
      const invalidPlan = validateRecurringPlan(plan, database);
      if (invalidPlan) {
        return json(invalidPlan, 400);
      }
      if (recurringPlanIdExists(database, plan.id)) {
        return json(invalidRecurringPlan('id'), 400);
      }
      database.recurringPlans.save(plan);
      return json({ ok: true }, 201);
    }

    const recurringPlanMatch = url.pathname.match(/^\/api\/recurring-plans\/([^/]+)$/);
    if (request.method === 'PATCH' && recurringPlanMatch) {
      const planId = decodeURIComponent(recurringPlanMatch[1]!);
      const body = (await request.json()) as { status?: RecurringPlanRecord['status'] };
      if (body.status !== 'active' && body.status !== 'paused') {
        return json(invalidRecurringPlan('status'), 400);
      }
      const plan = database.recurringPlans.list().find((candidate) => candidate.id === planId);
      if (!plan) {
        return json({ error: 'not_found' }, 404);
      }
      database.recurringPlans.save({ ...plan, status: body.status });
      return json({ ok: true });
    }

    if (request.method === 'POST' && url.pathname === '/api/jobs/recurring-investments/generate') {
      const body = (await request.json()) as { date?: string; tradingCalendar?: TradingCalendar };
      const generationDate = body.date ?? defaultDate;
      const invalidGeneration = validateRecurringGeneration(generationDate, body.tradingCalendar);
      if (invalidGeneration) {
        return json(invalidGeneration, 400);
      }
      return json(generateDueRecurringInvestments(database, { date: generationDate, now: now(), tradingCalendar: body.tradingCalendar }));
    }

    const confirmPendingMatch = url.pathname.match(/^\/api\/pending-entries\/([^/]+)\/confirm$/);
    if (request.method === 'POST' && confirmPendingMatch) {
      const pending = database.pendingEntries
        .listByStatus('pending')
        .find((entry) => entry.id === pathParam(confirmPendingMatch[1]!));
      if (!pending) {
        return json({ error: 'not_found' }, 404);
      }
      const invalidEvent = validateLedgerEvent(pending.event);
      if (invalidEvent) {
        return json(invalidEvent, 400);
      }
      const invalidReferences = validateLedgerEventReferences(pending.event, database);
      if (invalidReferences) {
        return json(invalidReferences, 400);
      }
      if (ledgerEventUsesArchivedProduct(pending.event, database)) {
        return json(invalidLedgerEvent('productId'), 400);
      }
      if (reconciliationRequiresQuantity(pending.event, database)) {
        return json(invalidLedgerEvent('quantity'), 400);
      }
      if (exitRequiresQuantity(pending.event, database)) {
        return json(invalidLedgerEvent('quantity'), 400);
      }
      if ((pending.event.type === 'buy' || pending.event.type === 'sell' || pending.event.type === 'redeem') && isProductClosedAt(database, pending.event.productId as string, pending.event.date)) {
        return json(invalidLedgerEvent('productId'), 400);
      }
      if ((pending.event.type === 'sell' || pending.event.type === 'redeem') && pending.event.quantity !== undefined && exitsMoreThanCurrentHoldings(database, pending.event)) {
        return json(invalidLedgerEvent('quantity'), 400);
      }
      if (pending.event.type === 'position_reconciliation' && ledgerEventWouldBreakExitReplay(database, pending.event)) {
        return json(invalidLedgerEvent('quantity'), 400);
      }
      if (eventConflictsWithSameDayValuation(database, pending.event)) {
        return json(invalidLedgerEvent('date'), 400);
      }
      if (
        pending.event.type === 'valuation' &&
        !createValuationReadiness(database, pending.event.productId as string, pending.event.date, { excludedPendingEntryId: pending.id }).ready
      ) {
        return json(invalidLedgerEvent('productId'), 400);
      }
      if (ledgerEventIdExists(database, pending.event.id)) {
        return json(invalidLedgerEvent('id'), 400);
      }
      if (isStartingAnchorEvent(pending.event) && productStartingAnchorExists(database, pending.event.productId as string)) {
        return json(invalidLedgerEvent('productId'), 400);
      }
      try {
        database.transaction(() => {
          database.ledgerEvents.save(normalizeLedgerEventForProduct(pending.event, database));
          database.pendingEntries.updateStatus(pending.id, 'confirmed');
        });
      } catch {
        return json({ error: 'pending_confirmation_failed' }, 500);
      }
      return json({ ok: true });
    }

    const rejectPendingMatch = url.pathname.match(/^\/api\/pending-entries\/([^/]+)\/reject$/);
    if (request.method === 'POST' && rejectPendingMatch) {
      const pending = database.pendingEntries
        .listByStatus('pending')
        .find((entry) => entry.id === pathParam(rejectPendingMatch[1]!));
      if (!pending) {
        return json({ error: 'not_found' }, 404);
      }
      database.pendingEntries.updateStatus(pending.id, 'rejected');
      return json({ ok: true });
    }

    if (request.method === 'GET' && url.pathname === '/api/backups') {
      return json({ backups: database.backups.list() });
    }

    if (request.method === 'POST' && url.pathname === '/api/backups') {
      try {
        const backup = await createBackupSnapshot(database, {
          databasePath,
          backupDirectory,
          now: now(),
          trigger: 'manual'
        });
        return json({ backup }, 201);
      } catch {
        return json({ error: 'backup_failed' }, 500);
      }
    }

    const restoreBackupMatch = url.pathname.match(/^\/api\/backups\/([^/]+)\/restore$/);
    if (request.method === 'POST' && restoreBackupMatch) {
      try {
        const result = await restoreBackupSnapshot(database, {
          backupId: pathParam(restoreBackupMatch[1]!),
          databasePath,
          backupDirectory,
          now: now()
        });
        return json(result);
      } catch (error) {
        return json({ error: error instanceof Error && error.message.startsWith('Backup not found') ? 'not_found' : 'backup_restore_failed' }, error instanceof Error && error.message.startsWith('Backup not found') ? 404 : 500);
      }
    }

    if (request.method === 'GET' && url.pathname === '/api/export/analysis-snapshot') {
      const asOfDate = getAsOfDate(url, defaultDate);
      if (!asOfDate) {
        return json(invalidDate('asOfDate'), 400);
      }
      return json(createAnalysisSnapshot(database, asOfDate));
    }

    if (request.method === 'POST' && url.pathname === '/api/export/pdf') {
      const asOfDate = getAsOfDate(url, defaultDate);
      if (!asOfDate) {
        return json(invalidDate('asOfDate'), 400);
      }
      const report = await createPdfReport(createAnalysisSnapshot(database, asOfDate));
      return new Response(new Uint8Array(report.bytes), {
        status: 200,
        headers: {
          'content-type': report.contentType,
          'content-disposition': `attachment; filename="${report.filename}"`
        }
      });
    }

    return json({ error: 'not_found' }, 404);
  };
}

function listPublicProducts(database: AppDatabase, asOfDate: string): ProductRecord[] {
  const events = listEffectiveLedgerEvents(database).filter((event) => event.date <= asOfDate);
  return database.products
    .listForRecordDetails()
    .map((product) => {
      const hasEvents = events.some((event) => event.productId === product.id);
      const status = hasEvents ? derivePublicProductStatus(product, events, asOfDate) : product.status;
      return { ...product, status };
    })
    .sort((a, b) =>
      Number(a.archived === true) - Number(b.archived === true) ||
      Number(a.status === 'closed') - Number(b.status === 'closed') ||
      a.name.localeCompare(b.name)
    );
}

function derivePublicProductStatus(product: ProductRecord, events: ReturnType<AppDatabase['ledgerEvents']['listAll']>, asOfDate: string): ProductRecord['status'] {
  if (product.kind === 'cash') {
    return cashProductOriginalBalance(product, events.filter((event) => event.date <= asOfDate)) === 0 ? 'closed' : 'open';
  }
  return calculateProductState(product.id, events, []).status;
}

function cashProductOriginalBalance(product: ProductRecord, events: ReturnType<AppDatabase['ledgerEvents']['listAll']>): number {
  let balance = 0;
  for (const event of [...events].sort((a, b) => a.date.localeCompare(b.date) || cashProductOriginalBalanceOrder(a, product.id) - cashProductOriginalBalanceOrder(b, product.id) || a.id.localeCompare(b.id))) {
    if (event.productId === product.id) {
      if (event.type === 'opening_position' || event.type === 'position_reconciliation') {
        balance = roundApiMoney(event.marketValue ?? 0);
      }
      continue;
    }
    if (event.productId === undefined && event.accountId === product.accountId && event.currency === product.currency) {
      if (event.type === 'deposit') {
        balance = roundApiMoney(balance + (event.amount ?? 0));
      }
      if (event.type === 'withdrawal') {
        balance = roundApiMoney(Math.max(0, balance - (event.amount ?? 0)));
      }
    }
  }
  return balance;
}

function cashProductOriginalBalanceOrder(event: LedgerEvent, productId: string): number {
  if (event.productId === productId && event.type === 'opening_position') {
    return 0;
  }
  if (event.productId === undefined && event.type === 'deposit') {
    return 1;
  }
  if (event.productId === undefined && event.type === 'withdrawal') {
    return 2;
  }
  if (event.productId === productId && event.type === 'position_reconciliation') {
    return 3;
  }
  return 4;
}

function roundApiMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

async function refreshProviderData(
  database: AppDatabase,
  provider: BaselineProvider,
  options: {
    kinds: BaselineDataPointRecord['kind'][];
    dates: string[];
    now: string;
    finishedAt: () => string;
  }
): Promise<Response> {
  let inserted = 0;
  let skipped = 0;
  for (const group of providerRefreshGroups(options.kinds)) {
    try {
      const result = await refreshDataPoints(database, provider, {
        kinds: group.kinds,
        dates: options.dates,
        now: options.now,
        type: group.type
      });
      inserted += result.inserted;
      skipped += result.skipped;
    } catch (error) {
      const refreshError = error as RefreshDataPointJobError;
      inserted += refreshError.inserted;
      skipped += refreshError.skipped;
      database.jobRuns.save({
        id: `${group.type}:${options.now}`,
        type: group.type,
        status: 'failed',
        startedAt: options.now,
        finishedAt: options.finishedAt(),
        generatedRecords: refreshError.inserted,
        skippedRecords: refreshError.skipped,
        error: refreshError.message
      });
      return json({ error: 'provider_refresh_failed', message: refreshError.message, inserted, skipped }, 502);
    }
  }
  return json({ inserted, skipped });
}

function providerRefreshGroups(kinds: BaselineDataPointRecord['kind'][]): Array<{ type: 'fx_refresh' | 'market_refresh' | 'baseline_data_refresh'; kinds: BaselineDataPointRecord['kind'][] }> {
  const groups = [
    { type: 'fx_refresh' as const, kinds: kinds.filter((kind) => kind === 'USD_CNY') },
    { type: 'market_refresh' as const, kinds: kinds.filter((kind) => kind === 'SSE50_CLOSE' || kind === 'CSI300_CLOSE' || kind === 'SP500_CLOSE' || kind === 'NASDAQ100_CLOSE') },
    { type: 'baseline_data_refresh' as const, kinds: kinds.filter((kind) => kind === 'CN_SAVINGS_BOND_5Y') }
  ];
  return groups.filter((group) => group.kinds.length > 0);
}

function getAsOfDate(url: URL, defaultDate: string): string | undefined {
  const value = url.searchParams.get('asOfDate') ?? defaultDate;
  return isValidIsoDate(value) ? value : undefined;
}

function invalidDate(field: string) {
  return { error: 'invalid_date', field };
}

function pathParam(value: string): string {
  return decodeURIComponent(value);
}

function parseYearParameter(url: URL, asOfDate: string): number | undefined | null {
  const value = url.searchParams.get('year');
  if (value === null) {
    return undefined;
  }
  if (!/^(19|[2-9]\d)\d{2}$/.test(value)) {
    return null;
  }
  const year = Number(value);
  return year <= Number(asOfDate.slice(0, 4)) ? year : null;
}

function parseReturnScopeParameter(url: URL): ReturnScope | undefined | null {
  const value = url.searchParams.get('returnScope');
  if (value === null) {
    return undefined;
  }
  return value === 'post_onboarding' || value === 'opening_cost_estimate' ? value : null;
}

type AnalyticsQueryParameters =
  | {
      period: AnalyticsPeriod;
      status?: ProductStatus | 'all';
      currency?: 'CNY' | 'USD' | 'all';
      kind?: ProductKind | 'all';
      sortBy?: RankingSortBy;
      sortDirection?: SortDirection;
    }
  | { error: string };

function parseAnalyticsQueryParameters(url: URL): AnalyticsQueryParameters {
  const period = parseEnumParameter(url, 'period', analyticsPeriods, 'ytd');
  if (period === null) {
    return { error: 'invalid_period' };
  }
  const status = parseEnumParameter(url, 'status', analyticsStatuses);
  if (status === null) {
    return { error: 'invalid_status' };
  }
  const currency = parseEnumParameter(url, 'currency', analyticsCurrencies);
  if (currency === null) {
    return { error: 'invalid_currency' };
  }
  const kind = parseEnumParameter(url, 'kind', analyticsKinds);
  if (kind === null) {
    return { error: 'invalid_kind' };
  }
  const sortBy = parseEnumParameter(url, 'sortBy', analyticsSortByValues);
  if (sortBy === null) {
    return { error: 'invalid_sort_by' };
  }
  const sortDirection = parseEnumParameter(url, 'sortDirection', analyticsSortDirections);
  if (sortDirection === null) {
    return { error: 'invalid_sort_direction' };
  }
  return { period: period as AnalyticsPeriod, status, currency, kind, sortBy, sortDirection };
}

function parseEnumParameter<T extends string>(url: URL, key: string, values: readonly T[], defaultValue?: T): T | undefined | null {
  const value = url.searchParams.get(key);
  if (value === null) {
    return defaultValue;
  }
  return values.includes(value as T) ? value as T : null;
}

type InvalidLedgerEvent = { error: 'invalid_ledger_event'; field: string };
type InvalidRecurringPlan = { error: 'invalid_recurring_plan'; field: string };
type InvalidRecurringGeneration = { error: 'invalid_recurring_generation'; field: string };
type InvalidRevision = { error: 'invalid_revision'; field: string };
type InvalidAccount = { error: 'invalid_account'; field: string };
type InvalidProduct = { error: 'invalid_product'; field: string };
type InvalidProviderRefresh = { error: 'invalid_provider_refresh'; field: string };

const accountTypes: AccountType[] = ['bank_wealth', 'fund_platform', 'brokerage', 'cash'];
const productKinds: ProductKind[] = ['bank_wealth', 'off_exchange_fund', 'exchange_traded_fund', 'stock', 'cash'];
const productStatuses: ProductStatus[] = ['open', 'closed'];
const feeRuleValues: FeeRule[] = ['fund_channel_0.12%', 'brokerage_0.03%', 'manual_net', 'custom_rate'];
const productMarketValues: ProductMarket[] = ['CN_FUND', 'SSE', 'SZSE', 'HKEX', 'NASDAQ', 'NYSE', 'BANK_MANUAL', 'MANUAL'];
const valuationSourceValues: ValuationSource[] = ['auto', 'manual'];
const providerRefreshKinds: BaselineDataPointRecord['kind'][] = ['SSE50_CLOSE', 'CSI300_CLOSE', 'SP500_CLOSE', 'NASDAQ100_CLOSE', 'USD_CNY', 'CN_SAVINGS_BOND_5Y'];
const analyticsPeriods: AnalyticsPeriod[] = ['month', 'year_to_date', 'ytd', 'trailing_year', 'year'];
const analyticsStatuses: Array<ProductStatus | 'all'> = ['open', 'closed', 'all'];
const analyticsCurrencies: Array<'CNY' | 'USD' | 'all'> = ['CNY', 'USD', 'all'];
const analyticsKinds: Array<ProductKind | 'all'> = ['bank_wealth', 'off_exchange_fund', 'exchange_traded_fund', 'stock', 'cash', 'all'];
const analyticsSortByValues: RankingSortBy[] = ['profit', 'returnRate', 'xirr', 'twr', 'annualizedReturn', 'maxDrawdown', 'marketValue', 'productName'];
const analyticsSortDirections: SortDirection[] = ['asc', 'desc'];

const ledgerEventTypes: LedgerEvent['type'][] = [
  'opening_position',
  'deposit',
  'withdrawal',
  'buy',
  'sell',
  'redeem',
  'valuation',
  'position_reconciliation',
  'closed_position_summary'
];
const ledgerProductEventTypes: LedgerEvent['type'][] = [
  'opening_position',
  'buy',
  'sell',
  'redeem',
  'valuation',
  'position_reconciliation',
  'closed_position_summary'
];
const openingImportEventTypes: LedgerEvent['type'][] = ['opening_position', 'closed_position_summary'];
const dataQualityValues: DataQuality[] = ['exact_history', 'opening_cost_known', 'market_value_only', 'manual_estimate', 'provider_imported', 'reconciled_snapshot'];
const positiveAmountEventTypes: LedgerEvent['type'][] = ['deposit', 'withdrawal', 'buy', 'sell', 'redeem'];
const numericLedgerFields: Array<keyof Pick<LedgerEvent, 'amount' | 'quantity' | 'marketValue' | 'costBasis'>> = [
  'amount',
  'quantity',
  'marketValue',
  'costBasis'
];
const numericOptionalLedgerFields: Array<keyof Pick<LedgerEvent, 'feeRate' | 'feeAmount' | 'grossAmount'>> = ['feeRate', 'feeAmount', 'grossAmount'];

function validateAccount(account: AccountRecord): InvalidAccount | undefined {
  if (!hasText(account.id)) {
    return invalidAccount('id');
  }
  if (!hasText(account.name)) {
    return invalidAccount('name');
  }
  if (!accountTypes.includes(account.type)) {
    return invalidAccount('type');
  }
  if (account.baseCurrency !== 'CNY' && account.baseCurrency !== 'USD') {
    return invalidAccount('baseCurrency');
  }
  if (account.defaultFeeRule !== undefined && !feeRuleValues.includes(account.defaultFeeRule)) {
    return invalidAccount('defaultFeeRule');
  }
  if (account.defaultFundFeeRule !== undefined && !feeRuleValues.includes(account.defaultFundFeeRule)) {
    return invalidAccount('defaultFundFeeRule');
  }
  if (account.defaultStockFeeRule !== undefined && !feeRuleValues.includes(account.defaultStockFeeRule)) {
    return invalidAccount('defaultStockFeeRule');
  }
  if (!validFeeRate(account.defaultFundFeeRule, account.defaultFundFeeRate)) {
    return invalidAccount('defaultFundFeeRate');
  }
  if (!validFeeRate(account.defaultStockFeeRule, account.defaultStockFeeRate)) {
    return invalidAccount('defaultStockFeeRate');
  }

  return undefined;
}

function validateProduct(product: ProductRecord, database: AppDatabase): InvalidProduct | undefined {
  if (!hasText(product.id)) {
    return invalidProduct('id');
  }
  if (!hasText(product.name)) {
    return invalidProduct('name');
  }
  const account = database.accounts.list().find((candidate) => candidate.id === product.accountId);
  if (!account) {
    return invalidProduct('accountId');
  }
  if (!productKinds.includes(product.kind)) {
    return invalidProduct('kind');
  }
  if (product.currency !== 'CNY' && product.currency !== 'USD') {
    return invalidProduct('currency');
  }
  if (product.currency !== account.baseCurrency) {
    return invalidProduct('currency');
  }
  if (!productStatuses.includes(product.status)) {
    return invalidProduct('status');
  }
  if (product.archived !== undefined && typeof product.archived !== 'boolean') {
    return invalidProduct('archived');
  }
  if (product.market !== undefined && !productMarketValues.includes(product.market)) {
    return invalidProduct('market');
  }
  if (product.valuationSource !== undefined && !valuationSourceValues.includes(product.valuationSource)) {
    return invalidProduct('valuationSource');
  }
  if (product.feeRule !== undefined && !feeRuleValues.includes(product.feeRule)) {
    return invalidProduct('feeRule');
  }
  if (!validFeeRate(product.feeRule, product.feeRate)) {
    return invalidProduct('feeRate');
  }
  if ((product.valuationSource ?? 'manual') === 'auto' && productRequiresCode(product.kind) && !hasText(product.code)) {
    return invalidProduct('code');
  }
  if ((product.valuationSource ?? 'manual') === 'auto' && productRequiresCode(product.kind) && product.market === undefined) {
    return invalidProduct('market');
  }

  return undefined;
}

function productRequiresCode(kind: ProductKind): boolean {
  return kind === 'stock' || kind === 'exchange_traded_fund' || kind === 'off_exchange_fund';
}

function validFeeRate(rule: FeeRule | undefined, rate: number | undefined): boolean {
  if (rate === undefined) {
    return rule !== 'custom_rate';
  }
  return Number.isFinite(rate) && rate >= 0 && rate <= 1;
}

function validateLedgerEvent(event: LedgerEvent): InvalidLedgerEvent | undefined {
  if (!hasText(event.id)) {
    return invalidLedgerEvent('id');
  }
  if (!isValidIsoDate(event.date)) {
    return invalidLedgerEvent('date');
  }
  if (!ledgerEventTypes.includes(event.type)) {
    return invalidLedgerEvent('type');
  }
  if (!hasText(event.accountId)) {
    return invalidLedgerEvent('accountId');
  }
  if (event.currency !== 'CNY' && event.currency !== 'USD') {
    return invalidLedgerEvent('currency');
  }
  for (const field of numericLedgerFields) {
    const value = event[field];
    if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)) {
      return invalidLedgerEvent(field);
    }
  }
  for (const field of numericOptionalLedgerFields) {
    const value = event[field];
    if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)) {
      return invalidLedgerEvent(field);
    }
  }
  if (event.feeRule !== undefined && !feeRuleValues.includes(event.feeRule)) {
    return invalidLedgerEvent('feeRule');
  }
  if (!validFeeRate(event.feeRule, event.feeRate)) {
    return invalidLedgerEvent('feeRate');
  }
  if (event.dataQuality !== undefined && !dataQualityValues.includes(event.dataQuality)) {
    return invalidLedgerEvent('dataQuality');
  }
  if (!ledgerDataQualityAppliesToEvent(event)) {
    return invalidLedgerEvent('dataQuality');
  }
  if (event.type === 'closed_position_summary' && event.amount === undefined) {
    return invalidLedgerEvent('amount');
  }
  if (event.type === 'closed_position_summary' && event.costBasis === undefined) {
    return invalidLedgerEvent('costBasis');
  }
  if (positiveAmountEventTypes.includes(event.type) && (event.amount === undefined || event.amount <= 0)) {
    return invalidLedgerEvent('amount');
  }
  if ((event.type === 'buy' || event.type === 'sell' || event.type === 'redeem') && event.quantity !== undefined && event.quantity <= 0) {
    return invalidLedgerEvent('quantity');
  }
  if (ledgerProductEventTypes.includes(event.type) && !hasText(event.productId)) {
    return invalidLedgerEvent('productId');
  }
  if ((event.type === 'opening_position' || event.type === 'valuation' || event.type === 'position_reconciliation') && event.marketValue === undefined) {
    return invalidLedgerEvent('marketValue');
  }
  if (event.type === 'position_reconciliation' && !hasText(event.reason)) {
    return invalidLedgerEvent('reason');
  }
  return undefined;
}

function ledgerDataQualityAppliesToEvent(event: LedgerEvent): boolean {
  if (event.dataQuality === undefined) {
    return true;
  }
  if (event.dataQuality === 'opening_cost_known' || event.dataQuality === 'market_value_only') {
    return event.type === 'opening_position';
  }
  if (event.dataQuality === 'manual_estimate') {
    return event.type === 'buy';
  }
  if (event.dataQuality === 'reconciled_snapshot') {
    return event.type === 'position_reconciliation';
  }
  return event.type === 'buy' || event.type === 'sell' || event.type === 'redeem';
}

function validateLedgerEventReferences(
  event: LedgerEvent,
  database: AppDatabase,
  options: { stagedProducts?: ProductRecord[] } = {}
): InvalidLedgerEvent | undefined {
  const account = database.accounts.list().find((candidate) => candidate.id === event.accountId);
  if (!account) {
    return invalidLedgerEvent('accountId');
  }
  if (!ledgerProductEventTypes.includes(event.type)) {
    if (event.productId !== undefined) {
      return invalidLedgerEvent('productId');
    }
    if (event.currency !== account.baseCurrency) {
      return invalidLedgerEvent('currency');
    }
    return undefined;
  }

  const product = listReferenceProducts(database, options.stagedProducts).find((candidate) => candidate.id === event.productId);
  if (!product) {
    return invalidLedgerEvent('productId');
  }
  if (product.kind === 'cash' && event.type !== 'opening_position' && event.type !== 'position_reconciliation') {
    return invalidLedgerEvent('productId');
  }
  if (product.accountId !== event.accountId) {
    return invalidLedgerEvent('accountId');
  }
  if (product.currency !== event.currency) {
    return invalidLedgerEvent('currency');
  }
  return undefined;
}

function normalizeLedgerEventForProduct(event: LedgerEvent, database: AppDatabase, stagedProducts?: ProductRecord[]): LedgerEvent {
  const product = listReferenceProducts(database, stagedProducts).find((candidate) => candidate.id === event.productId);
  if (event.type === 'position_reconciliation') {
    const { quantity: _quantity, ...eventWithoutCashQuantity } = event;
    return {
      ...(product?.kind === 'cash' ? eventWithoutCashQuantity : event),
      costBasis: product?.kind === 'cash' && event.marketValue !== undefined ? event.marketValue : event.costBasis,
      dataQuality: 'reconciled_snapshot'
    };
  }
  if (product?.kind === 'cash' && event.type === 'opening_position' && event.marketValue !== undefined) {
    const { quantity: _quantity, ...eventWithoutCashQuantity } = event;
    return {
      ...eventWithoutCashQuantity,
      costBasis: event.marketValue,
      dataQuality: 'opening_cost_known'
    };
  }
  if (product?.kind === 'bank_wealth' && event.type === 'buy' && event.dataQuality === 'manual_estimate') {
    const { dataQuality: _dataQuality, ...eventWithoutEstimatedQuality } = event;
    return eventWithoutEstimatedQuality;
  }
  return event;
}

function listReferenceProducts(database: AppDatabase, stagedProducts: ProductRecord[] | undefined): ProductRecord[] {
  const byId = new Map(database.products.listForRecordDetails().map((product) => [product.id, product]));
  for (const product of stagedProducts ?? []) {
    byId.set(product.id, product);
  }
  return [...byId.values()];
}

function ledgerEventUsesArchivedProduct(event: LedgerEvent, database: AppDatabase): boolean {
  if (!ledgerProductEventTypes.includes(event.type) || event.productId === undefined) {
    return false;
  }
  return database.products.listForRecordDetails().some((product) => product.id === event.productId && product.archived === true);
}

function cashProductIdsFromProducts(products: ProductRecord[]): Set<string> {
  return new Set(products.filter((product) => product.kind === 'cash').map((product) => product.id));
}

function isProductClosedAt(database: AppDatabase, productId: string, date: string): boolean {
  const product = database.products.listForRecordDetails().find((candidate) => candidate.id === productId);
  if (product?.status === 'closed') {
    return true;
  }
  const eventsToDate = listEffectiveLedgerEvents(database).filter((event) => event.date <= date);
  return eventsToDate.some((event) => event.productId === productId) && calculateProductState(productId, eventsToDate, []).status === 'closed';
}

function exitsMoreThanCurrentHoldings(database: AppDatabase, event: LedgerEvent, excludedEventId?: string): boolean {
  const eventsBeforeExit = listEffectiveLedgerEventsByProduct(database, event.productId as string).filter(
    (candidate) => candidate.id !== excludedEventId && replaysBeforeExit(candidate, event)
  );
  return (event.quantity as number) - calculateProductState(event.productId as string, eventsBeforeExit, []).quantity > 1e-8;
}

function exitRequiresQuantity(event: LedgerEvent, database: AppDatabase): boolean {
  if (event.type !== 'sell' && event.type !== 'redeem') {
    return false;
  }
  if (event.quantity !== undefined) {
    return false;
  }
  const product = database.products.listForRecordDetails().find((candidate) => candidate.id === event.productId);
  return event.type === 'sell' || product?.kind !== 'bank_wealth';
}

function reconciliationRequiresQuantity(event: LedgerEvent, database: AppDatabase): boolean {
  if (event.type !== 'position_reconciliation' || event.quantity !== undefined) {
    return false;
  }
  const product = database.products.listForRecordDetails().find((candidate) => candidate.id === event.productId);
  return product?.kind !== 'bank_wealth' && product?.kind !== 'cash';
}

function replaysBeforeExit(candidate: LedgerEvent, exitEvent: LedgerEvent): boolean {
  if (candidate.date < exitEvent.date) {
    return true;
  }
  if (candidate.date > exitEvent.date) {
    return false;
  }
  return candidate.type === 'opening_position' || candidate.type === 'buy' || candidate.type === 'sell' || candidate.type === 'redeem';
}

function eventConflictsWithSameDayValuation(database: AppDatabase, event: LedgerEvent): boolean {
  if (event.type === 'valuation') {
    return false;
  }
  const valuationsOnDate = listEffectiveLedgerEvents(database).filter((candidate) => candidate.type === 'valuation' && candidate.date === event.date);
  if (event.type === 'deposit' || event.type === 'withdrawal') {
    return valuationsOnDate.some((valuation) => valuation.accountId === event.accountId);
  }
  if (event.type === 'buy' || event.type === 'sell' || event.type === 'redeem' || event.type === 'position_reconciliation') {
    return valuationsOnDate.some((valuation) => valuation.productId === event.productId);
  }
  return false;
}

function invalidLedgerEvent(field: string): InvalidLedgerEvent {
  return { error: 'invalid_ledger_event', field };
}

function ledgerEventIdExists(database: AppDatabase, eventId: string): boolean {
  return database.ledgerEvents.listAll().some((existingEvent) => existingEvent.id === eventId);
}

function hasDuplicateTextValues(values: string[]): boolean {
  return new Set(values).size !== values.length;
}

function isStartingAnchorEvent(event: LedgerEvent): boolean {
  return event.type === 'opening_position' || event.type === 'closed_position_summary';
}

function productStartingAnchorExists(database: AppDatabase, productId: string): boolean {
  return listEffectiveLedgerEventsByProduct(database, productId).some(isStartingAnchorEvent);
}

function isOpeningImportStatusCompatible(status: ProductStatus, eventType: LedgerEvent['type']): boolean {
  return (eventType === 'opening_position' && status === 'open') || (eventType === 'closed_position_summary' && status === 'closed');
}

function invalidAccount(field: string): InvalidAccount {
  return { error: 'invalid_account', field };
}

function invalidAccountId(): InvalidAccount {
  return invalidAccount('id');
}

function accountIdExists(database: AppDatabase, accountId: string): boolean {
  return database.accounts.list().some((account) => account.id === accountId);
}

function invalidProduct(field: string): InvalidProduct {
  return { error: 'invalid_product', field };
}

function invalidProductId(): InvalidProduct {
  return invalidProduct('id');
}

function productIdExists(database: AppDatabase, productId: string): boolean {
  return database.products.listForRecordDetails().some((product) => product.id === productId);
}

function validateRevisionRequest(
  revision: { id: string; reason: string; revisedAt: string; replacement: Partial<LedgerEvent> },
  targetEvent: LedgerEvent,
  database: AppDatabase
): InvalidRevision | InvalidLedgerEvent | undefined {
  if (!hasText(revision.id)) {
    return invalidRevision('id');
  }
  if (revisionIdExists(database, revision.id)) {
    return invalidRevision('id');
  }
  if (!hasText(revision.reason)) {
    return invalidRevision('reason');
  }
  if (!isValidIsoDateTime(revision.revisedAt)) {
    return invalidRevision('revisedAt');
  }
  if (typeof revision.replacement !== 'object' || revision.replacement === null || Array.isArray(revision.replacement)) {
    return invalidRevision('replacement');
  }
  if ('id' in revision.replacement || 'type' in revision.replacement) {
    return invalidRevision('replacement');
  }
  const revisedEvent = { ...targetEvent, ...revision.replacement };
  const invalidRevisedEvent =
    validateLedgerEvent(revisedEvent) ??
    validateLedgerEventReferences(revisedEvent, database) ??
    (reconciliationRequiresQuantity(revisedEvent, database) ? invalidLedgerEvent('quantity') : undefined) ??
    (exitRequiresQuantity(revisedEvent, database) ? invalidLedgerEvent('quantity') : undefined) ??
    (revisedEvent.type === 'sell' || revisedEvent.type === 'redeem'
      ? revisedEvent.quantity !== undefined && exitsMoreThanCurrentHoldings(database, revisedEvent, targetEvent.id)
        ? invalidLedgerEvent('quantity')
        : undefined
      : undefined);
  if (invalidRevisedEvent) {
    return invalidRevisedEvent;
  }
  if (eventConflictsWithSameDayValuation(database, revisedEvent)) {
    return invalidLedgerEvent('date');
  }
  if (revisedEvent.type === 'valuation' && !createValuationReadiness(database, revisedEvent.productId as string, revisedEvent.date).ready) {
    return invalidLedgerEvent('date');
  }
  if (revisionWouldCreateDuplicateStartingAnchor(database, targetEvent, revision)) {
    return invalidLedgerEvent('productId');
  }
  if (revisionWouldBreakExitReplay(database, targetEvent, revision)) {
    return invalidLedgerEvent('quantity');
  }
  return undefined;
}

function normalizeRevisionReplacement(replacement: Partial<LedgerEvent>, targetEvent: LedgerEvent, database: AppDatabase): Partial<LedgerEvent> {
  const targetProduct = database.products.listForRecordDetails().find((product) => product.id === targetEvent.productId);
  if (
    (targetEvent.type === 'opening_position' || targetEvent.type === 'position_reconciliation') &&
    targetProduct?.kind === 'cash' &&
    (replacement.marketValue !== undefined || replacement.costBasis !== undefined)
  ) {
    const cashValue = replacement.marketValue ?? replacement.costBasis!;
    return {
      ...replacement,
      marketValue: cashValue,
      costBasis: cashValue,
      dataQuality: targetEvent.type === 'opening_position' ? 'opening_cost_known' : 'reconciled_snapshot'
    };
  }
  if (
    targetEvent.type === 'opening_position' &&
    targetEvent.dataQuality === 'market_value_only' &&
    replacement.dataQuality === undefined &&
    replacement.costBasis !== undefined &&
    Number.isFinite(replacement.costBasis) &&
    replacement.costBasis >= 0
  ) {
    return { ...replacement, dataQuality: 'opening_cost_known' };
  }
  if (
    targetEvent.type === 'buy' &&
    targetEvent.dataQuality === 'manual_estimate' &&
    replacement.dataQuality === undefined &&
    replacement.quantity !== undefined &&
    Number.isFinite(replacement.quantity) &&
    replacement.quantity > 0
  ) {
    return { ...replacement, dataQuality: 'exact_history' };
  }
  return replacement;
}

function ledgerEventWouldBreakExitReplay(database: AppDatabase, event: LedgerEvent): boolean {
  const effectiveEvents = applyRevisions(
    database.ledgerEvents.listAll(),
    database.ledgerEvents.listAll().flatMap((candidate) => database.revisions.listByEvent(candidate.id))
  );
  return productEventsBreakExitReplay([...effectiveEvents, event], event.productId as string);
}

function revisionWouldBreakExitReplay(
  database: AppDatabase,
  targetEvent: LedgerEvent,
  revision: { id: string; reason: string; revisedAt: string; replacement: Partial<LedgerEvent> }
): boolean {
  const affectedProductIds = [
    targetEvent.productId,
    revision.replacement.productId
  ].filter((productId): productId is string => productId !== undefined);
  if (affectedProductIds.length === 0) {
    return false;
  }
  const allEvents = database.ledgerEvents.listAll();
  const existingRevisions = allEvents.flatMap((event) => database.revisions.listByEvent(event.id));
  const proposedRevision: Revision = {
    id: revision.id,
    targetEventId: targetEvent.id,
    reason: revision.reason,
    revisedAt: revision.revisedAt,
    replacement: revision.replacement
  };
  const revisedEvents = applyRevisions(allEvents, [...existingRevisions, proposedRevision]);
  return [...new Set(affectedProductIds)].some((productId) => productEventsBreakExitReplay(revisedEvents, productId));
}

function revisionWouldCreateDuplicateStartingAnchor(
  database: AppDatabase,
  targetEvent: LedgerEvent,
  revision: { id: string; reason: string; revisedAt: string; replacement: Partial<LedgerEvent> }
): boolean {
  if (!isStartingAnchorEvent(targetEvent)) {
    return false;
  }
  const allEvents = database.ledgerEvents.listAll();
  const existingRevisions = allEvents.flatMap((event) => database.revisions.listByEvent(event.id));
  const proposedRevision: Revision = {
    id: revision.id,
    targetEventId: targetEvent.id,
    reason: revision.reason,
    revisedAt: revision.revisedAt,
    replacement: revision.replacement
  };
  const revisedEvents = applyRevisions(allEvents, [...existingRevisions, proposedRevision]);
  const revisedTarget = revisedEvents.find((event) => event.id === targetEvent.id)!;
  return revisedEvents.filter((event) => event.productId === revisedTarget.productId && isStartingAnchorEvent(event)).length > 1;
}

function productEventsBreakExitReplay(events: LedgerEvent[], productId: string): boolean {
  const productEvents = events.filter((event) => event.productId === productId);
  return productEvents.some((event) => {
    if ((event.type !== 'sell' && event.type !== 'redeem') || event.quantity === undefined) {
      return false;
    }
    const eventsBeforeExit = productEvents.filter((candidate) => candidate.id !== event.id && replaysBeforeExit(candidate, event));
    return event.quantity - calculateProductState(productId, eventsBeforeExit, []).quantity > 1e-8;
  });
}

function invalidRevision(field: string): InvalidRevision {
  return { error: 'invalid_revision', field };
}

function revisionIdExists(database: AppDatabase, revisionId: string): boolean {
  return database.ledgerEvents.listAll().some((event) => database.revisions.listByEvent(event.id).some((revision) => revision.id === revisionId));
}

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function isValidIsoDateTime(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
    return false;
  }
  const parsed = new Date(value);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString() === value;
}

function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function validateRecurringPlan(plan: RecurringPlanRecord, database: AppDatabase): InvalidRecurringPlan | undefined {
  if (!hasText(plan.id)) {
    return invalidRecurringPlan('id');
  }
  if (!hasText(plan.accountId)) {
    return invalidRecurringPlan('accountId');
  }
  if (!hasText(plan.productId)) {
    return invalidRecurringPlan('productId');
  }
  if (typeof plan.amount !== 'number' || !Number.isFinite(plan.amount) || plan.amount <= 0) {
    return invalidRecurringPlan('amount');
  }
  if (plan.currency !== 'CNY' && plan.currency !== 'USD') {
    return invalidRecurringPlan('currency');
  }
  if (plan.frequency !== 'daily' && plan.frequency !== 'weekly' && plan.frequency !== 'monthly') {
    return invalidRecurringPlan('frequency');
  }
  if (!isValidIsoDate(plan.nextRunDate)) {
    return invalidRecurringPlan('nextRunDate');
  }
  if (plan.status !== 'active' && plan.status !== 'paused') {
    return invalidRecurringPlan('status');
  }
  const account = database.accounts.list().find((candidate) => candidate.id === plan.accountId);
  if (!account) {
    return invalidRecurringPlan('accountId');
  }
  const product = database.products.listForRecordDetails().find((candidate) => candidate.id === plan.productId);
  if (!product) {
    return invalidRecurringPlan('productId');
  }
  if (product.archived === true) {
    return invalidRecurringPlan('productId');
  }
  if (product.kind === 'cash') {
    return invalidRecurringPlan('productId');
  }
  if (isProductClosedAt(database, product.id, plan.nextRunDate)) {
    return invalidRecurringPlan('productId');
  }
  if (product.accountId !== account.id) {
    return invalidRecurringPlan('accountId');
  }
  if (product.currency !== plan.currency) {
    return invalidRecurringPlan('currency');
  }

  return undefined;
}

function recurringPlanIdExists(database: AppDatabase, planId: string): boolean {
  return database.recurringPlans.list().some((plan) => plan.id === planId);
}

function validateRecurringGeneration(date: string, tradingCalendar: TradingCalendar | undefined): InvalidRecurringGeneration | undefined {
  if (!isValidIsoDate(date)) {
    return invalidRecurringGeneration('date');
  }
  if (tradingCalendar === undefined) {
    return undefined;
  }
  if (!validTradingCalendarDates(tradingCalendar.nonTradingDates) || !validTradingCalendarDates(tradingCalendar.tradingDates)) {
    return invalidRecurringGeneration('tradingCalendar');
  }

  return undefined;
}

function validateProviderRefreshRequest(body: { kinds?: string[]; dates?: string[] }): InvalidProviderRefresh | undefined {
  if (body.kinds !== undefined && (!Array.isArray(body.kinds) || body.kinds.some((kind) => !providerRefreshKinds.includes(kind as BaselineDataPointRecord['kind'])))) {
    return invalidProviderRefresh('kinds');
  }
  if (body.dates !== undefined && (!Array.isArray(body.dates) || body.dates.some((date) => !isValidIsoDate(date)))) {
    return invalidProviderRefresh('dates');
  }
  return undefined;
}

function validTradingCalendarDates(dates: string[] | undefined): boolean {
  return dates === undefined || (Array.isArray(dates) && dates.every(isValidIsoDate));
}

function invalidProviderRefresh(field: string): InvalidProviderRefresh {
  return { error: 'invalid_provider_refresh', field };
}

function invalidRecurringPlan(field: string): InvalidRecurringPlan {
  return { error: 'invalid_recurring_plan', field };
}

function invalidRecurringGeneration(field: string): InvalidRecurringGeneration {
  return { error: 'invalid_recurring_generation', field };
}

function createValuationReadiness(database: AppDatabase, productId: string, date: string, options: { excludedPendingEntryId?: string } = {}) {
  const events = listEffectiveLedgerEventsByProduct(database, productId).filter((event) => event.date <= date);
  const allEvents = listEffectiveLedgerEvents(database);
  const product = database.products.listForRecordDetails().find((candidate) => candidate.id === productId);
  const anchor = [...events]
    .reverse()
    .find((event) => ['opening_position', 'buy', 'position_reconciliation', 'closed_position_summary'].includes(event.type));
  const lastRecordedEvent = events.at(-1);
  const productState = calculateProductState(productId, events, []);
  const isClosed = product?.status === 'closed' || (anchor !== undefined && productState.status === 'closed');
  const pendingEntriesBeforeValuation = database.pendingEntries
    .listByStatus('pending')
    .filter((entry) => entry.id !== options.excludedPendingEntryId)
    .filter((entry) => entry.event.date <= date);
  const productBlockingPendingEntries = pendingEntriesBeforeValuation.filter((entry) => entry.event.productId === productId);
  const accountCashFlowBlockingPendingEntries = pendingEntriesBeforeValuation.filter(
    (entry) =>
      product !== undefined &&
      entry.event.productId === undefined &&
      entry.event.accountId === product.accountId &&
      (entry.event.type === 'deposit' || entry.event.type === 'withdrawal')
  );
  const sameDayProductTradeCount = allEvents.filter(
    (event) => event.productId === productId && event.date === date && (event.type === 'buy' || event.type === 'sell' || event.type === 'redeem')
  ).length;
  const sameDayReconciliationCount = allEvents.filter(
    (event) => event.productId === productId && event.date === date && event.type === 'position_reconciliation'
  ).length;
  const sameDayAccountCashFlowCount =
    product === undefined
      ? 0
      : allEvents.filter(
          (event) =>
            event.productId === undefined &&
            event.accountId === product.accountId &&
            event.date === date &&
            (event.type === 'deposit' || event.type === 'withdrawal')
        ).length;
  const blockingPendingEntries = [...productBlockingPendingEntries, ...accountCashFlowBlockingPendingEntries];
  const reasons = [
    ...(product ? [] : ['缺少产品资料，不能登记估值；请先补充产品资料或清理孤儿流水。']),
    ...(product?.kind === 'cash' ? ['现金类产品不需要登记估值；请使用入金或出金记录账户现金变化。'] : []),
    ...(product === undefined || anchor ? [] : ['该产品还没有期初、买入或校准记录，不能直接登记估值。']),
    ...(isClosed ? ['该产品已无持仓，不能登记估值；如需调整请使用持仓状态校准。'] : []),
    ...(productBlockingPendingEntries.length === 0 ? [] : [`存在 ${productBlockingPendingEntries.length} 笔待确认记录，请先确认或拒绝后再登记估值。`]),
    ...(accountCashFlowBlockingPendingEntries.length === 0 ? [] : [`存在 ${accountCashFlowBlockingPendingEntries.length} 笔待确认现金流，请先确认或拒绝后再登记估值。`]),
    ...(sameDayProductTradeCount === 0 ? [] : [`该日期已有 ${sameDayProductTradeCount} 笔产品交易，请把估值日期调整到无买入/卖出/赎回的日期，或先核对交易后的真实市值。`]),
    ...(sameDayReconciliationCount === 0 ? [] : [`该日期已有 ${sameDayReconciliationCount} 笔状态校准记录，请把估值日期调整到无校准的日期，或直接把真实市值写入校准记录。`]),
    ...(sameDayAccountCashFlowCount === 0 ? [] : [`该日期已有 ${sameDayAccountCashFlowCount} 笔账户现金流，请把估值日期调整到无入金/出金的日期，或先核对现金流后的真实市值。`])
  ];

  return {
    productId,
    date,
    ready: reasons.length === 0,
    reasons,
    blockingPendingEntryIds: blockingPendingEntries.map((entry) => entry.id),
    lastRecordedEvent
  };
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' }
  });
}
