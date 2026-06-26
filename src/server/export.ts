import { createRequire } from 'node:module';
import type PDFDocumentConstructor from 'pdfkit';
import { calculatePortfolioSummary, calculateProductCnySummary, calculateProductState } from '../shared/ledger';
import type { AppDatabase } from './database';
import { createAnalyticsSnapshot } from './analytics';
import { fxRatesFromBaselineDataPoints } from './fx';
import { listExportDataQualityIssues } from './jobs';
import { listEffectiveLedgerEvents } from './effective-ledger';
import { calculatePortfolioFallbackReturn, calculatePortfolioTwr, calculatePortfolioXirr } from './portfolio-metrics';

const require = createRequire(import.meta.url);
const PDFDocument = require('pdfkit/js/pdfkit.js') as typeof PDFDocumentConstructor;

export function createAnalysisSnapshot(database: AppDatabase, asOfDate: string) {
  const events = listEffectiveLedgerEvents(database).filter((event) => event.date <= asOfDate);
  const baselineDataPoints = database.baselineDataPoints.list().filter((point) => point.date <= asOfDate);
  const fxRates = fxRatesFromBaselineDataPoints(baselineDataPoints, { events, asOfDate });
  const products = database.products.listForRecordDetails();
  const cashProductIds = new Set(products.filter((product) => product.kind === 'cash').map((product) => product.id));
  const summary = calculatePortfolioSummary(events, fxRates, asOfDate, { cashProductIds });
  const fallbackReturn = calculatePortfolioFallbackReturn(events, summary, asOfDate, fxRates);
  const analytics = createAnalyticsSnapshot(database, { period: 'ytd', asOfDate, returnScope: 'opening_cost_estimate' });
  const dataQualityIssues = listExportDataQualityIssues(database, `${asOfDate}T00:00:00.000Z`);
  const jobRuns = database.jobRuns.list();
  const pendingEntries = database.pendingEntries.listByStatus('pending');

  return {
    asOfDate,
    baseCurrency: 'CNY',
    returnScope: 'post-onboarding precise plus opening-cost estimates when available',
    totalMarketValue: summary.marketValue,
    totalProfit: summary.totalProfit,
    realizedProfit: summary.realizedProfit,
    unrealizedProfit: summary.unrealizedProfit,
    portfolioXirr: calculatePortfolioXirr(events, summary.marketValue, asOfDate, fallbackReturn, fxRates, { cashProductIds }),
    portfolioTwr: calculatePortfolioTwr(events, asOfDate, fallbackReturn, fxRates, { cashProductIds }),
    accounts: database.accounts.list(),
    products,
    ledgerEvents: events,
    baselineDataPoints,
    dataQualityIssues,
    jobRuns,
    pendingEntries,
    analytics,
    exportRiskSummary: {
      fallbackFxCount: dataQualityIssues.filter((issue) => issue.type === 'fallback_fx').length,
      providerTimeoutCount: jobRuns.filter((job) => job.status === 'failed').length,
      pendingEntryCount: pendingEntries.length
    }
  };
}

export interface PdfReport {
  filename: string;
  contentType: 'application/pdf';
  bytes: Buffer;
}

export interface PdfReportModel {
  title: string;
  summaryRows: string[][];
  readinessChecks: string[];
  holdings: string[][];
  baselineRows: string[][];
  dataQualityRows: string[][];
  footer: string;
}

export function createPdfReportModel(snapshot: ReturnType<typeof createAnalysisSnapshot>): PdfReportModel {
  const fxRates = fxRatesFromBaselineDataPoints(snapshot.baselineDataPoints, {
    events: snapshot.ledgerEvents,
    asOfDate: snapshot.asOfDate
  });
  const holdings =
    snapshot.products.length === 0
      ? [['No holdings recorded', '', '', '', '', '', '', '']]
      : snapshot.products.map((product) => {
          const events = snapshot.ledgerEvents.filter((event) => event.productId === product.id);
          const state = calculateProductState(product.id, snapshot.ledgerEvents, []);
          const cnySummary = calculateProductCnySummary(product.id, snapshot.ledgerEvents, fxRates, snapshot.asOfDate);
          const ranking = snapshot.analytics.ranking.find((item) => item.productId === product.id);
          return [
            product.id,
            product.name,
            state.status,
            product.currency,
            String(events.length),
            formatReportMoney(cnySummary.marketValue),
            formatReportMoney(cnySummary.costBasis),
            state.dataQuality ?? 'exact_history',
            formatReportPercent(ranking?.xirr ?? 0),
            formatReportPercent(ranking?.twr ?? 0),
            formatReportPercent(ranking?.annualizedReturn ?? 0),
            formatReportPercent(ranking?.maxDrawdown ?? 0)
          ];
        });
  const baselineRows =
    snapshot.baselineDataPoints.length === 0
      ? [['No cached benchmark inputs', '', '', '', '']]
      : snapshot.baselineDataPoints.map((point) => [
          point.kind,
          point.date,
          `${point.value} ${point.currency}`,
          point.source,
          `fallback: ${point.fallback ? 'yes' : 'no'}`
        ]);
  const dataQualityRows =
    snapshot.dataQualityIssues.length === 0
      ? [['ok', 'No open data quality issues', '']]
      : snapshot.dataQualityIssues.map((issue) => [issue.severity, issue.message, issue.suggestedAction]);

  return {
    title: 'Investment Ledger Report',
    summaryRows: [
      ['Base currency', snapshot.baseCurrency],
      ['Report date', snapshot.asOfDate],
      ['Total market value', formatReportMoney(snapshot.totalMarketValue)],
      ['Total profit', formatReportMoney(snapshot.totalProfit)],
      ['Realized profit', formatReportMoney(snapshot.realizedProfit)],
      ['Unrealized profit', formatReportMoney(snapshot.unrealizedProfit)],
      ['Portfolio XIRR', formatReportPercent(snapshot.portfolioXirr)],
      ['Portfolio TWR', formatReportPercent(snapshot.portfolioTwr)]
    ],
    readinessChecks: [
      `Return scope: ${snapshot.returnScope}`,
      `Holdings included: ${snapshot.products.length}`,
      `Closed products retained: ${snapshot.products.filter((product) => product.status === 'closed').length}`,
      `Open data-quality issues: ${snapshot.dataQualityIssues.length}`,
      `Export risk summary: fallback FX ${snapshot.exportRiskSummary.fallbackFxCount}, provider timeout ${snapshot.exportRiskSummary.providerTimeoutCount}, pending entries ${snapshot.exportRiskSummary.pendingEntryCount}`,
      `Cached benchmark inputs: ${snapshot.baselineDataPoints.length}`
    ],
    holdings,
    baselineRows,
    dataQualityRows,
    footer: `Generated from local SQLite snapshot at ${snapshot.asOfDate}. Provider tokens and local secret paths are excluded.`
  };
}

export async function createPdfReport(snapshot: ReturnType<typeof createAnalysisSnapshot>): Promise<PdfReport> {
  const model = createPdfReportModel(snapshot);

  return {
    filename: `investment-summary-${snapshot.asOfDate}.pdf`,
    contentType: 'application/pdf',
    bytes: await renderPdfReport(model)
  };
}

async function renderPdfReport(model: PdfReportModel): Promise<Buffer> {
  const document = new PDFDocument({
    size: 'A4',
    margin: 40,
    compress: false,
    info: { Title: model.title, Subject: 'Local investment bookkeeping report' }
  });
  const chunks: Buffer[] = [];
  const finished = new Promise<void>((resolve, reject) => {
    document.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
    document.on('end', resolve);
    document.on('error', reject);
  });

  document.font('/Library/Fonts/Arial Unicode.ttf');
  document.rect(40, 36, 515, 54).fill('#e7f2ef');
  document.fillColor('#163832').fontSize(20).text(model.title, 56, 50);
  document.fillColor('#52635e').fontSize(9).text(model.footer, 56, 74, { width: 470 });

  drawSection(document, 'Portfolio Summary', model.summaryRows, 112);
  drawListSection(document, 'Export Readiness Check', model.readinessChecks);
  drawSection(
    document,
    'Holdings Table',
    [['Product ID', 'Name', 'Status', 'Currency', 'Events', 'Market Value CNY', 'Cost Basis CNY', 'Data Quality', 'XIRR', 'TWR', 'Annualized', 'Max Drawdown'], ...model.holdings]
  );
  drawSection(document, 'Benchmark Inputs', [['Kind', 'Date', 'Value', 'Source', 'Fallback'], ...model.baselineRows]);
  drawSection(document, 'Data Quality', [['Severity', 'Issue', 'Suggested Action'], ...model.dataQualityRows]);
  document.fontSize(8).fillColor('#52635e').text('Page 1', 500, 780);
  document.end();
  await finished;

  return Buffer.concat(chunks);
}

function drawSection(document: PDFKit.PDFDocument, title: string, rows: string[][], y?: number): void {
  if (y !== undefined) {
    document.y = y;
  }
  document.moveDown(0.8);
  document.fillColor('#163832').fontSize(13).text(title);
  document.moveDown(0.25);
  for (const row of rows) {
    document.fillColor('#1f2826').fontSize(9).text(row.join(' | '), { width: 515 });
  }
}

function drawListSection(document: PDFKit.PDFDocument, title: string, rows: string[]): void {
  document.moveDown(0.8);
  document.fillColor('#163832').fontSize(13).text(title);
  document.moveDown(0.25);
  for (const row of rows) {
    document.fillColor('#1f2826').fontSize(9).text(`- ${row}`, { width: 515 });
  }
}

function formatReportMoney(value: number): string {
  return value.toFixed(2);
}

function formatReportPercent(value: number): string {
  return `${(value * 100).toFixed(2)}%`;
}
