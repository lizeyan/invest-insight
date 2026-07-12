export type Currency = 'CNY' | 'USD';
export type FeeRule = 'fund_channel_0.12%' | 'brokerage_0.03%' | 'manual_net' | 'custom_rate';

export type LedgerEventType =
  | 'opening_position'
  | 'deposit'
  | 'withdrawal'
  | 'buy'
  | 'sell'
  | 'redeem'
  | 'valuation'
  | 'position_reconciliation'
  | 'closed_position_summary';

export type DataQuality =
  | 'exact_history'
  | 'opening_cost_known'
  | 'market_value_only'
  | 'manual_estimate'
  | 'provider_imported'
  | 'reconciled_snapshot';

export interface FxRate {
  date: string;
  from: Exclude<Currency, 'CNY'>;
  to: 'CNY';
  rate: number;
  source: string;
  fallback?: boolean;
}

export interface LedgerEvent {
  id: string;
  date: string;
  type: LedgerEventType;
  accountId: string;
  productId?: string;
  currency: Currency;
  amount?: number;
  quantity?: number;
  marketValue?: number;
  costBasis?: number;
  dataQuality?: DataQuality;
  reason?: string;
  feeRule?: FeeRule;
  feeRate?: number;
  feeAmount?: number;
  grossAmount?: number;
}

export interface Revision {
  id: string;
  targetEventId: string;
  reason: string;
  revisedAt: string;
  replacement: Partial<LedgerEvent>;
}

export interface CnyConversion {
  amount: number;
  rate: number;
  rateDate: string;
  fallback: boolean;
}

export interface ProductState {
  productId: string;
  currency: Currency;
  quantity: number;
  marketValue: number;
  costBasis: number;
  realizedProfit: number;
  unrealizedProfit: number;
  dataQuality?: DataQuality;
  hasOpeningPosition: boolean;
  hasReconciliation: boolean;
  status: 'open' | 'closed';
}

export interface PortfolioSummary {
  marketValue: number;
  cashBalance: number;
  costBasis: number;
  realizedProfit: number;
  unrealizedProfit: number;
  totalProfit: number;
  closedProductIds: string[];
  usedFallbackFx: boolean;
}

const EVENT_REPLAY_ORDER: Record<LedgerEventType, number> = {
  opening_position: 0,
  deposit: 1,
  withdrawal: 1,
  buy: 1,
  sell: 2,
  redeem: 2,
  closed_position_summary: 3,
  position_reconciliation: 4,
  valuation: 5
};

export function convertToCny(
  amount: number,
  currency: Currency,
  date: string,
  rates: FxRate[]
): CnyConversion {
  if (currency === 'CNY') {
    return { amount: roundMoney(amount), rate: 1, rateDate: date, fallback: false };
  }
  if (amount === 0) {
    return { amount: 0, rate: 1, rateDate: date, fallback: false };
  }

  const candidates = rates
    .filter((rate) => rate.from === currency && rate.to === 'CNY' && rate.date <= date)
    .sort((a, b) => b.date.localeCompare(a.date));
  const rate = candidates[0];
  if (!rate) {
    throw new Error(`Missing FX rate for ${currency}/CNY on or before ${date}`);
  }

  return {
    amount: roundMoney(amount * rate.rate),
    rate: rate.rate,
    rateDate: rate.date,
    fallback: rate.date !== date || rate.fallback === true
  };
}

export function applyRevisions(events: LedgerEvent[], revisions: Revision[]): LedgerEvent[] {
  const replacements = new Map<string, Partial<LedgerEvent>>();
  for (const revision of [...revisions].sort((a, b) => a.revisedAt.localeCompare(b.revisedAt) || a.id.localeCompare(b.id))) {
    replacements.set(revision.targetEventId, {
      ...replacements.get(revision.targetEventId),
      ...revision.replacement
    });
  }
  return events.map((event) => ({ ...event, ...replacements.get(event.id) }));
}

export function calculateProductState(
  productId: string,
  events: LedgerEvent[],
  _rates: FxRate[]
): ProductState {
  let state: ProductState = {
    productId,
    currency: 'CNY',
    quantity: 0,
    marketValue: 0,
    costBasis: 0,
    realizedProfit: 0,
    unrealizedProfit: 0,
    hasOpeningPosition: false,
    hasReconciliation: false,
    status: 'closed'
  };

  for (const event of eventsForProduct(productId, events)) {
    state = applyEvent(state, event);
  }

  return {
    ...state,
    marketValue: roundMoney(state.marketValue),
    costBasis: roundMoney(state.costBasis),
    realizedProfit: roundMoney(state.realizedProfit),
    unrealizedProfit: roundMoney(state.marketValue - state.costBasis),
    quantity: roundQuantity(state.quantity),
    status: state.quantity === 0 && state.marketValue === 0 ? 'closed' : 'open'
  };
}

export function calculatePortfolioSummary(
  events: LedgerEvent[],
  rates: FxRate[],
  asOfDate: string,
  options: { cashProductIds?: Set<string> } = {}
): PortfolioSummary {
  const scopedEvents = events.filter((event) => event.date <= asOfDate);
  const cashProductIds = options.cashProductIds ?? new Set<string>();
  const productIds = [
    ...new Set(scopedEvents.map((event) => event.productId).filter((productId): productId is string => productId !== undefined && !cashProductIds.has(productId)))
  ].sort();
  let marketValue = 0;
  let costBasis = 0;
  let realizedProfit = 0;
  let unrealizedProfit = 0;
  let usedFallbackFx = false;
  const closedProductIds: string[] = [];

  for (const productId of productIds) {
    const state = calculateProductState(productId, scopedEvents, rates);
    const cnySummary = calculateProductCnySummary(productId, scopedEvents, rates, asOfDate);

    marketValue += cnySummary.marketValue;
    costBasis += cnySummary.costBasis;
    realizedProfit += cnySummary.realizedProfit;
    unrealizedProfit += cnySummary.marketValue - cnySummary.costBasis;
    usedFallbackFx = usedFallbackFx || cnySummary.usedFallbackFx;
    if (state.status === 'closed') {
      closedProductIds.push(productId);
    }
  }
  const cashSummary = calculateAccountCashCnySummary(scopedEvents, rates, asOfDate, cashProductIds);
  marketValue += cashSummary.cashBalance;
  costBasis += cashSummary.cashBalance;
  usedFallbackFx = usedFallbackFx || cashSummary.usedFallbackFx;

  return {
    marketValue: roundMoney(marketValue),
    cashBalance: roundMoney(cashSummary.cashBalance),
    costBasis: roundMoney(costBasis),
    realizedProfit: roundMoney(realizedProfit),
    unrealizedProfit: roundMoney(unrealizedProfit),
    totalProfit: roundMoney(realizedProfit + unrealizedProfit),
    closedProductIds,
    usedFallbackFx
  };
}

function calculateAccountCashCnySummary(events: LedgerEvent[], rates: FxRate[], asOfDate: string, cashProductIds: Set<string>) {
  const balances = new Map<string, { currency: Currency; amount: number }>();
  const setCash = (accountId: string, currency: Currency, amount: number) => {
    balances.set(`${accountId}:${currency}`, { currency, amount: roundMoney(amount) });
  };
  const addCash = (accountId: string, currency: Currency, amount: number) => {
    const key = `${accountId}:${currency}`;
    const current = balances.get(key)?.amount ?? 0;
    balances.set(key, { currency, amount: roundMoney(current + amount) });
  };
  const spendCash = (accountId: string, currency: Currency, amount: number) => {
    const key = `${accountId}:${currency}`;
    const current = balances.get(key)?.amount ?? 0;
    balances.set(key, { currency, amount: roundMoney(Math.max(0, current - amount)) });
  };

  for (const event of [...events].sort((a, b) => a.date.localeCompare(b.date) || accountCashEventOrder(a, cashProductIds) - accountCashEventOrder(b, cashProductIds) || a.id.localeCompare(b.id))) {
    if (event.productId !== undefined && cashProductIds.has(event.productId)) {
      if (event.type === 'opening_position' || event.type === 'position_reconciliation') {
        setCash(event.accountId, event.currency, event.marketValue ?? 0);
      }
      continue;
    }
    if (event.type === 'deposit') {
      addCash(event.accountId, event.currency, event.amount ?? 0);
    }
    if (event.type === 'withdrawal') {
      spendCash(event.accountId, event.currency, event.amount ?? 0);
    }
    if (event.type === 'buy') {
      spendCash(event.accountId, event.currency, event.amount ?? 0);
    }
    if (event.type === 'sell' || event.type === 'redeem') {
      addCash(event.accountId, event.currency, event.amount ?? 0);
    }
  }

  let cashBalance = 0;
  let usedFallbackFx = false;
  for (const balance of balances.values()) {
    if (balance.amount === 0) {
      continue;
    }
    const conversion = convertToCny(balance.amount, balance.currency, asOfDate, rates);
    cashBalance += conversion.amount;
    usedFallbackFx = usedFallbackFx || conversion.fallback;
  }
  return { cashBalance: roundMoney(cashBalance), usedFallbackFx };
}

function accountCashEventOrder(event: LedgerEvent, cashProductIds: Set<string>): number {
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

export function calculateProductCnySummary(productId: string, events: LedgerEvent[], rates: FxRate[], asOfDate: string) {
  const scopedEvents = events.filter((event) => event.date <= asOfDate);
  let quantity = 0;
  let costBasis = 0;
  let marketValue = 0;
  let originalCurrencyMarketValue = 0;
  let realizedProfit = 0;
  let usedFallbackFx = false;
  const convert = (amount: number, currency: Currency, date: string) => {
    const conversion = convertToCny(amount, currency, date, rates);
    usedFallbackFx = usedFallbackFx || conversion.fallback;
    return conversion.amount;
  };

  for (const event of eventsForProduct(productId, scopedEvents)) {
    if (event.type === 'opening_position') {
      quantity = event.quantity ?? 0;
      originalCurrencyMarketValue = event.marketValue ?? 0;
      marketValue = convert(event.marketValue ?? 0, event.currency, event.date);
      costBasis = convert(event.costBasis ?? event.marketValue ?? 0, event.currency, event.date);
    }

    if (event.type === 'position_reconciliation') {
      quantity = event.quantity ?? quantity;
      originalCurrencyMarketValue = event.marketValue ?? originalCurrencyMarketValue;
      marketValue = convert(event.marketValue ?? marketValue, event.currency, event.date);
      costBasis = convert(event.costBasis ?? event.marketValue ?? costBasis, event.currency, event.date);
    }

    if (event.type === 'closed_position_summary') {
      realizedProfit += convert(event.amount ?? 0, event.currency, event.date) - convert(event.costBasis ?? 0, event.currency, event.date);
      quantity = 0;
      originalCurrencyMarketValue = 0;
      marketValue = 0;
      costBasis = 0;
    }

    if (event.type === 'buy') {
      const cnyAmount = convert(event.amount ?? 0, event.currency, event.date);
      quantity += event.quantity ?? 0;
      originalCurrencyMarketValue += event.amount ?? 0;
      marketValue += cnyAmount;
      costBasis += cnyAmount;
    }

    if (event.type === 'valuation') {
      originalCurrencyMarketValue = event.marketValue ?? originalCurrencyMarketValue;
      marketValue = convert(event.marketValue ?? marketValue, event.currency, event.date);
    }

    if (event.type === 'sell' || event.type === 'redeem') {
      const cnyProceeds = convert(event.amount ?? 0, event.currency, event.date);
      const releaseRatio =
        quantity === 0 && event.quantity === undefined
          ? amountOnlyExitReleaseRatio(event.amount ?? 0, originalCurrencyMarketValue, event.amount === undefined)
          : quantity === 0
            ? 1
            : Math.min(1, (event.quantity ?? quantity) / quantity);
      const quantityReleased = quantity * releaseRatio;
      const basisReleased = costBasis * releaseRatio;
      const marketValueReleased = marketValue * releaseRatio;
      const originalMarketValueReleased = originalCurrencyMarketValue * releaseRatio;
      quantity = Math.max(0, quantity - quantityReleased);
      originalCurrencyMarketValue = Math.max(0, originalCurrencyMarketValue - originalMarketValueReleased);
      marketValue = Math.max(0, marketValue - marketValueReleased);
      costBasis = Math.max(0, costBasis - basisReleased);
      realizedProfit += cnyProceeds - basisReleased;
    }
  }

  const state = calculateProductState(productId, scopedEvents, rates);
  const value = convert(state.marketValue, state.currency, asOfDate);
  return {
    marketValue: roundMoney(value),
    costBasis: roundMoney(costBasis),
    realizedProfit: roundMoney(realizedProfit),
    usedFallbackFx
  };
}

export function calculateReconciliationAdjustmentCny(event: LedgerEvent, events: LedgerEvent[], rates: FxRate[]): number {
  const previousState = calculatePreviousProductState(event, events, rates);
  const previousValue = convertToCny(previousState.marketValue, previousState.currency, event.date, rates).amount;
  const nextValue = convertToCny(event.marketValue as number, event.currency, event.date, rates).amount;
  return roundMoney(nextValue - previousValue);
}

export function calculateReconciliationCapitalAdjustmentCny(event: LedgerEvent, events: LedgerEvent[], rates: FxRate[]): number {
  const previousState = calculatePreviousProductState(event, events, rates);
  if (event.costBasis !== undefined) {
    const previousCostBasis = convertToCny(previousState.costBasis, previousState.currency, event.date, rates).amount;
    const nextCostBasis = convertToCny(event.costBasis, event.currency, event.date, rates).amount;
    return roundMoney(nextCostBasis - previousCostBasis);
  }
  const previousValue = convertToCny(previousState.marketValue, previousState.currency, event.date, rates).amount;
  const nextValue = convertToCny(event.marketValue as number, event.currency, event.date, rates).amount;
  return roundMoney(nextValue - previousValue);
}

function calculatePreviousProductState(event: LedgerEvent, events: LedgerEvent[], rates: FxRate[]): ProductState {
  const productId = event.productId as string;
  const productEvents = eventsForProduct(productId, events);
  const previousEvents = productEvents.slice(
    0,
    Math.max(
      0,
      productEvents.findIndex((candidate) => candidate.id === event.id)
    )
  );
  return calculateProductState(productId, previousEvents, rates);
}

function applyEvent(state: ProductState, event: LedgerEvent): ProductState {
  if (event.type === 'opening_position') {
    return {
      ...state,
      currency: event.currency,
      quantity: event.quantity ?? 0,
      marketValue: event.marketValue ?? 0,
      costBasis: event.costBasis ?? event.marketValue ?? 0,
      dataQuality: event.dataQuality,
      hasOpeningPosition: true
    };
  }

  if (event.type === 'position_reconciliation') {
    return {
      ...state,
      currency: event.currency,
      quantity: event.quantity ?? state.quantity,
      marketValue: event.marketValue ?? state.marketValue,
      costBasis: event.costBasis ?? event.marketValue ?? state.costBasis,
      dataQuality: event.dataQuality,
      hasReconciliation: true
    };
  }

  if (event.type === 'closed_position_summary') {
    return {
      ...state,
      currency: event.currency,
      quantity: 0,
      marketValue: 0,
      costBasis: 0,
      realizedProfit: state.realizedProfit + (event.amount ?? 0) - (event.costBasis ?? 0)
    };
  }

  if (event.type === 'deposit' || event.type === 'withdrawal') {
    return state;
  }

  if (event.type === 'buy') {
    return {
      ...state,
      currency: event.currency,
      quantity: state.quantity + (event.quantity ?? 0),
      costBasis: state.costBasis + (event.amount ?? 0),
      marketValue: state.marketValue + (event.amount ?? 0)
    };
  }

  if (event.type === 'valuation') {
    return {
      ...state,
      currency: event.currency,
      marketValue: event.marketValue ?? state.marketValue
    };
  }

  if (event.type === 'sell' || event.type === 'redeem') {
    const proceeds = event.amount ?? 0;
    const releaseRatio =
      state.quantity === 0 && event.quantity === undefined
        ? amountOnlyExitReleaseRatio(proceeds, state.marketValue, event.amount === undefined)
        : state.quantity === 0
          ? 1
          : Math.min(1, (event.quantity ?? state.quantity) / state.quantity);
    const quantity = state.quantity * releaseRatio;
    const basisReleased = state.costBasis * releaseRatio;
    const marketValueReleased = state.marketValue * releaseRatio;
    const remainingQuantity = Math.max(0, state.quantity - quantity);
    const remainingCostBasis = Math.max(0, state.costBasis - basisReleased);

    return {
      ...state,
      currency: event.currency,
      quantity: remainingQuantity,
      costBasis: remainingCostBasis,
      marketValue: Math.max(0, state.marketValue - marketValueReleased),
      realizedProfit: state.realizedProfit + proceeds - basisReleased
    };
  }

  return state;
}

function eventsForProduct(productId: string, events: LedgerEvent[]): LedgerEvent[] {
  return events
    .filter((event) => event.productId === productId)
    .sort((a, b) => a.date.localeCompare(b.date) || EVENT_REPLAY_ORDER[a.type] - EVENT_REPLAY_ORDER[b.type] || a.id.localeCompare(b.id));
}

function amountOnlyExitReleaseRatio(proceeds: number, marketValue: number, isAmountMissing: boolean): number {
  if (isAmountMissing || marketValue === 0) {
    return 1;
  }
  return Math.min(1, proceeds / marketValue);
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function roundQuantity(value: number): number {
  return Math.round((value + Number.EPSILON) * 1_000_000) / 1_000_000;
}
