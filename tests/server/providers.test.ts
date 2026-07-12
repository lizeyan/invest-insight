// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { FrankfurterFxProvider, SavingsBondAnnouncementProvider, StooqBaselineProvider, createRealBaselineProvider, createRealProductValuationProvider } from '../../src/server/providers';

describe('real provider adapters', () => {
  it('fetches USD/CNY from Frankfurter without exposing secrets', async () => {
    const fetch = vi.fn(async () => jsonResponse({ rates: { CNY: 7.18 }, date: '2026-06-18' }));
    const provider = new FrankfurterFxProvider(fetch);

    const point = await provider.fetch('USD_CNY', '2026-06-18');

    expect(fetch).toHaveBeenCalledWith('https://api.frankfurter.app/2026-06-18?from=USD&to=CNY');
    expect(point).toEqual({
      id: 'USD_CNY:2026-06-18',
      kind: 'USD_CNY',
      source: 'Frankfurter',
      date: '2026-06-18',
      value: 7.18,
      currency: 'CNY',
      providerTimestamp: '2026-06-18T00:00:00.000Z',
      fallback: false
    });
  });

  it('falls back to requested FX date when Frankfurter omits response date', async () => {
    const provider = new FrankfurterFxProvider(async () => jsonResponse({ rates: { CNY: 7.18 } }));

    await expect(provider.fetch('USD_CNY', '2026-06-18')).resolves.toMatchObject({
      date: '2026-06-18'
    });
  });

  it('fetches index close values from Stooq CSV', async () => {
    const fetch = vi.fn(async () => textResponse('Date,Open,High,Low,Close,Volume\n2026-06-18,6100,6200,6000,6184.2,0\n'));
    const provider = new StooqBaselineProvider(fetch);

    const point = await provider.fetch('SP500_CLOSE', '2026-06-18');

    expect(fetch).toHaveBeenCalledWith('https://stooq.com/q/d/l/?s=%5Espx&d1=20260618&d2=20260618&i=d');
    expect(point).toMatchObject({
      id: 'SP500_CLOSE:2026-06-18',
      kind: 'SP500_CLOSE',
      source: 'Stooq',
      date: '2026-06-18',
      value: 6184.2,
      currency: 'USD',
      fallback: false
    });
  });

  it('fetches SSE50 and Nasdaq 100 close values from Stooq CSV', async () => {
    const fetch = vi.fn(async () => textResponse('Date,Open,High,Low,Close,Volume\n2026-06-18,100,110,90,108.5,0\n'));
    const provider = new StooqBaselineProvider(fetch);

    await expect(provider.fetch('SSE50_CLOSE', '2026-06-18')).resolves.toMatchObject({
      id: 'SSE50_CLOSE:2026-06-18',
      kind: 'SSE50_CLOSE',
      value: 108.5,
      currency: 'CNY'
    });
    await expect(provider.fetch('NASDAQ100_CLOSE', '2026-06-18')).resolves.toMatchObject({
      id: 'NASDAQ100_CLOSE:2026-06-18',
      kind: 'NASDAQ100_CLOSE',
      value: 108.5,
      currency: 'USD'
    });
    expect(fetch).toHaveBeenCalledWith('https://stooq.com/q/d/l/?s=000016.cn&d1=20260618&d2=20260618&i=d');
    expect(fetch).toHaveBeenCalledWith('https://stooq.com/q/d/l/?s=%5Endx&d1=20260618&d2=20260618&i=d');
  });

  it('fetches 5-year savings bond rates from announcement text', async () => {
    const html = '第三期储蓄国债（电子式）期限三年，票面年利率为1.63%；第四期储蓄国债（电子式）期限五年，票面年利率为1.70%。';
    const fetch = vi.fn(async () => textResponse(html));
    const provider = new SavingsBondAnnouncementProvider(fetch, 'https://www.boc.cn/pbservice/bi2/202606/t20260608_25671646.html');

    const point = await provider.fetch('CN_SAVINGS_BOND_5Y', '2026-06-18');

    expect(fetch).toHaveBeenCalledWith('https://www.boc.cn/pbservice/bi2/202606/t20260608_25671646.html');
    expect(point).toEqual({
      id: 'CN_SAVINGS_BOND_5Y:2026-06-18',
      kind: 'CN_SAVINGS_BOND_5Y',
      source: 'Savings bond announcement',
      date: '2026-06-18',
      value: 0.017,
      currency: 'CNY',
      providerTimestamp: '2026-06-18T00:00:00.000Z',
      fallback: false
    });
  });

  it('routes supported baseline kinds through real provider factory', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ rates: { CNY: 7.18 }, date: '2026-06-18' }))
      .mockResolvedValueOnce(textResponse('Date,Open,High,Low,Close,Volume\n2026-06-18,3900,4000,3800,3977.55,0\n'))
      .mockResolvedValueOnce(textResponse('Date,Open,High,Low,Close,Volume\n2026-06-18,2600,2700,2500,2650,0\n'))
      .mockResolvedValueOnce(textResponse('Date,Open,High,Low,Close,Volume\n2026-06-18,17900,18100,17800,18000,0\n'))
      .mockResolvedValueOnce(textResponse('第四期储蓄国债（电子式）期限五年，票面年利率为1.70%。'));
    const provider = createRealBaselineProvider(fetch);

    await expect(provider.fetch('USD_CNY', '2026-06-18')).resolves.toMatchObject({ kind: 'USD_CNY', value: 7.18 });
    await expect(provider.fetch('CSI300_CLOSE', '2026-06-18')).resolves.toMatchObject({ kind: 'CSI300_CLOSE', value: 3977.55 });
    await expect(provider.fetch('SSE50_CLOSE', '2026-06-18')).resolves.toMatchObject({ kind: 'SSE50_CLOSE', value: 2650 });
    await expect(provider.fetch('NASDAQ100_CLOSE', '2026-06-18')).resolves.toMatchObject({ kind: 'NASDAQ100_CLOSE', value: 18000 });
    await expect(provider.fetch('CN_SAVINGS_BOND_5Y', '2026-06-18')).resolves.toMatchObject({ kind: 'CN_SAVINGS_BOND_5Y', value: 0.017 });
  });

  it('fetches product valuations from Stooq and Eastmoney providers', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(textResponse('Date,Open,High,Low,Close,Volume\n2026-07-12,30,33,29,32.5,0\n'))
      .mockResolvedValueOnce(textResponse('<tr><td>2026-07-12</td><td>1.2345</td><td>1.2345</td></tr>', 200, 'text/html'));
    const provider = createRealProductValuationProvider(fetch);

    await expect(
      provider.fetch(
        { id: 'stock-001', accountId: 'broker', name: '招商银行', kind: 'stock', currency: 'CNY', status: 'open', code: '600036', market: 'SSE', valuationSource: 'auto', providerSymbol: 'SSE:600036' },
        '2026-07-12'
      )
    ).resolves.toMatchObject({ productId: 'stock-001', unitValue: 32.5, source: 'Stooq' });
    await expect(
      provider.fetch(
        { id: 'fund-001', accountId: 'fund-account', name: '基金', kind: 'off_exchange_fund', currency: 'CNY', status: 'open', code: '110020', market: 'CN_FUND', valuationSource: 'auto', providerSymbol: 'CN_FUND:110020' },
        '2026-07-12'
      )
    ).resolves.toMatchObject({ productId: 'fund-001', unitValue: 1.2345, source: 'Eastmoney Fund' });
    expect(fetch).toHaveBeenCalledWith('https://stooq.com/q/d/l/?s=600036.cn&d1=20260712&d2=20260712&i=d');
    expect(fetch).toHaveBeenCalledWith('https://fundf10.eastmoney.com/F10DataApi.aspx?type=lsjz&code=110020&sdate=2026-07-12&edate=2026-07-12&per=1');
  });

  it('maps other product markets and fails clearly on unsupported product provider payloads', async () => {
    const provider = createRealProductValuationProvider(async () => textResponse('Date,Open,High,Low,Close,Volume\n2026-07-12,1,2,1,1.8,0\n'));

    await expect(
      provider.fetch({ id: 'sz-etf', accountId: 'broker', name: '深市ETF', kind: 'exchange_traded_fund', currency: 'CNY', status: 'open', market: 'SZSE', valuationSource: 'auto', providerSymbol: 'SZSE:159941' }, '2026-07-12')
    ).resolves.toMatchObject({ unitValue: 1.8 });
    await expect(
      provider.fetch({ id: 'us-stock', accountId: 'broker', name: 'Apple', kind: 'stock', currency: 'USD', status: 'open', market: 'NASDAQ', valuationSource: 'auto', providerSymbol: 'NASDAQ:AAPL' }, '2026-07-12')
    ).resolves.toMatchObject({ unitValue: 1.8 });
    await expect(
      provider.fetch({ id: 'hk-stock', accountId: 'broker', name: '港股', kind: 'stock', currency: 'CNY', status: 'open', market: 'HKEX', valuationSource: 'auto', providerSymbol: 'HKEX:00700' }, '2026-07-12')
    ).resolves.toMatchObject({ unitValue: 1.8 });
    await expect(
      createRealProductValuationProvider(async () => textResponse('', 500)).fetch({ id: 'bad-fund', accountId: 'fund-account', name: '坏基金', kind: 'off_exchange_fund', currency: 'CNY', status: 'open', market: 'CN_FUND', valuationSource: 'auto', providerSymbol: 'CN_FUND:110020', code: '110020' }, '2026-07-12')
    ).rejects.toThrow('Eastmoney fund request failed');
    await expect(
      createRealProductValuationProvider(async () => textResponse('无净值')).fetch({ id: 'bad-fund', accountId: 'fund-account', name: '坏基金', kind: 'off_exchange_fund', currency: 'CNY', status: 'open', market: 'CN_FUND', valuationSource: 'auto', providerSymbol: 'CN_FUND:110020', code: '110020' }, '2026-07-12')
    ).rejects.toThrow('Eastmoney fund response did not include a unit value');
    await expect(
      provider.fetch({ id: 'no-code-fund', accountId: 'fund-account', name: '坏基金', kind: 'off_exchange_fund', currency: 'CNY', status: 'open', market: 'CN_FUND', valuationSource: 'auto', providerSymbol: 'CN_FUND:' }, '2026-07-12')
    ).rejects.toThrow('does not include a code');
    await expect(
      provider.fetch({ id: 'manual', accountId: 'bank', name: '手动产品', kind: 'bank_wealth', currency: 'CNY', status: 'open', market: 'BANK_MANUAL', valuationSource: 'manual' }, '2026-07-12')
    ).rejects.toThrow('Product provider does not support manual');
    await expect(
      provider.fetch({ id: 'unknown-market', accountId: 'broker', name: '未知市场', kind: 'stock', currency: 'CNY', status: 'open', market: 'MANUAL', valuationSource: 'auto', providerSymbol: 'MANUAL:ABC' }, '2026-07-12')
    ).rejects.toThrow('Product provider does not support MANUAL:ABC');
    await expect(
      createRealProductValuationProvider(async () => textResponse('', 500)).fetch({ id: 'bad-stock', accountId: 'broker', name: '坏股票', kind: 'stock', currency: 'CNY', status: 'open', market: 'SSE', valuationSource: 'auto', providerSymbol: 'SSE:600036' }, '2026-07-12')
    ).rejects.toThrow('Stooq product request failed');
  });

  it('fails clearly on provider HTTP or payload errors', async () => {
    await expect(new FrankfurterFxProvider(async () => jsonResponse({ error: 'bad' }, 500)).fetch('USD_CNY', '2026-06-18')).rejects.toThrow(
      'Frankfurter request failed'
    );
    await expect(new FrankfurterFxProvider(async () => jsonResponse({ rates: {} })).fetch('USD_CNY', '2026-06-18')).rejects.toThrow(
      'Frankfurter response did not include CNY rate'
    );
    await expect(new FrankfurterFxProvider(async () => jsonResponse({ rates: { CNY: 7 } })).fetch('CSI300_CLOSE', '2026-06-18')).rejects.toThrow(
      'Frankfurter does not support CSI300_CLOSE'
    );
    await expect(new StooqBaselineProvider(async () => textResponse('', 500)).fetch('SP500_CLOSE', '2026-06-18')).rejects.toThrow('Stooq request failed');
    await expect(new StooqBaselineProvider(async () => textResponse('')).fetch('USD_CNY', '2026-06-18')).rejects.toThrow('Stooq does not support USD_CNY');
    await expect(new StooqBaselineProvider(async () => textResponse('Date,Open,High,Low,Close,Volume\n')).fetch('SP500_CLOSE', '2026-06-18')).rejects.toThrow(
      'Stooq response did not include a close value'
    );
    await expect(new SavingsBondAnnouncementProvider(async () => textResponse('', 500)).fetch('CN_SAVINGS_BOND_5Y', '2026-06-18')).rejects.toThrow(
      'Savings bond announcement request failed'
    );
    await expect(new SavingsBondAnnouncementProvider(async () => textResponse('三年期票面年利率为1.63%')).fetch('CN_SAVINGS_BOND_5Y', '2026-06-18')).rejects.toThrow(
      'Savings bond announcement did not include a 5-year coupon rate'
    );
    await expect(new SavingsBondAnnouncementProvider(async () => textResponse('五年期票面年利率为1.70%')).fetch('USD_CNY', '2026-06-18')).rejects.toThrow(
      'Savings bond provider does not support USD_CNY'
    );
  });
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function textResponse(text: string, status = 200, contentType = 'text/csv'): Response {
  return new Response(text, {
    status,
    headers: { 'content-type': contentType }
  });
}
