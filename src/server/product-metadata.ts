import type { ProductKind } from './database';

type ProductMarket = 'CN_FUND' | 'SSE' | 'SZSE' | 'HKEX' | 'NASDAQ' | 'NYSE' | 'BANK_MANUAL' | 'MANUAL';
type ValuationSource = 'auto' | 'manual';

export interface ProductMetadataRecord {
  code: string;
  name: string;
  kind: ProductKind;
  market: ProductMarket;
  valuationSource: ValuationSource;
}

function bankWealth(code: string, name: string): ProductMetadataRecord {
  return { code, name, kind: 'bank_wealth', market: 'BANK_MANUAL', valuationSource: 'manual' };
}

const productMetadataCatalog: ProductMetadataRecord[] = [
  { code: '110020', name: '易方达沪深300ETF联接A', kind: 'off_exchange_fund', market: 'CN_FUND', valuationSource: 'auto' },
  { code: '510300', name: '华泰柏瑞沪深300ETF', kind: 'exchange_traded_fund', market: 'SSE', valuationSource: 'auto' },
  { code: '510880', name: '华泰柏瑞红利ETF', kind: 'exchange_traded_fund', market: 'SSE', valuationSource: 'auto' },
  { code: '513100', name: '国泰纳斯达克100ETF', kind: 'exchange_traded_fund', market: 'SSE', valuationSource: 'auto' },
  { code: '159915', name: '易方达创业板ETF', kind: 'exchange_traded_fund', market: 'SZSE', valuationSource: 'auto' },
  { code: '159919', name: '嘉实沪深300ETF', kind: 'exchange_traded_fund', market: 'SZSE', valuationSource: 'auto' },
  { code: '600519', name: '贵州茅台', kind: 'stock', market: 'SSE', valuationSource: 'auto' },
  { code: 'AAPL', name: 'Apple', kind: 'stock', market: 'NASDAQ', valuationSource: 'auto' },
  bankWealth('103554', '招商理财招运添进一个月持有期'),
  bankWealth('107501', '招商理财丰和信用精选3个月'),
  bankWealth('107580A', '招银理财招睿丰和100天持有期4号'),
  bankWealth('110401', '招银理财招睿日开一个月滚动持有'),
  bankWealth('301007', '招银理财招睿青葵半年开7A'),
  bankWealth('508101', '招银理财招睿安心优选增益14个月持有'),
  bankWealth('6933A', '招银理财美元天添金进取型现金A'),
  bankWealth('8288', '招银理财招盈开鑫宝A'),
  bankWealth('8920', '朝朝宝'),
  bankWealth('8921', '朝朝宝'),
  bankWealth('8922', '朝朝宝'),
  bankWealth('8924', '朝朝宝'),
  bankWealth('8926', '朝朝宝'),
  bankWealth('8927', '朝朝宝'),
  bankWealth('8928', '朝朝宝'),
  bankWealth('8929', '朝朝宝'),
  bankWealth('8944', '招银理财日月金4号'),
  bankWealth('8971', '招银理财日月金31号'),
  bankWealth('GD040202', '光大理财阳光金乐享天天添7天持有D'),
  bankWealth('JX040204', '建信理财嘉鑫固收最低持有14天'),
  bankWealth('PA030107', '天天成长3号9期')
];

const productMetadataByCode = new Map(productMetadataCatalog.map((metadata) => [metadata.code, metadata]));

export function lookupProductMetadataByCode(rawCode: string): ProductMetadataRecord | undefined {
  const code = normalizeProductMetadataCode(rawCode);
  return code === undefined ? undefined : productMetadataByCode.get(code);
}

export function normalizeProductMetadataCode(rawCode: string): string | undefined {
  const compactCode = rawCode.trim().toUpperCase().replace(/\s+/g, '');
  if (compactCode === '') {
    return undefined;
  }
  const [, symbolAfterMarketPrefix] = compactCode.match(/^(?:SSE|SZSE|SH|SZ|NASDAQ|NYSE):?(.+)$/) ?? [];
  return symbolAfterMarketPrefix ?? compactCode;
}
