import { calculatePortfolioSummary, calculateReconciliationAdjustmentCny, calculateReconciliationCapitalAdjustmentCny, convertToCny } from '../shared/ledger';
import type { Currency, FxRate, LedgerEvent, PortfolioSummary } from '../shared/ledger';
import { calculateTwr, calculateXirr } from '../shared/returns';

export function calculateSimpleReturnMetric(totalProfit: number, costBasis: number): number {
  return costBasis === 0 ? 0 : roundRate(totalProfit / costBasis);
}

export function calculatePortfolioFallbackReturn(events: LedgerEvent[], summary: PortfolioSummary, asOfDate: string, fxRates: FxRate[]): number {
  const closedPositionCostBasis = events
    .filter((event) => event.date <= asOfDate && event.type === 'closed_position_summary')
    .reduce((sum, event) => sum + convertEventAmountToCny(event.costBasis ?? 0, event, fxRates), 0);
  return calculateSimpleReturnMetric(summary.totalProfit, summary.costBasis || closedPositionCostBasis);
}

export function calculatePortfolioXirr(
  events: LedgerEvent[],
  endingMarketValue: number,
  endDate: string,
  fallback: number,
  fxRates: FxRate[],
  options: { cashProductIds?: Set<string> } = {}
): number {
  const scopedEvents = events.filter((event) => event.date <= endDate);
  const cashProductIds = options.cashProductIds ?? new Set<string>();
  const productCashFlows = calculateProductCashFlowOverrides(scopedEvents, fxRates, cashProductIds);
  const endingMarketValueForReturn = adjustEndingMarketValueForCashBasis(scopedEvents, endingMarketValue, endDate, fxRates, cashProductIds);
  const cashFlows = scopedEvents
    .flatMap((event) => {
      if (event.type === 'deposit') {
        return [{ date: event.date, amount: -1 * convertEventAmountToCny(event.amount ?? 0, event, fxRates) }];
      }
      if (event.type === 'withdrawal') {
        return [{ date: event.date, amount: productCashFlows.withdrawals.get(event.id)! }];
      }
      if (event.type === 'opening_position') {
        return [{ date: event.date, amount: -1 * convertEventAmountToCny(event.costBasis ?? event.marketValue ?? 0, event, fxRates) }];
      }
      if (event.type === 'buy') {
        return [{ date: event.date, amount: -1 * productCashFlows.buys.get(event.id)! }];
      }
      if (event.type === 'sell' || event.type === 'redeem') {
        return [{ date: event.date, amount: productCashFlows.exits.get(event.id)! }];
      }
      if (event.type === 'position_reconciliation') {
        const cashAdjustment = productCashFlows.reconciliations.get(event.id);
        if (cashAdjustment !== undefined) {
          return [{ date: event.date, amount: -1 * cashAdjustment }];
        }
        return [{ date: event.date, amount: -1 * calculateReconciliationCapitalAdjustmentCny(event, scopedEvents, fxRates) }];
      }
      if (event.type === 'closed_position_summary') {
        return [{ date: event.date, amount: -1 * convertEventAmountToCny(event.costBasis ?? 0, event, fxRates) }];
      }
      return [];
    })
    .filter((cashFlow) => cashFlow.amount !== 0);

  if (endingMarketValueForReturn > 0) {
    cashFlows.push({ date: endDate, amount: endingMarketValueForReturn });
  }

  try {
    const dates = cashFlows.map((cashFlow) => cashFlow.date).sort();
    if (cashFlows.length > 0 && dates[0] === dates.at(-1)) {
      return fallback;
    }
    return roundRate(calculateXirr(cashFlows));
  } catch {
    return fallback;
  }
}

function calculateProductCashFlowOverrides(events: LedgerEvent[], fxRates: FxRate[], cashProductIds: Set<string>) {
  const buys = new Map<string, number>();
  const exits = new Map<string, number>();
  const withdrawals = new Map<string, number>();
  const reconciliations = new Map<string, number>();
  const depositLotsByAccount = new Map<string, Array<{ currency: Currency; amount: number; basisValue: number }>>();
  const exitLotsByAccount = new Map<string, Array<{ id: string; currency: Currency; date: string; remaining: number; basisValue: number }>>();

  for (const event of [...events].sort((a, b) => compareAccountInternalCashEvents(a, b, cashProductIds))) {
    ensureAccountCashFlowState(event.accountId, exitLotsByAccount);
    if (event.productId !== undefined && cashProductIds.has(event.productId)) {
      if (event.type === 'opening_position' || event.type === 'position_reconciliation') {
        const nextBasisValue = convertEventAmountToCny(event.costBasis ?? event.marketValue ?? 0, event, fxRates);
        if (event.type === 'position_reconciliation') {
          reconciliations.set(event.id, roundRate(nextBasisValue - cashReturnLotValue(depositLotsByAccount, event.accountId, event.currency).basisValue));
        }
        setCashReturnLot(
          depositLotsByAccount,
          event.accountId,
          event.currency,
          event.marketValue ?? 0,
          nextBasisValue
        );
      }
      continue;
    }
    if (event.type === 'deposit') {
      addCashReturnLot(depositLotsByAccount, event.accountId, event.currency, event.amount ?? 0, convertEventAmountToCny(event.amount ?? 0, event, fxRates));
    }
    if (event.type === 'sell' || event.type === 'redeem') {
      exitLotsByAccount.get(event.accountId)!.push({
        id: event.id,
        currency: event.currency,
        date: event.date,
        remaining: event.amount ?? 0,
        basisValue: convertEventAmountToCny(event.amount ?? 0, event, fxRates)
      });
    }
    if (event.type === 'closed_position_summary') {
      exitLotsByAccount.get(event.accountId)!.push({
        id: event.id,
        currency: event.currency,
        date: event.date,
        remaining: event.amount ?? 0,
        basisValue: convertEventAmountToCny(event.amount ?? 0, event, fxRates)
      });
    }
    if (event.type === 'withdrawal') {
      const exitMatch = consumeExitLots(exitLotsByAccount.get(event.accountId)!, event.amount ?? 0, event.currency);
      const depositMatch = consumeCashReturnLots(depositLotsByAccount, event.accountId, event.currency, exitMatch.remaining);
      withdrawals.set(event.id, roundRate(exitMatch.basisValue + depositMatch.basisValue + convertEventAmountToCny(depositMatch.remaining, event, fxRates)));
    }
    if (event.type === 'buy') {
      const exitMatch = consumeExitLots(exitLotsByAccount.get(event.accountId)!, event.amount ?? 0, event.currency);
      const depositMatch = consumeCashReturnLots(depositLotsByAccount, event.accountId, event.currency, exitMatch.remaining);
      buys.set(event.id, convertEventAmountToCny(depositMatch.remaining, event, fxRates));
    }
  }

  for (const exitLots of exitLotsByAccount.values()) {
    for (const exitLot of exitLots) {
      exits.set(exitLot.id, 0);
    }
  }
  return { buys, exits, withdrawals, reconciliations };
}

function adjustEndingMarketValueForCashBasis(events: LedgerEvent[], endingMarketValue: number, endDate: string, fxRates: FxRate[], cashProductIds: Set<string>): number {
  const cash = calculateAccountCashReturnValues(events, endDate, fxRates, cashProductIds);
  return roundRate(endingMarketValue - cash.currentValue + cash.basisValue);
}

function calculateAccountCashReturnValues(events: LedgerEvent[], endDate: string, fxRates: FxRate[], cashProductIds: Set<string>): { currentValue: number; basisValue: number } {
  const cashLotsByAccount = new Map<string, Array<{ currency: Currency; amount: number; basisValue: number }>>();
  for (const event of [...events].filter((candidate) => candidate.date <= endDate).sort((a, b) => compareAccountInternalCashEvents(a, b, cashProductIds))) {
    if (event.productId !== undefined && cashProductIds.has(event.productId)) {
      if (event.type === 'opening_position' || event.type === 'position_reconciliation') {
        setCashReturnLot(
          cashLotsByAccount,
          event.accountId,
          event.currency,
          event.marketValue ?? 0,
          convertEventAmountToCny(event.costBasis ?? event.marketValue ?? 0, event, fxRates)
        );
      }
      continue;
    }
    if (event.type === 'deposit' || event.type === 'sell' || event.type === 'redeem' || event.type === 'closed_position_summary') {
      addCashReturnLot(cashLotsByAccount, event.accountId, event.currency, event.amount ?? 0, convertEventAmountToCny(event.amount ?? 0, event, fxRates));
    }
    if (event.type === 'withdrawal' || event.type === 'buy') {
      consumeCashReturnLots(cashLotsByAccount, event.accountId, event.currency, event.amount ?? 0);
    }
  }
  return cashReturnValues(cashLotsByAccount, endDate, fxRates);
}

function addCashReturnLot(
  cashLotsByAccount: Map<string, Array<{ currency: Currency; amount: number; basisValue: number }>>,
  accountId: string,
  currency: Currency,
  amount: number,
  basisValue: number
): void {
  const lots = cashLotsByAccount.get(accountId) ?? [];
  lots.push({ currency, amount, basisValue });
  cashLotsByAccount.set(accountId, lots);
}

function setCashReturnLot(
  cashLotsByAccount: Map<string, Array<{ currency: Currency; amount: number; basisValue: number }>>,
  accountId: string,
  currency: Currency,
  amount: number,
  basisValue: number
): void {
  const otherLots = (cashLotsByAccount.get(accountId) ?? []).filter((cashLot) => cashLot.currency !== currency);
  cashLotsByAccount.set(accountId, [...otherLots, { currency, amount, basisValue }]);
}

function consumeCashReturnLots(
  cashLotsByAccount: Map<string, Array<{ currency: Currency; amount: number; basisValue: number }>>,
  accountId: string,
  currency: Currency,
  amount: number
): { remaining: number; basisValue: number } {
  let remaining = amount;
  let basisValue = 0;
  for (const lot of (cashLotsByAccount.get(accountId) ?? []).filter((cashLot) => cashLot.currency === currency)) {
    const matchedAmount = Math.min(lot.amount, remaining);
    const matchedRatio = lot.amount === 0 ? 0 : matchedAmount / lot.amount;
    basisValue = roundRate(basisValue + lot.basisValue * matchedRatio);
    lot.amount = roundRate(lot.amount - matchedAmount);
    lot.basisValue = roundRate(lot.basisValue * (1 - matchedRatio));
    remaining = roundRate(remaining - matchedAmount);
  }
  return { remaining, basisValue };
}

function cashReturnValues(
  cashLotsByAccount: Map<string, Array<{ currency: Currency; amount: number; basisValue: number }>>,
  endDate: string,
  fxRates: FxRate[]
): { currentValue: number; basisValue: number } {
  let currentValue = 0;
  let basisValue = 0;
  for (const lots of cashLotsByAccount.values()) {
    for (const lot of lots) {
      currentValue += convertToCny(lot.amount, lot.currency, endDate, fxRates).amount;
      basisValue += lot.basisValue;
    }
  }
  return { currentValue: roundRate(currentValue), basisValue: roundRate(basisValue) };
}

function cashReturnLotValue(
  cashLotsByAccount: Map<string, Array<{ currency: Currency; amount: number; basisValue: number }>>,
  accountId: string,
  currency: Currency
): { amount: number; basisValue: number } {
  return (cashLotsByAccount.get(accountId) ?? [])
    .filter((cashLot) => cashLot.currency === currency)
    .reduce(
      (sum, cashLot) => ({
        amount: roundRate(sum.amount + cashLot.amount),
        basisValue: roundRate(sum.basisValue + cashLot.basisValue)
      }),
      { amount: 0, basisValue: 0 }
    );
}

function ensureAccountCashFlowState(
  accountId: string,
  exitLotsByAccount: Map<string, Array<{ id: string; currency: Currency; date: string; remaining: number }>>
): void {
  if (!exitLotsByAccount.has(accountId)) {
    exitLotsByAccount.set(accountId, []);
  }
}

function consumeExitLots(
  exitLots: Array<{ id: string; currency: Currency; date: string; remaining: number; basisValue: number }>,
  amount: number,
  currency: Currency
): { remaining: number; basisValue: number } {
  let remaining = amount;
  let basisValue = 0;
  for (const exitLot of exitLots) {
    if (exitLot.currency !== currency) {
      continue;
    }
    const matchedAmount = Math.min(exitLot.remaining, remaining);
    const matchedRatio = exitLot.remaining === 0 ? 0 : matchedAmount / exitLot.remaining;
    basisValue = roundRate(basisValue + exitLot.basisValue * matchedRatio);
    exitLot.remaining = roundRate(exitLot.remaining - matchedAmount);
    exitLot.basisValue = roundRate(exitLot.basisValue * (1 - matchedRatio));
    remaining = roundRate(remaining - matchedAmount);
  }
  return { remaining, basisValue };
}

function compareAccountInternalCashEvents(a: LedgerEvent, b: LedgerEvent, cashProductIds: Set<string>): number {
  return a.date.localeCompare(b.date) || accountInternalCashOrder(a, cashProductIds) - accountInternalCashOrder(b, cashProductIds) || a.id.localeCompare(b.id);
}

function accountInternalCashOrder(event: LedgerEvent, cashProductIds: Set<string>): number {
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
  if (type === 'sell' || type === 'redeem' || type === 'closed_position_summary') {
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

export function calculatePortfolioTwr(
  events: LedgerEvent[],
  endDate: string,
  fallback: number,
  fxRates: FxRate[],
  options: { cashProductIds?: Set<string> } = {}
): number {
  const scopedEvents = events.filter((event) => event.date <= endDate);
  const cashProductIds = options.cashProductIds ?? new Set<string>();
  const productCashFlows = calculateProductCashFlowOverrides(scopedEvents, fxRates, cashProductIds);
  const dates = [...new Set([...scopedEvents.map((event) => event.date), endDate])].sort();
  let anchorValue: number | undefined;
  let cashFlowSinceAnchor = 0;
  const periods: Array<{ startValue: number; endValueBeforeFlow: number }> = [];

  for (const date of dates) {
    const dayEvents = events.filter((event) => event.date === date);
    const hasValuationAnchor = date === endDate || dayEvents.some((event) => event.type === 'opening_position' || event.type === 'valuation' || event.type === 'position_reconciliation');
    if (anchorValue !== undefined) {
      cashFlowSinceAnchor += dayEvents.reduce(
        (sum, event) => sum + portfolioTwrCashFlow(event, fxRates, productCashFlows) + portfolioReconciliationAdjustment(event, scopedEvents, fxRates, productCashFlows),
        0
      );
    }
    if (hasValuationAnchor) {
      const nextValue = calculatePortfolioSummary(scopedEvents.filter((event) => event.date <= date), fxRates, date, { cashProductIds }).marketValue;
      if (anchorValue !== undefined) {
        const startValue = anchorValue + cashFlowSinceAnchor;
        if (startValue > 0) {
          periods.push({ startValue, endValueBeforeFlow: nextValue });
        }
      }
      anchorValue = nextValue;
      cashFlowSinceAnchor = 0;
    }
  }

  try {
    return roundRate(calculateTwr(periods));
  } catch {
    return fallback;
  }
}

function portfolioTwrCashFlow(event: LedgerEvent, fxRates: FxRate[], productCashFlows: ReturnType<typeof calculateProductCashFlowOverrides>): number {
  if (event.type === 'deposit') {
    return convertEventAmountToCny(event.amount ?? 0, event, fxRates);
  }
  if (event.type === 'withdrawal') {
    return -1 * productCashFlows.withdrawals.get(event.id)!;
  }
  if (event.type === 'buy') {
    return productCashFlows.buys.get(event.id)!;
  }
  if (event.type === 'opening_position') {
    return convertEventAmountToCny(event.costBasis ?? event.marketValue ?? 0, event, fxRates);
  }
  if (event.type === 'closed_position_summary') {
    return convertEventAmountToCny(event.costBasis ?? 0, event, fxRates);
  }
  if (event.type === 'position_reconciliation') {
    return productCashFlows.reconciliations.get(event.id) ?? 0;
  }
  return 0;
}

function portfolioReconciliationAdjustment(event: LedgerEvent, events: LedgerEvent[], fxRates: FxRate[], productCashFlows: ReturnType<typeof calculateProductCashFlowOverrides>): number {
  if (event.type === 'position_reconciliation') {
    if (productCashFlows.reconciliations.has(event.id)) {
      return 0;
    }
    return calculateReconciliationAdjustmentCny(event, events, fxRates);
  }
  return 0;
}

function convertEventAmountToCny(amount: number, event: Pick<LedgerEvent, 'currency' | 'date'>, fxRates: FxRate[]): number {
  return convertToCny(amount, event.currency, event.date, fxRates).amount;
}

function roundRate(value: number): number {
  const rounded = Math.round((value + Number.EPSILON) * 10_000) / 10_000;
  return Object.is(rounded, -0) ? 0 : rounded;
}
