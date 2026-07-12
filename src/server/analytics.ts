import {
  calculateProductCnySummary,
  calculateProductState,
  calculatePortfolioSummary,
  calculateReconciliationAdjustmentCny,
  calculateReconciliationCapitalAdjustmentCny,
  convertToCny
} from '../shared/ledger';
import type { Currency, FxRate, LedgerEvent } from '../shared/ledger';
import { calculateTwr, calculateXirr } from '../shared/returns';
import type { AppDatabase, BaselineDataPointRecord, ProductKind, ProductStatus } from './database';
import { fxRatesFromBaselineDataPoints } from './fx';
import { listEffectiveLedgerEvents } from './effective-ledger';
import { calculatePortfolioTwr, calculatePortfolioXirr, calculateSimpleReturnMetric } from './portfolio-metrics';

export type AnalyticsPeriod = 'month' | 'year_to_date' | 'ytd' | 'trailing_year' | 'year';
export type RankingSortBy = 'profit' | 'returnRate' | 'xirr' | 'twr' | 'annualizedReturn' | 'maxDrawdown' | 'marketValue' | 'productName';
export type SortDirection = 'asc' | 'desc';
export type ReturnScope = 'post_onboarding' | 'opening_cost_estimate';

const TWR_EVENT_ORDER: Record<LedgerEvent['type'], number> = {
  opening_position: 0,
  buy: 1,
  sell: 1,
  redeem: 1,
  closed_position_summary: 2,
  position_reconciliation: 3,
  valuation: 4,
  deposit: 5,
  withdrawal: 5
};

export interface AnalyticsOptions {
  period: AnalyticsPeriod;
  asOfDate: string;
  year?: number;
  accountId?: string;
  status?: ProductStatus | 'all';
  currency?: Currency | 'all';
  kind?: ProductKind | 'all';
  sortBy?: RankingSortBy;
  sortDirection?: SortDirection;
  returnScope?: ReturnScope;
}

export interface AnalyticsSnapshot {
  returnScope: ReturnScope;
  period: {
    label: string;
    startDate: string;
    endDate: string;
  };
  ranking: Array<{
    productId: string;
    productName: string;
    accountId: string;
    kind: ProductKind;
    currency: Currency;
    status: 'open' | 'closed';
    profit: number;
    returnRate: number;
    xirr: number;
    twr: number;
    annualizedReturn: number;
    maxDrawdown: number;
    marketValue: number;
    sampleDays: number;
  }>;
  timeSeries: Array<{
    label: string;
    profit: number;
    returnRate: number;
    xirr: number;
    twr: number;
    netInflow: number;
    sampleDays: number;
    marketValue: number;
  }>;
  chartSeries: Array<{
    id: string;
    label: string;
    kind: 'portfolio' | 'product' | 'baseline';
    points: Array<{ label: string; value: number }>;
  }>;
  baselines: Array<
    | {
        kind: 'CSI300';
        label: '沪深300 基准';
        returnRate: number;
        source: string;
        startDate: string;
        endDate: string;
        startFallback: boolean;
        endFallback: boolean;
        startValue: number;
        endValue: number;
      }
    | {
        kind: 'SP500';
        label: '标普500 基准';
        returnRate: number;
        source: string;
        startDate: string;
        endDate: string;
        startFallback: boolean;
        endFallback: boolean;
        startValue: number;
        endValue: number;
        startFxDate: string;
        endFxDate: string;
        startFxFallback: boolean;
        endFxFallback: boolean;
        startFxRate: number;
        endFxRate: number;
      }
    | {
        kind: 'CN_SAVINGS_BOND_5Y';
        label: '储蓄国债基准';
        source: string;
        annualRate: number;
        rateDate: string;
        rateFallback: boolean;
        days: number;
        returnRate: number;
      }
  >;
}

type AccountCashLot = { currency: Currency; amount: number; basisValue?: number };
type AccountCashLotConsumption = { remaining: number; matchedBasisAmount: number; basisValue: number };

function deriveAnalysisProductStatus(
  product: ReturnType<AppDatabase['products']['listForRecordDetails']>[number],
  events: ReturnType<AppDatabase['ledgerEvents']['listAll']>,
  fxRates: FxRate[],
  asOfDate: string
): ProductStatus {
  if (product.kind === 'cash') {
    const relevantEvents = events.filter((event) => event.productId === product.id || (event.productId === undefined && event.accountId === product.accountId));
    const summary = calculatePortfolioSummary(relevantEvents, fxRates, asOfDate, { cashProductIds: new Set([product.id]) });
    return summary.cashBalance === 0 ? 'closed' : 'open';
  }
  return calculateProductState(product.id, events.filter((event) => event.date <= asOfDate), fxRates).status;
}

export function createAnalyticsSnapshot(database: AppDatabase, options: AnalyticsOptions): AnalyticsSnapshot {
  const period = resolvePeriod(options);
  const rawEvents = listEffectiveLedgerEvents(database);
  const returnScope = options.returnScope ?? 'post_onboarding';
  const events = normalizeOpeningCostsForReturnScope(rawEvents, returnScope);
  const products = database.products.listForRecordDetails();
  const baselineDataPoints = database.baselineDataPoints.list();
  const fxRates = fxRatesFromBaselineDataPoints(baselineDataPoints, {
    events,
    asOfDate: period.endDate
  });
  const scopedProducts = products
    .filter((product) => options.accountId === undefined || product.accountId === options.accountId)
    .filter((product) => options.currency === undefined || options.currency === 'all' || product.currency === options.currency)
    .filter((product) => options.kind === undefined || options.kind === 'all' || product.kind === options.kind)
    .map((product) => ({
      product,
      derivedStatus: deriveAnalysisProductStatus(product, events, fxRates, period.endDate)
    }))
    .filter(({ derivedStatus }) => options.status === undefined || options.status === 'all' || derivedStatus === options.status);
  const ranking = scopedProducts
    .map(({ product, derivedStatus }) => {
      const metrics = calculateProductPeriodMetrics(product, events, fxRates, period.startDate, period.endDate);
      return {
        productId: product.id,
        productName: product.name,
        accountId: product.accountId,
        kind: product.kind,
        currency: product.currency,
        status: derivedStatus,
        profit: metrics.profit,
        returnRate: metrics.returnRate,
        xirr: metrics.xirr,
        twr: metrics.twr,
        annualizedReturn: metrics.xirr,
        maxDrawdown: metrics.maxDrawdown,
        marketValue: metrics.marketValue,
        sampleDays: metrics.sampleDays,
        hasPeriodActivity: metrics.hasPeriodActivity
      };
    })
    .filter((item) => item.profit !== 0 || item.marketValue !== 0 || item.hasPeriodActivity)
    .sort(createRankingSorter(options.sortBy ?? 'profit', options.sortDirection ?? 'desc'))
    .map(({ hasPeriodActivity: _hasPeriodActivity, ...item }) => item);
  const analysisProducts = scopedProducts.map(({ product }) => product);
  const accountCashFlowAccountIds = completeAccountCashFlowAccountIds(products, analysisProducts, {
    includeNonCashAccountBalances: options.status !== 'closed'
  });

  return {
    returnScope,
    period,
    ranking,
    timeSeries: createTimeSeries(analysisProducts, events, fxRates, period.startDate, period.endDate, accountCashFlowAccountIds),
    chartSeries: createChartSeries(analysisProducts, events, fxRates, baselineDataPoints, period.startDate, period.endDate, accountCashFlowAccountIds),
    baselines: createBaselines(baselineDataPoints, period.startDate, period.endDate)
  };
}

function completeAccountCashFlowAccountIds(
  allProducts: ReturnType<AppDatabase['products']['listForRecordDetails']>,
  selectedProducts: ReturnType<AppDatabase['products']['listForRecordDetails']>,
  options: { includeNonCashAccountBalances?: boolean } = {}
): Set<string> {
  const selectedProductIds = new Set(selectedProducts.map((product) => product.id));
  const selectedAccountIds = new Set(selectedProducts.map((product) => product.accountId));
  const completeAccountIds = new Set<string>();
  for (const accountId of selectedAccountIds) {
    const accountProducts = allProducts.filter((product) => product.accountId === accountId);
    const selectedAccountProducts = selectedProducts.filter((product) => product.accountId === accountId);
    const shouldCarryCashBalance = options.includeNonCashAccountBalances !== false || selectedAccountProducts.some((product) => product.kind === 'cash');
    const accountProductIds = accountProducts.map((product) => product.id);
    if (shouldCarryCashBalance && accountProductIds.every((productId) => selectedProductIds.has(productId))) {
      completeAccountIds.add(accountId);
    }
  }
  return completeAccountIds;
}

export function normalizeOpeningCostsForReturnScope(events: LedgerEvent[], returnScope: ReturnScope): LedgerEvent[] {
  if (returnScope === 'opening_cost_estimate') {
    return events;
  }
  const normalizedEvents: LedgerEvent[] = [];
  for (const event of events) {
    let normalizedEvent = event;
    if (event.type === 'opening_position' && event.marketValue !== undefined) {
      normalizedEvent = { ...event, costBasis: event.marketValue };
    }
    if (event.type === 'position_reconciliation' && event.marketValue !== undefined) {
      normalizedEvent = { ...event, costBasis: event.marketValue };
    }
    if (event.type === 'position_reconciliation' && event.marketValue === undefined && event.costBasis !== undefined && event.productId !== undefined) {
      const previousState = calculateProductState(event.productId, normalizedEvents, []);
      normalizedEvent = { ...event, costBasis: previousState.costBasis };
    }
    normalizedEvents.push(normalizedEvent);
  }
  return normalizedEvents;
}

function createChartSeries(
  products: ReturnType<AppDatabase['products']['listForRecordDetails']>,
  events: ReturnType<AppDatabase['ledgerEvents']['listAll']>,
  fxRates: FxRate[],
  points: BaselineDataPointRecord[],
  startDate: string,
  endDate: string,
  accountCashFlowAccountIds: Set<string>
): AnalyticsSnapshot['chartSeries'] {
  const portfolioSeries = createTimeSeries(products, events, fxRates, startDate, endDate, accountCashFlowAccountIds);
  const productSeries = products
    .map((product) => {
      const productTimeSeries = createTimeSeries([product], events, fxRates, startDate, endDate, new Set());
      return {
        hasMarketValue: calculateProductCnySummary(product.id, events, fxRates, endDate).marketValue !== 0,
        series: {
          id: `product-${product.id}`,
          label: product.name,
          kind: 'product' as const,
          points: productTimeSeries.map((point) => ({ label: point.label, value: point.profit }))
        }
      };
    })
    .filter(({ series, hasMarketValue }) => series.points.some((point) => point.value !== 0) || hasMarketValue)
    .map(({ series }) => series);
  const baselines = createBaselines(points, startDate, endDate).map((baseline) => ({
    id: `baseline-${baseline.kind}`,
    label: baseline.label,
    kind: 'baseline' as const,
    points: baselineChartPoints(baseline.returnRate, startDate, endDate)
  }));

  return [
    {
      id: 'portfolio-profit',
      label: '组合收益',
      kind: 'portfolio',
      points: portfolioSeries.map((point) => ({ label: point.label, value: point.profit }))
    },
    ...productSeries,
    ...baselines
  ];
}

function baselineChartPoints(returnRate: number, startDate: string, endDate: string): Array<{ label: string; value: number }> {
  const startMonth = startDate.slice(0, 7);
  const endMonth = endDate.slice(0, 7);
  if (startMonth !== endMonth) {
    return [
      { label: startMonth, value: 0 },
      { label: endMonth, value: returnRate }
    ];
  }
  if (startDate === endDate) {
    return [{ label: endDate, value: returnRate }];
  }
  return [
    { label: startDate, value: 0 },
    { label: endDate, value: returnRate }
  ];
}

function calculateProductPeriodMetrics(
  product: ReturnType<AppDatabase['products']['listForRecordDetails']>[number],
  events: ReturnType<AppDatabase['ledgerEvents']['listAll']>,
  fxRates: FxRate[],
  startDate: string,
  endDate: string
) {
  if (product.kind === 'cash') {
    return calculateCashProductPeriodMetrics(product, events, fxRates, startDate, endDate);
  }
  const productId = product.id;
  const eventsBeforeStart = events.filter((event) => event.date < startDate);
  const eventsToEnd = events.filter((event) => event.date <= endDate);
  const periodEvents = events.filter((event) => event.productId === productId && event.date >= startDate && event.date <= endDate);
  const startState = calculateProductState(productId, eventsBeforeStart, []);
  const startValue = convertToCny(startState.marketValue, startState.currency, startDate, fxRates).amount;
  const endValue = calculateProductCnySummary(productId, eventsToEnd, fxRates, endDate).marketValue;
  const reconciliationAdjustments = periodEvents
    .filter((event) => event.type === 'position_reconciliation')
    .map((event) => calculateReconciliationCapitalAdjustmentCny(event, eventsToEnd, fxRates));
  const inflows = roundRate(
    periodEvents.reduce((sum, event) => sum + periodInflow(event, fxRates), 0) +
      reconciliationAdjustments.reduce((sum, adjustment) => sum + Math.max(0, adjustment), 0)
  );
  const outflows = roundRate(
    periodEvents.reduce((sum, event) => sum + periodOutflow(event, fxRates), 0) +
      reconciliationAdjustments.reduce((sum, adjustment) => sum + Math.max(0, -adjustment), 0)
  );
  const profit = roundRate(endValue + outflows - inflows - startValue);
  const investedReference = startValue + inflows;
  const returnRate = investedReference === 0 ? 0 : roundRate(profit / investedReference);
  const xirr = calculateProductXirr(productId, periodEvents, endValue, endDate, returnRate, fxRates, startValue, startDate, eventsToEnd);
  const twr = calculateProductTwr(productId, periodEvents, endValue, returnRate, fxRates, startValue, startDate, endDate);
  const maxDrawdown = calculateProductMaxDrawdown(productId, periodEvents, fxRates, startValue, startDate, endValue, endDate);
  const sampleDays = diffDays(productSampleStartDate(startValue, periodEvents, startDate), endDate);

  return {
    profit,
    returnRate,
    xirr,
    twr,
    maxDrawdown,
    marketValue: endValue,
    netInflow: roundRate(inflows - outflows),
    investedReference,
    sampleDays,
    hasPeriodActivity: periodEvents.some(hasMeaningfulPeriodActivity)
  };
}

function calculateCashProductPeriodMetrics(
  product: ReturnType<AppDatabase['products']['listForRecordDetails']>[number],
  events: ReturnType<AppDatabase['ledgerEvents']['listAll']>,
  fxRates: FxRate[],
  startDate: string,
  endDate: string
) {
  const cashProductIds = new Set([product.id]);
  const relevantEvents = events.filter((event) => event.productId === product.id || (event.productId === undefined && event.accountId === product.accountId));
  const startValue = calculatePortfolioSummary(relevantEvents.filter((event) => event.date < startDate), fxRates, startDate, { cashProductIds }).marketValue;
  const endValue = calculatePortfolioSummary(relevantEvents, fxRates, endDate, { cashProductIds }).marketValue;
  const periodEvents = relevantEvents.filter((event) => event.date >= startDate && event.date <= endDate);
  const netInflow = roundRate(endValue - startValue);
  const sampleDays = diffDays(startDate, endDate);

  return {
    profit: 0,
    returnRate: 0,
    xirr: 0,
    twr: 0,
    maxDrawdown: 0,
    marketValue: endValue,
    netInflow,
    investedReference: Math.max(startValue + Math.max(0, netInflow), 0),
    sampleDays,
    hasPeriodActivity: periodEvents.some(hasMeaningfulPeriodActivity)
  };
}

function productSampleStartDate(startValue: number, periodEvents: LedgerEvent[], periodStartDate: string): string {
  if (startValue > 0) {
    return periodStartDate;
  }
  return periodEvents.find(hasMeaningfulPeriodActivity)?.date ?? periodStartDate;
}

function hasMeaningfulPeriodActivity(event: LedgerEvent): boolean {
  return [event.amount, event.quantity, event.marketValue, event.costBasis].some(
    (value) => value !== undefined && Number.isFinite(value) && value > 0
  );
}

function periodInflow(event: LedgerEvent, fxRates: FxRate[]): number {
  if (event.type === 'opening_position') {
    return convertEventAmountToCny(event.costBasis ?? event.marketValue ?? 0, event, fxRates);
  }
  if (event.type === 'buy') {
    return convertEventAmountToCny(event.amount ?? 0, event, fxRates);
  }
  if (event.type === 'closed_position_summary') {
    return convertEventAmountToCny(event.costBasis ?? 0, event, fxRates);
  }
  return 0;
}

function periodOutflow(event: LedgerEvent, fxRates: FxRate[]): number {
  if (event.type === 'sell' || event.type === 'redeem' || event.type === 'closed_position_summary') {
    return convertEventAmountToCny(event.amount ?? 0, event, fxRates);
  }
  return 0;
}

function calculateProductXirr(
  productId: string,
  events: ReturnType<AppDatabase['ledgerEvents']['listAll']>,
  endingMarketValue: number,
  endDate: string,
  fallback: number,
  fxRates: FxRate[],
  startingMarketValue = 0,
  startDate = '',
  fullEvents: ReturnType<AppDatabase['ledgerEvents']['listAll']> = events
): number {
  try {
    const cashFlows = events
      .filter((event) => event.productId === productId)
      .flatMap((event) => {
        if (event.type === 'opening_position') {
          return [{ date: event.date, amount: -1 * convertEventAmountToCny(event.costBasis ?? event.marketValue ?? 0, event, fxRates) }];
        }
        if (event.type === 'buy') {
          return [{ date: event.date, amount: -1 * convertEventAmountToCny(event.amount ?? 0, event, fxRates) }];
        }
        if (event.type === 'sell' || event.type === 'redeem') {
          return [{ date: event.date, amount: convertEventAmountToCny(event.amount ?? 0, event, fxRates) }];
        }
        if (event.type === 'position_reconciliation') {
          return [{ date: event.date, amount: -1 * calculateReconciliationCapitalAdjustmentCny(event, fullEvents, fxRates) }];
        }
        if (event.type === 'closed_position_summary') {
          return [
            { date: event.date, amount: -1 * convertEventAmountToCny(event.costBasis ?? 0, event, fxRates) },
            { date: event.date, amount: convertEventAmountToCny(event.amount ?? 0, event, fxRates) }
          ];
        }
        return [];
      })
      .filter((cashFlow) => cashFlow.amount !== 0);

    if (startingMarketValue > 0) {
      cashFlows.push({ date: startDate, amount: -1 * startingMarketValue });
    }
    if (endingMarketValue > 0) {
      cashFlows.push({ date: endDate, amount: endingMarketValue });
    }

    const dates = cashFlows.map((cashFlow) => cashFlow.date).sort();
    if (cashFlows.length > 0 && dates[0] === dates.at(-1)) {
      return fallback;
    }
    return roundRate(calculateXirr(cashFlows));
  } catch {
    return fallback;
  }
}

function convertEventAmountToCny(amount: number, event: Pick<LedgerEvent, 'currency' | 'date'>, fxRates: FxRate[]): number {
  return convertToCny(amount, event.currency, event.date, fxRates).amount;
}

function convertMarketValueToCny(event: Pick<LedgerEvent, 'currency' | 'date' | 'marketValue'>, fxRates: FxRate[], fallback: number): number {
  if (event.marketValue === undefined) {
    return fallback;
  }
  return convertEventAmountToCny(event.marketValue, event, fxRates);
}

function calculateProductTwr(
  productId: string,
  events: ReturnType<AppDatabase['ledgerEvents']['listAll']>,
  endingMarketValue: number,
  fallback: number,
  fxRates: FxRate[],
  startingMarketValue = 0,
  startDate = '',
  endDate = ''
): number {
  let anchorValue: number | undefined;
  let anchorDate = '';
  let cashFlowSinceAnchor = 0;
  const periods: Array<{ startValue: number; endValueBeforeFlow: number }> = [];

  const twrEvents = startingMarketValue > 0
    ? [
        {
          id: `period-start-${productId}`,
          date: startDate,
          type: 'opening_position' as const,
          accountId: '',
          productId,
          currency: 'CNY' as const,
          marketValue: startingMarketValue
        },
        ...events,
        {
          id: `period-end-${productId}`,
          date: endDate,
          type: 'valuation' as const,
          accountId: '',
          productId,
          currency: 'CNY' as const,
          marketValue: endingMarketValue
        }
      ]
    : [
        ...events,
        {
          id: `period-end-${productId}`,
          date: endDate,
          type: 'valuation' as const,
          accountId: '',
          productId,
          currency: 'CNY' as const,
          marketValue: endingMarketValue
        }
      ];

  for (const event of eventsForTwr(productId, twrEvents)) {
    if (event.type === 'buy') {
      cashFlowSinceAnchor += convertEventAmountToCny(event.amount ?? 0, event, fxRates);
    }
    if (event.type === 'sell' || event.type === 'redeem') {
      cashFlowSinceAnchor -= twrExitCashFlowCny(event, fxRates, anchorValue, anchorDate);
    }
    if (event.type === 'opening_position' || event.type === 'valuation' || event.type === 'position_reconciliation') {
      const nextValue = convertMarketValueToCny(event, fxRates, anchorValue ?? 0);
      if (event.type === 'position_reconciliation' && anchorValue !== undefined) {
        cashFlowSinceAnchor += nextValue - (anchorValue + cashFlowSinceAnchor);
      }
      const startValue = anchorValue === undefined ? cashFlowSinceAnchor : anchorValue + cashFlowSinceAnchor;
      if (startValue > 0) {
        periods.push({ startValue, endValueBeforeFlow: nextValue });
      }
      anchorValue = nextValue;
      anchorDate = event.date;
      cashFlowSinceAnchor = 0;
    }
  }

  try {
    return roundRate(calculateTwr(periods));
  } catch {
    return fallback;
  }
}

function eventsForTwr(productId: string, events: ReturnType<AppDatabase['ledgerEvents']['listAll']>) {
  return events
    .filter((event) => event.productId === productId)
    .sort((a, b) => a.date.localeCompare(b.date) || twrEventOrder(a.type) - twrEventOrder(b.type) || a.id.localeCompare(b.id));
}

function twrExitCashFlowCny(
  event: LedgerEvent,
  fxRates: FxRate[],
  anchorValue: number | undefined,
  anchorDate: string
): number {
  if (event.quantity === undefined && anchorValue !== undefined && event.amount !== undefined && anchorDate !== '') {
    return convertToCny(event.amount, event.currency, anchorDate, fxRates).amount;
  }
  return convertEventAmountToCny(event.amount ?? 0, event, fxRates);
}

function twrEventOrder(type: ReturnType<AppDatabase['ledgerEvents']['listAll']>[number]['type']): number {
  return TWR_EVENT_ORDER[type];
}

function calculateProductMaxDrawdown(
  productId: string,
  events: ReturnType<AppDatabase['ledgerEvents']['listAll']>,
  fxRates: FxRate[],
  startingMarketValue = 0,
  startDate = '',
  endingMarketValue = 0,
  endDate = ''
): number {
  const syntheticEvents = [
    ...(startingMarketValue > 0
      ? [{ id: `drawdown-start-${productId}`, date: startDate, type: 'opening_position' as const, accountId: '', productId, currency: 'CNY' as const, marketValue: startingMarketValue }]
      : []),
    ...events,
    ...(endingMarketValue > 0
      ? [{ id: `drawdown-end-${productId}`, date: endDate, type: 'valuation' as const, accountId: '', productId, currency: 'CNY' as const, marketValue: endingMarketValue }]
      : [])
  ];
  let anchorValue: number | undefined;
  let anchorDate = '';
  let cashFlowSinceAnchor = 0;
  let cumulativeValue = 1;
  let peak = 1;
  let maxDrawdown = 0;

  for (const event of eventsForTwr(productId, syntheticEvents)) {
    if (event.type === 'buy') {
      cashFlowSinceAnchor += convertEventAmountToCny(event.amount ?? 0, event, fxRates);
    }
    if (event.type === 'sell' || event.type === 'redeem') {
      cashFlowSinceAnchor -= twrExitCashFlowCny(event, fxRates, anchorValue, anchorDate);
    }
    if (event.type === 'opening_position' || event.type === 'valuation' || event.type === 'position_reconciliation') {
      const nextValue = convertMarketValueToCny(event, fxRates, anchorValue ?? 0);
      if (event.type === 'position_reconciliation' && anchorValue !== undefined) {
        cashFlowSinceAnchor += nextValue - (anchorValue + cashFlowSinceAnchor);
      }
      if (anchorValue !== undefined) {
        const startValue = anchorValue + cashFlowSinceAnchor;
        if (startValue > 0) {
          cumulativeValue *= nextValue / startValue;
          peak = Math.max(peak, cumulativeValue);
          maxDrawdown = Math.min(maxDrawdown, cumulativeValue / peak - 1);
        }
      } else if (cashFlowSinceAnchor > 0) {
        cumulativeValue *= nextValue / cashFlowSinceAnchor;
        peak = Math.max(peak, cumulativeValue);
        maxDrawdown = Math.min(maxDrawdown, cumulativeValue / peak - 1);
      }
      anchorValue = nextValue;
      anchorDate = event.date;
      cashFlowSinceAnchor = 0;
    }
  }
  return roundRate(maxDrawdown);
}

function createRankingSorter(sortBy: RankingSortBy, direction: SortDirection) {
  return (a: AnalyticsSnapshot['ranking'][number], b: AnalyticsSnapshot['ranking'][number]) => {
    const multiplier = direction === 'asc' ? 1 : -1;
    if (sortBy === 'productName') {
      return multiplier * a.productName.localeCompare(b.productName);
    }
    return multiplier * ((a[sortBy] as number) - (b[sortBy] as number));
  };
}

function createTimeSeries(
  products: ReturnType<AppDatabase['products']['listForRecordDetails']>,
  events: ReturnType<AppDatabase['ledgerEvents']['listAll']>,
  fxRates: FxRate[],
  startDate: string,
  endDate: string,
  accountCashFlowAccountIds: Set<string>
): AnalyticsSnapshot['timeSeries'] {
  const labels = monthLabelsBetween(startDate, endDate);

  return labels.map((label) => {
    const pointDate = label === endDate.slice(0, 7) ? endDate : endOfMonth(label);
    const productMetrics = products.map((product) => ({
      product,
      metrics: calculateProductPeriodMetrics(product, events, fxRates, startDate, pointDate)
    }));
    const metrics = productMetrics.map(({ metrics: metric }) => metric);
    const profit = roundRate(metrics.reduce((sum, metric) => sum + metric.profit, 0));
    const investedReference = calculatePortfolioPeriodInvestedReference(products, events, fxRates, startDate, pointDate, accountCashFlowAccountIds);
    const marketValue = calculatePortfolioPeriodMarketValue(products, events, fxRates, pointDate, accountCashFlowAccountIds);
    const returnRate = investedReference === 0 ? 0 : roundRate(profit / investedReference);
    const fallbackXirr = weightedMetric(metrics, 'xirr');
    return {
      label,
      profit,
      returnRate,
      xirr: calculatePortfolioPeriodXirr(products, events, fxRates, startDate, pointDate, marketValue, fallbackXirr, accountCashFlowAccountIds),
      twr: calculatePortfolioPeriodTwr(products, events, fxRates, startDate, pointDate, returnRate, accountCashFlowAccountIds),
      netInflow: calculatePortfolioPeriodNetInflow(productMetrics, events, fxRates, startDate, pointDate, accountCashFlowAccountIds),
      sampleDays: diffDays(startDate, pointDate),
      marketValue
    };
  });
}

function calculatePortfolioPeriodInvestedReference(
  products: ReturnType<AppDatabase['products']['listForRecordDetails']>,
  events: ReturnType<AppDatabase['ledgerEvents']['listAll']>,
  fxRates: FxRate[],
  startDate: string,
  endDate: string,
  accountCashFlowAccountIds: Set<string>
): number {
  const relevantEvents = filterRelevantPortfolioEvents(products, events, accountCashFlowAccountIds);
  const startingMarketValue = calculatePortfolioSummary(relevantEvents.filter((event) => event.date < startDate), fxRates, startDate, {
    cashProductIds: cashProductIdsFromProducts(products)
  }).marketValue;
  const cashLotsByAccount = createAccountCashLots(relevantEvents.filter((event) => event.date < startDate), { fxRates, basisDate: startDate });
  let externalInflow = 0;

  for (const event of relevantEvents
    .filter((candidate) => candidate.date >= startDate && candidate.date <= endDate)
    .sort((a, b) => a.date.localeCompare(b.date) || analysisCashEventOrder(a.type) - analysisCashEventOrder(b.type) || a.id.localeCompare(b.id))) {
    if (event.type === 'deposit') {
      externalInflow += convertEventAmountToCny(event.amount ?? 0, event, fxRates);
      addCashLot(cashLotsByAccount, event.accountId, event.currency, event.amount ?? 0);
    }
    if (event.type === 'sell' || event.type === 'redeem') {
      addCashLot(cashLotsByAccount, event.accountId, event.currency, event.amount ?? 0);
    }
    if (event.type === 'withdrawal') {
      consumeCashLots(cashLotsByAccount, event.accountId, event.currency, event.amount ?? 0);
    }
    if (event.type === 'opening_position') {
      externalInflow += convertEventAmountToCny(event.costBasis ?? event.marketValue ?? 0, event, fxRates);
    }
    if (event.type === 'buy') {
      const cashMatch = consumeCashLotsDetailed(cashLotsByAccount, event.accountId, event.currency, event.amount ?? 0);
      externalInflow += convertEventAmountToCny(cashMatch.remaining, event, fxRates) + cashBasisAdjustmentAtEvent(cashMatch, event, fxRates);
    }
    if (event.type === 'closed_position_summary') {
      externalInflow += convertEventAmountToCny(event.costBasis ?? 0, event, fxRates);
      addCashLot(cashLotsByAccount, event.accountId, event.currency, event.amount ?? 0);
    }
    if (event.type === 'position_reconciliation') {
      externalInflow += Math.max(0, calculateReconciliationCapitalAdjustmentCny(event, relevantEvents, fxRates));
    }
  }
  return roundRate(startingMarketValue + externalInflow);
}

function createAccountCashLots(events: LedgerEvent[], options?: { fxRates: FxRate[]; basisDate: string }): Map<string, AccountCashLot[]> {
  const cashLotsByAccount = new Map<string, AccountCashLot[]>();
  for (const event of [...events].sort((a, b) => a.date.localeCompare(b.date) || analysisCashEventOrder(a.type) - analysisCashEventOrder(b.type) || a.id.localeCompare(b.id))) {
    if (event.type === 'deposit' || event.type === 'sell' || event.type === 'redeem' || event.type === 'closed_position_summary') {
      const amount = event.amount ?? 0;
      addCashLot(
        cashLotsByAccount,
        event.accountId,
        event.currency,
        amount,
        options ? convertToCny(amount, event.currency, options.basisDate, options.fxRates).amount : undefined
      );
    }
    if (event.type === 'withdrawal' || event.type === 'buy') {
      consumeCashLots(cashLotsByAccount, event.accountId, event.currency, event.amount ?? 0);
    }
  }
  return cashLotsByAccount;
}

function addCashLot(cashLotsByAccount: Map<string, AccountCashLot[]>, accountId: string, currency: Currency, amount: number, basisValue?: number): void {
  const lots = cashLotsByAccount.get(accountId) ?? [];
  lots.push({ currency, amount, ...(basisValue === undefined ? {} : { basisValue }) });
  cashLotsByAccount.set(accountId, lots);
}

function consumeCashLots(
  cashLotsByAccount: Map<string, AccountCashLot[]>,
  accountId: string,
  currency: Currency,
  amount: number
): number {
  return consumeCashLotsDetailed(cashLotsByAccount, accountId, currency, amount).remaining;
}

function consumeCashLotsDetailed(
  cashLotsByAccount: Map<string, AccountCashLot[]>,
  accountId: string,
  currency: Currency,
  amount: number
): AccountCashLotConsumption {
  let remaining = amount;
  let matchedBasisAmount = 0;
  let basisValue = 0;
  for (const lot of (cashLotsByAccount.get(accountId) ?? []).filter((cashLot) => cashLot.currency === currency)) {
    const matchedAmount = Math.min(lot.amount, remaining);
    lot.amount = roundRate(lot.amount - matchedAmount);
    if (lot.basisValue !== undefined) {
      const matchedRatio = lot.amount + matchedAmount === 0 ? 0 : matchedAmount / (lot.amount + matchedAmount);
      matchedBasisAmount = roundRate(matchedBasisAmount + matchedAmount);
      basisValue = roundRate(basisValue + lot.basisValue * matchedRatio);
      lot.basisValue = roundRate(lot.basisValue * (1 - matchedRatio));
    }
    remaining = roundRate(remaining - matchedAmount);
  }
  return { remaining, matchedBasisAmount, basisValue };
}

function cashBasisAdjustmentAtEvent(consumption: AccountCashLotConsumption, event: Pick<LedgerEvent, 'currency' | 'date'>, fxRates: FxRate[]): number {
  if (consumption.matchedBasisAmount === 0) {
    return 0;
  }
  return roundRate(convertEventAmountToCny(consumption.matchedBasisAmount, event, fxRates) - consumption.basisValue);
}

function analysisCashEventOrder(type: LedgerEvent['type']): number {
  return {
    deposit: 0,
    sell: 1,
    redeem: 1,
    closed_position_summary: 1,
    withdrawal: 2,
    opening_position: 3,
    buy: 3,
    position_reconciliation: 3,
    valuation: 4
  }[type];
}

function filterRelevantPortfolioEvents(
  products: ReturnType<AppDatabase['products']['listForRecordDetails']>,
  events: ReturnType<AppDatabase['ledgerEvents']['listAll']>,
  accountCashFlowAccountIds: Set<string>
): ReturnType<AppDatabase['ledgerEvents']['listAll']> {
  const productIds = new Set(products.map((product) => product.id));
  return events.filter(
    (event) =>
      (event.productId !== undefined && productIds.has(event.productId)) ||
      (event.productId === undefined && accountCashFlowAccountIds.has(event.accountId))
  );
}

function calculatePortfolioPeriodMarketValue(
  products: ReturnType<AppDatabase['products']['listForRecordDetails']>,
  events: ReturnType<AppDatabase['ledgerEvents']['listAll']>,
  fxRates: FxRate[],
  endDate: string,
  accountCashFlowAccountIds: Set<string>
): number {
  const completeAccountProducts = products.filter((product) => accountCashFlowAccountIds.has(product.accountId));
  const partialAccountProducts = products.filter((product) => !accountCashFlowAccountIds.has(product.accountId));
  const completeAccountEvents = filterRelevantPortfolioEvents(completeAccountProducts, events, accountCashFlowAccountIds);
  const completeAccountValue = completeAccountProducts.length === 0
    ? 0
    : calculatePortfolioSummary(completeAccountEvents, fxRates, endDate, { cashProductIds: cashProductIdsFromProducts(completeAccountProducts) }).marketValue;
  const partialAccountValue = partialAccountProducts.reduce(
    (sum, product) => sum + calculateProductCnySummary(product.id, events, fxRates, endDate).marketValue,
    0
  );
  return roundRate(completeAccountValue + partialAccountValue);
}

function calculatePortfolioPeriodXirr(
  products: ReturnType<AppDatabase['products']['listForRecordDetails']>,
  events: ReturnType<AppDatabase['ledgerEvents']['listAll']>,
  fxRates: FxRate[],
  startDate: string,
  endDate: string,
  endingMarketValue: number,
  fallback: number,
  accountCashFlowAccountIds: Set<string>
): number {
  if (products.length > 0 && products.every((product) => product.kind === 'cash')) {
    return 0;
  }
  const relevantEvents = filterRelevantPortfolioEvents(products, events, accountCashFlowAccountIds);
  const eventsBeforeStart = relevantEvents.filter((event) => event.date < startDate);
  const productStartingMarketValue = roundRate(
    products.reduce((sum, product) => sum + calculateProductCnySummary(product.id, eventsBeforeStart, fxRates, startDate).marketValue, 0)
  );
  const startingMarketValue = calculatePortfolioSummary(eventsBeforeStart, fxRates, startDate, { cashProductIds: cashProductIdsFromProducts(products) }).marketValue;
  const periodEvents = relevantEvents.filter((event) => event.date >= startDate && event.date <= endDate);
  if (startingMarketValue !== productStartingMarketValue) {
    return calculatePortfolioPeriodXirrWithStartingCash(relevantEvents, fxRates, startDate, endDate, startingMarketValue, endingMarketValue, fallback);
  }
  const xirrEvents: LedgerEvent[] = [
    ...(productStartingMarketValue > 0
      ? [
          {
            id: `period-start-portfolio-${startDate}`,
            date: startDate,
            type: 'opening_position' as const,
            accountId: 'period-start-portfolio',
            productId: 'period-start-portfolio',
            currency: 'CNY' as const,
            marketValue: productStartingMarketValue,
            costBasis: productStartingMarketValue
          }
        ]
      : []),
    ...periodEvents
  ];
  const periodEndingMarketValue = calculatePortfolioSummary(xirrEvents, fxRates, endDate).marketValue;
  return normalizeRate(calculatePortfolioXirr(xirrEvents, periodEndingMarketValue, endDate, fallback, fxRates, { cashProductIds: cashProductIdsFromProducts(products) }));
}

function calculatePortfolioPeriodXirrWithStartingCash(
  relevantEvents: ReturnType<AppDatabase['ledgerEvents']['listAll']>,
  fxRates: FxRate[],
  startDate: string,
  endDate: string,
  startingMarketValue: number,
  endingMarketValue: number,
  fallback: number
): number {
  const cashLotsByAccount = createAccountCashLots(relevantEvents.filter((event) => event.date < startDate), { fxRates, basisDate: startDate });
  const cashFlows: Array<{ date: string; amount: number }> = [{ date: startDate, amount: -1 * startingMarketValue }];
  for (const event of relevantEvents
    .filter((candidate) => candidate.date >= startDate && candidate.date <= endDate)
    .sort((a, b) => a.date.localeCompare(b.date) || analysisCashEventOrder(a.type) - analysisCashEventOrder(b.type) || a.id.localeCompare(b.id))) {
    cashFlows.push(...portfolioPeriodExternalCashFlows(event, cashLotsByAccount, relevantEvents, fxRates));
  }
  if (endingMarketValue > 0) {
    cashFlows.push({ date: endDate, amount: endingMarketValue });
  }
  const nonZeroCashFlows = cashFlows.filter((cashFlow) => cashFlow.amount !== 0);
  const dates = nonZeroCashFlows.map((cashFlow) => cashFlow.date).sort();
  if (nonZeroCashFlows.length > 0 && dates[0] === dates.at(-1)) {
    return fallback;
  }
  return normalizeRate(roundRate(calculateXirr(nonZeroCashFlows)));
}

function calculatePortfolioPeriodTwr(
  products: ReturnType<AppDatabase['products']['listForRecordDetails']>,
  events: ReturnType<AppDatabase['ledgerEvents']['listAll']>,
  fxRates: FxRate[],
  startDate: string,
  endDate: string,
  fallback: number,
  accountCashFlowAccountIds: Set<string>
): number {
  const relevantEvents = filterRelevantPortfolioEvents(products, events, accountCashFlowAccountIds);
  const eventsBeforeStart = relevantEvents.filter((event) => event.date < startDate);
  const startingMarketValue = calculatePortfolioSummary(eventsBeforeStart, fxRates, startDate, { cashProductIds: cashProductIdsFromProducts(products) }).marketValue;
  const productStartingMarketValue = roundRate(
    products.reduce((sum, product) => sum + calculateProductCnySummary(product.id, eventsBeforeStart, fxRates, startDate).marketValue, 0)
  );
  const periodEvents = relevantEvents.filter((event) => event.date >= startDate && event.date <= endDate);
  if (startingMarketValue !== productStartingMarketValue) {
    return calculatePortfolioPeriodTwrWithStartingCash(relevantEvents, fxRates, startDate, endDate, startingMarketValue, fallback);
  }
  const twrEvents: LedgerEvent[] = [
    ...(startingMarketValue > 0
      ? [
          {
            id: `period-start-twr-${startDate}`,
            date: startDate,
            type: 'opening_position' as const,
            accountId: 'period-start-portfolio',
            productId: 'period-start-portfolio',
            currency: 'CNY' as const,
            marketValue: startingMarketValue,
            costBasis: startingMarketValue
          }
        ]
      : []),
    ...periodEvents
  ];
  const summary = calculatePortfolioSummary(twrEvents, fxRates, endDate);
  return normalizeRate(calculatePortfolioTwr(twrEvents, endDate, calculateSimpleReturnMetric(summary.totalProfit, summary.costBasis) || fallback, fxRates, {
    cashProductIds: cashProductIdsFromProducts(products)
  }));
}

function calculatePortfolioPeriodTwrWithStartingCash(
  relevantEvents: ReturnType<AppDatabase['ledgerEvents']['listAll']>,
  fxRates: FxRate[],
  startDate: string,
  endDate: string,
  startingMarketValue: number,
  fallback: number
): number {
  const periodEvents = relevantEvents.filter((event) => event.date >= startDate && event.date <= endDate);
  const dates = [...new Set([...periodEvents.map((event) => event.date), endDate])].sort();
  const cashLotsByAccount = createAccountCashLots(relevantEvents.filter((event) => event.date < startDate), { fxRates, basisDate: startDate });
  let anchorValue = startingMarketValue;
  let cashFlowSinceAnchor = 0;
  const periods: Array<{ startValue: number; endValueBeforeFlow: number }> = [];

  for (const date of dates) {
    const dayEvents = periodEvents.filter((event) => event.date === date);
    const hasValuationAnchor = date === endDate || dayEvents.some((event) => event.type === 'opening_position' || event.type === 'valuation' || event.type === 'position_reconciliation');
    cashFlowSinceAnchor += dayEvents.reduce(
      (sum, event) => sum + portfolioPeriodTwrCashFlow(event, cashLotsByAccount, relevantEvents, fxRates),
      0
    );
    if (hasValuationAnchor) {
      const nextValue = calculatePortfolioSummary(relevantEvents.filter((event) => event.date <= date), fxRates, date).marketValue;
      const periodStartValue = anchorValue + cashFlowSinceAnchor;
      if (periodStartValue > 0) {
        periods.push({ startValue: periodStartValue, endValueBeforeFlow: nextValue });
      }
      anchorValue = nextValue;
      cashFlowSinceAnchor = 0;
    }
  }

  if (periods.length === 0) {
    return fallback;
  }
  return normalizeRate(roundRate(calculateTwr(periods)));
}

function calculatePortfolioPeriodNetInflow(
  productMetrics: Array<{
    product: ReturnType<AppDatabase['products']['listForRecordDetails']>[number];
    metrics: ReturnType<typeof calculateProductPeriodMetrics>;
  }>,
  events: ReturnType<AppDatabase['ledgerEvents']['listAll']>,
  fxRates: FxRate[],
  startDate: string,
  endDate: string,
  accountCashFlowAccountIds: Set<string>
): number {
  const products = productMetrics.map(({ product }) => product);
  const relevantEvents = filterRelevantPortfolioEvents(products, events, accountCashFlowAccountIds);
  const periodEvents = relevantEvents.filter((event) => event.date >= startDate && event.date <= endDate);
  const cashProductAccountIds = new Set(products.filter((product) => product.kind === 'cash').map((product) => product.accountId));
  const accountsWithCashFlows = new Set(
    periodEvents
      .filter((event) => (event.type === 'deposit' || event.type === 'withdrawal') && (event.amount ?? 0) !== 0)
      .map((event) => event.accountId)
  );
  const accountNetInflow = periodEvents
    .filter((event) => !cashProductAccountIds.has(event.accountId))
    .reduce((sum, event) => sum + accountCashFlowNetAmount(event, fxRates), 0);
  const productNetInflow = productMetrics
    .filter(({ product }) => cashProductAccountIds.has(product.accountId) || !accountsWithCashFlows.has(product.accountId))
    .reduce((sum, { metrics }) => sum + metrics.netInflow, 0);
  const startingCashUsed = calculateStartingAccountCashUsedByBuys(
    products.filter((product) => !accountsWithCashFlows.has(product.accountId)),
    relevantEvents,
    fxRates,
    startDate,
    endDate,
    accountCashFlowAccountIds
  );
  return roundRate(accountNetInflow + productNetInflow - startingCashUsed);
}

function cashProductIdsFromProducts(products: ReturnType<AppDatabase['products']['listForRecordDetails']>): Set<string> {
  return new Set(products.filter((product) => product.kind === 'cash').map((product) => product.id));
}

function accountCashFlowNetAmount(event: LedgerEvent, fxRates: FxRate[]): number {
  if (event.type === 'deposit') {
    return convertEventAmountToCny(event.amount ?? 0, event, fxRates);
  }
  if (event.type === 'withdrawal') {
    return -1 * convertEventAmountToCny(event.amount ?? 0, event, fxRates);
  }
  return 0;
}

function portfolioPeriodExternalCashFlows(
  event: LedgerEvent,
  cashLotsByAccount: Map<string, AccountCashLot[]>,
  events: LedgerEvent[],
  fxRates: FxRate[]
): Array<{ date: string; amount: number }> {
  if (event.type === 'deposit') {
    addCashLot(cashLotsByAccount, event.accountId, event.currency, event.amount ?? 0);
    return [{ date: event.date, amount: -1 * convertEventAmountToCny(event.amount ?? 0, event, fxRates) }];
  }
  if (event.type === 'withdrawal') {
    const cashMatch = consumeCashLotsDetailed(cashLotsByAccount, event.accountId, event.currency, event.amount ?? 0);
    return [{ date: event.date, amount: cashMatch.basisValue + convertEventAmountToCny(cashMatch.remaining, event, fxRates) }];
  }
  if (event.type === 'sell' || event.type === 'redeem') {
    addCashLot(cashLotsByAccount, event.accountId, event.currency, event.amount ?? 0);
    return [];
  }
  if (event.type === 'buy') {
    const cashMatch = consumeCashLotsDetailed(cashLotsByAccount, event.accountId, event.currency, event.amount ?? 0);
    return [{ date: event.date, amount: -1 * (convertEventAmountToCny(cashMatch.remaining, event, fxRates) + cashBasisAdjustmentAtEvent(cashMatch, event, fxRates)) }];
  }
  if (event.type === 'opening_position') {
    return [{ date: event.date, amount: -1 * convertEventAmountToCny(event.costBasis ?? event.marketValue ?? 0, event, fxRates) }];
  }
  if (event.type === 'closed_position_summary') {
    addCashLot(cashLotsByAccount, event.accountId, event.currency, event.amount ?? 0);
    return [{ date: event.date, amount: -1 * convertEventAmountToCny(event.costBasis ?? 0, event, fxRates) }];
  }
  if (event.type === 'position_reconciliation') {
    return [{ date: event.date, amount: -1 * calculateReconciliationCapitalAdjustmentCny(event, events, fxRates) }];
  }
  return [];
}

function portfolioPeriodTwrCashFlow(
  event: LedgerEvent,
  cashLotsByAccount: Map<string, AccountCashLot[]>,
  events: LedgerEvent[],
  fxRates: FxRate[]
): number {
  if (event.type === 'deposit') {
    addCashLot(cashLotsByAccount, event.accountId, event.currency, event.amount ?? 0);
    return convertEventAmountToCny(event.amount ?? 0, event, fxRates);
  }
  if (event.type === 'withdrawal') {
    const cashMatch = consumeCashLotsDetailed(cashLotsByAccount, event.accountId, event.currency, event.amount ?? 0);
    return -1 * (cashMatch.basisValue + convertEventAmountToCny(cashMatch.remaining, event, fxRates));
  }
  if (event.type === 'sell' || event.type === 'redeem') {
    addCashLot(cashLotsByAccount, event.accountId, event.currency, event.amount ?? 0);
    return 0;
  }
  if (event.type === 'buy') {
    const cashMatch = consumeCashLotsDetailed(cashLotsByAccount, event.accountId, event.currency, event.amount ?? 0);
    return convertEventAmountToCny(cashMatch.remaining, event, fxRates) + cashBasisAdjustmentAtEvent(cashMatch, event, fxRates);
  }
  if (event.type === 'opening_position') {
    return convertEventAmountToCny(event.costBasis ?? event.marketValue ?? 0, event, fxRates);
  }
  if (event.type === 'closed_position_summary') {
    addCashLot(cashLotsByAccount, event.accountId, event.currency, event.amount ?? 0);
    return convertEventAmountToCny(event.costBasis ?? 0, event, fxRates);
  }
  if (event.type === 'position_reconciliation') {
    return calculateReconciliationAdjustmentCny(event, events, fxRates);
  }
  return 0;
}

function calculateStartingAccountCashUsedByBuys(
  products: ReturnType<AppDatabase['products']['listForRecordDetails']>,
  events: ReturnType<AppDatabase['ledgerEvents']['listAll']>,
  fxRates: FxRate[],
  startDate: string,
  endDate: string,
  accountCashFlowAccountIds: Set<string>
): number {
  const relevantEvents = filterRelevantPortfolioEvents(products, events, accountCashFlowAccountIds);
  const productIds = new Set(products.map((product) => product.id));
  const cashLotsByAccount = createAccountCashLots(relevantEvents.filter((event) => event.date < startDate));
  let used = 0;
  for (const event of relevantEvents
    .filter((candidate) => candidate.date >= startDate && candidate.date <= endDate)
    .sort((a, b) => a.date.localeCompare(b.date) || analysisCashEventOrder(a.type) - analysisCashEventOrder(b.type) || a.id.localeCompare(b.id))) {
    if (event.type === 'buy' && event.productId !== undefined && productIds.has(event.productId)) {
      const amount = event.amount ?? 0;
      const residualAmount = consumeCashLots(cashLotsByAccount, event.accountId, event.currency, amount);
      used += convertEventAmountToCny(roundRate(amount - residualAmount), event, fxRates);
    }
  }
  return roundRate(used);
}

function weightedMetric(metrics: Array<ReturnType<typeof calculateProductPeriodMetrics>>, field: 'xirr' | 'twr'): number {
  const totalWeight = metrics.reduce((sum, metric) => sum + metric.investedReference, 0);
  if (totalWeight === 0) {
    return 0;
  }
  return roundRate(metrics.reduce((sum, metric) => sum + metric[field] * metric.investedReference, 0) / totalWeight);
}

function monthLabelsBetween(startDate: string, endDate: string): string[] {
  const start = new Date(`${startDate.slice(0, 7)}-01T00:00:00.000Z`);
  const endLabel = endDate.slice(0, 7);
  const labels: string[] = [];

  while (true) {
    const label = start.toISOString().slice(0, 7);
    labels.push(label);
    if (label === endLabel) {
      return labels;
    }
    start.setUTCMonth(start.getUTCMonth() + 1);
  }
}

function endOfMonth(label: string): string {
  const [year, month] = label.split('-').map(Number);
  return new Date(Date.UTC(year!, month!, 0)).toISOString().slice(0, 10);
}

function resolvePeriod(options: AnalyticsOptions): AnalyticsSnapshot['period'] {
  const [year, month] = options.asOfDate.split('-').map(Number);
  if (year === undefined || month === undefined || Number.isNaN(year) || Number.isNaN(month)) {
    throw new Error(`Invalid asOfDate: ${options.asOfDate}`);
  }

  if (options.period === 'month') {
    return { label: '本月', startDate: `${year}-${pad(month)}-01`, endDate: options.asOfDate };
  }
  if (options.period === 'ytd' || options.period === 'year_to_date') {
    return { label: '今年年初至今', startDate: `${year}-01-01`, endDate: options.asOfDate };
  }
  if (options.period === 'trailing_year') {
    return { label: '最近一年', startDate: sameMonthDayClamped(year - 1, month, Number(options.asOfDate.slice(8, 10))), endDate: options.asOfDate };
  }

  const selectedYear = options.year ?? year;
  return {
    label: options.year === undefined ? '今年' : `${selectedYear} 年`,
    startDate: `${selectedYear}-01-01`,
    endDate: selectedYear === year ? options.asOfDate : `${selectedYear}-12-31`
  };
}

function createBaselines(points: BaselineDataPointRecord[], startDate: string, endDate: string): AnalyticsSnapshot['baselines'] {
  const csiStart = latestPoint(points, 'CSI300_CLOSE', startDate);
  const csiEnd = latestPoint(points, 'CSI300_CLOSE', endDate);
  const sp500Start = latestPoint(points, 'SP500_CLOSE', startDate);
  const sp500End = latestPoint(points, 'SP500_CLOSE', endDate);
  const fxStart = latestPoint(points, 'USD_CNY', startDate);
  const fxEnd = latestPoint(points, 'USD_CNY', endDate);
  const bond = latestPoint(points, 'CN_SAVINGS_BOND_5Y', endDate);
  const baselines: AnalyticsSnapshot['baselines'] = [];

  if (csiStart && csiEnd) {
    baselines.push({
      kind: 'CSI300',
      label: '沪深300 基准',
      returnRate: roundRate(csiEnd.value / csiStart.value - 1),
      source: csiEnd.source,
      startDate: csiStart.date,
      endDate: csiEnd.date,
      startFallback: isFallbackBaselinePoint(csiStart, startDate),
      endFallback: isFallbackBaselinePoint(csiEnd, endDate),
      startValue: csiStart.value,
      endValue: csiEnd.value
    });
  }

  if (sp500Start && sp500End && fxStart && fxEnd) {
    baselines.push({
      kind: 'SP500',
      label: '标普500 基准',
      returnRate: roundRate((sp500End.value * fxEnd.value) / (sp500Start.value * fxStart.value) - 1),
      source: sp500End.source,
      startDate: sp500Start.date,
      endDate: sp500End.date,
      startFallback: isFallbackBaselinePoint(sp500Start, startDate),
      endFallback: isFallbackBaselinePoint(sp500End, endDate),
      startValue: sp500Start.value,
      endValue: sp500End.value,
      startFxDate: fxStart.date,
      endFxDate: fxEnd.date,
      startFxFallback: isFallbackBaselinePoint(fxStart, startDate),
      endFxFallback: isFallbackBaselinePoint(fxEnd, endDate),
      startFxRate: fxStart.value,
      endFxRate: fxEnd.value
    });
  }

  if (bond) {
    const days = diffDays(startDate, endDate);
    baselines.push({
      kind: 'CN_SAVINGS_BOND_5Y',
      label: '储蓄国债基准',
      source: bond.source,
      annualRate: bond.value,
      rateDate: bond.date,
      rateFallback: isFallbackBaselinePoint(bond, endDate),
      days,
      returnRate: roundRate((bond.value * days) / 365)
    });
  }

  return baselines;
}

function isFallbackBaselinePoint(point: BaselineDataPointRecord, requestedDate: string): boolean {
  return point.fallback === true || point.date !== requestedDate;
}

function sameMonthDayClamped(year: number, month: number, day: number): string {
  return `${year}-${pad(month)}-${pad(Math.min(day, lastDayOfMonth(year, month)))}`;
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function latestPoint(
  points: BaselineDataPointRecord[],
  kind: BaselineDataPointRecord['kind'],
  date: string
): BaselineDataPointRecord | undefined {
  return points
    .filter((point) => point.kind === kind && point.date <= date)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
}

function diffDays(startDate: string, endDate: string): number {
  const start = Date.parse(`${startDate}T00:00:00.000Z`);
  const end = Date.parse(`${endDate}T00:00:00.000Z`);
  return Math.round((end - start) / 86_400_000);
}

function pad(value: number): string {
  return value.toString().padStart(2, '0');
}

function roundRate(value: number): number {
  return Math.round((value + Number.EPSILON) * 10_000) / 10_000;
}

function normalizeRate(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}
