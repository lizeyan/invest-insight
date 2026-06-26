import { describe, expect, it } from 'vitest';
import { parseClosedPositionSummaryCsv, parseOpeningPositionCsv } from '../../src/shared/imports';

describe('opening position import parsing', () => {
  it('reports an empty CSV file', () => {
    expect(parseOpeningPositionCsv('')).toEqual({
      events: [],
      products: [],
      errors: [{ row: 1, field: 'header', message: 'CSV 不能为空' }]
    });
    expect(parseClosedPositionSummaryCsv('')).toEqual({
      events: [],
      products: [],
      errors: [{ row: 1, field: 'header', message: 'CSV 不能为空' }]
    });
  });

  it('reports missing required columns', () => {
    expect(parseOpeningPositionCsv('accountId,productId\nfund-account,fund-001')).toEqual({
      events: [],
      products: [],
      errors: [
        { row: 1, field: 'productName', message: '缺少列 productName' },
        { row: 1, field: 'date', message: '缺少列 date' },
        { row: 1, field: 'currency', message: '缺少列 currency' },
        { row: 1, field: 'quantity', message: '缺少列 quantity' },
        { row: 1, field: 'marketValue', message: '缺少列 marketValue' },
        { row: 1, field: 'costBasis', message: '缺少列 costBasis' }
      ]
    });
  });

  it('keeps commas inside quoted values', () => {
    const result = parseOpeningPositionCsv(
      [
        'accountId,productId,productName,date,currency,quantity,marketValue,costBasis',
        'fund-account,fund-quoted,"沪深300,指数基金",2026-06-18,CNY,100,3000,2600'
      ].join('\n')
    );

    expect(result.errors).toEqual([]);
    expect(result.events).toMatchObject([{ productId: 'fund-quoted', marketValue: 3000 }]);
    expect(result.products).toMatchObject([{ id: 'fund-quoted', name: '沪深300,指数基金', status: 'open' }]);
  });

  it('accepts UTF-8 BOM headers from spreadsheet CSV exports', () => {
    const result = parseOpeningPositionCsv(
      [
        '\uFEFFaccountId,productId,productName,date,currency,quantity,marketValue,costBasis',
        'fund-account,fund-bom,Excel导出基金,2026-06-18,CNY,100,3000,2600'
      ].join('\n')
    );

    expect(result.errors).toEqual([]);
    expect(result.events).toMatchObject([
      {
        id: 'opening:fund-bom:2026-06-18',
        accountId: 'fund-account',
        productId: 'fund-bom',
        marketValue: 3000,
        costBasis: 2600
      }
    ]);
    expect(result.products).toMatchObject([{ id: 'fund-bom', name: 'Excel导出基金' }]);
  });

  it('uses empty trailing cost basis cells as market-value-only warnings', () => {
    const result = parseOpeningPositionCsv(
      [
        'accountId,productId,productName,date,currency,quantity,marketValue,costBasis',
        'fund-account,fund-short,短行基金,2026-06-18,CNY,100,3000'
      ].join('\n')
    );

    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([
      {
        row: 2,
        field: 'costBasis',
        message: '缺失成本，将以 market_value_only 导入，收益只保证建账后精确'
      }
    ]);
    expect(result.events).toMatchObject([{ productId: 'fund-short', dataQuality: 'market_value_only' }]);
  });

  it('parses CSV rows into opening_position events', () => {
    const result = parseOpeningPositionCsv(
      [
        'accountId,productId,productName,date,currency,quantity,marketValue,costBasis',
        'fund-account,fund-003,沪深300指数基金,2026-06-18,CNY,100,3000,2600',
        'usd-account,usd-bond,美元固收,2026-06-18,USD,12,1200,1000'
      ].join('\n')
    );

    expect(result.errors).toEqual([]);
    expect(result.events).toMatchObject([
      {
        id: 'opening:fund-003:2026-06-18',
        type: 'opening_position',
        accountId: 'fund-account',
        productId: 'fund-003',
        currency: 'CNY',
        quantity: 100,
        marketValue: 3000,
        costBasis: 2600,
        dataQuality: 'opening_cost_known'
      },
      {
        id: 'opening:usd-bond:2026-06-18',
        currency: 'USD',
        costBasis: 1000
      }
    ]);
  });

  it('uses optional productKind when parsing opening-position products', () => {
    const result = parseOpeningPositionCsv(
      [
        'accountId,productId,productName,productKind,date,currency,quantity,marketValue,costBasis',
        'broker,stock-001,贵州茅台,stock,2026-06-18,CNY,100,150000,120000',
        'broker,etf-001,沪深300ETF,exchange_traded_fund,2026-06-18,CNY,1000,4500,4200',
        'bank,wealth-001,稳健理财,bank_wealth,2026-06-18,CNY,1,10000,10000'
      ].join('\n')
    );

    expect(result.errors).toEqual([]);
    expect(result.products).toMatchObject([
      { id: 'stock-001', kind: 'stock' },
      { id: 'etf-001', kind: 'exchange_traded_fund' },
      { id: 'wealth-001', kind: 'bank_wealth' }
    ]);
  });

  it('allows bank wealth opening rows without quantity', () => {
    const result = parseOpeningPositionCsv(
      [
        'accountId,productId,productName,productKind,date,currency,quantity,marketValue,costBasis',
        'bank,wealth-001,稳健理财,bank_wealth,2026-06-18,CNY,,10000,10000'
      ].join('\n')
    );

    expect(result.errors).toEqual([]);
    expect(result.products).toMatchObject([{ id: 'wealth-001', kind: 'bank_wealth' }]);
    expect(result.events).toMatchObject([
      {
        id: 'opening:wealth-001:2026-06-18',
        productId: 'wealth-001',
        marketValue: 10000,
        costBasis: 10000,
        dataQuality: 'opening_cost_known'
      }
    ]);
    expect(result.events[0]).not.toHaveProperty('quantity');
  });

  it('allows cash opening rows without quantity', () => {
    const result = parseOpeningPositionCsv(
      [
        'accountId,productId,productName,productKind,date,currency,quantity,marketValue,costBasis',
        'cash-account,cash-cny,账户现金,cash,2026-06-18,CNY,,5000,5000'
      ].join('\n')
    );

    expect(result.errors).toEqual([]);
    expect(result.products).toMatchObject([{ id: 'cash-cny', kind: 'cash' }]);
    expect(result.events).toMatchObject([
      {
        id: 'opening:cash-cny:2026-06-18',
        productId: 'cash-cny',
        marketValue: 5000,
        costBasis: 5000
      }
    ]);
    expect(result.events[0]).not.toHaveProperty('quantity');
  });

  it('treats cash opening rows without cost as known-cost cash balances', () => {
    const result = parseOpeningPositionCsv(
      [
        'accountId,productId,productName,productKind,date,currency,quantity,marketValue,costBasis',
        'cash-account,cash-no-cost,账户现金,cash,2026-06-18,CNY,,5000,'
      ].join('\n')
    );

    expect(result.errors).toEqual([]);
    expect(result.warnings).toBeUndefined();
    expect(result.events).toMatchObject([
      {
        id: 'opening:cash-no-cost:2026-06-18',
        productId: 'cash-no-cost',
        marketValue: 5000,
        costBasis: 5000,
        dataQuality: 'opening_cost_known'
      }
    ]);
  });

  it('reports invalid optional productKind values', () => {
    const result = parseOpeningPositionCsv(
      [
        'accountId,productId,productName,productKind,date,currency,quantity,marketValue,costBasis',
        'broker,crypto-001,加密产品,crypto,2026-06-18,CNY,100,3000,2600'
      ].join('\n')
    );

    expect(result.events).toEqual([]);
    expect(result.products).toEqual([]);
    expect(result.errors).toEqual([{ row: 2, field: 'productKind', message: 'productKind 不支持' }]);
  });

  it('allows market-value-only opening rows and reports missing cost as a preview warning', () => {
    const result = parseOpeningPositionCsv(
      [
        'accountId,productId,productName,date,currency,quantity,marketValue,costBasis',
        'fund-account,fund-market-only,只知道市值基金,2026-06-18,CNY,100,3000,'
      ].join('\n')
    );

    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([
      {
        row: 2,
        field: 'costBasis',
        message: '缺失成本，将以 market_value_only 导入，收益只保证建账后精确'
      }
    ]);
    expect(result.events).toMatchObject([
      {
        id: 'opening:fund-market-only:2026-06-18',
        productId: 'fund-market-only',
        marketValue: 3000,
        dataQuality: 'market_value_only'
      }
    ]);
    expect(result.events[0]).not.toHaveProperty('costBasis');
  });

  it('reports actionable errors for missing required numeric values', () => {
    const result = parseOpeningPositionCsv(
      [
        'accountId,productId,productName,date,currency,quantity,marketValue,costBasis',
        'fund-account,fund-003,沪深300指数基金,2026-06-18,CNY,,3000,2600',
        'fund-account,fund-004,中证500指数基金,2026-06-18,CNY,100,abc,2600'
      ].join('\n')
    );

    expect(result.events).toEqual([]);
    expect(result.errors).toEqual([
      { row: 2, field: 'quantity', message: 'quantity 必须是数字' },
      { row: 3, field: 'marketValue', message: 'marketValue 必须是数字' }
    ]);
  });

  it('rejects negative numeric values during CSV preview', () => {
    const opening = parseOpeningPositionCsv(
      [
        'accountId,productId,productName,date,currency,quantity,marketValue,costBasis',
        'fund-account,fund-negative-quantity,负份额基金,2026-06-18,CNY,-1,3000,2600',
        'fund-account,fund-negative-value,负市值基金,2026-06-18,CNY,100,-3000,2600',
        'fund-account,fund-negative-cost,负成本基金,2026-06-18,CNY,100,3000,-2600'
      ].join('\n')
    );
    const closed = parseClosedPositionSummaryCsv(
      [
        'accountId,productId,productName,closedDate,currency,proceeds,costBasis',
        'fund-account,closed-negative-proceeds,负到账基金,2026-06-18,CNY,-1000,800',
        'fund-account,closed-negative-cost,负成本基金,2026-06-18,CNY,1000,-800'
      ].join('\n')
    );

    expect(opening.events).toEqual([]);
    expect(opening.errors).toEqual([
      { row: 2, field: 'quantity', message: 'quantity 不能为负数' },
      { row: 3, field: 'marketValue', message: 'marketValue 不能为负数' },
      { row: 4, field: 'costBasis', message: 'costBasis 不能为负数' }
    ]);
    expect(closed.events).toEqual([]);
    expect(closed.errors).toEqual([
      { row: 2, field: 'proceeds', message: 'proceeds 不能为负数' },
      { row: 3, field: 'costBasis', message: 'costBasis 不能为负数' }
    ]);
  });

  it('reports actionable errors for missing required text, date, and currency values', () => {
    const result = parseOpeningPositionCsv(
      [
        'accountId,productId,productName,date,currency,quantity,marketValue,costBasis',
        ',fund-missing-account,缺账号基金,2026-06-18,CNY,100,3000,2600',
        'fund-account,,缺产品代码基金,2026-06-18,CNY,100,3000,2600',
        'fund-account,fund-missing-name,,2026-06-18,CNY,100,3000,2600',
        'fund-account,fund-bad-date-format,坏日期格式基金,bad-date,CNY,100,3000,2600',
        'fund-account,fund-bad-date,坏日期基金,2026-02-31,CNY,100,3000,2600',
        'fund-account,fund-bad-currency,坏币种基金,2026-06-18,EUR,100,3000,2600'
      ].join('\n')
    );

    expect(result.events).toEqual([]);
    expect(result.products).toEqual([]);
    expect(result.errors).toEqual([
      { row: 2, field: 'accountId', message: 'accountId 不能为空' },
      { row: 3, field: 'productId', message: 'productId 不能为空' },
      { row: 4, field: 'productName', message: 'productName 不能为空' },
      { row: 5, field: 'date', message: 'date 必须是有效日期' },
      { row: 6, field: 'date', message: 'date 必须是有效日期' },
      { row: 7, field: 'currency', message: 'currency 只支持 CNY 或 USD' }
    ]);
  });
});

describe('closed position summary import parsing', () => {
  it('parses closed-product CSV rows into closed_position_summary events', () => {
    const result = parseClosedPositionSummaryCsv(
      [
        'accountId,productId,productName,closedDate,currency,proceeds,costBasis',
        'fund-account,short-bond,短债基金A,2025-12-28,CNY,82180,80000',
        'usd-account,usd-closed,美元产品,2025-10-01,USD,1200,1000'
      ].join('\n')
    );

    expect(result.errors).toEqual([]);
    expect(result.events).toMatchObject([
      {
        id: 'closed-summary:short-bond:2025-12-28',
        date: '2025-12-28',
        type: 'closed_position_summary',
        accountId: 'fund-account',
        productId: 'short-bond',
        currency: 'CNY',
        amount: 82180,
        costBasis: 80000,
        reason: '建账前已清仓收益汇总'
      },
      {
        id: 'closed-summary:usd-closed:2025-10-01',
        currency: 'USD',
        amount: 1200,
        costBasis: 1000
      }
    ]);
  });

  it('uses optional productKind when parsing closed-position summary products', () => {
    const result = parseClosedPositionSummaryCsv(
      [
        'accountId,productId,productName,productKind,closedDate,currency,proceeds,costBasis',
        'broker,stock-closed,历史股票,stock,2025-12-28,CNY,1200,1000'
      ].join('\n')
    );

    expect(result.errors).toEqual([]);
    expect(result.products).toMatchObject([{ id: 'stock-closed', kind: 'stock', status: 'closed' }]);
  });

  it('reports actionable errors for closed-product CSV rows', () => {
    const result = parseClosedPositionSummaryCsv(
      [
        'accountId,productId,productName,closedDate,currency,proceeds,costBasis',
        'fund-account,short-bond,短债基金A,2025-12-28,CNY,,80000',
        'fund-account,short-bond2,短债基金B,2025-12-28,CNY,82180,abc'
      ].join('\n')
    );

    expect(result.events).toEqual([]);
    expect(result.errors).toEqual([
      { row: 2, field: 'proceeds', message: 'proceeds 必须是数字' },
      { row: 3, field: 'costBasis', message: 'costBasis 必须是数字' }
    ]);
  });

  it('reports actionable errors for missing closed-summary text, date, and currency values', () => {
    const result = parseClosedPositionSummaryCsv(
      [
        'accountId,productId,productName,closedDate,currency,proceeds,costBasis',
        ',short-bond,短债基金A,2025-12-28,CNY,82180,80000',
        'fund-account,,短债基金B,2025-12-28,CNY,82180,80000',
        'fund-account,short-bond-c,,2025-12-28,CNY,82180,80000',
        'fund-account,short-bond-d,短债基金D,2025-02-31,CNY,82180,80000',
        'fund-account,short-bond-e,短债基金E,2025-12-28,EUR,82180,80000'
      ].join('\n')
    );

    expect(result.events).toEqual([]);
    expect(result.products).toEqual([]);
    expect(result.errors).toEqual([
      { row: 2, field: 'accountId', message: 'accountId 不能为空' },
      { row: 3, field: 'productId', message: 'productId 不能为空' },
      { row: 4, field: 'productName', message: 'productName 不能为空' },
      { row: 5, field: 'closedDate', message: 'closedDate 必须是有效日期' },
      { row: 6, field: 'currency', message: 'currency 只支持 CNY 或 USD' }
    ]);
  });
});
