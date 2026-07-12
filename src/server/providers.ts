import type { BaselineDataPointRecord, ProductRecord } from './database';
import type { BaselineProvider, ProductValuationProvider } from './jobs';

type FetchLike = (url: string) => Promise<Response>;

const stooqSymbols: Record<'SSE50_CLOSE' | 'CSI300_CLOSE' | 'SP500_CLOSE' | 'NASDAQ100_CLOSE', string> = {
  SSE50_CLOSE: '000016.cn',
  CSI300_CLOSE: '000300.cn',
  SP500_CLOSE: '^spx',
  NASDAQ100_CLOSE: '^ndx'
};
const stooqKinds = Object.keys(stooqSymbols) as Array<keyof typeof stooqSymbols>;
const defaultSavingsBondAnnouncementUrl = 'https://www.boc.cn/pbservice/bi2/202606/t20260608_25671646.html';

export class FrankfurterFxProvider {
  constructor(private readonly fetchImpl: FetchLike = fetch) {}

  async fetch(kind: BaselineDataPointRecord['kind'], date: string): Promise<BaselineDataPointRecord> {
    if (kind !== 'USD_CNY') {
      throw new Error(`Frankfurter does not support ${kind}`);
    }

    const url = `https://api.frankfurter.app/${date}?from=USD&to=CNY`;
    const response = await this.fetchImpl(url);
    if (!response.ok) {
      throw new Error(`Frankfurter request failed: ${response.status}`);
    }
    const body = (await response.json()) as { rates?: { CNY?: number }; date?: string };
    const value = body.rates?.CNY;
    if (typeof value !== 'number') {
      throw new Error('Frankfurter response did not include CNY rate');
    }

    return {
      id: `${kind}:${date}`,
      kind,
      source: 'Frankfurter',
      date: body.date ?? date,
      value,
      currency: 'CNY',
      providerTimestamp: `${date}T00:00:00.000Z`,
      fallback: false
    };
  }
}

export class StooqBaselineProvider {
  constructor(private readonly fetchImpl: FetchLike = fetch) {}

  async fetch(kind: BaselineDataPointRecord['kind'], date: string): Promise<BaselineDataPointRecord> {
    if (!stooqKinds.includes(kind as keyof typeof stooqSymbols)) {
      throw new Error(`Stooq does not support ${kind}`);
    }

    const encodedSymbol = encodeURIComponent(stooqSymbols[kind as keyof typeof stooqSymbols]);
    const compactDate = date.replaceAll('-', '');
    const url = `https://stooq.com/q/d/l/?s=${encodedSymbol}&d1=${compactDate}&d2=${compactDate}&i=d`;
    const response = await this.fetchImpl(url);
    if (!response.ok) {
      throw new Error(`Stooq request failed: ${response.status}`);
    }

    const close = parseStooqClose(await response.text());
    return {
      id: `${kind}:${date}`,
      kind,
      source: 'Stooq',
      date,
      value: close,
      currency: kind === 'SP500_CLOSE' || kind === 'NASDAQ100_CLOSE' ? 'USD' : 'CNY',
      providerTimestamp: `${date}T15:00:00.000Z`,
      fallback: false
    };
  }
}

export class SavingsBondAnnouncementProvider {
  constructor(
    private readonly fetchImpl: FetchLike = fetch,
    private readonly announcementUrl = process.env.CN_SAVINGS_BOND_ANNOUNCEMENT_URL ?? defaultSavingsBondAnnouncementUrl
  ) {}

  async fetch(kind: BaselineDataPointRecord['kind'], date: string): Promise<BaselineDataPointRecord> {
    if (kind !== 'CN_SAVINGS_BOND_5Y') {
      throw new Error(`Savings bond provider does not support ${kind}`);
    }

    const response = await this.fetchImpl(this.announcementUrl);
    if (!response.ok) {
      throw new Error(`Savings bond announcement request failed: ${response.status}`);
    }
    const rate = parseFiveYearSavingsBondRate(await response.text());

    return {
      id: `${kind}:${date}`,
      kind,
      source: 'Savings bond announcement',
      date,
      value: rate,
      currency: 'CNY',
      providerTimestamp: `${date}T00:00:00.000Z`,
      fallback: false
    };
  }
}

export function createRealBaselineProvider(fetchImpl: FetchLike = fetch): BaselineProvider {
  const frankfurter = new FrankfurterFxProvider(fetchImpl);
  const stooq = new StooqBaselineProvider(fetchImpl);
  const savingsBond = new SavingsBondAnnouncementProvider(fetchImpl);

  return {
    async fetch(kind, date) {
      if (kind === 'USD_CNY') {
        return frankfurter.fetch(kind, date);
      }
      if (stooqKinds.includes(kind as keyof typeof stooqSymbols)) {
        return stooq.fetch(kind, date);
      }
      return savingsBond.fetch(kind, date);
    }
  };
}

export function createRealProductValuationProvider(fetchImpl: FetchLike = fetch): ProductValuationProvider {
  return {
    async fetch(product: ProductRecord, date: string) {
      if (product.market === 'CN_FUND') {
        return fetchEastmoneyFundValuation(product, date, fetchImpl);
      }
      const symbol = stooqProductSymbol(product);
      if (symbol === undefined) {
        throw new Error(`Product provider does not support ${product.providerSymbol ?? product.id}`);
      }
      const compactDate = date.replaceAll('-', '');
      const response = await fetchImpl(`https://stooq.com/q/d/l/?s=${encodeURIComponent(symbol)}&d1=${compactDate}&d2=${compactDate}&i=d`);
      if (!response.ok) {
        throw new Error(`Stooq product request failed: ${response.status}`);
      }
      const close = parseStooqClose(await response.text());
      return {
        productId: product.id,
        date,
        unitValue: close,
        currency: product.currency,
        source: 'Stooq',
        providerTimestamp: `${date}T15:00:00.000Z`,
        fallback: false
      };
    }
  };
}

async function fetchEastmoneyFundValuation(product: ProductRecord, date: string, fetchImpl: FetchLike) {
  const code = product.code?.trim();
  if (!code) {
    throw new Error(`Fund product ${product.id} does not include a code`);
  }
  const url = `https://fundf10.eastmoney.com/F10DataApi.aspx?type=lsjz&code=${encodeURIComponent(code)}&sdate=${date}&edate=${date}&per=1`;
  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new Error(`Eastmoney fund request failed: ${response.status}`);
  }
  const unitValue = parseEastmoneyFundUnitValue(await response.text(), date);
  return {
    productId: product.id,
    date,
    unitValue,
    currency: product.currency,
    source: 'Eastmoney Fund',
    providerTimestamp: `${date}T15:00:00.000Z`,
    fallback: false
  };
}

function stooqProductSymbol(product: ProductRecord): string | undefined {
  const [market, rawSymbol] = product.providerSymbol?.split(':') ?? [];
  const symbol = rawSymbol?.trim().toLowerCase();
  if (!market || !symbol) {
    return undefined;
  }
  if (market === 'SSE' || market === 'SZSE') {
    return `${symbol}.cn`;
  }
  if (market === 'NASDAQ' || market === 'NYSE') {
    return `${symbol}.us`;
  }
  if (market === 'HKEX') {
    return `${symbol}.hk`;
  }
  return undefined;
}

function parseEastmoneyFundUnitValue(text: string, date: string): number {
  const compact = text.replace(/\s+/g, ' ');
  const rowPattern = new RegExp(`${date}[^<]*</td>\\s*<td[^>]*>([0-9]+(?:\\.[0-9]+)?)`);
  const rowMatch = compact.match(rowPattern);
  const genericMatch = compact.match(/<td[^>]*>([0-9]+(?:\.[0-9]+)?)<\/td>/);
  const value = Number(rowMatch?.[1] ?? genericMatch?.[1]);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error('Eastmoney fund response did not include a unit value');
  }
  return value;
}

function parseFiveYearSavingsBondRate(text: string): number {
  const compact = text.replace(/\s+/g, '');
  const match = compact.match(/(?:五年|5年|期限五年)[^。；;]*?票面年利率为?([0-9]+(?:\.[0-9]+)?)%/);
  if (!match?.[1]) {
    throw new Error('Savings bond announcement did not include a 5-year coupon rate');
  }
  return Number(match[1]) / 100;
}

function parseStooqClose(csv: string): number {
  const [, firstRow] = csv.trim().split(/\r?\n/);
  const close = Number(firstRow?.split(',')[4]);
  if (!Number.isFinite(close)) {
    throw new Error('Stooq response did not include a close value');
  }
  return close;
}
