import type { Currency, LedgerEvent } from './ledger';

export type ImportedProductKind = 'bank_wealth' | 'off_exchange_fund' | 'exchange_traded_fund' | 'stock' | 'cash';

export interface ImportedProductRecord {
  id: string;
  accountId: string;
  name: string;
  kind: ImportedProductKind;
  currency: Currency;
  status: 'open' | 'closed';
}

export interface ImportError {
  row: number;
  field: string;
  message: string;
}

export interface OpeningPositionImportResult {
  events: LedgerEvent[];
  products: ImportedProductRecord[];
  errors: ImportError[];
  warnings?: ImportError[];
}

type OpeningPositionCsvRow = {
  accountId: string;
  productId: string;
  productName: string;
  productKind?: string;
  date: string;
  currency: Currency;
  quantity: string;
  marketValue: string;
  costBasis: string;
};

type ClosedPositionSummaryCsvRow = {
  accountId: string;
  productId: string;
  productName: string;
  productKind?: string;
  closedDate: string;
  currency: Currency;
  proceeds: string;
  costBasis: string;
};

const requiredColumns = [
  'accountId',
  'productId',
  'productName',
  'date',
  'currency',
  'quantity',
  'marketValue',
  'costBasis'
] as const;

const closedSummaryRequiredColumns = [
  'accountId',
  'productId',
  'productName',
  'closedDate',
  'currency',
  'proceeds',
  'costBasis'
] as const;

const productKinds: ImportedProductKind[] = ['bank_wealth', 'off_exchange_fund', 'exchange_traded_fund', 'stock', 'cash'];
const currencies: Currency[] = ['CNY', 'USD'];

export function parseOpeningPositionCsv(input: string): OpeningPositionImportResult {
  return parseCsv(
    input,
    requiredColumns,
    (row: OpeningPositionCsvRow) => {
      const costBasis = row.costBasis.trim() === '' ? cashCostBasisFallback(row) : Number(row.costBasis);
      const quantity = row.quantity.trim() === '' ? undefined : Number(row.quantity);
      return {
        id: `opening:${row.productId}:${row.date}`,
        date: row.date,
        type: 'opening_position',
        accountId: row.accountId,
        productId: row.productId,
        currency: row.currency,
        ...(quantity === undefined ? {} : { quantity }),
        marketValue: Number(row.marketValue),
        ...(costBasis === undefined ? {} : { costBasis }),
        dataQuality: costBasis === undefined ? 'market_value_only' : 'opening_cost_known'
      };
    },
    { optionalNumericFields: ['costBasis'] }
  );
}

export function parseClosedPositionSummaryCsv(input: string): OpeningPositionImportResult {
  return parseCsv(input, closedSummaryRequiredColumns, (row: ClosedPositionSummaryCsvRow) => ({
    id: `closed-summary:${row.productId}:${row.closedDate}`,
    date: row.closedDate,
    type: 'closed_position_summary',
    accountId: row.accountId,
    productId: row.productId,
    currency: row.currency,
    amount: Number(row.proceeds),
    costBasis: Number(row.costBasis),
    reason: '建账前已清仓收益汇总'
  }));
}

function parseCsv<Row extends Record<string, string>>(
  input: string,
  required: readonly string[],
  toEvent: (row: Row) => LedgerEvent,
  options: { optionalNumericFields?: string[] } = {}
): OpeningPositionImportResult {
  const lines = input
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const [headerLine, ...dataLines] = lines;

  if (!headerLine) {
    return { events: [], products: [], errors: [{ row: 1, field: 'header', message: 'CSV 不能为空' }] };
  }

  const headers = splitCsvLine(headerLine);
  const errors: ImportError[] = [];
  const warnings: ImportError[] = [];
  const events: LedgerEvent[] = [];
  const optionalNumericFields = new Set(options.optionalNumericFields ?? []);

  for (const column of required) {
    if (!headers.includes(column)) {
      errors.push({ row: 1, field: column, message: `缺少列 ${column}` });
    }
  }
  if (errors.length > 0) {
    return { events: [], products: [], errors };
  }

  dataLines.forEach((line, index) => {
    const rowNumber = index + 2;
    const row = toRow<Row>(headers, splitCsvLine(line));
    const rowErrors = validateRow(row, rowNumber, optionalNumericFields);
    if (rowErrors.length > 0) {
      errors.push(...rowErrors);
      return;
    }
    warnings.push(...warnRow(row, rowNumber, optionalNumericFields));

    events.push(toEvent(row));
  });

  const products = errors.length > 0 ? [] : createProducts(events, input);
  const warningsResult = warnings.length > 0 ? { warnings } : {};
  return errors.length > 0 ? { events: [], products: [], errors, ...warningsResult } : { events, products, errors, ...warningsResult };
}

function createProducts(events: LedgerEvent[], input: string): ImportedProductRecord[] {
  const rows = input
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const [headerLine, ...dataLines] = rows;
  const headers = splitCsvLine(headerLine);
  return events.map((event, index) => {
    const row = toRow<Record<string, string>>(headers, splitCsvLine(dataLines[index]));
    return {
      id: event.productId!,
      accountId: event.accountId,
      name: row.productName,
      kind: productKindFromRow(row),
      currency: event.currency,
      status: event.type === 'closed_position_summary' ? 'closed' : 'open'
    };
  });
}

function productKindFromRow(row: Record<string, string>): ImportedProductKind {
  return productKinds.includes(row.productKind as ImportedProductKind) ? (row.productKind as ImportedProductKind) : 'off_exchange_fund';
}

function toRow<Row extends Record<string, string>>(headers: string[], values: string[]): Row {
  return Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ''])) as Row;
}

function validateRow(row: Record<string, string>, rowNumber: number, optionalNumericFields: Set<string>): ImportError[] {
  const errors: ImportError[] = [];
  for (const field of ['accountId', 'productId', 'productName']) {
    if (field in row && row[field].trim() === '') {
      errors.push({ row: rowNumber, field, message: `${field} 不能为空` });
    }
  }
  if ('date' in row && !isValidIsoDate(row.date)) {
    errors.push({ row: rowNumber, field: 'date', message: 'date 必须是有效日期' });
  }
  if ('closedDate' in row && !isValidIsoDate(row.closedDate)) {
    errors.push({ row: rowNumber, field: 'closedDate', message: 'closedDate 必须是有效日期' });
  }
  if ('currency' in row && !currencies.includes(row.currency as Currency)) {
    errors.push({ row: rowNumber, field: 'currency', message: 'currency 只支持 CNY 或 USD' });
  }
  const numericFields = ['quantity', 'marketValue', 'proceeds', 'costBasis'].filter((field) => field in row);
  for (const field of numericFields) {
    if (isOptionalNumericField(row, field, optionalNumericFields) && row[field].trim() === '') {
      continue;
    }
    const numericValue = Number(row[field]);
    if (row[field].trim() === '' || Number.isNaN(numericValue)) {
      errors.push({ row: rowNumber, field, message: `${field} 必须是数字` });
    } else if (numericValue < 0) {
      errors.push({ row: rowNumber, field, message: `${field} 不能为负数` });
    }
  }
  if ('productKind' in row && row.productKind.trim() !== '' && !productKinds.includes(row.productKind as ImportedProductKind)) {
    errors.push({ row: rowNumber, field: 'productKind', message: 'productKind 不支持' });
  }
  return errors;
}

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isOptionalNumericField(row: Record<string, string>, field: string, optionalNumericFields: Set<string>): boolean {
  return optionalNumericFields.has(field) || (field === 'quantity' && (row.productKind === 'bank_wealth' || row.productKind === 'cash'));
}

function warnRow(row: Record<string, string>, rowNumber: number, optionalNumericFields: Set<string>): ImportError[] {
  const warnings: ImportError[] = [];
  if (optionalNumericFields.has('costBasis') && 'costBasis' in row && row.costBasis.trim() === '' && row.productKind !== 'cash') {
    warnings.push({
      row: rowNumber,
      field: 'costBasis',
      message: '缺失成本，将以 market_value_only 导入，收益只保证建账后精确'
    });
  }
  return warnings;
}

function cashCostBasisFallback(row: Record<string, string>): number | undefined {
  return row.productKind === 'cash' ? Number(row.marketValue) : undefined;
}

function splitCsvLine(line: string): string[] {
  const values: string[] = [];
  let current = '';
  let quoted = false;

  for (const char of line) {
    if (char === '"') {
      quoted = !quoted;
    } else if (char === ',' && !quoted) {
      values.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  values.push(current.trim());

  return values;
}
