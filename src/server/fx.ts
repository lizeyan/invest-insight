import type { FxRate } from '../shared/ledger';
import type { LedgerEvent } from '../shared/ledger';
import type { BaselineDataPointRecord } from './database';

export function fxRatesFromBaselineDataPoints(
  points: BaselineDataPointRecord[],
  options: { events?: LedgerEvent[]; asOfDate?: string } = {}
): FxRate[] {
  const rates: FxRate[] = points
    .filter((point) => point.kind === 'USD_CNY')
    .map((point) => ({
      date: point.date,
      from: 'USD',
      to: 'CNY',
      rate: point.value,
      source: point.source,
      ...(point.fallback ? { fallback: true } : {})
    }));

  const requiredDates = new Set([
    ...(options.asOfDate ? [options.asOfDate] : []),
    ...(options.events ?? [])
      .filter((event) => event.currency === 'USD')
      .map((event) => event.date)
  ]);
  for (const date of [...requiredDates].sort()) {
    if (!hasPriorRate(rates, date)) {
      rates.push({
        date,
        from: 'USD',
        to: 'CNY',
        rate: 0,
        source: 'missing_fx_rate',
        fallback: true
      });
    }
  }

  return rates.sort((a, b) => a.date.localeCompare(b.date));
}

function hasPriorRate(rates: FxRate[], date: string): boolean {
  return rates.some((rate) => rate.from === 'USD' && rate.to === 'CNY' && rate.date <= date);
}
