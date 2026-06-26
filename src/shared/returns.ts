export interface DatedCashFlow {
  date: string;
  amount: number;
}

export interface TwrPeriod {
  startValue: number;
  endValueBeforeFlow: number;
}

export function calculateXirr(cashFlows: DatedCashFlow[]): number {
  if (cashFlows.length < 2) {
    throw new Error('XIRR requires at least two cash flows');
  }

  const sorted = [...cashFlows].sort((a, b) => a.date.localeCompare(b.date));
  const start = Date.parse(`${sorted[0]!.date}T00:00:00.000Z`);
  const hasPositive = sorted.some((cashFlow) => cashFlow.amount > 0);
  const hasNegative = sorted.some((cashFlow) => cashFlow.amount < 0);
  if (!hasPositive || !hasNegative) {
    throw new Error('XIRR requires both positive and negative cash flows');
  }

  let low = -0.9999;
  let high = 10;
  for (let index = 0; index < 160; index += 1) {
    const mid = (low + high) / 2;
    const value = netPresentValue(sorted, start, mid);
    if (value > 0) {
      low = mid;
    } else {
      high = mid;
    }
  }

  return (low + high) / 2;
}

export function calculateTwr(periods: TwrPeriod[]): number {
  if (periods.length === 0) {
    throw new Error('TWR requires at least one valuation period');
  }

  return periods.reduce((growth, period) => {
    if (period.startValue === 0) {
      throw new Error('TWR period start value cannot be zero');
    }
    return growth * (period.endValueBeforeFlow / period.startValue);
  }, 1) - 1;
}

function netPresentValue(cashFlows: DatedCashFlow[], start: number, rate: number): number {
  return cashFlows.reduce((total, cashFlow) => {
    const date = Date.parse(`${cashFlow.date}T00:00:00.000Z`);
    const years = (date - start) / (365 * 24 * 60 * 60 * 1000);
    return total + cashFlow.amount / (1 + rate) ** years;
  }, 0);
}
