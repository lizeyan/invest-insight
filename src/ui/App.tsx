import { useEffect, useState } from 'react';
import Activity from 'lucide-react/dist/esm/icons/activity.js';
import AlertTriangle from 'lucide-react/dist/esm/icons/alert-triangle.js';
import CheckCircle2 from 'lucide-react/dist/esm/icons/check-circle-2.js';
import CircleDollarSign from 'lucide-react/dist/esm/icons/circle-dollar-sign.js';
import ClipboardList from 'lucide-react/dist/esm/icons/clipboard-list.js';
import Database from 'lucide-react/dist/esm/icons/database.js';
import Home from 'lucide-react/dist/esm/icons/home.js';
import Info from 'lucide-react/dist/esm/icons/info.js';
import LineChart from 'lucide-react/dist/esm/icons/chart-line.js';
import ListChecks from 'lucide-react/dist/esm/icons/list-checks.js';
import PieChart from 'lucide-react/dist/esm/icons/pie-chart.js';
import RefreshCw from 'lucide-react/dist/esm/icons/refresh-cw.js';
import ShieldCheck from 'lucide-react/dist/esm/icons/shield-check.js';
import TrendingDown from 'lucide-react/dist/esm/icons/trending-down.js';
import TrendingUp from 'lucide-react/dist/esm/icons/trending-up.js';
import Upload from 'lucide-react/dist/esm/icons/upload.js';
import { parseClosedPositionSummaryCsv, parseOpeningPositionCsv } from '../shared/imports';
import type { FeeRule } from '../shared/ledger';

interface PortfolioSummary {
  totalMarketValue: number;
  totalCashBalance?: number;
  totalProfit: number;
  currentMonthProfit?: number;
  currentMonthReturnRate?: number;
  xirr?: number;
  twr?: number;
  onboardingProgress: {
    confirmedProducts: number;
    totalProducts: number;
    percent: number;
  };
  nextActions: Array<{ id: string; label: string }>;
  dataQualityIssues: Array<{ id: string; message: string }>;
}

type ProductKind = 'bank_wealth' | 'off_exchange_fund' | 'exchange_traded_fund' | 'stock' | 'cash';
type ProductMarket = 'CN_FUND' | 'SSE' | 'SZSE' | 'HKEX' | 'NASDAQ' | 'NYSE' | 'BANK_MANUAL' | 'MANUAL';
type ValuationSource = 'auto' | 'manual';
type ProductFeeRuleInput = FeeRule | 'inherit';

interface Product {
  id: string;
  accountId: string;
  name: string;
  kind?: ProductKind;
  currency: 'CNY' | 'USD';
  status: 'open' | 'closed';
  archived?: boolean;
  code?: string;
  market?: ProductMarket;
  valuationSource?: ValuationSource;
  providerSymbol?: string;
  feeRule?: FeeRule;
  feeRate?: number;
}

interface ProductMetadata {
  code: string;
  name: string;
  kind: ProductKind;
  market: ProductMarket;
  valuationSource: ValuationSource;
}

interface Account {
  id: string;
  name: string;
  type: string;
  baseCurrency: 'CNY' | 'USD';
  defaultFeeRule?: FeeRule;
  defaultFundFeeRule?: FeeRule;
  defaultFundFeeRate?: number;
  defaultStockFeeRule?: FeeRule;
  defaultStockFeeRate?: number;
}

interface LedgerEventRow {
  id: string;
  date: string;
  type: string;
  accountId: string;
  productId: string;
  currency: 'CNY' | 'USD';
  amount?: number;
  quantity?: number;
  marketValue?: number;
  costBasis?: number;
  dataQuality?: string;
  reason?: string;
  feeRule?: FeeRule;
  feeRate?: number;
  feeAmount?: number;
  grossAmount?: number;
}

interface RevisionRow {
  id: string;
  targetEventId: string;
  reason: string;
  revisedAt: string;
  replacement: Partial<LedgerEventRow>;
}

interface BaselineDataPoint {
  id: string;
  kind: string;
  value: number;
  date: string;
  source: string;
  currency: string;
  fallback?: boolean;
}

interface ProductValuationDataPoint {
  id: string;
  productId: string;
  date: string;
  unitValue: number;
  marketValue: number;
  currency: string;
  source: string;
  fallback?: boolean;
}

interface JobRun {
  id: string;
  type: string;
  status: string;
  finishedAt?: string;
  generatedRecords?: number;
  skippedRecords?: number;
  error?: string;
}

const jobRunLabels: Record<string, string> = {
  baseline_data_refresh: 'Baseline 数据补齐',
  data_quality_scan: '数据质量扫描',
  fx_refresh: '汇率刷新',
  market_refresh: '行情刷新',
  product_valuation_backfill: '产品估值回补',
  product_valuation_refresh: '产品估值刷新',
  recurring_investment_generation: '定投生成'
};

const jobStatusLabels: Record<string, string> = {
  failed: '失败',
  skipped: '已跳过',
  success: '成功'
};

interface BackupSnapshot {
  id: string;
  createdAt: string;
  status: string;
}

interface RankingItem {
  productId: string;
  productName?: string;
  status: 'open' | 'closed';
  currency?: 'CNY' | 'USD';
  kind?: string;
  profit: number;
  returnRate?: number;
  xirr?: number;
  twr?: number;
  annualizedReturn?: number;
  maxDrawdown?: number;
  marketValue?: number;
  sampleDays?: number;
}

interface TimeSeriesPoint {
  label: string;
  profit: number;
  returnRate?: number;
  xirr?: number;
  twr?: number;
  netInflow?: number;
  sampleDays?: number;
  marketValue: number;
}

interface ChartSeries {
  id: string;
  label: string;
  kind: 'portfolio' | 'product' | 'baseline';
  points: Array<{ label: string; value: number }>;
}

interface BaselineCard {
  kind: string;
  label: string;
  returnRate: number;
  annualRate?: number;
  source?: string;
  startDate?: string;
  endDate?: string;
  startFallback?: boolean;
  endFallback?: boolean;
  startValue?: number;
  endValue?: number;
  startFxDate?: string;
  endFxDate?: string;
  startFxFallback?: boolean;
  endFxFallback?: boolean;
  startFxRate?: number;
  endFxRate?: number;
  rateDate?: string;
  rateFallback?: boolean;
  days?: number;
}

interface PendingEntry {
  id: string;
  planId: string;
  status: 'pending' | 'confirmed' | 'rejected';
  generatedAt: string;
  event: {
    id: string;
    date?: string;
    amount?: number;
    quantity?: number;
    currency?: string;
    productId?: string;
  };
}

interface RecurringPlan {
  id: string;
  accountId: string;
  productId: string;
  amount: number;
  currency: 'CNY' | 'USD';
  frequency: 'daily' | 'weekly' | 'monthly';
  nextRunDate: string;
  status: 'active' | 'paused';
}

interface DataQualityIssue {
  id: string;
  type?: string;
  severity?: 'info' | 'warning' | 'error';
  status?: string;
  productId?: string;
  message: string;
  suggestedAction?: string;
  createdAt?: string;
}

interface ValuationReadiness {
  productId: string;
  date: string;
  ready: boolean;
  reasons: string[];
  blockingPendingEntryIds: string[];
}

interface ProviderConfig {
  id: string;
  kind: 'fx' | 'market' | 'baseline';
  name: string;
  enabled: boolean;
  envKeyName: string;
  notes: string;
}

type Page = 'overview' | 'accounts' | 'products' | 'onboarding' | 'quickRecord' | 'records' | 'analysis' | 'sources' | 'jobs';
type QuickRecordType = 'deposit' | 'withdrawal' | 'buy' | 'valuation' | 'redeem';
type OnboardingScenario = 'known_cost' | 'market_value_only' | 'batch' | 'closed_summary';
type AnalysisPeriodValue = 'month' | 'year' | 'specific_year' | 'ytd' | 'trailing_year';
type AnalysisStatusValue = 'all' | 'open' | 'closed';
type AnalysisCurrencyValue = 'all' | 'CNY' | 'USD';
type AnalysisKindValue = 'all' | 'bank_wealth' | 'off_exchange_fund' | 'exchange_traded_fund' | 'stock' | 'cash';
type AnalysisSortValue = 'profit' | 'returnRate' | 'xirr' | 'twr' | 'annualizedReturn' | 'maxDrawdown' | 'marketValue' | 'productName';
type AnalysisReturnScopeValue = 'post_onboarding' | 'opening_cost_estimate';
interface RecordFocus {
  productId: string;
  eventId?: string;
  requestId: number;
}
interface QuickRecordFocus {
  productId: string;
  recordType: QuickRecordType;
  requestId: number;
}
type NavItem = {
  page: Page;
  label: string;
  title: string;
  icon: typeof Home;
};

const NEW_ACCOUNT_OPTION = '__new_account__';
const NEW_PRODUCT_OPTION = '__new_product__';
const isoDatePattern = /^\d{4}-\d{2}-\d{2}$/;

const navItems: NavItem[] = [
  { page: 'overview', label: '投资总览', title: '查看组合状态、待办、数据质量和日常记录入口', icon: Home },
  { page: 'accounts', label: '账户', title: '创建和查看投资账户，账户决定产品归属和币种校验', icon: CircleDollarSign },
  { page: 'products', label: '产品', title: '创建和查看投资产品，产品用于归集持仓、流水和收益', icon: PieChart },
  { page: 'onboarding', label: '初始化导入', title: '一次性导入已有持仓、只知道市值的产品和已清仓收益', icon: Upload },
  { page: 'quickRecord', label: '快速记录', title: '日常记录入金、出金、买入、卖出/赎回和估值', icon: Activity },
  { page: 'records', label: '记录明细', title: '按产品查看全部操作明细，并从既有操作发起修订', icon: ClipboardList },
  { page: 'analysis', label: '收益分析', title: '按时间段、收益口径和 baseline 对比查看投资表现', icon: LineChart },
  { page: 'sources', label: '数据源', title: '查看指数、汇率、国债收益率缓存和 provider 健康状态', icon: Database },
  { page: 'jobs', label: '任务中心', title: '处理后台任务、数据质量、备份恢复；PDF/API 导出保留在次要操作中', icon: ListChecks }
];

const fallbackSummary: PortfolioSummary = {
  totalMarketValue: 0,
  totalProfit: 0,
  onboardingProgress: { confirmedProducts: 0, totalProducts: 0, percent: 0 },
  nextActions: [],
  dataQualityIssues: []
};

export function App() {
  const [page, setPage] = useState<Page>('overview');
  const [asOfDate] = useState(todayIsoDate);
  const [summary, setSummary] = useState<PortfolioSummary>(fallbackSummary);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [baselineDataPoints, setBaselineDataPoints] = useState<BaselineDataPoint[]>([]);
  const [productValuationPoints, setProductValuationPoints] = useState<ProductValuationDataPoint[]>([]);
  const [jobs, setJobs] = useState<JobRun[]>([]);
  const [backups, setBackups] = useState<BackupSnapshot[]>([]);
  const [pendingEntries, setPendingEntries] = useState<PendingEntry[]>([]);
  const [recurringPlans, setRecurringPlans] = useState<RecurringPlan[]>([]);
  const [ranking, setRanking] = useState<RankingItem[]>([]);
  const [baselines, setBaselines] = useState<BaselineCard[]>([]);
  const [timeSeries, setTimeSeries] = useState<TimeSeriesPoint[]>([]);
  const [chartSeries, setChartSeries] = useState<ChartSeries[]>([]);
  const [qualityIssues, setQualityIssues] = useState<DataQualityIssue[]>([]);
  const [acceptedRiskCount, setAcceptedRiskCount] = useState(0);
  const [providers, setProviders] = useState<ProviderConfig[]>([]);
  const [recordFocus, setRecordFocus] = useState<RecordFocus | undefined>(undefined);
  const [quickRecordFocus, setQuickRecordFocus] = useState<QuickRecordFocus | undefined>(undefined);
  const [productManagementAccountId, setProductManagementAccountId] = useState('');
  const [reloadToken, setReloadToken] = useState(0);
  const markDataChanged = () => setReloadToken((token) => token + 1);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      const [
        summaryResponse,
        accountsResponse,
        productsResponse,
        pointsResponse,
        productValuationPointsResponse,
        jobsResponse,
        backupsResponse,
        pendingResponse,
        recurringPlansResponse,
        rankingResponse,
        baselinesResponse,
        qualityIssuesResponse,
        providersResponse
      ] = await Promise.all([
        fetch(`/api/portfolio/summary?asOfDate=${asOfDate}`),
        fetch('/api/accounts'),
        fetch('/api/products'),
        fetch('/api/data-sources/baseline-points'),
        fetch('/api/data-sources/product-valuations'),
        fetch('/api/jobs'),
        fetch('/api/backups'),
        fetch('/api/pending-entries'),
        fetch('/api/recurring-plans'),
        fetch(`/api/analytics/ranking?period=ytd&asOfDate=${asOfDate}`),
        fetch(`/api/analytics/baselines?period=ytd&asOfDate=${asOfDate}`),
        fetch(`/api/data-quality/issues?asOfDate=${asOfDate}`),
        fetch('/api/providers')
      ]);
      const summaryJson = (await summaryResponse.json()) as PortfolioSummary;
      const accountsJson = (await accountsResponse.json()) as { accounts: Account[] };
      const productsJson = (await productsResponse.json()) as { products: Product[] };
      const pointsJson = (await pointsResponse.json()) as { baselineDataPoints: BaselineDataPoint[] };
      const productValuationPointsJson = await jsonOr<{ productValuationPoints: ProductValuationDataPoint[] }>(productValuationPointsResponse, { productValuationPoints: [] });
      const jobsJson = (await jobsResponse.json()) as { jobs: JobRun[] };
      const backupsJson = (await backupsResponse.json()) as { backups: BackupSnapshot[] };
      const pendingJson = (await pendingResponse.json()) as { pendingEntries: PendingEntry[] };
      const recurringPlansJson = (await recurringPlansResponse.json()) as { recurringPlans: RecurringPlan[] };
      const rankingJson = await jsonOr<{ ranking: RankingItem[]; timeSeries?: TimeSeriesPoint[]; chartSeries?: ChartSeries[] }>(rankingResponse, { ranking: [], timeSeries: [], chartSeries: [] });
      const baselinesJson = await jsonOr<{ baselines: BaselineCard[] }>(baselinesResponse, { baselines: [] });
      const qualityIssuesJson = (await qualityIssuesResponse.json()) as { issues: DataQualityIssue[]; acceptedRiskCount?: number };
      const providersJson = (await providersResponse.json()) as { providers: ProviderConfig[] };
      if (!cancelled) {
        setSummary(summaryJson);
        setAccounts(accountsJson.accounts);
        setProducts(sortProductsForRecordDetails(productsJson.products));
        setBaselineDataPoints(pointsJson.baselineDataPoints);
        setProductValuationPoints(productValuationPointsJson.productValuationPoints);
        setJobs(jobsJson.jobs);
        setBackups(backupsJson.backups);
        setPendingEntries(pendingJson.pendingEntries);
        setRecurringPlans(recurringPlansJson.recurringPlans ?? []);
        setRanking(rankingJson.ranking);
        setTimeSeries(rankingJson.timeSeries ?? []);
        setChartSeries(rankingJson.chartSeries ?? []);
        setBaselines(baselinesJson.baselines);
        setQualityIssues(qualityIssuesJson.issues);
        setAcceptedRiskCount(qualityIssuesJson.acceptedRiskCount ?? 0);
        setProviders(providersJson.providers);
      }
    }

    void load();

    return () => {
      cancelled = true;
    };
  }, [asOfDate, reloadToken]);

  function startQuickProductRecord(productId: string, recordType: Extract<QuickRecordType, 'buy' | 'redeem' | 'valuation'>) {
    setQuickRecordFocus({ productId, recordType, requestId: Date.now() });
    setPage('quickRecord');
  }

  return (
    <div className="appShell investmentDesignSystem">
      <nav className="sideNav" aria-label="投资记账主导航">
        <div className="brand">
          <CircleDollarSign aria-hidden="true" />
          <span>投资记账</span>
        </div>
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <button
              aria-label={item.page === 'accounts' ? '账户管理' : item.page === 'products' ? '产品管理' : undefined}
              className={`${page === item.page ? 'active ' : ''}navButton ${item.page}Nav`}
              data-testid={`nav-${item.page}`}
              key={item.page}
              title={item.title}
              onClick={() => setPage(item.page)}
            >
              <Icon aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {(page === 'overview' || page === 'quickRecord') && <Overview mode={page} summary={summary} accounts={accounts} products={products} backups={backups} pendingEntries={pendingEntries} recurringPlans={recurringPlans} ranking={ranking} acceptedRiskCount={acceptedRiskCount} asOfDate={asOfDate} focus={quickRecordFocus} onPendingConfirmed={setPendingEntries} onRecurringPlanCreated={setRecurringPlans} onProductCreated={(product) => setProducts((currentProducts) => [product, ...currentProducts.filter((candidate) => candidate.id !== product.id)])} onDataChanged={markDataChanged} onStartOnboarding={() => setPage('onboarding')} onOpenTasks={() => setPage('jobs')} />}
      {page === 'accounts' && (
        <AccountsManagement
          accounts={accounts}
          products={products}
          onAccountsChanged={(newAccounts) => setAccounts((currentAccounts) => upsertById(currentAccounts, newAccounts))}
          onOpenProducts={(accountId) => {
            setProductManagementAccountId(accountId);
            setPage('products');
          }}
          onStartOnboarding={() => setPage('onboarding')}
        />
      )}
      {page === 'products' && (
        <ProductsManagement
          accounts={accounts}
          products={products}
          focusedAccountId={productManagementAccountId}
          onProductsChanged={(newProducts) => setProducts((currentProducts) => sortProductsForRecordDetails(upsertById(currentProducts, newProducts)))}
          onProductDeleted={(productId) => setProducts((currentProducts) => currentProducts.filter((product) => product.id !== productId))}
          onOpenRecordDetails={(productId) => {
            setRecordFocus({ productId, requestId: Date.now() });
            setPage('records');
          }}
          onStartQuickRecord={startQuickProductRecord}
          onStartOnboarding={() => setPage('onboarding')}
        />
      )}
      {page === 'onboarding' && (
        <Onboarding
          accounts={accounts}
          products={products}
          backups={backups}
          onAccountsChanged={(newAccounts) => setAccounts((currentAccounts) => upsertById(currentAccounts, newAccounts))}
          onProductsChanged={(newProducts) => setProducts((currentProducts) => sortProductsForRecordDetails(upsertById(currentProducts, newProducts)))}
          onOpenRecordDetails={(productId, eventId) => {
            setRecordFocus({ productId, eventId, requestId: Date.now() });
            setPage('records');
          }}
        />
      )}
      {page === 'records' && <Records products={products} backups={backups} focus={recordFocus} onDataChanged={() => setReloadToken((token) => token + 1)} onStartOnboarding={() => setPage('onboarding')} onStartQuickRecord={startQuickProductRecord} />}
      {page === 'analysis' && <Analysis accounts={accounts} ranking={ranking} baselines={baselines} timeSeries={timeSeries} chartSeries={chartSeries} qualityIssues={qualityIssues} acceptedRiskCount={acceptedRiskCount} asOfDate={asOfDate} onRankingChanged={setRanking} onBaselinesChanged={setBaselines} onTimeSeriesChanged={setTimeSeries} onChartSeriesChanged={setChartSeries} onDataChanged={markDataChanged} />}
      {page === 'sources' && <Sources baselineDataPoints={baselineDataPoints} productValuationPoints={productValuationPoints} products={products} jobs={jobs} providers={providers} asOfDate={asOfDate} onBaselineDataPointsChanged={setBaselineDataPoints} onProvidersChanged={setProviders} />}
      {page === 'jobs' && (
        <Jobs
          jobs={jobs}
          backups={backups}
          products={products}
          pendingEntries={pendingEntries}
          recurringPlans={recurringPlans}
          qualityIssues={qualityIssues}
          acceptedRiskCount={acceptedRiskCount}
          asOfDate={asOfDate}
          onPendingConfirmed={setPendingEntries}
          onQualityIssuesChanged={setQualityIssues}
          onAcceptedRiskCountChanged={setAcceptedRiskCount}
          onDataChanged={() => setReloadToken((token) => token + 1)}
          onOpenRecordDetails={(productId, eventId) => {
            setRecordFocus({ productId, eventId, requestId: Date.now() });
            setPage('records');
          }}
          onStartValuation={(productId) => {
            setQuickRecordFocus({ productId, recordType: 'valuation', requestId: Date.now() });
            setPage('overview');
          }}
          onOpenDataSources={() => setPage('sources')}
          onStartOnboarding={() => setPage('onboarding')}
        />
      )}
    </div>
  );
}

function AccountsManagement({
  accounts,
  products,
  onAccountsChanged,
  onOpenProducts,
  onStartOnboarding
}: {
  accounts: Account[];
  products: Product[];
  onAccountsChanged: (accounts: Account[]) => void;
  onOpenProducts: (accountId: string) => void;
  onStartOnboarding: () => void;
}) {
  const [accountName, setAccountName] = useState('天天基金');
  const [accountType, setAccountType] = useState('fund_platform');
  const [accountBaseCurrency, setAccountBaseCurrency] = useState<'CNY' | 'USD'>('CNY');
  const [accountDefaultFeeRule, setAccountDefaultFeeRule] = useState<FeeRule>('fund_channel_0.12%');
  const [accountFundFeeRule, setAccountFundFeeRule] = useState<FeeRule>('fund_channel_0.12%');
  const [accountFundFeeRate, setAccountFundFeeRate] = useState('');
  const [accountStockFeeRule, setAccountStockFeeRule] = useState<FeeRule>('brokerage_0.03%');
  const [accountStockFeeRate, setAccountStockFeeRate] = useState('');
  const [accountStatus, setAccountStatus] = useState('');
  const [editingAccountId, setEditingAccountId] = useState('');

  const accountFormRecord = (): Account => ({
    id: editingAccountId || slugify(accountName),
    name: accountName,
    type: accountType,
    baseCurrency: accountBaseCurrency,
    defaultFeeRule: accountFundFeeRule,
    defaultFundFeeRule: accountFundFeeRule,
    defaultFundFeeRate: accountFundFeeRule === 'custom_rate' ? percentInputToRate(accountFundFeeRate) : undefined,
    defaultStockFeeRule: accountStockFeeRule,
    defaultStockFeeRate: accountStockFeeRule === 'custom_rate' ? percentInputToRate(accountStockFeeRate) : undefined
  });

  async function createAccount() {
    const account = accountFormRecord();
    const response = await fetch('/api/accounts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(account)
    });
    if (response.ok) {
      const body = (await response.json()) as { account?: Account };
      onAccountsChanged([body.account ?? account]);
      setAccountStatus('账户已创建');
      return;
    }
    setAccountStatus(await apiFailureStatus(response, '账户创建失败'));
  }

  async function updateAccount() {
    if (editingAccountId === '') {
      setAccountStatus('请先选择要修改的账户');
      return;
    }
    const account = accountFormRecord();
    const response = await fetch(`/api/accounts/${encodeURIComponent(editingAccountId)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(account)
    });
    if (response.ok) {
      const body = (await response.json()) as { account?: Account };
      onAccountsChanged([body.account ?? account]);
      setAccountStatus('账户已更新');
      return;
    }
    setAccountStatus(await apiFailureStatus(response, '账户修改失败'));
  }

  function editAccount(account: Account) {
    setEditingAccountId(account.id);
    setAccountName(account.name);
    setAccountType(account.type);
    setAccountBaseCurrency(account.baseCurrency);
    setAccountDefaultFeeRule(account.defaultFeeRule ?? defaultFundFeeRuleForAccountType(account.type));
    setAccountFundFeeRule(account.defaultFundFeeRule ?? account.defaultFeeRule ?? defaultFundFeeRuleForAccountType(account.type));
    setAccountFundFeeRate(rateToPercentInput(account.defaultFundFeeRate));
    setAccountStockFeeRule(account.defaultStockFeeRule ?? defaultStockFeeRuleForAccountType(account.type));
    setAccountStockFeeRate(rateToPercentInput(account.defaultStockFeeRate));
    setAccountStatus('正在编辑账户');
  }

  return (
    <main className="pageSurface">
      <header className="pageHeader">
        <div>
          <span className="eyebrow">账户中心</span>
          <h1>账户管理</h1>
        </div>
        <span className="statusPill info" title="账户决定产品归属、现金流记录位置和产品币种校验。">
          <CircleDollarSign aria-hidden="true" />
          {accounts.length} 个账户
        </span>
      </header>
      <section className="managementWorkbench" aria-label="账户管理工作区">
        <section className="panel managementPrimaryPanel">
          <h2>创建账户</h2>
          <p className="helperText">账户是持仓、现金流和产品币种校验的归属位置。</p>
          {accountStatus && <p role="status">{accountStatus}</p>}
          <div className="formGrid">
            <label>
              账户名称
              <input value={accountName} onChange={(event) => setAccountName(event.target.value)} />
            </label>
            <label>
              账户类型
              <select
                value={accountType}
                onChange={(event) => {
                  const nextType = event.target.value;
                  setAccountType(nextType);
                  const nextFundRule = defaultFundFeeRuleForAccountType(nextType);
                  const nextStockRule = defaultStockFeeRuleForAccountType(nextType);
                  setAccountDefaultFeeRule(nextFundRule);
                  setAccountFundFeeRule(nextFundRule);
                  setAccountStockFeeRule(nextStockRule);
                }}
              >
                <option value="fund_platform">基金平台</option>
                <option value="brokerage">证券账户</option>
                <option value="bank_wealth">银行理财</option>
                <option value="cash">现金账户</option>
              </select>
            </label>
            <label>
              账户币种
              <select value={accountBaseCurrency} onChange={(event) => setAccountBaseCurrency(event.target.value as 'CNY' | 'USD')}>
                <option value="CNY">CNY</option>
                <option value="USD">USD</option>
              </select>
            </label>
            <label>
              基金默认手续费规则
              <select
                value={accountFundFeeRule}
                onChange={(event) => {
                  const nextRule = event.target.value as FeeRule;
                  setAccountFundFeeRule(nextRule);
                  setAccountDefaultFeeRule(nextRule);
                }}
              >
                {feeRuleOptions('account').map((option) => (
                  <option value={option.value} key={`account-fee-${option.value}`}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            {accountFundFeeRule === 'custom_rate' && (
              <label>
                基金自定义费率（%）
                <input value={accountFundFeeRate} onChange={(event) => setAccountFundFeeRate(event.target.value)} />
              </label>
            )}
            <label>
              股票/场内默认手续费规则
              <select value={accountStockFeeRule} onChange={(event) => setAccountStockFeeRule(event.target.value as FeeRule)}>
                {feeRuleOptions('account').map((option) => (
                  <option value={option.value} key={`account-stock-fee-${option.value}`}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            {accountStockFeeRule === 'custom_rate' && (
              <label>
                股票/场内自定义费率（%）
                <input value={accountStockFeeRate} onChange={(event) => setAccountStockFeeRate(event.target.value)} />
              </label>
            )}
          </div>
          <div className="buttonRow">
            <button onClick={() => void createAccount()}>创建账户</button>
            <button className="managementActionButton" onClick={() => void updateAccount()}>保存账户修改</button>
            <button className="managementActionButton" onClick={onStartOnboarding}>去初始化导入</button>
          </div>
        </section>
        <section className="panel managementSecondaryPanel">
          <h2>已有账户</h2>
          <div className="recordList">
            {accounts.length === 0 && (
              <article className="recordItem">
                <strong>还没有账户</strong>
                <span>先创建账户，再导入期初持仓或创建产品。</span>
              </article>
            )}
            {accounts.map((account) => {
              const accountProducts = products.filter((product) => product.accountId === account.id);
              return (
                <article className="recordItem" key={`account-management-${account.id}`}>
                  <strong>{account.name} · {accountTypeLabel(account.type)} · {account.baseCurrency}</strong>
                  <span>
                    {accountProducts.length} 个产品归属到此账户 · 基金费率 {feeRuleLabel(account.defaultFundFeeRule ?? account.defaultFeeRule ?? defaultFundFeeRuleForAccountType(account.type))}
                    {account.defaultFundFeeRate === undefined ? '' : ` ${rateToPercentInput(account.defaultFundFeeRate)}%`} · 股票费率{' '}
                    {feeRuleLabel(account.defaultStockFeeRule ?? defaultStockFeeRuleForAccountType(account.type))}
                    {account.defaultStockFeeRate === undefined ? '' : ` ${rateToPercentInput(account.defaultStockFeeRate)}%`}
                  </span>
                  <button title="把这个账户载入左侧表单进行修改" onClick={() => editAccount(account)}>编辑账户</button>
                  <button title="打开产品管理，继续创建或查看该账户下的产品" onClick={() => onOpenProducts(account.id)}>查看产品</button>
                </article>
              );
            })}
          </div>
        </section>
      </section>
    </main>
  );
}

function ProductsManagement({
  accounts,
  products,
  focusedAccountId,
  onProductsChanged,
  onProductDeleted,
  onOpenRecordDetails,
  onStartQuickRecord,
  onStartOnboarding
}: {
  accounts: Account[];
  products: Product[];
  focusedAccountId?: string;
  onProductsChanged: (products: Product[]) => void;
  onProductDeleted: (productId: string) => void;
  onOpenRecordDetails: (productId: string) => void;
  onStartQuickRecord: (productId: string, recordType: Extract<QuickRecordType, 'buy' | 'redeem' | 'valuation'>) => void;
  onStartOnboarding: () => void;
}) {
  const [productName, setProductName] = useState('沪深300指数基金');
  const [productCode, setProductCode] = useState('');
  const [productAccountId, setProductAccountId] = useState('');
  const [productKind, setProductKind] = useState<ProductKind>('off_exchange_fund');
  const [productCurrency, setProductCurrency] = useState<'CNY' | 'USD'>('CNY');
  const [productMarket, setProductMarket] = useState<ProductMarket>('CN_FUND');
  const [productValuationSource, setProductValuationSource] = useState<ValuationSource>('auto');
  const [productFeeRule, setProductFeeRule] = useState<ProductFeeRuleInput>('inherit');
  const [productFeeRate, setProductFeeRate] = useState('');
  const [productStatus, setProductStatus] = useState('');
  const [selectedManagementAccountId, setSelectedManagementAccountId] = useState(focusedAccountId || accounts[0]?.id || '');
  const [selectedManagementProductId, setSelectedManagementProductId] = useState('');
  const [selectedProductEvents, setSelectedProductEvents] = useState<LedgerEventRow[]>([]);
  const effectiveProductAccountId = productAccountId || accounts[0]?.id || '';
  const effectiveManagementAccountId = selectedManagementAccountId || accounts[0]?.id || '';
  const selectedProductAccount = accounts.find((account) => account.id === effectiveProductAccountId);
  const visibleProducts = products.filter(
    (product) => product.accountId === effectiveManagementAccountId || !accounts.some((account) => account.id === product.accountId)
  );
  const selectedManagementProduct = visibleProducts.find((product) => product.id === selectedManagementProductId);

  useEffect(() => {
    if (focusedAccountId) {
      setSelectedManagementAccountId(focusedAccountId);
      setProductAccountId(focusedAccountId);
    }
  }, [focusedAccountId]);

  useEffect(() => {
    if (selectedManagementAccountId === '' && accounts[0]) {
      setSelectedManagementAccountId(accounts[0].id);
    }
  }, [accounts, selectedManagementAccountId]);

  useEffect(() => {
    if (visibleProducts.length === 0) {
      if (selectedManagementProductId !== '') {
        setSelectedManagementProductId('');
      }
      return;
    }
    if (!visibleProducts.some((product) => product.id === selectedManagementProductId)) {
      setSelectedManagementProductId(visibleProducts[0]!.id);
    }
  }, [selectedManagementProductId, visibleProducts]);

  useEffect(() => {
    if (selectedProductAccount) {
      setProductCurrency(selectedProductAccount.baseCurrency);
    }
  }, [selectedProductAccount?.id, selectedProductAccount?.baseCurrency]);

  useEffect(() => {
    if (selectedManagementProductId === '') {
      setSelectedProductEvents([]);
      return;
    }

    let cancelled = false;

    async function loadProductEvents() {
      const response = await fetch(`/api/products/${encodeURIComponent(selectedManagementProductId)}/ledger-events`, { method: 'GET' });
      if (!response.ok) {
        if (!cancelled) {
          setSelectedProductEvents([]);
        }
        return;
      }
      const body = (await response.json()) as { events?: LedgerEventRow[] };
      if (!cancelled) {
        setSelectedProductEvents(body.events ?? []);
      }
    }

    void loadProductEvents();

    return () => {
      cancelled = true;
    };
  }, [selectedManagementProductId]);

  async function applyProductCodeMetadata() {
    const result = await fetchProductMetadataByCode(productCode);
    if (result.metadata === undefined) {
      setProductStatus(result.status);
      return;
    }
    setProductCode(result.metadata.code);
    setProductName(result.metadata.name);
    setProductKind(result.metadata.kind);
    setProductMarket(result.metadata.market);
    setProductValuationSource(result.metadata.valuationSource);
    setProductStatus(result.status);
  }

  async function createProduct() {
    if (selectedProductAccount && productCurrency !== selectedProductAccount.baseCurrency) {
      setProductStatus('产品币种必须和归属账户币种一致');
      return;
    }
    if (effectiveProductAccountId === '') {
      setProductStatus('请先创建账户，再创建产品');
      return;
    }
    if (productValuationSource === 'auto' && productRequiresCode(productKind) && productCode.trim() === '') {
      setProductStatus('请填写产品代码，或改为手动估值');
      return;
    }
    const product: Product = {
      id: slugify(productName),
      accountId: effectiveProductAccountId,
      name: productName,
      kind: productKind,
      currency: productCurrency,
      status: 'open',
      code: normalizedOptionalText(productCode),
      market: productMarket,
      valuationSource: productValuationSource,
      providerSymbol: productValuationSource === 'auto' ? providerSymbolForProduct(productMarket, productCode) : undefined,
      feeRule: productFeeRule === 'inherit' ? undefined : productFeeRule,
      feeRate: productFeeRule === 'custom_rate' ? percentInputToRate(productFeeRate) : undefined
    };
    const response = await fetch('/api/products', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(product)
    });
    if (response.ok) {
      onProductsChanged([product]);
      setSelectedManagementAccountId(product.accountId);
      setSelectedManagementProductId(product.id);
      setProductStatus('产品已创建');
      return;
    }
    setProductStatus(await apiFailureStatus(response, '产品创建失败'));
  }

  async function deleteProduct(product: Product) {
    const response = await fetch(`/api/products/${encodeURIComponent(product.id)}`, { method: 'DELETE' });
    if (response.ok) {
      onProductDeleted(product.id);
      setSelectedManagementProductId('');
      setProductStatus('产品已删除');
      return;
    }
    setProductStatus(await apiFailureStatus(response, '产品删除失败'));
  }

  async function archiveProduct(product: Product) {
    const response = await fetch(`/api/products/${encodeURIComponent(product.id)}/archive`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ archived: true })
    });
    if (response.ok) {
      const body = (await response.json()) as { product?: Product };
      onProductsChanged([body.product ?? { ...product, archived: true }]);
      setProductStatus('产品已存档');
      return;
    }
    setProductStatus(await apiFailureStatus(response, '产品存档失败'));
  }

  return (
    <main className="pageSurface">
      <header className="pageHeader">
        <div>
          <span className="eyebrow">产品中心</span>
          <h1>产品管理</h1>
        </div>
        <span className="statusPill info" title="产品用于归集期初持仓、日常流水、估值和收益分析。">
          <PieChart aria-hidden="true" />
          当前账户 {visibleProducts.length} / 全部 {products.length} 个产品
        </span>
      </header>
      <section className="managementWorkbench" aria-label="产品管理工作区">
        <section className="panel managementPrimaryPanel">
          <h2>创建产品</h2>
          <p className="helperText">产品挂在账户下，期初导入和日常记录都会按产品归集收益。</p>
          {productStatus && <p role="status">{productStatus}</p>}
          <div className="formGrid">
            <label>
              产品名称
              <input value={productName} onChange={(event) => setProductName(event.target.value)} />
            </label>
            <label>
              产品代码
              <span className="inputActionRow">
                <input placeholder="基金代码、股票代码或 ETF 代码" value={productCode} onChange={(event) => setProductCode(event.target.value)} />
                <button type="button" className="fieldActionButton" onClick={() => void applyProductCodeMetadata()}>根据代码获取</button>
              </span>
            </label>
            <label>
              归属账户
              <select value={effectiveProductAccountId} onChange={(event) => setProductAccountId(event.target.value)}>
                {accounts.map((account) => (
                  <option value={account.id} key={`product-management-account-${account.id}`}>
                    {account.name}
                  </option>
                ))}
                {accounts.length === 0 && <option value="">请先创建账户</option>}
              </select>
            </label>
            <label>
              产品类型
              <select
                value={productKind}
                onChange={(event) => {
                  const nextKind = event.target.value as ProductKind;
                  setProductKind(nextKind);
                  setProductMarket(defaultMarketForProductKind(nextKind));
                  setProductValuationSource(defaultValuationSourceForProductKind(nextKind));
                }}
              >
                <option value="off_exchange_fund">场外基金</option>
                <option value="exchange_traded_fund">场内基金</option>
                <option value="stock">股票</option>
                <option value="bank_wealth">银行理财</option>
                <option value="cash">现金</option>
              </select>
            </label>
            <label>
              产品币种
              <select value={productCurrency} onChange={(event) => setProductCurrency(event.target.value as 'CNY' | 'USD')}>
                <option value="CNY">CNY</option>
                <option value="USD">USD</option>
              </select>
            </label>
            <label>
              交易市场/渠道
              <select value={productMarket} onChange={(event) => setProductMarket(event.target.value as ProductMarket)}>
                {productMarketOptions().map((option) => (
                  <option value={option.value} key={`product-market-${option.value}`}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              估值方式
              <select value={productValuationSource} onChange={(event) => setProductValuationSource(event.target.value as ValuationSource)}>
                <option value="auto">自动刷新净值/行情</option>
                <option value="manual">手动估值</option>
              </select>
            </label>
            <label>
              产品手续费规则
              <select value={productFeeRule} onChange={(event) => setProductFeeRule(event.target.value as ProductFeeRuleInput)}>
                {productFeeRuleOptions().map((option) => (
                  <option value={option.value} key={`product-fee-${option.value}`}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            {productFeeRule === 'custom_rate' && (
              <label>
                产品自定义费率（%）
                <input value={productFeeRate} onChange={(event) => setProductFeeRate(event.target.value)} />
              </label>
            )}
          </div>
          <p className="helperText">
            {productValuationSource === 'auto'
              ? '自动估值会用市场/渠道 + 产品代码定位数据源；没有代码时请改为手动估值。'
              : '手动估值不会自动拉净值，后续需在快速记录或记录明细中登记市值。'}
          </p>
          <div className="buttonRow">
            <button onClick={() => void createProduct()}>创建产品</button>
            <button className="managementActionButton" onClick={onStartOnboarding}>导入新持仓</button>
          </div>
        </section>
        <section className="panel managementSecondaryPanel productSelectionPanel">
          <h2>选择产品</h2>
          <label>
            产品管理账户
            <select
              value={effectiveManagementAccountId}
              onChange={(event) => {
                setSelectedManagementAccountId(event.target.value);
                setProductAccountId(event.target.value);
              }}
            >
              {accounts.map((account) => (
                <option value={account.id} key={`product-list-account-${account.id}`}>
                  {account.name}
                </option>
              ))}
              {accounts.length === 0 && <option value="">请先创建账户</option>}
            </select>
          </label>
          {products.length === 0 && (
            <article className="recordItem">
              <strong>还没有产品</strong>
              <span>可以先创建产品，也可以在初始化导入期初持仓时自动创建。</span>
            </article>
          )}
          {products.length > 0 && visibleProducts.length === 0 && (
            <article className="recordItem">
              <strong>当前账户还没有产品</strong>
              <span>先在左侧创建产品，或到初始化导入登记期初持仓。</span>
            </article>
          )}
          {visibleProducts.length > 0 && (
            <>
              <label>
                产品选择
                <select value={selectedManagementProduct?.id ?? ''} onChange={(event) => setSelectedManagementProductId(event.target.value)}>
                  {visibleProducts.map((product) => (
                    <option value={product.id} key={`product-management-choice-${product.id}`}>
                      {product.name} · {kindLabelForProduct(product.kind)} · {product.currency} · {productAvailabilityLabel(product)}
                    </option>
                  ))}
                </select>
              </label>
              {selectedManagementProduct && (
                <>
                  <article
                    className={selectedManagementProduct.archived === true ? 'recordItem selectedProductActionPanel archivedProductItem' : 'recordItem selectedProductActionPanel'}
                    aria-label="选中产品操作"
                  >
                    <strong data-testid="product-management-name">
                      {selectedManagementProduct.name} · {kindLabelForProduct(selectedManagementProduct.kind)} · {selectedManagementProduct.currency} · {productAvailabilityLabel(selectedManagementProduct)}
                    </strong>
                    <span>
                      归属账户：{accounts.find((candidate) => candidate.id === selectedManagementProduct.accountId)?.name ?? selectedManagementProduct.accountId} · 代码{' '}
                      {selectedManagementProduct.code ?? '-'} · {selectedManagementProduct.market ?? '-'} · {valuationSourceLabel(selectedManagementProduct.valuationSource)} · 手续费{' '}
                      {selectedManagementProduct.feeRule === undefined ? `继承账户 ${feeRuleLabel(defaultFeeRuleForProduct(selectedManagementProduct, accounts))}` : feeRuleLabel(selectedManagementProduct.feeRule)}
                      {selectedManagementProduct.feeRate === undefined ? '' : ` ${rateToPercentInput(selectedManagementProduct.feeRate)}%`}
                    </span>
                    {selectedManagementProduct.status === 'open' && selectedManagementProduct.archived !== true && (
                      <div className="buttonRow compactActionRow" aria-label={`${selectedManagementProduct.name} 日常操作`}>
                        <button className="managementActionButton" title="回到快速记录并预选这个产品的买入动作" onClick={() => onStartQuickRecord(selectedManagementProduct.id, 'buy')}>记录买入</button>
                        <button className="managementActionButton" title="回到快速记录并预选这个产品的卖出或赎回动作" onClick={() => onStartQuickRecord(selectedManagementProduct.id, 'redeem')}>记录卖出/赎回</button>
                        <button className="managementActionButton" title="回到快速记录并预选这个产品的估值动作" onClick={() => onStartQuickRecord(selectedManagementProduct.id, 'valuation')}>登记估值</button>
                      </div>
                    )}
                    <div className="buttonRow compactActionRow">
                      <button className="managementActionButton" title="打开记录明细，查看这个产品的期初、交易、估值、修订和校准记录" onClick={() => onOpenRecordDetails(selectedManagementProduct.id)}>查看明细</button>
                      {selectedManagementProduct.archived !== true && (
                        <>
                          <button className="managementActionButton dangerAction" title="仅未写入任何流水记录的产品可以删除；有流水记录时请使用存档" onClick={() => void deleteProduct(selectedManagementProduct)}>删除产品</button>
                          <button className="managementActionButton" title="存档后产品会保留历史收益，但不再出现在新交易和定投下拉框中" onClick={() => void archiveProduct(selectedManagementProduct)}>存档产品</button>
                        </>
                      )}
                    </div>
                  </article>
                  <ProductValuationTimeline product={selectedManagementProduct} events={selectedProductEvents} />
                </>
              )}
            </>
          )}
        </section>
      </section>
    </main>
  );
}

function Onboarding({
  accounts,
  products,
  backups,
  onAccountsChanged,
  onProductsChanged,
  onOpenRecordDetails
}: {
  accounts: Account[];
  products: Product[];
  backups: BackupSnapshot[];
  onAccountsChanged: (accounts: Account[]) => void;
  onProductsChanged: (products: Product[]) => void;
  onOpenRecordDetails: (productId: string, eventId?: string) => void;
}) {
  const [productName, setProductName] = useState('易方达沪深300ETF联接');
  const [openingDate, setOpeningDate] = useState(todayIsoDate);
  const [openingQuantity, setOpeningQuantity] = useState('');
  const [marketValue, setMarketValue] = useState('');
  const [costBasis, setCostBasis] = useState('');
  const [onboardingAccountSelection, setOnboardingAccountSelection] = useState('');
  const [openingAccountId, setOpeningAccountId] = useState('');
  const [openingProductKind, setOpeningProductKind] = useState<ProductKind>('off_exchange_fund');
  const [openingCurrency, setOpeningCurrency] = useState<'CNY' | 'USD'>('CNY');
  const [status, setStatus] = useState('');
  const [onboardingScenario, setOnboardingScenario] = useState<OnboardingScenario>('known_cost');
  const [csvText, setCsvText] = useState('');
  const [csvStatus, setCsvStatus] = useState('');
  const [previewEvents, setPreviewEvents] = useState<ReturnType<typeof parseOpeningPositionCsv>['events']>([]);
  const [previewProducts, setPreviewProducts] = useState<ReturnType<typeof parseOpeningPositionCsv>['products']>([]);
  const [csvPreviewHasErrors, setCsvPreviewHasErrors] = useState(true);
  const [localBackups, setLocalBackups] = useState(backups);
  const [backupStatus, setBackupStatus] = useState('');
  const [accountName, setAccountName] = useState('天天基金');
  const [accountType, setAccountType] = useState('fund_platform');
  const [accountBaseCurrency, setAccountBaseCurrency] = useState<'CNY' | 'USD'>('CNY');
  const [onboardingAccountFeeRule, setOnboardingAccountFeeRule] = useState<FeeRule>('fund_channel_0.12%');
  const [onboardingAccountFundFeeRate, setOnboardingAccountFundFeeRate] = useState('');
  const [onboardingAccountStockFeeRule, setOnboardingAccountStockFeeRule] = useState<FeeRule>('brokerage_0.03%');
  const [onboardingAccountStockFeeRate, setOnboardingAccountStockFeeRate] = useState('');
  const [accountStatus, setAccountStatus] = useState('');
  const [newProductName, setNewProductName] = useState('沪深300指数基金');
  const [newProductCode, setNewProductCode] = useState('');
  const [newProductAccountId, setNewProductAccountId] = useState('');
  const [newProductKind, setNewProductKind] = useState('off_exchange_fund');
  const [newProductCurrency, setNewProductCurrency] = useState<'CNY' | 'USD'>('CNY');
  const [newProductMarket, setNewProductMarket] = useState<ProductMarket>('CN_FUND');
  const [newProductValuationSource, setNewProductValuationSource] = useState<ValuationSource>('auto');
  const [newProductFeeRule, setNewProductFeeRule] = useState<ProductFeeRuleInput>('inherit');
  const [newProductFeeRate, setNewProductFeeRate] = useState('');
  const [productStatus, setProductStatus] = useState('');
  const [openingProductCode, setOpeningProductCode] = useState('');
  const [openingProductMarket, setOpeningProductMarket] = useState<ProductMarket>('CN_FUND');
  const [openingProductValuationSource, setOpeningProductValuationSource] = useState<ValuationSource>('auto');
  const [openingProductFeeRule, setOpeningProductFeeRule] = useState<ProductFeeRuleInput>('inherit');
  const [openingProductFeeRate, setOpeningProductFeeRate] = useState('');
  const [openingProductSelection, setOpeningProductSelection] = useState(NEW_PRODUCT_OPTION);
  const [openingUnitValue, setOpeningUnitValue] = useState('');
  const [closedProductName, setClosedProductName] = useState('短债基金 A');
  const [closedProductCode, setClosedProductCode] = useState('');
  const [closedProceeds, setClosedProceeds] = useState('82180');
  const [closedCostBasis, setClosedCostBasis] = useState('80000');
  const [closedDate, setClosedDate] = useState('2025-12-28');
  const [closedAccountId, setClosedAccountId] = useState('');
  const [closedProductKind, setClosedProductKind] = useState<ProductKind>('off_exchange_fund');
  const [closedCurrency, setClosedCurrency] = useState<'CNY' | 'USD'>('CNY');
  const [closedProductMarket, setClosedProductMarket] = useState<ProductMarket>('CN_FUND');
  const [closedProductValuationSource, setClosedProductValuationSource] = useState<ValuationSource>('manual');
  const [closedProductFeeRule, setClosedProductFeeRule] = useState<ProductFeeRuleInput>('inherit');
  const [closedProductFeeRate, setClosedProductFeeRate] = useState('');
  const [closedProductSelection, setClosedProductSelection] = useState(NEW_PRODUCT_OPTION);
  const [closedStatus, setClosedStatus] = useState('');
  const [lastClosedImport, setLastClosedImport] = useState<{ productId: string; eventId: string } | undefined>(undefined);
  const csvCanSubmit = previewEvents.length > 0 && !csvPreviewHasErrors;
  const existingDuplicateProductIds = existingDuplicateOpeningProductIds(previewEvents, products);
  const importedMarketValueOnlyProductIds = existingMarketValueOnlyProductIds(previewEvents, products);
  const isCreatingOnboardingAccount = accounts.length === 0 || onboardingAccountSelection === NEW_ACCOUNT_OPTION;
  const selectedOnboardingAccountId = onboardingAccountSelection && onboardingAccountSelection !== NEW_ACCOUNT_OPTION ? onboardingAccountSelection : openingAccountId || accounts[0]?.id || '';
  const effectiveOpeningAccountId = isCreatingOnboardingAccount ? '' : selectedOnboardingAccountId;
  const effectiveNewProductAccountId = isCreatingOnboardingAccount ? '' : newProductAccountId || accounts[0]!.id;
  const effectiveClosedAccountId = isCreatingOnboardingAccount ? '' : closedAccountId || accounts[0]!.id;
  const selectedOpeningAccount = accounts.find((account) => account.id === effectiveOpeningAccountId);
  const selectedNewProductAccount = accounts.find((account) => account.id === effectiveNewProductAccountId);
  const selectedClosedAccount = accounts.find((account) => account.id === effectiveClosedAccountId);
  const openingProductsForAccount = products.filter((product) => product.accountId === effectiveOpeningAccountId && product.status === 'open' && product.archived !== true);
  const selectedOpeningProduct = openingProductsForAccount.find((product) => product.id === openingProductSelection);
  const effectiveOpeningProductSelection = selectedOpeningProduct?.id ?? NEW_PRODUCT_OPTION;
  const closedProductsForAccount = products.filter((product) => product.accountId === effectiveClosedAccountId && product.status === 'closed' && product.archived !== true);
  const selectedClosedProduct = closedProductsForAccount.find((product) => product.id === closedProductSelection);
  const effectiveClosedProductSelection = selectedClosedProduct?.id ?? NEW_PRODUCT_OPTION;
  const openingProductKindForForm = selectedOpeningProduct?.kind ?? openingProductKind;
  const openingCurrencyForForm = selectedOpeningProduct?.currency ?? openingCurrency;
  const closedCurrencyForForm = selectedClosedProduct?.currency ?? closedCurrency;
  const openingUsesQuantity = openingProductKindForForm !== 'bank_wealth' && openingProductKindForForm !== 'cash';
  const openingUsesQuantityForScenario = openingUsesQuantity && onboardingScenario !== 'market_value_only';
  const openingUsesCostBasis = openingProductKindForForm !== 'cash' && onboardingScenario === 'known_cost';
  const showProductSetup = onboardingScenario === 'known_cost' || onboardingScenario === 'market_value_only';
  const showOpeningPosition = onboardingScenario === 'known_cost' || onboardingScenario === 'market_value_only';
  const showBatchImport = onboardingScenario === 'batch';
  const showClosedSummary = onboardingScenario === 'closed_summary';
  const openingUiValues = resolveOpeningPositionUiValues({
    usesQuantity: openingUsesQuantityForScenario,
    quantity: openingQuantity,
    marketValue,
    unitValue: openingUnitValue
  });
  const parsedClosedProfitPreview = Number(closedProceeds) - Number(closedCostBasis);
  const closedProfitPreview = Number.isFinite(parsedClosedProfitPreview)
    ? formatCurrencyAmount(parsedClosedProfitPreview, closedCurrencyForForm)
    : undefined;
  const scenarioSummaryLabel = onboardingScenarioLabel(onboardingScenario);
  const currentMarketValuePreview = formatInputMoney(openingUiValues.marketValue, openingCurrencyForForm);
  const currentCostBasisPreview = costBasis.trim() === '' ? '成本待补' : formatInputMoney(costBasis, openingCurrencyForForm);
  const onboardingBackupLabel = localBackups[0]?.createdAt ? `最近备份 ${formatBackupDateTime(localBackups[0].createdAt)}` : '尚无备份';

  useEffect(() => {
    setLocalBackups(backups);
  }, [backups]);

  useEffect(() => {
    if (selectedNewProductAccount) {
      setNewProductCurrency(selectedNewProductAccount.baseCurrency);
    }
  }, [selectedNewProductAccount?.id, selectedNewProductAccount?.baseCurrency]);

  useEffect(() => {
    if (selectedOpeningAccount) {
      setOpeningCurrency(selectedOpeningAccount.baseCurrency);
    }
  }, [selectedOpeningAccount?.id, selectedOpeningAccount?.baseCurrency]);

  useEffect(() => {
    if (selectedClosedAccount) {
      setClosedCurrency(selectedClosedAccount.baseCurrency);
    }
  }, [selectedClosedAccount?.id, selectedClosedAccount?.baseCurrency]);

  function chooseOnboardingScenario(scenario: OnboardingScenario) {
    setOnboardingScenario(scenario);
    if (scenario === 'market_value_only') {
      setCostBasis('');
      setStatus('只知道当前市值：历史成本已留空，本次导入将标记 market_value_only。');
    }
    if (scenario === 'known_cost' && costBasis.trim() === '') {
      setStatus('已持有且知道成本：请核对建账日市值和历史成本。');
    }
    if (scenario === 'batch') {
      setCsvStatus('批量导入：先粘贴 CSV 或上传文件，再预览确认。');
    }
    if (scenario === 'closed_summary') {
      setClosedStatus('已清仓收益：填写到账金额和成本即可纳入历史收益。');
    }
  }

  async function applyNewProductCodeMetadata() {
    const result = await fetchProductMetadataByCode(newProductCode);
    if (result.metadata === undefined) {
      setProductStatus(result.status);
      return;
    }
    setNewProductCode(result.metadata.code);
    setNewProductName(result.metadata.name);
    setNewProductKind(result.metadata.kind);
    setNewProductMarket(result.metadata.market);
    setNewProductValuationSource(result.metadata.valuationSource);
    setProductStatus(result.status);
  }

  async function applyOpeningProductCodeMetadata() {
    const result = await fetchProductMetadataByCode(openingProductCode);
    if (result.metadata === undefined) {
      setStatus(result.status);
      return;
    }
    setOpeningProductCode(result.metadata.code);
    setProductName(result.metadata.name);
    setOpeningProductKind(result.metadata.kind);
    setOpeningProductMarket(result.metadata.market);
    setOpeningProductValuationSource(result.metadata.valuationSource);
    setStatus(result.status);
  }

  async function importOpeningPosition() {
    const productId = selectedOpeningProduct?.id ?? slugify(productName);
    if (!isValidIsoDate(openingDate)) {
      setStatus('请输入有效建账日期');
      return;
    }
    const resolvedOpeningValues = resolveOpeningPositionValues({
      usesQuantity: openingUsesQuantityForScenario,
      quantity: openingUiValues.quantity,
      marketValue: openingUiValues.marketValue,
      unitValue: openingUiValues.unitValue
    });
    if (resolvedOpeningValues.error) {
      setStatus(resolvedOpeningValues.error);
      return;
    }
    const parsedOpeningQuantity = resolvedOpeningValues.quantity;
    const parsedMarketValue = resolvedOpeningValues.marketValue;
    const parsedCostBasis = openingUsesCostBasis
      ? (costBasis.trim() === '' ? undefined : Number(costBasis))
      : onboardingScenario === 'market_value_only'
        ? undefined
        : parsedMarketValue;
    if (parsedCostBasis !== undefined && !Number.isFinite(parsedCostBasis)) {
      setStatus('请输入有效历史成本，或留空按只知道市值建账');
      return;
    }
    if (selectedOpeningAccount && openingCurrencyForForm !== selectedOpeningAccount.baseCurrency) {
      setStatus('期初产品币种必须和归属账户币种一致');
      return;
    }
    if (effectiveOpeningAccountId === '') {
      setStatus('请先创建账户，再导入期初持仓');
      return;
    }
    const product: Product = selectedOpeningProduct ?? {
      id: productId,
      accountId: effectiveOpeningAccountId,
      name: productName,
      kind: openingProductKind,
      currency: openingCurrency,
      status: 'open',
      code: normalizedOptionalText(openingProductCode),
      market: openingProductMarket,
      valuationSource: openingProductValuationSource,
      providerSymbol: openingProductValuationSource === 'auto' ? providerSymbolForProduct(openingProductMarket, openingProductCode) : undefined,
      feeRule: openingProductFeeRule === 'inherit' ? undefined : openingProductFeeRule,
      feeRate: openingProductFeeRule === 'custom_rate' ? percentInputToRate(openingProductFeeRate) : undefined
    };
    const productsToCreate = selectedOpeningProduct ? [] : [product];
    const response = await fetch('/api/onboarding/opening-positions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        products: productsToCreate,
        events: [
          {
            id: `opening-${openingDate}-${Date.now()}`,
            date: openingDate,
            type: 'opening_position',
            accountId: effectiveOpeningAccountId,
            productId,
            currency: openingCurrencyForForm,
            ...(parsedOpeningQuantity === undefined ? {} : { quantity: parsedOpeningQuantity }),
            marketValue: parsedMarketValue,
            ...(parsedCostBasis === undefined ? {} : { costBasis: parsedCostBasis }),
            dataQuality: parsedCostBasis === undefined ? 'market_value_only' : 'opening_cost_known'
          }
        ]
      })
    });
    if (response.ok) {
      if (!selectedOpeningProduct) {
        onProductsChanged([product]);
        setOpeningProductSelection(product.id);
      }
      setStatus('期初持仓已导入');
      return;
    }
    setStatus(await apiFailureStatus(response, '期初持仓导入失败'));
  }

  function previewCsv() {
    const result = withOpeningImportConflicts(parseOpeningPositionCsv(csvText), products, accounts);
    setPreviewEvents(result.events);
    setPreviewProducts(result.products);
    setCsvPreviewHasErrors(result.errors.length > 0);
    setCsvStatus(result.errors.length > 0 ? result.errors.map((error) => `${error.row}:${error.message}`).join('；') : openingImportPreviewStatus(result, ''));
  }

  async function uploadCsvFile(file: File) {
    const text = await readFileText(file);
    setCsvText(text);
    const result = withOpeningImportConflicts(parseOpeningPositionCsv(text), products, accounts);
    setPreviewEvents(result.events);
    setPreviewProducts(result.products);
    setCsvPreviewHasErrors(result.errors.length > 0);
    setCsvStatus(
      result.errors.length > 0
        ? result.errors.map((error) => `${error.row}:${error.message}`).join('；')
        : openingImportPreviewStatus(result, `文件 ${file.name} 已读取，`)
    );
  }

  async function submitCsvImport() {
    const response = await fetch('/api/onboarding/opening-positions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ events: previewEvents, products: previewProducts })
    });
    if (response.ok) {
      onProductsChanged(previewProducts);
      setCsvStatus('批量期初持仓已导入');
      return;
    }
    setCsvStatus(await apiFailureStatus(response, '批量期初持仓导入失败'));
  }

  async function runOnboardingBackup() {
    const response = await fetch('/api/backups', { method: 'POST' });
    if (response.ok) {
      const body = (await response.json()) as { backup: BackupSnapshot };
      setLocalBackups([body.backup, ...localBackups]);
      setBackupStatus('导入前备份已创建');
      return;
    }
    setBackupStatus('导入前备份失败');
  }

  async function createAccount() {
    const account: Account = {
      id: slugify(accountName),
      name: accountName,
      type: accountType,
      baseCurrency: accountBaseCurrency,
      defaultFeeRule: onboardingAccountFeeRule,
      defaultFundFeeRule: onboardingAccountFeeRule,
      defaultFundFeeRate: onboardingAccountFeeRule === 'custom_rate' ? percentInputToRate(onboardingAccountFundFeeRate) : undefined,
      defaultStockFeeRule: onboardingAccountStockFeeRule,
      defaultStockFeeRate: onboardingAccountStockFeeRule === 'custom_rate' ? percentInputToRate(onboardingAccountStockFeeRate) : undefined
    };
    const response = await fetch('/api/accounts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(account)
    });
    if (response.ok) {
      onAccountsChanged([account]);
      setOnboardingAccountSelection(account.id);
      setOpeningAccountId(account.id);
      setOpeningCurrency(account.baseCurrency);
      setNewProductAccountId(account.id);
      setNewProductCurrency(account.baseCurrency);
      setClosedAccountId(account.id);
      setClosedCurrency(account.baseCurrency);
      setAccountStatus('账户已创建');
      return;
    }
    setAccountStatus(await apiFailureStatus(response, '账户创建失败'));
  }

  async function createProduct() {
    if (selectedNewProductAccount && newProductCurrency !== selectedNewProductAccount.baseCurrency) {
      setProductStatus('新产品币种必须和归属账户币种一致');
      return;
    }
    if (effectiveNewProductAccountId === '') {
      setProductStatus('请先创建账户，再创建产品');
      return;
    }
    if (newProductValuationSource === 'auto' && productRequiresCode(newProductKind as ProductKind) && newProductCode.trim() === '') {
      setProductStatus('请填写产品代码，或改为手动估值');
      return;
    }
    const product: Product = {
      id: slugify(newProductName),
      accountId: effectiveNewProductAccountId,
      name: newProductName,
      kind: newProductKind as ProductKind,
      currency: newProductCurrency,
      status: 'open',
      code: normalizedOptionalText(newProductCode),
      market: newProductMarket,
      valuationSource: newProductValuationSource,
      providerSymbol: newProductValuationSource === 'auto' ? providerSymbolForProduct(newProductMarket, newProductCode) : undefined,
      feeRule: newProductFeeRule === 'inherit' ? undefined : newProductFeeRule,
      feeRate: newProductFeeRule === 'custom_rate' ? percentInputToRate(newProductFeeRate) : undefined
    };
    const response = await fetch('/api/products', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(product)
    });
    if (response.ok) {
      onProductsChanged([product]);
      setProductStatus('产品已创建');
      return;
    }
    setProductStatus(await apiFailureStatus(response, '产品创建失败'));
  }

  async function importClosedPositionSummary() {
    const productId = selectedClosedProduct?.id ?? slugify(closedProductName);
    const eventId = `closed-summary:${productId}:${closedDate}`;
    const parsedClosedProceeds = Number(closedProceeds);
    const parsedClosedCostBasis = Number(closedCostBasis);
    if (!isValidIsoDate(closedDate)) {
      setClosedStatus('请输入有效已清仓日期');
      return;
    }
    if (!Number.isFinite(parsedClosedProceeds) || parsedClosedProceeds < 0) {
      setClosedStatus('请输入有效已清仓到账金额');
      return;
    }
    if (!Number.isFinite(parsedClosedCostBasis) || parsedClosedCostBasis <= 0) {
      setClosedStatus('请输入有效已清仓成本');
      return;
    }
    if (selectedClosedAccount && closedCurrencyForForm !== selectedClosedAccount.baseCurrency) {
      setClosedStatus('已清仓币种必须和归属账户币种一致');
      return;
    }
    if (effectiveClosedAccountId === '') {
      setClosedStatus('请先创建账户，再导入已清仓收益');
      return;
    }
    const product: Product = selectedClosedProduct ?? {
      id: productId,
      accountId: effectiveClosedAccountId,
      name: closedProductName,
      kind: closedProductKind,
      currency: closedCurrency,
      status: 'closed',
      code: normalizedOptionalText(closedProductCode),
      market: closedProductMarket,
      valuationSource: closedProductValuationSource,
      providerSymbol: closedProductValuationSource === 'auto' ? providerSymbolForProduct(closedProductMarket, closedProductCode) : undefined,
      feeRule: closedProductFeeRule === 'inherit' ? undefined : closedProductFeeRule,
      feeRate: closedProductFeeRule === 'custom_rate' ? percentInputToRate(closedProductFeeRate) : undefined
    };
    const productsToCreate = selectedClosedProduct ? [] : [product];
    const response = await fetch('/api/onboarding/opening-positions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        products: productsToCreate,
        events: [
          {
            id: eventId,
            date: closedDate,
            type: 'closed_position_summary',
            accountId: effectiveClosedAccountId,
            productId,
            currency: closedCurrencyForForm,
            amount: parsedClosedProceeds,
            costBasis: parsedClosedCostBasis,
            reason: '建账前已清仓收益汇总'
          }
        ]
      })
    });
    if (response.ok) {
      if (!selectedClosedProduct) {
        onProductsChanged([product]);
        setClosedProductSelection(product.id);
      }
      setLastClosedImport({ productId, eventId });
    }
    setClosedStatus(response.ok ? '已清仓收益汇总已导入' : '已清仓收益汇总导入失败');
  }

  return (
    <main className="pageSurface">
      <header className="pageHeader onboardingHeroHeader">
        <div>
          <span className="eyebrow">已有资产建账工作台</span>
          <h1>初始化导入</h1>
        </div>
        <span className="statusPill info" title="期初持仓会创建 opening_position 起点；批量导入必须先预览，通过后才写入账本。">
          <Upload aria-hidden="true" />
          不伪造历史交易
        </span>
      </header>
      <section className="onboardingStatusBoard" aria-label="初始化导入状态">
        <article className="onboardingSummaryLane scenario" aria-label="建账场景状态" title="选择当前建账方式，页面会保留对应表单和状态提示。">
          <ClipboardList aria-hidden="true" />
          <span>建账场景</span>
          <strong>场景 {scenarioSummaryLabel}</strong>
          <small>{onboardingScenario === 'batch' ? '批量期初持仓' : onboardingScenario === 'closed_summary' ? '已清仓收益' : '单条期初持仓'}</small>
        </article>
        <article className="onboardingSummaryLane opening" aria-label="期初持仓状态" title="期初市值和历史成本用于建立建账日起点；缺少成本会标记为只保证建账后精确。">
          <CircleDollarSign aria-hidden="true" />
          <span>期初金额</span>
          <strong>当前市值 {currentMarketValuePreview}</strong>
          <small>历史成本 {currentCostBasisPreview}</small>
        </article>
        <article className="onboardingSummaryLane batch" aria-label="批量导入状态" title="CSV 预览通过前不会写入账本。">
          <ListChecks aria-hidden="true" />
          <span>批量导入</span>
          <strong>批量预览 {previewEvents.length}</strong>
          <small>{csvCanSubmit ? '可提交' : '不可提交'}</small>
        </article>
        <article className="onboardingSummaryLane backup" aria-label="导入安全状态" title="批量导入或大规模建账前建议先创建本地 SQLite 备份。">
          <ShieldCheck aria-hidden="true" />
          <span>导入安全</span>
          <strong>{onboardingBackupLabel}</strong>
          <small>{backupStatus ? '最近动作已反馈' : '导入前可备份'}</small>
        </article>
      </section>
      <div className="onboardingWorkbench onboardingStepWorkbench" aria-label="初始化导入工作区">
      <section className="panel onboardingScenarioPanel">
        <h2>先选你的建账场景</h2>
        <div className="scenarioButtonRow" aria-label="建账场景选择">
          {onboardingScenarioOptions().map((option) => (
            <button
              key={option.value}
              aria-pressed={onboardingScenario === option.value}
              className="scenarioButton"
              title={option.title}
              onClick={() => chooseOnboardingScenario(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </section>
      <section className="panel accountProductPanel onboardingStepPanel" aria-label="账户建账工作区">
        <h2>第 1 步：账户</h2>
        <p className="helperText">先创建或选择账户；账户决定持仓归属、现金流位置和产品币种。</p>
        {accounts.length === 0 && <p className="helperText">还没有账户，先在第 1 步创建账户。</p>}
        {accountStatus && <p role="status">{accountStatus}</p>}
        <div className="formGrid">
          <label>
            初始化导入使用账户
            <select
              value={isCreatingOnboardingAccount ? NEW_ACCOUNT_OPTION : effectiveOpeningAccountId}
              onChange={(event) => {
                const nextAccountId = event.target.value;
                if (nextAccountId === NEW_ACCOUNT_OPTION) {
                  setOnboardingAccountSelection(NEW_ACCOUNT_OPTION);
                  setOpeningAccountId('');
                  setNewProductAccountId('');
                  setClosedAccountId('');
                  setOpeningProductSelection(NEW_PRODUCT_OPTION);
                  setClosedProductSelection(NEW_PRODUCT_OPTION);
                  return;
                }
                const nextAccount = accounts.find((account) => account.id === nextAccountId) as Account;
                setOnboardingAccountSelection(nextAccountId);
                setOpeningAccountId(nextAccountId);
                setNewProductAccountId(nextAccountId);
                setClosedAccountId(nextAccountId);
                setOpeningProductSelection(NEW_PRODUCT_OPTION);
                setClosedProductSelection(NEW_PRODUCT_OPTION);
                setOpeningCurrency(nextAccount.baseCurrency);
                setNewProductCurrency(nextAccount.baseCurrency);
                setClosedCurrency(nextAccount.baseCurrency);
              }}
            >
              {accounts.map((account) => (
                <option value={account.id} key={`onboarding-selected-account-${account.id}`}>
                  {account.name}
                </option>
              ))}
              <option value={NEW_ACCOUNT_OPTION}>{accounts.length === 0 ? '新建账户' : '新建账户'}</option>
            </select>
          </label>
          {!isCreatingOnboardingAccount && selectedOpeningAccount ? (
            <>
              {accountReadonlyFields(selectedOpeningAccount, '已有账户').map((field) => (
                <label key={`onboarding-existing-account-${field.label}`}>
                  {field.label}
                  <input value={field.value} readOnly />
                </label>
              ))}
            </>
          ) : (
            <>
              <label>
                账户名称
                <input value={accountName} onChange={(event) => setAccountName(event.target.value)} />
              </label>
              <label>
                账户类型
                <select
                  value={accountType}
                  onChange={(event) => {
                    const nextType = event.target.value;
                    setAccountType(nextType);
                    setOnboardingAccountFeeRule(defaultFundFeeRuleForAccountType(nextType));
                    setOnboardingAccountStockFeeRule(defaultStockFeeRuleForAccountType(nextType));
                  }}
                >
                  <option value="fund_platform">基金平台</option>
                  <option value="brokerage">证券账户</option>
                  <option value="bank_wealth">银行理财</option>
                  <option value="cash">现金账户</option>
                </select>
              </label>
              <label>
                账户币种
                <select value={accountBaseCurrency} onChange={(event) => setAccountBaseCurrency(event.target.value as 'CNY' | 'USD')}>
                  <option value="CNY">CNY</option>
                  <option value="USD">USD</option>
                </select>
              </label>
              <label>
                基金默认手续费规则
                <select value={onboardingAccountFeeRule} onChange={(event) => setOnboardingAccountFeeRule(event.target.value as FeeRule)}>
                  {feeRuleOptions('account').map((option) => (
                    <option value={option.value} key={`onboarding-account-fee-${option.value}`}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              {onboardingAccountFeeRule === 'custom_rate' && (
                <label>
                  基金自定义费率（%）
                  <input value={onboardingAccountFundFeeRate} onChange={(event) => setOnboardingAccountFundFeeRate(event.target.value)} />
                </label>
              )}
              <label>
                股票/场内默认手续费规则
                <select value={onboardingAccountStockFeeRule} onChange={(event) => setOnboardingAccountStockFeeRule(event.target.value as FeeRule)}>
                  {feeRuleOptions('account').map((option) => (
                    <option value={option.value} key={`onboarding-stock-fee-${option.value}`}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              {onboardingAccountStockFeeRule === 'custom_rate' && (
                <label>
                  股票/场内自定义费率（%）
                  <input value={onboardingAccountStockFeeRate} onChange={(event) => setOnboardingAccountStockFeeRate(event.target.value)} />
                </label>
              )}
            </>
          )}
        </div>
        {isCreatingOnboardingAccount && <button onClick={() => void createAccount()}>创建账户</button>}
      </section>
      <section className={`panel productSetupPanel onboardingStepPanel ${showProductSetup ? '' : 'inactiveOnboardingModule'}`} aria-label={showProductSetup ? '产品建账工作区' : undefined}>
        <h2>第 2 步：产品</h2>
        <p className="helperText">已有产品可以先建在这里；也可以在第 3 步导入期初持仓时随持仓自动创建。</p>
        {accounts.length === 0 && <p className="helperText">账户建立后，再选择产品和导入持仓。</p>}
        {productStatus && <p role="status">{productStatus}</p>}
        <div className="formGrid">
          <label>
            初始化导入使用产品
            <select value={effectiveOpeningProductSelection} onChange={(event) => setOpeningProductSelection(event.target.value)}>
              {openingProductsForAccount.map((product) => (
                <option value={product.id} key={`opening-selected-product-${product.id}`}>
                  {product.name}
                </option>
              ))}
              <option value={NEW_PRODUCT_OPTION}>新建产品</option>
            </select>
          </label>
          {selectedOpeningProduct ? (
            <>
              {productReadonlyFields(selectedOpeningProduct, accounts, '已有产品').map((field) => (
                <label key={`opening-existing-${field.label}`}>
                  {field.label}
                  <input value={field.value} readOnly />
                </label>
              ))}
            </>
          ) : (
            <>
              <label>
                新产品名称
                <input value={newProductName} onChange={(event) => setNewProductName(event.target.value)} />
              </label>
              <label>
                新产品代码
                <span className="inputActionRow">
                  <input placeholder="基金代码、股票代码或 ETF 代码" value={newProductCode} onChange={(event) => setNewProductCode(event.target.value)} />
                  <button type="button" className="fieldActionButton" onClick={() => void applyNewProductCodeMetadata()}>根据代码获取</button>
                </span>
              </label>
              <label>
                新产品归属账户
                <select value={effectiveNewProductAccountId} onChange={(event) => setNewProductAccountId(event.target.value)}>
                  {accounts.map((account) => (
                    <option value={account.id} key={`new-product-account-${account.id}`}>
                      {account.name}
                    </option>
                  ))}
                  {accounts.length === 0 && <option value="">请先创建账户</option>}
                </select>
              </label>
              <label>
                新产品类型
                <select
                  value={newProductKind}
                onChange={(event) => {
                  const nextKind = event.target.value as ProductKind;
                  setNewProductKind(nextKind);
                  setNewProductMarket(defaultMarketForProductKind(nextKind));
                  setNewProductValuationSource(defaultValuationSourceForProductKind(nextKind));
                }}
                >
                  <option value="off_exchange_fund">场外基金</option>
                  <option value="exchange_traded_fund">场内基金</option>
                  <option value="stock">股票</option>
                  <option value="bank_wealth">银行理财</option>
                  <option value="cash">现金</option>
                </select>
              </label>
              <label>
                新产品币种
                <select value={newProductCurrency} onChange={(event) => setNewProductCurrency(event.target.value as 'CNY' | 'USD')}>
                  <option value="CNY">CNY</option>
                  <option value="USD">USD</option>
                </select>
              </label>
              <label>
                新产品市场/渠道
                <select value={newProductMarket} onChange={(event) => setNewProductMarket(event.target.value as ProductMarket)}>
                  {productMarketOptions().map((option) => (
                    <option value={option.value} key={`new-product-market-${option.value}`}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                新产品估值方式
                <select value={newProductValuationSource} onChange={(event) => setNewProductValuationSource(event.target.value as ValuationSource)}>
                  <option value="auto">自动刷新净值/行情</option>
                  <option value="manual">手动估值</option>
                </select>
              </label>
              <label>
                新产品手续费规则
                <select value={newProductFeeRule} onChange={(event) => setNewProductFeeRule(event.target.value as ProductFeeRuleInput)}>
                  {productFeeRuleOptions().map((option) => (
                    <option value={option.value} key={`new-product-fee-${option.value}`}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              {newProductFeeRule === 'custom_rate' && (
                <label>
                  新产品自定义费率（%）
                  <input value={newProductFeeRate} onChange={(event) => setNewProductFeeRate(event.target.value)} />
                </label>
              )}
            </>
          )}
        </div>
        {!selectedOpeningProduct && <button onClick={() => void createProduct()}>创建产品</button>}
      </section>
      <section className={`panel openingWorkbenchPanel ${showOpeningPosition ? '' : 'inactiveOnboardingModule'}`} aria-label={showOpeningPosition ? '期初持仓工作区' : undefined}>
        <h2>第 3 步：期初持仓</h2>
        <p className="helperText">完成账户后，把建账日已经持有的产品登记为 opening_position 起点；份额、总市值、单位净值任意填写两项即可。</p>
        {status && <p role="status">{status}</p>}
        <div className="formGrid">
          <label>
            建账日期
            <input type="date" value={openingDate} onChange={(event) => setOpeningDate(event.target.value)} />
          </label>
          {selectedOpeningProduct ? (
            <label>
              期初产品
              <input value={`${selectedOpeningProduct.name} · ${kindLabelForProduct(selectedOpeningProduct.kind)} · ${selectedOpeningProduct.currency}`} readOnly />
            </label>
          ) : (
            <>
              <label>
                产品名称
                <input value={productName} onChange={(event) => setProductName(event.target.value)} />
              </label>
              <label>
                期初产品代码
                <span className="inputActionRow">
                  <input placeholder="可用于后续自动净值/行情刷新" value={openingProductCode} onChange={(event) => setOpeningProductCode(event.target.value)} />
                  <button type="button" className="fieldActionButton" onClick={() => void applyOpeningProductCodeMetadata()}>根据代码获取</button>
                </span>
              </label>
            </>
          )}
          {openingUsesQuantityForScenario && (
            <label>
              期初份额/数量
              <input value={openingUiValues.quantity} readOnly={openingUiValues.derivedField === 'quantity'} onChange={(event) => setOpeningQuantity(event.target.value)} />
            </label>
          )}
          {openingUsesQuantityForScenario && (
            <label>
              期初单位净值
              <input value={openingUiValues.unitValue} readOnly={openingUiValues.derivedField === 'unitValue'} onChange={(event) => setOpeningUnitValue(event.target.value)} />
            </label>
          )}
          <label>
            当前市值
            <input value={openingUiValues.marketValue} readOnly={openingUiValues.derivedField === 'marketValue'} onChange={(event) => setMarketValue(event.target.value)} />
          </label>
          {openingUsesCostBasis && (
            <label>
              历史成本
              <input value={costBasis} onChange={(event) => setCostBasis(event.target.value)} />
            </label>
          )}
          <label>
            期初归属账户
            <select
              value={effectiveOpeningAccountId}
              onChange={(event) => {
                setOpeningAccountId(event.target.value);
                setOpeningProductSelection(NEW_PRODUCT_OPTION);
              }}
            >
              {accounts.map((account) => (
                <option value={account.id} key={`opening-account-${account.id}`}>
                  {account.name}
                </option>
              ))}
              {accounts.length === 0 && <option value="">请先创建账户</option>}
            </select>
          </label>
          {!selectedOpeningProduct && (
            <>
              <label>
                期初产品类型
                <select
                  value={openingProductKind}
                  onChange={(event) => {
                    const nextKind = event.target.value as ProductKind;
                    setOpeningProductKind(nextKind);
                    setOpeningProductMarket(defaultMarketForProductKind(nextKind));
                    setOpeningProductValuationSource(defaultValuationSourceForProductKind(nextKind));
                  }}
                >
                  <option value="off_exchange_fund">场外基金</option>
                  <option value="exchange_traded_fund">场内基金</option>
                  <option value="stock">股票</option>
                  <option value="bank_wealth">银行理财</option>
                  <option value="cash">现金</option>
                </select>
              </label>
              <label>
                期初产品币种
                <select value={openingCurrency} onChange={(event) => setOpeningCurrency(event.target.value as 'CNY' | 'USD')}>
                  <option value="CNY">CNY</option>
                  <option value="USD">USD</option>
                </select>
              </label>
              <label>
                期初产品市场/渠道
                <select value={openingProductMarket} onChange={(event) => setOpeningProductMarket(event.target.value as ProductMarket)}>
                  {productMarketOptions().map((option) => (
                    <option value={option.value} key={`opening-market-${option.value}`}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                期初产品估值方式
                <select value={openingProductValuationSource} onChange={(event) => setOpeningProductValuationSource(event.target.value as ValuationSource)}>
                  <option value="auto">自动刷新净值/行情</option>
                  <option value="manual">手动估值</option>
                </select>
              </label>
              <label>
                期初产品手续费规则
                <select value={openingProductFeeRule} onChange={(event) => setOpeningProductFeeRule(event.target.value as ProductFeeRuleInput)}>
                  {productFeeRuleOptions().map((option) => (
                    <option value={option.value} key={`opening-fee-${option.value}`}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              {openingProductFeeRule === 'custom_rate' && (
                <label>
                  期初产品自定义费率（%）
                  <input value={openingProductFeeRate} onChange={(event) => setOpeningProductFeeRate(event.target.value)} />
                </label>
              )}
            </>
          )}
        </div>
        <button title="创建 opening_position 起点，不会伪造成历史买入" onClick={() => void importOpeningPosition()}>导入期初持仓</button>
      </section>
      <section className={`panel batchImportPanel ${showBatchImport ? '' : 'inactiveOnboardingModule'}`} aria-label={showBatchImport ? '批量导入工作区' : undefined}>
        <h2>第 4 步：批量导入</h2>
        <p className="helperText">批量导入前建议先备份本地 SQLite 数据库；导入会一次写入多条期初持仓。</p>
        <p className="helperText">{formatOnboardingBackupStatus(localBackups)}</p>
        {backupStatus && <p role="status">{backupStatus}</p>}
        <button title="创建本地 SQLite 备份，供批量导入前回滚" onClick={() => void runOnboardingBackup()}>备份数据库</button>
        {csvStatus && <p role="status">{csvStatus}</p>}
        <label className="wideField">
          CSV 文件上传
          <input type="file" accept=".csv,text/csv" onChange={(event) => void uploadCsvFile(event.currentTarget.files?.[0] as File)} />
        </label>
        <label className="wideField">
          批量粘贴 CSV
          <textarea
            value={csvText}
            onChange={(event) => {
              setCsvText(event.target.value);
              setCsvStatus('');
              setPreviewEvents([]);
              setPreviewProducts([]);
              setCsvPreviewHasErrors(true);
            }}
          />
        </label>
        <p className="helperText">CSV 模板：accountId,productId,productName,date,currency,quantity,marketValue,costBasis；可选 productKind：bank_wealth/off_exchange_fund/exchange_traded_fund/stock/cash</p>
        <p className="helperText">修复建议：请按模板补齐错误字段后重新预览；未通过预览不会写入账本。</p>
        <div className="buttonRow">
          <button title="先检查 CSV 行、缺失成本、重复产品和币种冲突，不写入账本" onClick={previewCsv}>预览批量导入</button>
          <button title="确认预览无错误后一次性写入期初持仓和产品资料" disabled={!csvCanSubmit} onClick={() => void submitCsvImport()}>提交批量导入</button>
        </div>
        {existingDuplicateProductIds.length > 0 && (
          <div className="recordList" aria-label="已存在产品恢复入口">
            <h3>已存在产品恢复入口</h3>
            {existingDuplicateProductIds.map((productId) => (
              <article className="recordItem" key={`duplicate-recovery-${productId}`}>
                <strong>{productId} 已存在</strong>
                <span>打开记录明细后，可选择期初持仓做修订，或在持仓状态校准区建立新的状态锚点。</span>
                <button title="打开现有产品的记录明细，用修订或校准处理重复导入" onClick={() => onOpenRecordDetails(productId)}>
                  查看 {productId} 明细
                </button>
              </article>
            ))}
          </div>
        )}
        {importedMarketValueOnlyProductIds.length > 0 && (
          <div className="recordList" aria-label="缺失成本恢复入口">
            <h3>缺失成本恢复入口</h3>
            {importedMarketValueOnlyProductIds.map((productId) => (
              <article className="recordItem" key={`missing-cost-recovery-${productId}`}>
                <strong>{productId} 缺失成本</strong>
                <span>已按 market_value_only 建账；打开记录明细后，选择期初持仓并修订成本即可补齐历史成本。</span>
                <button title="打开现有产品的记录明细，选择期初持仓后修订成本" onClick={() => onOpenRecordDetails(productId)}>
                  补充 {productId} 成本
                </button>
              </article>
            ))}
          </div>
        )}
        {previewEvents.length > 0 && (
          <div className="recordList" aria-label="导入预览明细">
            <h3>导入预览明细</h3>
            {previewEvents.map((event) => {
              const product = previewProducts.find((candidate) => candidate.id === event.productId)!;
              return (
                <article className="recordItem" key={event.id}>
                  <strong>{product.name} · {event.type} · {event.currency}</strong>
                  <span>
                    市值 {formatMaybeInvestmentAmount(event.marketValue, event.currency)} · 成本 {formatMaybeInvestmentAmount(event.costBasis, event.currency)} · 份额{' '}
                    {formatMaybeNumber(event.quantity)} · {event.dataQuality}
                  </span>
                </article>
              );
            })}
          </div>
        )}
      </section>
      <section className={`panel closedSummaryPanel ${showClosedSummary ? '' : 'inactiveOnboardingModule'}`} aria-label={showClosedSummary ? '已清仓收益工作区' : undefined}>
        <h2>已清仓收益汇总</h2>
        {closedStatus && <p role="status">{closedStatus}</p>}
        <div className="formGrid">
          <label>
            已清仓使用产品
            <select value={effectiveClosedProductSelection} onChange={(event) => setClosedProductSelection(event.target.value)}>
              {closedProductsForAccount.map((product) => (
                <option value={product.id} key={`closed-selected-product-${product.id}`}>
                  {product.name}
                </option>
              ))}
              <option value={NEW_PRODUCT_OPTION}>新建已清仓产品</option>
            </select>
          </label>
          <label>
            已清仓到账金额
            <input value={closedProceeds} onChange={(event) => setClosedProceeds(event.target.value)} />
          </label>
          <label>
            已清仓成本
            <input value={closedCostBasis} onChange={(event) => setClosedCostBasis(event.target.value)} />
          </label>
          <label>
            已清仓日期
            <input type="date" value={closedDate} onChange={(event) => setClosedDate(event.target.value)} />
          </label>
          <label>
            已清仓归属账户
            <select
              value={effectiveClosedAccountId}
              onChange={(event) => {
                setClosedAccountId(event.target.value);
                setClosedProductSelection(NEW_PRODUCT_OPTION);
              }}
            >
              {accounts.map((account) => (
                <option value={account.id} key={`closed-account-${account.id}`}>
                  {account.name}
                </option>
              ))}
              {accounts.length === 0 && <option value="">请先创建账户</option>}
            </select>
          </label>
          {selectedClosedProduct ? (
            <>
              {productReadonlyFields(selectedClosedProduct, accounts, '已有已清仓产品').map((field) => (
                <label key={`closed-existing-${field.label}`}>
                  {field.label}
                  <input value={field.value} readOnly />
                </label>
              ))}
            </>
          ) : (
            <>
              <label>
                已清仓产品名称
                <input value={closedProductName} onChange={(event) => setClosedProductName(event.target.value)} />
              </label>
              <label>
                已清仓产品代码
                <input placeholder="可选：基金/股票/ETF 代码" value={closedProductCode} onChange={(event) => setClosedProductCode(event.target.value)} />
              </label>
              <label>
                已清仓产品类型
                <select
                  value={closedProductKind}
                  onChange={(event) => {
                    const nextKind = event.target.value as ProductKind;
                    setClosedProductKind(nextKind);
                    setClosedProductMarket(defaultMarketForProductKind(nextKind));
                  }}
                >
                  <option value="off_exchange_fund">场外基金</option>
                  <option value="exchange_traded_fund">场内基金</option>
                  <option value="stock">股票</option>
                  <option value="bank_wealth">银行理财</option>
                  <option value="cash">现金</option>
                </select>
              </label>
              <label>
                已清仓币种
                <select value={closedCurrency} onChange={(event) => setClosedCurrency(event.target.value as 'CNY' | 'USD')}>
                  <option value="CNY">CNY</option>
                  <option value="USD">USD</option>
                </select>
              </label>
              <label>
                已清仓市场/渠道
                <select value={closedProductMarket} onChange={(event) => setClosedProductMarket(event.target.value as ProductMarket)}>
                  {productMarketOptions().map((option) => (
                    <option value={option.value} key={`closed-market-${option.value}`}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                已清仓估值方式
                <select value={closedProductValuationSource} onChange={(event) => setClosedProductValuationSource(event.target.value as ValuationSource)}>
                  <option value="manual">手动估值</option>
                  <option value="auto">自动刷新净值/行情</option>
                </select>
              </label>
              <label>
                已清仓手续费规则
                <select value={closedProductFeeRule} onChange={(event) => setClosedProductFeeRule(event.target.value as ProductFeeRuleInput)}>
                  {productFeeRuleOptions().map((option) => (
                    <option value={option.value} key={`closed-fee-${option.value}`}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              {closedProductFeeRule === 'custom_rate' && (
                <label>
                  已清仓自定义费率（%）
                  <input value={closedProductFeeRate} onChange={(event) => setClosedProductFeeRate(event.target.value)} />
                </label>
              )}
            </>
          )}
        </div>
        <p className="helperText">用于把建账前已赎回产品的收益纳入月度、年度和全周期统计，不要求逐笔补历史。</p>
        {closedProfitPreview && <p>已清仓收益预览：{closedProfitPreview}</p>}
        <button title="把建账前已清仓产品的收益纳入月度和年度统计" onClick={() => void importClosedPositionSummary()}>导入已清仓收益汇总</button>
        {lastClosedImport && (
          <button title="打开记录明细并选中刚导入的已清仓汇总" onClick={() => onOpenRecordDetails(lastClosedImport.productId, lastClosedImport.eventId)}>
            查看已清仓记录 {lastClosedImport.productId}
          </button>
        )}
      </section>
      </div>
    </main>
  );
}

function readFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => resolve(String(reader.result)));
    reader.addEventListener('error', reject);
    reader.readAsText(file);
  });
}

function openingImportPreviewStatus(result: ReturnType<typeof parseOpeningPositionCsv>, prefix: string): string {
  const base = `${prefix}将导入 ${result.events.length} 条期初持仓`;
  const warningText = (result.warnings ?? []).map((warning) => `${warning.row}:${warning.message}`).join('；');
  return warningText ? `${base}；预览提示：${warningText}` : base;
}

function existingDuplicateOpeningProductIds(events: Array<{ productId?: string; currency: 'CNY' | 'USD' }>, existingProducts: Product[]): string[] {
  const existingById = new Map(existingProducts.map((product) => [product.id, product]));
  return [
    ...new Set(
      events
        .filter((event) => existingById.has(event.productId as string))
        .map((event) => event.productId as string)
    )
  ];
}

function existingMarketValueOnlyProductIds(
  events: Array<{ productId?: string; currency: 'CNY' | 'USD'; dataQuality?: string }>,
  existingProducts: Product[]
): string[] {
  const existingById = new Map(existingProducts.map((product) => [product.id, product]));
  return [
    ...new Set(
      events
        .filter((event) => {
          const existing = existingById.get(event.productId as string);
          return existing !== undefined && existing.currency === event.currency && event.dataQuality === 'market_value_only';
        })
        .map((event) => event.productId as string)
    )
  ];
}

function withOpeningImportConflicts(
  result: ReturnType<typeof parseOpeningPositionCsv>,
  existingProducts: Product[],
  existingAccounts: Account[]
): ReturnType<typeof parseOpeningPositionCsv> {
  if (result.errors.length > 0) {
    return result;
  }

  const existingById = new Map(existingProducts.map((product) => [product.id, product]));
  const accountById = new Map(existingAccounts.map((account) => [account.id, account]));
  const importedById = new Map<string, { accountId: string; currency: string; kind: ProductKind; row: number }>();
  const errors = [...result.errors];
  result.events.forEach((event, index) => {
    const row = index + 2;
    const productId = event.productId!;
    const importedProduct = result.products[index]!;
    const account = accountById.get(event.accountId);
    if (!account) {
      errors.push({
        row,
        field: 'accountId',
        message: `账户不存在：CSV 中 accountId ${event.accountId} 不在当前账户列表，请先创建账户或修正 accountId`
      });
      return;
    }
    if (account.baseCurrency !== event.currency) {
      errors.push({
        row,
        field: 'currency',
        message: `账户币种不一致：账户 ${event.accountId} 是 ${account.baseCurrency}，导入行为 ${event.currency}`
      });
      return;
    }
    const imported = importedById.get(productId);
    if (imported) {
      if (imported.currency !== event.currency) {
        errors.push({
          row,
          field: 'currency',
          message: `币种不一致：CSV 中 productId ${productId} 首次为 ${imported.currency}，当前行为 ${event.currency}`
        });
        return;
      }
      if (imported.accountId !== event.accountId) {
        errors.push({
          row,
          field: 'accountId',
          message: `账户不一致：CSV 中 productId ${productId} 首次账户为 ${imported.accountId}，当前行为 ${event.accountId}`
        });
        return;
      }
      if (imported.kind !== importedProduct.kind) {
        errors.push({
          row,
          field: 'productKind',
          message: `产品类型不一致：CSV 中 productId ${productId} 首次为 ${imported.kind}，当前行为 ${importedProduct.kind}`
        });
        return;
      }
      errors.push({
        row,
        field: 'productId',
        message: `重复产品 ${productId} 在 CSV 中出现多次，请合并为一条期初持仓`
      });
      return;
    }
    importedById.set(productId, { accountId: event.accountId, currency: event.currency, kind: importedProduct.kind, row });
    const existing = existingById.get(productId);
    if (!existing) {
      return;
    }
    if (existing.currency !== event.currency) {
      errors.push({
        row,
        field: 'currency',
        message: `币种不一致：已有产品 ${productId} 是 ${existing.currency}，导入行为 ${event.currency}`
      });
      return;
    }
    if (existing.accountId !== event.accountId) {
      errors.push({
        row,
        field: 'accountId',
        message: `账户不一致：已有产品 ${productId} 账户为 ${existing.accountId}，导入行为 ${event.accountId}`
      });
      return;
    }
    if (existing.kind !== undefined && existing.kind !== importedProduct?.kind) {
      errors.push({
        row,
        field: 'productKind',
        message: `产品类型不一致：已有产品 ${productId} 是 ${existing.kind}，导入行为 ${importedProduct.kind}`
      });
      return;
    }
    errors.push({
      row,
      field: 'productId',
      message: `重复产品 ${productId} 已存在，请改用持仓状态校准或修订既有期初持仓`
    });
  });

  return { ...result, errors };
}

function jobRunDetail(job: JobRun): string {
  const detail = `${jobStatusLabels[job.status] ?? job.status} · 最近运行 ${job.finishedAt ?? '-'} · 生成 ${job.generatedRecords ?? 0} · 跳过 ${job.skippedRecords ?? 0}`;
  return job.status === 'failed' && job.error ? `${detail} · 失败原因 ${job.error}` : detail;
}

function createDataSourceTrends(points: BaselineDataPoint[]): Array<{
  kind: string;
  startDate: string;
  endDate: string;
  scale: number;
  points: BaselineDataPoint[];
}> {
  const byKind = new Map<string, BaselineDataPoint[]>();
  for (const point of points) {
    byKind.set(point.kind, [...(byKind.get(point.kind) ?? []), point]);
  }

  return [...byKind.entries()]
    .map(([kind, kindPoints]) => {
      const sortedPoints = [...kindPoints].sort((a, b) => a.date.localeCompare(b.date));
      const maxValue = Math.max(...sortedPoints.map((point) => Math.abs(point.value)), 1);
      return {
        kind,
        startDate: sortedPoints[0]!.date,
        endDate: sortedPoints[sortedPoints.length - 1]!.date,
        scale: maxValue / 90,
        points: sortedPoints
      };
    })
    .sort((a, b) => a.kind.localeCompare(b.kind));
}

interface ProductAcquisitionTask {
  product: Product;
  mode: 'auto' | 'fallback';
  points: ProductValuationDataPoint[];
  latestPoint?: ProductValuationDataPoint;
  backfillStart?: string;
  backfillEnd?: string;
}

function createProductAcquisitionTasks(products: Product[], points: ProductValuationDataPoint[], asOfDate: string): ProductAcquisitionTask[] {
  return products
    .filter((product) => product.status === 'open' && product.archived !== true && product.kind !== 'cash')
    .map((product) => {
      const productPoints = points.filter((point) => point.productId === product.id).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
      const recentPoints = productPoints.filter((point) => point.date >= daysBeforeUi(asOfDate, 99) && point.date <= asOfDate);
      return {
        product,
        mode: product.valuationSource === 'auto' && product.providerSymbol !== undefined ? 'auto' : 'fallback',
        points: recentPoints,
        latestPoint: productPoints[productPoints.length - 1],
        backfillStart: recentPoints[0]?.date,
        backfillEnd: recentPoints[recentPoints.length - 1]?.date
      };
    });
}

function productAcquisitionLatestText(task: ProductAcquisitionTask): string {
  const point = task.latestPoint;
  if (point === undefined) {
    return '最近 - · 等待后台任务生成净值/市值点';
  }
  return `最近 ${point.date} · 单位净值 ${formatMaybeUnitValue(point.unitValue)} · 市值 ${formatInvestmentAmount(point.marketValue, point.currency)}${fallbackSuffix(point.fallback)}`;
}

function productAcquisitionBackfillText(task: ProductAcquisitionTask): string {
  if (task.points.length === 0) {
    return '100天回补 0/100 · 等待初始化回补或下次刷新';
  }
  return `100天回补 ${task.points.length}/100 · ${task.backfillStart} -> ${task.backfillEnd}`;
}

function latestJobByType(jobs: JobRun[], type: string): JobRun | undefined {
  return [...jobs].filter((job) => job.type === type).sort((a, b) => (a.finishedAt ?? '').localeCompare(b.finishedAt ?? '') || a.id.localeCompare(b.id)).at(-1);
}

function daysBeforeUi(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() - days);
  return value.toISOString().slice(0, 10);
}

function upsertById<T extends { id: string }>(currentItems: T[], nextItems: T[]): T[] {
  const nextById = new Map(nextItems.map((item) => [item.id, item]));
  return [
    ...currentItems.map((item) => nextById.get(item.id) ?? item),
    ...nextItems.filter((item) => !currentItems.some((currentItem) => currentItem.id === item.id))
  ];
}

function sortProductsForRecordDetails(products: Product[]): Product[] {
  return [...products].sort((a, b) =>
    Number(a.archived === true) - Number(b.archived === true) ||
    Number(a.status === 'closed') - Number(b.status === 'closed') ||
    a.name.localeCompare(b.name)
  );
}

function onboardingScenarioLabel(scenario: OnboardingScenario): string {
  const labels: Record<OnboardingScenario, string> = {
    known_cost: '已知成本',
    market_value_only: '只有市值',
    batch: '批量导入',
    closed_summary: '已清仓收益'
  };
  return labels[scenario];
}

function onboardingScenarioOptions(): Array<{ value: OnboardingScenario; label: string; title: string }> {
  return [
    {
      value: 'known_cost',
      label: '我已经持有产品',
      title: '适合已经持有产品，并且知道建账日份额、市值、历史成本；会建立 opening_position 起点。'
    },
    {
      value: 'market_value_only',
      label: '我只有当前市值',
      title: '适合只知道当前市值，不知道份额和历史成本；只计算建账后的收益，后续可补成本。'
    },
    {
      value: 'batch',
      label: '我要批量导入',
      title: '适合从 Excel 或 CSV 一次导入多条期初持仓；先预览，通过后再写入。'
    },
    {
      value: 'closed_summary',
      label: '我要补已清仓收益',
      title: '适合补录已经卖出或赎回的产品收益，只填写到账金额和成本即可纳入历史收益。'
    }
  ];
}

function pendingEntryLabel(entry: PendingEntry, products: Product[], recurringPlans: RecurringPlan[]): string {
  const plan = recurringPlans.find((candidate) => candidate.id === entry.planId);
  const product = products.find((candidate) => candidate.id === entry.event.productId);
  const frequencyLabel = plan === undefined ? '待确认定投' : recurringFrequencyLabel(plan.frequency);
  const productName = product?.name ?? entry.event.productId ?? '未指定产品';
  const date = entry.event.date ?? entry.generatedAt.slice(0, 10);
  return `${frequencyLabel} · ${productName} · ${date} · ${formatInvestmentAmount(entry.event.amount ?? 0, entry.event.currency)}`;
}

function pendingEntryRequiresQuantity(entry: PendingEntry, products: Product[]): boolean {
  if (entry.event.quantity !== undefined) {
    return false;
  }
  const product = products.find((candidate) => candidate.id === entry.event.productId);
  return product?.kind !== 'bank_wealth';
}

function recurringGenerationStatusText(generated: number, skipped: number): string {
  const base = `到期定投已生成：${generated}，跳过 ${skipped}`;
  return skipped > 0 ? `${base}；跳过通常表示非交易日、产品已关闭或该日期已经生成过` : base;
}

function recurringGenerationStatusWithReasons(
  generated: number,
  skipped: number,
  skipReasons?: Array<{ reason: string; count: number }>
): string {
  const base = `到期定投已生成：${generated}，跳过 ${skipped}`;
  const details = (skipReasons ?? [])
    .filter((reason) => reason.count > 0)
    .map((reason) => `${recurringSkipReasonLabel(reason.reason)} ${reason.count}`);
  if (details.length > 0) {
    return `${base}；${details.join('，')}`;
  }
  return recurringGenerationStatusText(generated, skipped);
}

function recurringSkipReasonLabel(reason: string): string {
  const labels: Record<string, string> = {
    non_trading_day: '非交易日',
    product_closed: '产品已关闭',
    duplicate_pending: '该日期已生成过',
    missing_reference: '计划引用缺失'
  };
  return labels[reason] ?? reason;
}

function recurringFrequencyLabel(frequency: RecurringPlan['frequency']): string {
  if (frequency === 'daily') {
    return '每个交易日定投';
  }
  if (frequency === 'weekly') {
    return '每周定投';
  }
  return '每月定投';
}

function recurringPlanStatusLabel(status: RecurringPlan['status']): string {
  return status === 'active' ? '执行中' : '已暂停';
}

function dataQualityIssueEventId(issue: DataQualityIssue): string | undefined {
  const prefix = 'estimated_quantity:';
  return issue.id.startsWith(prefix) ? issue.id.slice(prefix.length) : undefined;
}

function Overview({
  mode = 'overview',
  summary,
  accounts,
  products,
  backups,
  pendingEntries,
  recurringPlans,
  ranking,
  acceptedRiskCount,
  asOfDate,
  focus,
  onPendingConfirmed,
  onRecurringPlanCreated,
  onProductCreated,
  onDataChanged,
  onStartOnboarding,
  onOpenTasks
}: {
  mode?: 'overview' | 'quickRecord';
  summary: PortfolioSummary;
  accounts: Account[];
  products: Product[];
  backups: BackupSnapshot[];
  pendingEntries: PendingEntry[];
  recurringPlans: RecurringPlan[];
  ranking: RankingItem[];
  acceptedRiskCount: number;
  asOfDate: string;
  focus?: QuickRecordFocus;
  onPendingConfirmed: (entries: PendingEntry[]) => void;
  onRecurringPlanCreated: (plans: RecurringPlan[]) => void;
  onProductCreated: (product: Product) => void;
  onDataChanged: () => void;
  onStartOnboarding: () => void;
  onOpenTasks: () => void;
}) {
  const nextAction = summary.nextActions[0]?.label ?? '暂无待办';
  const firstIssue = summary.dataQualityIssues[0]?.message ?? '暂无异常';
  const [pendingStatus, setPendingStatus] = useState('');
  const [recordType, setRecordType] = useState<QuickRecordType>('buy');
  const [quickRecordDate, setQuickRecordDate] = useState(asOfDate);
  const [quickAmount, setQuickAmount] = useState('1000');
  const [quickQuantity, setQuickQuantity] = useState('900');
  const [quickPrice, setQuickPrice] = useState('1');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [quickProductMode, setQuickProductMode] = useState<'existing' | 'new'>('existing');
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [quickNewProductName, setQuickNewProductName] = useState('新产品');
  const [quickNewProductCode, setQuickNewProductCode] = useState('');
  const [quickNewProductKind, setQuickNewProductKind] = useState<ProductKind>('off_exchange_fund');
  const [quickNewProductCurrency, setQuickNewProductCurrency] = useState<'CNY' | 'USD'>('CNY');
  const [quickNewProductAccountId, setQuickNewProductAccountId] = useState('');
  const [quickNewProductMarket, setQuickNewProductMarket] = useState<ProductMarket>('CN_FUND');
  const [quickNewProductValuationSource, setQuickNewProductValuationSource] = useState<ValuationSource>('auto');
  const [quickNewProductFeeRule, setQuickNewProductFeeRule] = useState<ProductFeeRuleInput>('inherit');
  const [quickNewProductFeeRate, setQuickNewProductFeeRate] = useState('');
  const [feeRule, setFeeRule] = useState<FeeRule>('fund_channel_0.12%');
  const [quickCustomFeeRate, setQuickCustomFeeRate] = useState('');
  const [valuationConfirmed, setValuationConfirmed] = useState(false);
  const [valuationReadiness, setValuationReadiness] = useState<ValuationReadiness | null>(null);
  const [quickRecordStatus, setQuickRecordStatus] = useState('');
  const [quickRecordSequence, setQuickRecordSequence] = useState(0);
  const [quickRecordSessionId] = useState(() => createClientId());
  const [overviewMissingQuantityConfirmed, setOverviewMissingQuantityConfirmed] = useState(false);
  const [selectedRecurringProductId, setSelectedRecurringProductId] = useState('');
  const [recurringAmount, setRecurringAmount] = useState('1000');
  const [recurringFrequency, setRecurringFrequency] = useState<RecurringPlan['frequency']>('monthly');
  const [recurringNextDate, setRecurringNextDate] = useState(asOfDate);
  const [recurringStatus, setRecurringStatus] = useState('');
  const [feeRuleOverride, setFeeRuleOverride] = useState(false);
  const isEmptyPortfolio = products.length === 0 && summary.onboardingProgress.totalProducts === 0;
  const portfolioComposition = createPortfolioComposition(ranking);
  const parsedAmount = Number(quickAmount || 0);
  const quickFeeRate = feeRule === 'custom_rate' ? percentInputToRate(quickCustomFeeRate) : undefined;
  const netAmount = calculateNetAmount(parsedAmount, recordType, feeRule, quickFeeRate);
  const isTradeRecord = recordType === 'buy' || recordType === 'redeem';
  const isAccountCashFlow = recordType === 'deposit' || recordType === 'withdrawal';
  const isValuationRecord = recordType === 'valuation';
  const isRedeemRecord = recordType === 'redeem';
  const openProducts = products.filter((product) => product.status === 'open' && product.archived !== true);
  const selectableProducts = openProducts.filter((product) => product.kind !== 'cash');
  const hasSelectableProducts = selectableProducts.length > 0;
  const productSelectValue = selectedProductId && selectedProductId !== NEW_PRODUCT_OPTION ? selectedProductId : selectableProducts[0]?.id || NEW_PRODUCT_OPTION;
  const isCreatingQuickProduct = !isAccountCashFlow && (!hasSelectableProducts || quickProductMode === 'new' || selectedProductId === NEW_PRODUCT_OPTION);
  const quickNewProductDisplayName = quickNewProductName.trim() || '未命名产品';
  const selectedProduct = isCreatingQuickProduct
    ? undefined
    : selectableProducts.find((product) => product.id === productSelectValue) ?? selectableProducts[0];
  const effectiveProductId = isCreatingQuickProduct ? slugify(quickNewProductDisplayName) : selectedProduct?.id ?? '';
  const quickProductForDefaults = isCreatingQuickProduct
    ? {
        id: effectiveProductId,
        accountId: quickNewProductAccountId || selectedAccountId || accounts[0]?.id || '',
        name: quickNewProductDisplayName,
        kind: quickNewProductKind,
        currency: quickNewProductCurrency,
        status: 'open' as const,
        feeRule: quickNewProductFeeRule === 'inherit' ? undefined : quickNewProductFeeRule,
        feeRate: quickNewProductFeeRule === 'custom_rate' ? percentInputToRate(quickNewProductFeeRate) : undefined
      }
    : selectedProduct;
  const quickAmountIsValid = Number.isFinite(parsedAmount) && parsedAmount > 0;
  const quickProductAccountId = quickNewProductAccountId || selectedAccountId || accounts[0]?.id || '';
  const effectiveAccountId = isAccountCashFlow
    ? selectedAccountId || selectedProduct?.accountId || accounts[0]?.id || ''
    : isCreatingQuickProduct
      ? quickProductAccountId
      : selectedProduct!.accountId;
  const selectedAccount = accounts.find((account) => account.id === effectiveAccountId);
  const effectiveCashFlowCurrency = selectedAccount?.baseCurrency ?? selectedProduct?.currency ?? 'CNY';
  const effectiveRecurringProductId = selectedRecurringProductId || selectableProducts[0]?.id || '';
  const selectedRecurringProduct = selectableProducts.find((product) => product.id === effectiveRecurringProductId) ?? selectableProducts[0];
  const parsedRecurringAmount = Number(recurringAmount);
  const recurringAmountIsValid = Number.isFinite(parsedRecurringAmount) && parsedRecurringAmount > 0;
  const isQuantityFreeBankWealthAction = quickProductForDefaults?.kind === 'bank_wealth' && (recordType === 'buy' || recordType === 'redeem');
  const usesEstimatedQuantity = recordType === 'buy' && !isQuantityFreeBankWealthAction && quickQuantity.trim() === '';
  const parsedQuickQuantity = Number(quickQuantity);
  const quickQuantityIsValid = isQuantityFreeBankWealthAction || usesEstimatedQuantity || !isTradeRecord || (Number.isFinite(parsedQuickQuantity) && parsedQuickQuantity > 0);
  const parsedQuickPrice = Number(quickPrice);
  const quickPriceIsValid = isQuantityFreeBankWealthAction || !usesEstimatedQuantity || (Number.isFinite(parsedQuickPrice) && parsedQuickPrice > 0);
  const estimatedQuantity = isQuantityFreeBankWealthAction
    ? undefined
    : isTradeRecord
      ? usesEstimatedQuantity
        ? estimateQuantity(netAmount, parsedQuickPrice)
        : parsedQuickQuantity
      : undefined;
  const quickRecordActionLabel = quickActionLabel(recordType);
  const quickRecordTargetName = isAccountCashFlow
    ? (selectedAccount?.name ?? effectiveAccountId) || '尚未选择账户'
    : quickProductForDefaults!.name;
  const quickRecordContext = isAccountCashFlow
    ? `账户现金流 · ${effectiveCashFlowCurrency}`
    : `${kindLabelForProduct(quickProductForDefaults!.kind)} · ${quickProductForDefaults!.currency}`;

  useEffect(() => {
    if (feeRuleOverride) {
      return;
    }
    const nextRule = defaultFeeRuleForProduct(quickProductForDefaults, accounts);
    const nextRate = defaultFeeRateForProduct(quickProductForDefaults, accounts);
    if (nextRule === 'custom_rate') {
      setQuickCustomFeeRate(rateToPercentInput(nextRate));
    }
    setFeeRule(nextRule);
  }, [feeRuleOverride, quickProductForDefaults?.id, quickProductForDefaults?.kind, quickProductForDefaults?.accountId, quickProductForDefaults?.feeRule, quickProductForDefaults?.feeRate, accounts]);

  useEffect(() => {
    if (isCreatingQuickProduct && selectedAccount) {
      setQuickNewProductCurrency(selectedAccount.baseCurrency);
    }
  }, [isCreatingQuickProduct, selectedAccount?.id, selectedAccount?.baseCurrency]);

  useEffect(() => {
    if (!focus) {
      return;
    }
    setRecordType(focus.recordType);
    setQuickProductMode('existing');
    setSelectedProductId(focus.productId);
    setValuationConfirmed(false);
  }, [focus?.requestId, focus?.productId, focus?.recordType]);

  async function confirmPending(entry: PendingEntry) {
    const response = await fetch(`/api/pending-entries/${encodeURIComponent(entry.id)}/confirm`, { method: 'POST' });
    if (response.ok) {
      const requiresQuantity = pendingEntryRequiresQuantity(entry, products);
      onPendingConfirmed(pendingEntries.filter((candidate) => candidate.id !== entry.id));
      onDataChanged();
      setOverviewMissingQuantityConfirmed(requiresQuantity);
      setPendingStatus(
        requiresQuantity
          ? '定投已确认；这笔记录缺少真实成交份额，请到数据质量事项或记录明细中补充'
          : '定投已确认'
      );
      return;
    }
    setPendingStatus(await apiFailureStatus(response, '定投确认失败'));
  }

  async function rejectPending(entry: PendingEntry) {
    const response = await fetch(`/api/pending-entries/${encodeURIComponent(entry.id)}/reject`, { method: 'POST' });
    if (response.ok) {
      onPendingConfirmed(pendingEntries.filter((candidate) => candidate.id !== entry.id));
      onDataChanged();
      setOverviewMissingQuantityConfirmed(false);
      setPendingStatus('定投已拒绝');
      return;
    }
    setPendingStatus(await apiFailureStatus(response, '定投拒绝失败'));
  }

  async function createRecurringPlan() {
    const product = selectedRecurringProduct;
    if (!product) {
      setRecurringStatus('请先创建或导入一个产品，再保存定投计划');
      return;
    }
    if (!recurringAmountIsValid) {
      setRecurringStatus('请输入有效定投金额');
      return;
    }
    if (!isValidIsoDate(recurringNextDate)) {
      setRecurringStatus('请输入有效下次生成日期');
      return;
    }
    const plan: RecurringPlan = {
      id: `sip-${product.id}-${recurringFrequency}`,
      accountId: product.accountId,
      productId: product.id,
      amount: parsedRecurringAmount,
      currency: product.currency,
      frequency: recurringFrequency,
      nextRunDate: recurringNextDate,
      status: 'active'
    };
    const response = await fetch('/api/recurring-plans', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(plan)
    });
    if (response.ok) {
      onRecurringPlanCreated([...recurringPlans.filter((candidate) => candidate.id !== plan.id), plan]);
      setRecurringStatus('定投计划已保存');
    } else {
      setRecurringStatus(await apiFailureStatus(response, '定投计划保存失败'));
    }
  }

  async function updateRecurringPlanStatus(plan: RecurringPlan, status: RecurringPlan['status']) {
    const response = await fetch(`/api/recurring-plans/${encodeURIComponent(plan.id)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status })
    });
    if (response.ok) {
      onRecurringPlanCreated(recurringPlans.map((candidate) => (candidate.id === plan.id ? { ...candidate, status } : candidate)));
      setRecurringStatus(status === 'paused' ? '定投计划已暂停' : '定投计划已恢复');
      return;
    }
    setRecurringStatus(await apiFailureStatus(response, status === 'paused' ? '定投计划暂停失败' : '定投计划恢复失败'));
  }

  useEffect(() => {
    if (recordType !== 'valuation' || !effectiveProductId) {
      setValuationReadiness(null);
      setValuationConfirmed(false);
      return;
    }

    let cancelled = false;
    setValuationConfirmed(false);

    async function loadReadiness() {
      const response = await fetch(`/api/products/${encodeURIComponent(effectiveProductId)}/valuation-readiness?date=${quickRecordDate}`);
      const body = (await response.json()) as ValuationReadiness;
      if (!cancelled) {
        setValuationReadiness(body);
      }
    }

    void loadReadiness();

    return () => {
      cancelled = true;
    };
  }, [recordType, pendingEntries, effectiveProductId, quickRecordDate]);

  async function saveQuickRecord() {
    if (!isValidIsoDate(quickRecordDate)) {
      setQuickRecordStatus('请输入有效记录日期');
      return;
    }
    if (!quickAmountIsValid) {
      setQuickRecordStatus('请输入有效金额');
      return;
    }
    if (!quickPriceIsValid) {
      setQuickRecordStatus('请输入有效成交价格');
      return;
    }
    if (!quickQuantityIsValid) {
      setQuickRecordStatus('请输入有效数量/份额');
      return;
    }
    if (isAccountCashFlow && effectiveAccountId === '') {
      setQuickRecordStatus('请先创建或导入一个账户，再保存账户现金流');
      return;
    }
    if (!isAccountCashFlow && effectiveAccountId === '') {
      setQuickRecordStatus('请先到初始化导入创建账户，再新建产品并保存记录');
      return;
    }
    if (isCreatingQuickProduct && selectedAccount && quickNewProductCurrency !== selectedAccount.baseCurrency) {
      setQuickRecordStatus('新产品币种必须和归属账户币种一致');
      return;
    }
    if (isCreatingQuickProduct && quickNewProductValuationSource === 'auto' && productRequiresCode(quickNewProductKind) && quickNewProductCode.trim() === '') {
      setQuickRecordStatus('请填写产品代码，或改为手动估值');
      return;
    }

    const quickProduct: Product | undefined = isCreatingQuickProduct
      ? {
          id: effectiveProductId,
          accountId: effectiveAccountId,
          name: quickNewProductDisplayName,
          kind: quickNewProductKind,
          currency: quickNewProductCurrency,
          status: 'open',
          code: normalizedOptionalText(quickNewProductCode),
          market: quickNewProductMarket,
          valuationSource: quickNewProductValuationSource,
          providerSymbol: quickNewProductValuationSource === 'auto' ? providerSymbolForProduct(quickNewProductMarket, quickNewProductCode) : undefined,
          feeRule: quickNewProductFeeRule === 'inherit' ? undefined : quickNewProductFeeRule,
          feeRate: quickNewProductFeeRule === 'custom_rate' ? percentInputToRate(quickNewProductFeeRate) : undefined
        }
      : selectedProduct;

    if (!isAccountCashFlow && isCreatingQuickProduct) {
      const createdProduct = quickProduct!;
      const productResponse = await fetch('/api/products', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(createdProduct)
      });
      if (!productResponse.ok) {
        setQuickRecordStatus(await apiFailureStatus(productResponse, '产品创建失败'));
        return;
      }
      onProductCreated(createdProduct);
      setSelectedProductId(createdProduct.id);
      setQuickProductMode('existing');
    }
    const quickLedgerEventType = recordType === 'redeem' && isExchangeTradedProduct(quickProduct) ? 'sell' : recordType;
    const quickFeeAmount = recordType === 'buy' ? roundMoney(parsedAmount - netAmount) : undefined;

    const response = await fetch('/api/ledger-events', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: `quick-${recordType}-${quickRecordDate}-${quickRecordSessionId}-${quickRecordSequence + 1}`,
        date: quickRecordDate,
        type: quickLedgerEventType,
        accountId: isAccountCashFlow ? effectiveAccountId : quickProduct!.accountId,
        productId: isAccountCashFlow ? undefined : effectiveProductId,
        currency: isAccountCashFlow ? effectiveCashFlowCurrency : quickProduct!.currency,
        amount: isValuationRecord ? undefined : roundMoney(netAmount),
        marketValue: isValuationRecord ? roundMoney(parsedAmount) : undefined,
        quantity: estimatedQuantity,
        feeRule: recordType === 'buy' ? feeRule : undefined,
        feeRate: recordType === 'buy' && feeRule === 'custom_rate' ? quickFeeRate : undefined,
        feeAmount: quickFeeAmount,
        grossAmount: recordType === 'buy' ? roundMoney(parsedAmount) : undefined,
        dataQuality: usesEstimatedQuantity ? 'manual_estimate' : undefined
      })
    });
    if (response.ok) {
      setQuickRecordSequence((currentSequence) => currentSequence + 1);
      setQuickRecordStatus('记录已保存');
      onDataChanged();
      return;
    }
    setQuickRecordStatus(await apiFailureStatus(response, '记录保存失败'));
  }

  return (
    <main className={`pageSurface ${mode === 'quickRecord' ? 'quickRecordStandalonePage' : 'overviewPage'}`}>
      <header className="pageHeader portfolioHeroHeader">
        <div className="heroIntro">
          <span className="eyebrow">{mode === 'quickRecord' ? '日常流水' : '本地投资账本'}</span>
          <h1>{mode === 'quickRecord' ? '快速记录' : '投资总览'}</h1>
          <span className="heroSubline">{mode === 'quickRecord' ? '集中登记入金、出金、买入、卖出/赎回和估值。' : '只看投资账户、持仓和收益，不混入日常消费。'}</span>
        </div>
        <div className="portfolioHeaderRight">
          {isEmptyPortfolio ? (
            <div className="heroHeadlineMetric onboardingHeroMetric" title="空账本应先建立账户和期初持仓，再开始日常入金、买入或估值记录。">
              <span>首次建账</span>
              <strong>从期初持仓开始</strong>
              <small>先导入账户和已持有产品，再登记日常流水</small>
            </div>
          ) : (
            <div className="heroHeadlineMetric" title="组合总资产、建账后收益和 XIRR 均来自本地 SQLite 账本的当前派生状态。">
              <span>组合总资产</span>
              <strong>{formatCny(summary.totalMarketValue)}</strong>
              <small>建账后收益 {formatCny(summary.totalProfit)} · XIRR {formatPercent(summary.xirr ?? 0)}</small>
            </div>
          )}
          <div className="headerActions" aria-label="总览主操作">
            <button className="primaryAction heroAction" title="导入已经持有的基金、股票、理财或已清仓收益，作为本地账本的起点" onClick={onStartOnboarding}>
              <Upload aria-hidden="true" />
              导入持仓
            </button>
            <button className="secondaryAction heroAction" title="处理待确认定投、数据质量、后台任务和备份恢复" onClick={onOpenTasks}>
              <ListChecks aria-hidden="true" />
              打开任务中心
            </button>
            <span className="statusPill info" title="当前页面展示本地 SQLite 账本派生的最新组合状态">
              <ShieldCheck aria-hidden="true" />
              本地账本
            </span>
          </div>
        </div>
      </header>
      {!isEmptyPortfolio && (
        <>
          <section className="statusGrid" aria-label="工作台状态">
            <article className="statusCard progress">
              <CheckCircle2 aria-hidden="true" />
              <span>建账进度</span>
              <strong>
                {summary.onboardingProgress.percent}% · {summary.onboardingProgress.confirmedProducts}/
                {summary.onboardingProgress.totalProducts} 个产品已确认
              </strong>
            </article>
            <article className="statusCard pending">
              <Activity aria-hidden="true" />
              <span>下一步</span>
              <strong>{nextAction}</strong>
              <button title="打开任务页处理待确认定投、后台任务和数据质量事项" onClick={onOpenTasks}>处理待办</button>
            </article>
            <article className="statusCard warning">
              <AlertTriangle aria-hidden="true" />
              <span>数据质量 / 异常处理</span>
              <strong>{firstIssue}</strong>
              {acceptedRiskCount > 0 && <span className="statusPill warning">已接受风险 {acceptedRiskCount} 项</span>}
              <button title="打开任务页处理数据质量事项" onClick={onOpenTasks}>处理数据质量</button>
            </article>
            <article className="statusCard neutral">
              <Database aria-hidden="true" />
              <span>最近备份</span>
              <strong>{formatDashboardBackupStatus(backups)}</strong>
            </article>
          </section>

          <section className="briefingBoard portfolioPulseBoard" aria-label="投资工作台状态概览" title="资金、收益、风险、基准和数据源使用固定语义色，帮助快速扫视状态。">
            <article className="briefingLane cash" aria-label="资金状态">
              <MiniGauge
                label="资金状态仪表"
                tone="cash"
                value={portfolioRatio(summary.totalCashBalance ?? 0, summary.totalMarketValue)}
                title={`账户现金 ${formatCny(summary.totalCashBalance ?? 0)} / 总资产 ${formatCny(summary.totalMarketValue)}`}
              />
              <span>资金</span>
              <strong>{formatCny(summary.totalCashBalance ?? 0)}</strong>
            </article>
            <article className="briefingLane yield" aria-label="收益状态">
              <MiniGauge
                label="收益状态仪表"
                tone="yield"
                value={normalizedReturnGauge(summary.xirr ?? 0)}
                title={`XIRR ${formatPercent(summary.xirr ?? 0)}，本月 ${formatPercent(summary.currentMonthReturnRate ?? 0)}`}
              />
              <span>本月收益</span>
              <strong>
                {formatCny(summary.currentMonthProfit ?? 0)} · {formatPercent(summary.currentMonthReturnRate ?? 0)}
              </strong>
            </article>
            <article className="briefingLane risk" aria-label="风险状态" title={firstIssue}>
              <MiniGauge
                label="风险状态仪表"
                tone="risk"
                value={riskGaugeValue(summary.dataQualityIssues.length)}
                title={`${summary.dataQualityIssues.length} 项打开风险；打开任务中心查看明细`}
              />
              <span>风险</span>
              <strong>{summary.dataQualityIssues.length} 项</strong>
            </article>
            <article className="briefingLane benchmark" aria-label="基准状态">
              <MiniGauge
                label="基准状态仪表"
                tone="benchmark"
                value={ranking.length > 0 ? 0.82 : 0.24}
                title="指数、汇率和国债基准从本地缓存读取，后台任务增量补齐。"
              />
              <span>基准</span>
              <strong>已缓存</strong>
            </article>
            <article className="briefingLane data" aria-label="数据源状态">
              <MiniGauge
                label="数据源状态仪表"
                tone="data"
                value={backups.length > 0 ? 0.9 : 0.36}
                title="备份状态由本地 SQLite 提供；打开任务中心可查看或创建备份"
              />
              <span>数据源</span>
              <strong>本地优先</strong>
            </article>
          </section>

          <section className="dashboardHero" aria-label="组合快照">
            <div className="metricGrid heroMetrics" aria-label="核心组合指标">
              <article className="metricCard heroMetric total primary">
                <MetricGlyph
                  label="总资产趋势微图"
                  title={`总资产 ${formatCny(summary.totalMarketValue)}；趋势图只作为组合规模的视觉提示。`}
                  variant="asset"
                />
                <span>总资产</span>
                <strong>{formatCny(summary.totalMarketValue)}</strong>
              </article>
              <article className="metricCard heroMetric cash">
                <MetricGlyph
                  label="账户现金流动性环"
                  title={`账户现金 ${formatCny(summary.totalCashBalance ?? 0)} / 总资产 ${formatCny(summary.totalMarketValue)}`}
                  value={portfolioRatio(summary.totalCashBalance ?? 0, summary.totalMarketValue)}
                  variant="cash"
                />
                <span>账户现金</span>
                <strong>{formatCny(summary.totalCashBalance ?? 0)}</strong>
              </article>
              <article className={summary.totalProfit >= 0 ? 'metricCard heroMetric positive profit' : 'metricCard heroMetric negative profit'}>
                <MetricGlyph
                  label="建账后收益脉冲图"
                  title={`建账后收益 ${formatCny(summary.totalProfit)}`}
                  tone={summary.totalProfit >= 0 ? 'positive' : 'negative'}
                  variant="profit"
                />
                <span>建账后收益</span>
                <strong>{formatCny(summary.totalProfit)}</strong>
              </article>
              <article className={(summary.xirr ?? 0) >= 0 ? 'metricCard heroMetric positive rate' : 'metricCard heroMetric negative rate'}>
                <MetricGlyph
                  label="XIRR 年化仪表"
                  title={`XIRR ${formatPercent(summary.xirr ?? 0)}，用于衡量建账后真实资金时点下的个人收益。`}
                  value={normalizedReturnGauge(summary.xirr ?? 0)}
                  variant="xirr"
                />
                <span>XIRR</span>
                <strong>{formatPercent(summary.xirr ?? 0)}</strong>
              </article>
              <article className={(summary.twr ?? 0) >= 0 ? 'metricCard heroMetric positive rate' : 'metricCard heroMetric negative rate'}>
                <MetricGlyph
                  label="TWR 对比仪表"
                  title={`TWR ${formatPercent(summary.twr ?? 0)}，用于弱化出入金时点对策略表现的影响。`}
                  value={normalizedReturnGauge(summary.twr ?? 0)}
                  variant="twr"
                />
                <span>TWR</span>
                <strong>{formatPercent(summary.twr ?? 0)}</strong>
              </article>
            </div>
            <PortfolioCompositionChart items={portfolioComposition} />
          </section>
        </>
      )}

      {isEmptyPortfolio && (
        <section className="panel emptyOnboardingLaunchpad" aria-label="首次建账启动台">
          <div className="emptyLaunchContent">
            <span className="eyebrow">首次建账</span>
            <h2>先把真实持仓放进账本</h2>
            <p className="helperText" title="期初持仓会创建 opening_position 起点；已清仓收益会进入历史收益统计，不要求逐笔补历史。">
              建账户、导持仓、再开始日常流水。
            </p>
            <button className="primaryAction" title="打开初始化导入，录入已有持仓、只知道市值的产品或已清仓收益" onClick={onStartOnboarding}>
              <Upload aria-hidden="true" />
              开始初始化导入
            </button>
          </div>
          <div className="emptyJourneyRail" aria-label="首次建账路径">
            <article className="launchStep accountStep" aria-label="步骤：导入账户和产品" title="先建立基金平台、证券账户、银行理财账户和产品资料。">
              <Upload aria-hidden="true" />
              <span>账户/产品</span>
              <strong>建立对象</strong>
            </article>
            <article className="launchStep positionStep" aria-label="步骤：登记期初持仓" title="登记建账日份额、市值、成本和币种；缺少成本也可以先标记。">
              <CircleDollarSign aria-hidden="true" />
              <span>期初持仓</span>
              <strong>锁定起点</strong>
            </article>
            <article className="launchStep recordStep" aria-label="步骤：开始日常记录" title="起点建好后，再用快速记录处理买入、赎回、入金、出金和估值。">
              <ClipboardList aria-hidden="true" />
              <span>日常记录</span>
              <strong>持续更新</strong>
            </article>
          </div>
        </section>
      )}

      <section className={`panel actionPanel commandPanel ${mode === 'quickRecord' ? '' : 'overviewQuickRecordCompat'}`} aria-label={mode === 'quickRecord' ? '快速记录指挥区' : undefined}>
        {mode === 'quickRecord' && <h2>本次记录</h2>}
        <div className="sectionTitle">
          <span>本次记录</span>
          <span className="iconHint" title="先选记录对象，再选择记录动作；买入、估值和卖出/赎回会写入当前产品，入金和出金只写入账户。">
            <Info aria-hidden="true" />
          </span>
        </div>
        <div className={`quickFocusCard ${recordType}`} aria-label="快速记录焦点卡" title="当前记录动作、对象和币种会随下方按钮与产品选择同步变化。">
          <span>当前动作</span>
          <strong>{quickRecordActionLabel}</strong>
          <small>{quickRecordTargetName}</small>
          <em>{quickRecordContext}</em>
        </div>
        <div className="quickRecordWorkspace" aria-label="快速记录内容区">
          <div className="quickRecordTargetPane">
        <div className="quickTargetGrid" role="group" aria-label="快速记录对象" title="如果要登记某个产品的申购、买入、赎回或估值，请切换到对应产品动作，那里可以选择或新建产品。">
          {isAccountCashFlow ? (
            <>
              <label>
                账户
                <select value={effectiveAccountId} onChange={(event) => setSelectedAccountId(event.target.value)}>
                  {accounts.map((account) => (
                    <option value={account.id} key={account.id}>
                      {account.name}
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : (
            <>
              <div className="modeSwitch" aria-label="产品记录对象模式">
                <button
                  type="button"
                  aria-pressed={!isCreatingQuickProduct}
                  className={!isCreatingQuickProduct ? 'active' : ''}
                  disabled={!hasSelectableProducts}
                  onClick={() => {
                    setQuickProductMode('existing');
                    setSelectedProductId(selectableProducts[0].id);
                  }}
                  title="从已经建账的当前持仓产品中选择本次记录对象"
                >
                  选择已有产品
                </button>
                <button
                  type="button"
                  aria-pressed={isCreatingQuickProduct}
                  className={isCreatingQuickProduct ? 'active' : ''}
                  onClick={() => {
                    setQuickProductMode('new');
                    setSelectedProductId(NEW_PRODUCT_OPTION);
                  }}
                  title={hasSelectableProducts ? '当前产品还没有建账时，直接填写产品名称、账户、类型和币种' : '没有可选产品，请先在这里新建产品再保存记录。'}
                >
                  新建产品
                </button>
              </div>
              <label>
                产品
                <select
                  data-testid="quick-product-select"
                  value={isCreatingQuickProduct ? NEW_PRODUCT_OPTION : productSelectValue}
                  onChange={(event) => {
                    const nextProductId = event.target.value;
                    setSelectedProductId(nextProductId);
                    setQuickProductMode(nextProductId === NEW_PRODUCT_OPTION ? 'new' : 'existing');
                  }}
                >
                  {selectableProducts.map((product) => (
                    <option value={product.id} key={product.id}>
                      {product.name}
                    </option>
                  ))}
                  <option value={NEW_PRODUCT_OPTION}>新建产品...</option>
                </select>
              </label>
              {!isCreatingQuickProduct && (
                <>
                  {productReadonlyFields(selectedProduct!, accounts, '快速记录产品').map((field) => (
                    <label key={`quick-existing-${field.label}`}>
                      {field.label}
                      <input value={field.value} readOnly />
                    </label>
                  ))}
                </>
              )}
              {isCreatingQuickProduct && (
                <>
                  <label>
                    新产品名称
                    <input
                      placeholder="填写产品名称或代码"
                      value={quickNewProductName}
                      onChange={(event) => setQuickNewProductName(event.target.value)}
                    />
                  </label>
                  <label>
                    新产品代码
                    <input
                      placeholder="基金代码、股票代码或 ETF 代码"
                      value={quickNewProductCode}
                      onChange={(event) => setQuickNewProductCode(event.target.value)}
                    />
                  </label>
                  <label>
                    归属账户
                    <select value={effectiveAccountId} onChange={(event) => setQuickNewProductAccountId(event.target.value)}>
                      {accounts.map((account) => (
                        <option value={account.id} key={account.id}>
                          {account.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    新产品类型
                    <select
                      value={quickNewProductKind}
                      onChange={(event) => {
                        const nextKind = event.target.value as ProductKind;
                        setQuickNewProductKind(nextKind);
                        setQuickNewProductMarket(defaultMarketForProductKind(nextKind));
                        setQuickNewProductValuationSource(defaultValuationSourceForProductKind(nextKind));
                      }}
                    >
                      <option value="bank_wealth">银行理财</option>
                      <option value="off_exchange_fund">场外基金</option>
                      <option value="exchange_traded_fund">场内基金</option>
                      <option value="stock">股票</option>
                    </select>
                  </label>
                  <label>
                    新产品币种
                    <select value={quickNewProductCurrency} onChange={(event) => setQuickNewProductCurrency(event.target.value as 'CNY' | 'USD')}>
                      <option value="CNY">人民币 CNY</option>
                      <option value="USD">美元 USD</option>
                    </select>
                  </label>
                  <label>
                    新产品市场/渠道
                    <select value={quickNewProductMarket} onChange={(event) => setQuickNewProductMarket(event.target.value as ProductMarket)}>
                      {productMarketOptions().map((option) => (
                        <option value={option.value} key={`quick-product-market-${option.value}`}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    新产品估值方式
                    <select value={quickNewProductValuationSource} onChange={(event) => setQuickNewProductValuationSource(event.target.value as ValuationSource)}>
                      <option value="auto">自动刷新净值/行情</option>
                      <option value="manual">手动估值</option>
                    </select>
                  </label>
                  <label>
                    新产品手续费规则
                    <select value={quickNewProductFeeRule} onChange={(event) => setQuickNewProductFeeRule(event.target.value as ProductFeeRuleInput)}>
                      {productFeeRuleOptions().map((option) => (
                        <option value={option.value} key={`quick-product-fee-${option.value}`}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {quickNewProductFeeRule === 'custom_rate' && (
                    <label>
                      新产品自定义费率（%）
                      <input value={quickNewProductFeeRate} onChange={(event) => setQuickNewProductFeeRate(event.target.value)} />
                    </label>
                  )}
                </>
              )}
            </>
          )}
        </div>
          </div>
          <div className="quickRecordInputPane">
        <div className="buttonRow actionTabs" aria-label="快速记录动作">
          <div className="actionGroup cash" aria-label="账户现金流动作">
            <button title="入金只记录资金进入投资账户，不改变任何产品的份额、成本或估值。" className={recordType === 'deposit' ? 'active success cashCommand heroCommandButton supportCommandButton' : 'success cashCommand heroCommandButton supportCommandButton'} onClick={() => setRecordType('deposit')}><TrendingUp aria-hidden="true" />入金</button>
            <button title="出金只记录资金离开投资账户；产品卖出/赎回应使用“卖出/赎回”，避免重复计算收益。" className={recordType === 'withdrawal' ? 'active muted cashCommand withdrawalCommand heroCommandButton neutralCommandButton' : 'muted cashCommand withdrawalCommand heroCommandButton neutralCommandButton'} onClick={() => setRecordType('withdrawal')}><TrendingDown aria-hidden="true" />出金</button>
          </div>
          <div className="actionGroup trade" aria-label="产品交易动作">
            <button title="产品层面的申购、买入或追加投资，可选择已有产品或直接新建产品" className={recordType === 'buy' ? 'active primary dominantAction tradeCommand heroCommandButton primaryCommandButton' : 'primary dominantAction tradeCommand heroCommandButton primaryCommandButton'} onClick={() => setRecordType('buy')}><CircleDollarSign aria-hidden="true" />买入</button>
            <button title="产品层面的卖出或赎回，金额填写扣完手续费后的实际到账金额" className={recordType === 'redeem' ? 'active warning sellCommand heroCommandButton dangerCommandButton' : 'warning sellCommand heroCommandButton dangerCommandButton'} onClick={() => setRecordType('redeem')}><ClipboardList aria-hidden="true" />卖出/赎回</button>
          </div>
          <div className="actionGroup valuation" aria-label="估值更新动作">
            <button title="只登记产品净值、市值变化，不夹带现金流" className={recordType === 'valuation' ? 'active info valuationAction valuationCommand heroCommandButton quietCommandButton' : 'info valuationAction valuationCommand heroCommandButton quietCommandButton'} onClick={() => setRecordType('valuation')}><RefreshCw aria-hidden="true" />估值</button>
          </div>
        </div>
        {quickRecordStatus && <p role="status">{quickRecordStatus}</p>}
        <div className="formGrid">
          <label>
            记录日期
            <input type="date" value={quickRecordDate} onChange={(event) => setQuickRecordDate(event.target.value)} />
          </label>
          <label>
            {isValuationRecord ? '当前市值' : isRedeemRecord ? '实际到账金额' : '金额'}
            <input value={quickAmount} onChange={(event) => setQuickAmount(event.target.value)} />
          </label>
          {!isAccountCashFlow && !isValuationRecord && !isQuantityFreeBankWealthAction && (
              <label>
                {isRedeemRecord ? '赎回/卖出份额' : '数量/份额'}
                <input value={quickQuantity} onChange={(event) => setQuickQuantity(event.target.value)} />
              </label>
          )}
          {!isAccountCashFlow && !isValuationRecord && !isRedeemRecord && (
            <>
              {!isQuantityFreeBankWealthAction && (
                  <label>
                    成交价格
                    <input value={quickPrice} onChange={(event) => setQuickPrice(event.target.value)} />
                  </label>
              )}
              <label>
                手续费规则
                <select
                  data-testid="quick-fee-rule-select"
                  value={feeRule}
                  onChange={(event) => {
                    setFeeRule(event.target.value as FeeRule);
                    setFeeRuleOverride(true);
                  }}
                >
                  {feeRuleOptions('trade').map((option) => (
                    <option value={option.value} key={`quick-fee-${option.value}`}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              {feeRule === 'custom_rate' && (
                <label>
                  本次自定义费率（%）
                  <input value={quickCustomFeeRate} onChange={(event) => setQuickCustomFeeRate(event.target.value)} />
                </label>
              )}
            </>
          )}
        </div>
        <div className="recordSignalRow" aria-label="快速记录即时反馈">
          {recordType === 'buy' && quickAmountIsValid && (
            <span className="recordSignal success" title="净投入按选择的手续费规则扣减后得到；手动净额时金额即净投入。">
              净投入 {formatInvestmentAmount(netAmount, quickProductForDefaults?.currency)}
            </span>
          )}
          {recordType === 'deposit' && (
            <span className="recordSignal success" title="入金只记录资金进入投资账户，不改变任何产品的份额、成本或估值。">
              账户现金流：{selectedAccount?.name ?? effectiveAccountId}{quickAmountIsValid && effectiveAccountId !== '' ? ` · ${formatInvestmentAmount(parsedAmount, effectiveCashFlowCurrency)}` : ''}
            </span>
          )}
          {recordType === 'withdrawal' && (
            <span className="recordSignal neutral" title="出金只记录资金离开投资账户；产品卖出/赎回应使用“卖出/赎回”，避免重复计算收益。">
              账户现金流：{selectedAccount?.name ?? effectiveAccountId}{quickAmountIsValid && effectiveAccountId !== '' ? ` · ${formatInvestmentAmount(parsedAmount, effectiveCashFlowCurrency)}` : ''}
            </span>
          )}
          {recordType === 'redeem' && (
            <span className="recordSignal warning" title="产品层面的卖出或赎回，金额填写扣完手续费后的实际到账金额">
              实际到账 {formatInvestmentAmount(parsedAmount, quickProductForDefaults?.currency)}
            </span>
          )}
          {recordType === 'valuation' && quickAmountIsValid && (
            <span className="recordSignal neutral" title="只登记产品当前市值或净值变化，不夹带现金流">
              当前市值 {formatInvestmentAmount(parsedAmount, quickProductForDefaults?.currency)}
            </span>
          )}
        </div>
        {usesEstimatedQuantity && quickPriceIsValid && (
          <div className="recordSignalRow">
            <span className="recordSignal warning" title="数量为空时会按当前价格估算，并在账本中标记为估算数量。后续可到记录明细修订真实成交份额。">
              估算份额 {formatMaybeNumber(estimatedQuantity)}
            </span>
          </div>
        )}
        {recordType === 'valuation' && (
          <p>
            {valuationReadiness === null
              ? '自动核验中...'
              : valuationReadiness.ready
                ? '自动核验通过：没有待确认现金流，可登记估值。'
                : `自动核验未通过：${valuationReadiness.reasons.join('；')}`}
          </p>
        )}
        {recordType === 'valuation' && (
          <label className="checkboxField" title="估值登记前请确认之前的入金、出金、买入、赎回已经登记完成。">
            <input type="checkbox" checked={valuationConfirmed} onChange={(event) => setValuationConfirmed(event.target.checked)} />
            我已确认前序现金流已登记
          </label>
        )}
        <button className="primaryAction saveCommand" disabled={recordType === 'valuation' && (!valuationConfirmed || !valuationReadiness?.ready)} onClick={() => void saveQuickRecord()}>保存记录</button>
          </div>
        </div>
      </section>

      <section className="panel">
        <h2>补齐账本入口</h2>
        <div className="recordList recoveryEntryList">
          <article className="recordItem recoveryEntry" title="已有基金、股票或理财产品从这里建账，避免把历史持仓伪造成今日买入。">
            <strong>期初持仓导入</strong>
            <span>初始化资产</span>
          </article>
          <article className="recordItem recoveryEntry" title="流水乱了时按某日真实份额、市值和成本建立新锚点。">
            <strong>持仓状态校准</strong>
            <span>校准锚点</span>
          </article>
          <article className="recordItem recoveryEntry" title="先到记录明细选择某一笔既有操作，再填写旧值、新值和修订原因。">
            <strong>历史记录修订</strong>
            <span>修订流水</span>
          </article>
        </div>
      </section>

      <section className="panel">
        <h2>待确认定投</h2>
        {pendingStatus && <p role="status">{pendingStatus}</p>}
        {overviewMissingQuantityConfirmed && (
          <button title="打开任务中心的数据质量事项，继续处理刚确认定投缺少成交份额的问题" onClick={onOpenTasks}>
            处理成交份额
          </button>
        )}
        <div className="recordList">
          {pendingEntries.map((entry) => (
            <article className="recordItem" key={entry.id}>
              <strong>{pendingEntryLabel(entry, products, recurringPlans)}</strong>
              <div className="buttonRow">
                <button onClick={() => void confirmPending(entry)}>确认入账</button>
                <button onClick={() => void rejectPending(entry)}>拒绝入账</button>
              </div>
            </article>
          ))}
        </div>
      </section>
      <section className="panel">
        <h2 title="定投计划只生成待确认记录，确认前不会进入正式账本。">定投计划</h2>
        {recurringStatus && <p role="status">{recurringStatus}</p>}
        <div className="formGrid">
          <label>
            定投产品
            <select data-testid="recurring-product-select" value={effectiveRecurringProductId} onChange={(event) => setSelectedRecurringProductId(event.target.value)}>
              {selectableProducts.map((product) => (
                <option value={product.id} key={`recurring-${product.id}`}>
                  {product.name}
                </option>
              ))}
            </select>
          </label>
          {selectedRecurringProduct && (
            <>
              {productReadonlyFields(selectedRecurringProduct, accounts, '定投产品').map((field) => (
                <label key={`recurring-product-${field.label}`}>
                  {field.label}
                  <input value={field.value} readOnly />
                </label>
              ))}
            </>
          )}
          <label>
            定投金额
            <input value={recurringAmount} onChange={(event) => setRecurringAmount(event.target.value)} />
          </label>
          <label>
            定投频率
            <select value={recurringFrequency} onChange={(event) => setRecurringFrequency(event.target.value as RecurringPlan['frequency'])}>
              <option value="monthly">每月</option>
              <option value="weekly">每周</option>
              <option value="daily">每个交易日</option>
            </select>
          </label>
          <label>
            下次生成日期
            <input value={recurringNextDate} onChange={(event) => setRecurringNextDate(event.target.value)} />
          </label>
        </div>
        <button onClick={() => void createRecurringPlan()}>保存定投计划</button>
        <div className="recordList">
          {recurringPlans.map((plan) => (
            <article className="recordItem" key={plan.id}>
              <strong>{plan.id}</strong>
              <span>
                {formatInvestmentAmount(plan.amount, plan.currency)} · {recurringFrequencyLabel(plan.frequency)} · 下次 {plan.nextRunDate} · {recurringPlanStatusLabel(plan.status)}
              </span>
              <button
                title={plan.status === 'active' ? '暂停后后台任务不会继续生成该计划的待确认定投' : '恢复后后台任务会按下次生成日期继续生成待确认定投'}
                onClick={() => void updateRecurringPlanStatus(plan, plan.status === 'active' ? 'paused' : 'active')}
              >
                {plan.status === 'active' ? `暂停 ${plan.id}` : `恢复 ${plan.id}`}
              </button>
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}

function Records({
  products,
  backups,
  focus,
  onDataChanged,
  onStartOnboarding,
  onStartQuickRecord
}: {
  products: Product[];
  backups: BackupSnapshot[];
  focus?: RecordFocus;
  onDataChanged: () => void;
  onStartOnboarding: () => void;
  onStartQuickRecord: (productId: string, recordType: Extract<QuickRecordType, 'buy' | 'redeem' | 'valuation'>) => void;
}) {
  const [revisionStatus, setRevisionStatus] = useState('');
  const [calibrationStatus, setCalibrationStatus] = useState('');
  const [localBackups, setLocalBackups] = useState(backups);
  const [backupStatus, setBackupStatus] = useState('');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [events, setEvents] = useState<LedgerEventRow[]>([]);
  const [accountCashFlows, setAccountCashFlows] = useState<LedgerEventRow[]>([]);
  const [selectedEventId, setSelectedEventId] = useState('');
  const [revisions, setRevisions] = useState<RevisionRow[]>([]);
  const [revisionAmount, setRevisionAmount] = useState('');
  const [revisionQuantity, setRevisionQuantity] = useState('');
  const [revisionMarketValue, setRevisionMarketValue] = useState('');
  const [revisionCostBasis, setRevisionCostBasis] = useState('');
  const [revisionReason, setRevisionReason] = useState('');
  const [revisionEvidence, setRevisionEvidence] = useState('');
  const [calibrationDate, setCalibrationDate] = useState(todayIsoDate);
  const [calibrationQuantity, setCalibrationQuantity] = useState('90000');
  const [calibrationMarketValue, setCalibrationMarketValue] = useState('120000');
  const [calibrationCostBasis, setCalibrationCostBasis] = useState('100000');
  const [calibrationReason, setCalibrationReason] = useState('');
  const [calibrationEvidence, setCalibrationEvidence] = useState('');
  const selectedProduct = products.find((product) => product.id === selectedProductId) ?? products[0];
  const visibleAccountCashFlows = selectedProduct === undefined
    ? accountCashFlows
    : accountCashFlows.filter((event) => event.accountId === selectedProduct.accountId);
  const allSelectableEvents = [...events, ...visibleAccountCashFlows];
  const selectedEvent = allSelectableEvents.find((event) => event.id === selectedEventId);
  const selectedProductEvent = events.find((event) => event.id === selectedEventId) ?? events[0];
  const selectedEventProduct = products.find((product) => product.id === selectedEvent?.productId);
  const revisionUsesQuantity = selectedEventProduct !== undefined && selectedEventProduct.kind !== 'bank_wealth' && selectedEventProduct.kind !== 'cash';
  const calibrationUsesQuantity = selectedProduct?.kind !== 'bank_wealth' && selectedProduct?.kind !== 'cash';
  const openProductCount = products.filter((product) => product.status === 'open').length;
  const closedProductCount = products.filter((product) => product.status === 'closed').length;
  const latestRecordsBackup = localBackups[0];
  const recordBackupLabel = latestRecordsBackup?.createdAt ? `最近备份 ${formatBackupDateTime(latestRecordsBackup.createdAt)}` : '尚无备份';
  const revisionDiffRows = buildDiffRows(selectedEvent, [
    ['amount', '金额', revisionAmount, 'money'],
    ...(revisionUsesQuantity ? ([['quantity', '份额', revisionQuantity, 'number']] as Array<[DiffField, string, string, DiffKind]>) : []),
    ['marketValue', '市值', revisionMarketValue, 'money'],
    ['costBasis', '成本', revisionCostBasis, 'money']
  ], selectedEvent?.currency);
  const calibrationDiffRows = buildDiffRows(selectedProductEvent, [
    ...(calibrationUsesQuantity ? ([['quantity', '份额', calibrationQuantity, 'number']] as Array<[DiffField, string, string, DiffKind]>) : []),
    ['marketValue', '市值', calibrationMarketValue, 'money'],
    ['costBasis', '成本', calibrationCostBasis, 'money']
  ], selectedProductEvent?.currency);

  useEffect(() => {
    setLocalBackups(backups);
  }, [backups]);

  useEffect(() => {
    if (selectedProductId === '' && products[0]) {
      setSelectedProductId(products[0].id);
    }
  }, [products, selectedProductId]);

  useEffect(() => {
    if (focus?.productId) {
      setSelectedProductId(focus.productId);
    }
  }, [focus?.requestId, focus?.productId]);

  useEffect(() => {
    if (selectedProductId === '') {
      return;
    }

    let cancelled = false;

    async function loadEvents() {
      const response = await fetch(`/api/products/${encodeURIComponent(selectedProductId)}/ledger-events`, { method: 'GET' });
      const body = (await response.json()) as { events: LedgerEventRow[] };
      if (!cancelled) {
        setEvents(body.events);
        setSelectedEventId(defaultRecordEventId(body.events, focus?.eventId));
      }
    }

    void loadEvents();

    return () => {
      cancelled = true;
    };
  }, [selectedProductId, focus?.eventId, focus?.requestId]);

  useEffect(() => {
    let cancelled = false;

    async function loadAccountCashFlows() {
      const response = await fetch('/api/ledger-events?scope=account-cash-flows', { method: 'GET' });
      const body = (await response.json()) as { events: LedgerEventRow[] };
      if (!cancelled) {
        setAccountCashFlows(body.events);
      }
    }

    void loadAccountCashFlows();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!selectedEvent) {
      return;
    }

    setRevisionAmount(formatInputNumber(selectedEvent.amount));
    setRevisionQuantity(formatInputNumber(selectedEvent.quantity));
    setRevisionMarketValue(formatInputNumber(selectedEvent.marketValue));
    setRevisionCostBasis(formatInputNumber(selectedEvent.costBasis));
    setRevisionReason(defaultRevisionReason(selectedEvent));
    setRevisionEvidence(defaultRevisionEvidence(selectedEvent));
  }, [selectedEvent]);

  useEffect(() => {
    if (selectedEventId === '') {
      return;
    }

    let cancelled = false;

    async function loadRevisions() {
      const response = await fetch(`/api/ledger-events/${encodeURIComponent(selectedEventId)}/revisions`, { method: 'GET' });
      const body = (await response.json()) as { revisions?: RevisionRow[] };
      if (!cancelled) {
        setRevisions(body.revisions ?? []);
      }
    }

    void loadRevisions();

    return () => {
      cancelled = true;
    };
  }, [selectedEventId]);

  async function reviseOperation() {
    if (!selectedEvent) {
      setRevisionStatus('请先选择一笔操作');
      return;
    }
    if (revisionReason.trim() === '') {
      setRevisionStatus('请填写修订原因');
      return;
    }
    const replacement: Partial<LedgerEventRow> = {};
    const revisionFields: Array<[DiffField, string, string]> = [
      ['amount', '修订后金额', revisionAmount],
      ...(revisionUsesQuantity ? ([['quantity', '修订后份额', revisionQuantity]] as Array<[DiffField, string, string]>) : []),
      ['marketValue', '修订后市值', revisionMarketValue],
      ['costBasis', '修订后成本', revisionCostBasis]
    ];
    for (const [field, label, value] of revisionFields) {
      const parsedValue = optionalFiniteNumberFromInput(value);
      if (parsedValue === null) {
        setRevisionStatus(`请输入有效${label}`);
        return;
      }
      if (parsedValue !== undefined) {
        replacement[field] = parsedValue;
      }
    }

    const normalizedReplacement = normalizeRecordRevisionReplacement(replacement, selectedEvent, selectedEventProduct);
    const revision: RevisionRow = {
      id: `revision-${selectedEvent.id}-${Date.now()}`,
      targetEventId: selectedEvent.id,
      reason: withEvidence(revisionReason, revisionEvidence),
      revisedAt: new Date().toISOString(),
      replacement: normalizedReplacement
    };
    const response = await fetch(`/api/ledger-events/${encodeURIComponent(selectedEvent.id)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(revision)
    });
    if (response.ok) {
      setRevisions((currentRevisions) => [...currentRevisions.filter((item) => item.id !== revision.id), revision]);
      const revisedEvent = { ...selectedEvent, ...normalizedReplacement };
      if (selectedEvent.productId === undefined) {
        setAccountCashFlows((currentEvents) => currentEvents.map((event) => (event.id === selectedEvent.id ? revisedEvent : event)));
      } else {
        setEvents((currentEvents) => currentEvents.map((event) => (event.id === selectedEvent.id ? revisedEvent : event)));
      }
      setRevisionStatus('修订已保存');
      onDataChanged();
      return;
    }
    setRevisionStatus(await apiFailureStatus(response, '修订失败'));
  }

  async function saveCalibration() {
    const product = selectedProduct;
    if (!product) {
      setCalibrationStatus('请先创建或选择产品');
      return;
    }
    const parsedCalibrationQuantity = calibrationUsesQuantity ? numberFromInput(calibrationQuantity) : undefined;
    const parsedCalibrationMarketValue = numberFromInput(calibrationMarketValue);
    const parsedCalibrationCostBasis = optionalFiniteNumberFromInput(calibrationCostBasis);
    if (calibrationReason.trim() === '') {
      setCalibrationStatus('请填写校准原因');
      return;
    }
    if (!isValidIsoDate(calibrationDate)) {
      setCalibrationStatus('请输入有效校准日期');
      return;
    }
    if (calibrationUsesQuantity && (!Number.isFinite(parsedCalibrationQuantity) || (parsedCalibrationQuantity as number) < 0)) {
      setCalibrationStatus('请输入有效校准份额');
      return;
    }
    if (!Number.isFinite(parsedCalibrationMarketValue) || parsedCalibrationMarketValue < 0) {
      setCalibrationStatus('请输入有效校准市值');
      return;
    }
    if (parsedCalibrationCostBasis === null || (parsedCalibrationCostBasis !== undefined && parsedCalibrationCostBasis < 0)) {
      setCalibrationStatus('请输入有效校准成本');
      return;
    }
    const event: LedgerEventRow = {
      id: `reconcile-${product.id}-${calibrationDate}`,
      date: calibrationDate,
      type: 'position_reconciliation',
      accountId: product.accountId,
      productId: product.id,
      currency: product.currency,
      ...(parsedCalibrationQuantity === undefined ? {} : { quantity: parsedCalibrationQuantity }),
      marketValue: parsedCalibrationMarketValue,
      ...(parsedCalibrationCostBasis === undefined ? {} : { costBasis: parsedCalibrationCostBasis }),
      dataQuality: 'reconciled_snapshot',
      reason: calibrationEvidence.trim() === '' ? calibrationReason : `${calibrationReason}；证据：${calibrationEvidence}`
    };
    const response = await fetch(`/api/products/${encodeURIComponent(product.id)}/reconcile-position`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(event)
    });
    if (response.ok) {
      setEvents((currentEvents) => [...currentEvents.filter((item) => item.id !== event.id), event].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)));
      setSelectedEventId(event.id);
      onDataChanged();
    }
    setCalibrationStatus(response.ok ? '校准快照已保存' : await apiFailureStatus(response, '校准快照保存失败'));
  }

  async function runRecordsBackup() {
    const response = await fetch('/api/backups', { method: 'POST' });
    if (response.ok) {
      const body = (await response.json()) as { backup: BackupSnapshot };
      setLocalBackups([body.backup, ...localBackups]);
      setBackupStatus('修订前备份已创建');
      return;
    }
    setBackupStatus('修订前备份失败');
  }

  return (
    <main className="pageSurface">
      <header className="pageHeader recordsHeroHeader">
        <div>
          <span className="eyebrow">流水与校准工作台</span>
          <h1>记录明细</h1>
        </div>
        <button className="primaryAction heroAction" title="创建本地 SQLite 备份，供修订或校准前回滚" onClick={() => void runRecordsBackup()}>
          <ShieldCheck aria-hidden="true" />
          备份数据库
        </button>
      </header>
      <div className="workbenchNotice" title="修订和校准会触发后续状态重算；如果还会导出 PDF 或 Codex API，导出结果也会使用重算后的账本状态。">
        <ShieldCheck aria-hidden="true" />
        <span>修订/校准前建议备份</span>
        <strong>{formatOnboardingBackupStatus(localBackups)}</strong>
      </div>
      {backupStatus && <p role="status">{backupStatus}</p>}
      <section className="recordStatusBoard" aria-label="记录工作台状态">
        <article className="recordSummaryLane product" aria-label="产品范围" title="当前持仓产品排在前面，已赎回产品继续保留用于历史收益统计。">
          <ClipboardList aria-hidden="true" />
          <span>产品范围</span>
          <strong>产品 {products.length}</strong>
          <small>当前持仓 {openProductCount} · 已赎回 {closedProductCount}</small>
        </article>
        <article className="recordSummaryLane operation" aria-label="操作范围" title="操作明细只显示当前选中产品，账户现金流单独展示。">
          <Activity aria-hidden="true" />
          <span>操作范围</span>
          <strong>操作 {events.length}</strong>
          <small>账户现金流 {visibleAccountCashFlows.length}</small>
        </article>
        <article className="recordSummaryLane revision" aria-label="修订范围" title="修订必须从既有操作发起，保存后从修订日期起重放后续状态。">
          <RefreshCw aria-hidden="true" />
          <span>修订状态</span>
          <strong>修订历史 {revisions.length}</strong>
          <small>{selectedEvent ? `当前 ${selectedEvent.id}` : '尚未选择'}</small>
        </article>
        <article className="recordSummaryLane backup" aria-label="备份状态" title="修订和校准前建议创建本地 SQLite 备份。">
          <ShieldCheck aria-hidden="true" />
          <span>备份状态</span>
          <strong>{recordBackupLabel}</strong>
          <small>{backupStatus ? '最近动作已反馈' : '可随时创建'}</small>
        </article>
      </section>
      <div className="recordWorkbench" aria-label="记录明细工作区">
      <section className="panel productSelectorPanel" aria-label="产品记录选择区">
        <header className="panelHeader">
          <h2>按产品查看</h2>
          <span>当前持仓优先</span>
        </header>
        {products.length === 0 && (
          <div className="recordList">
            <article className="recordItem">
              <strong>暂无产品，先到初始化导入创建账户和期初持仓。</strong>
              <span>记录明细需要先有账户和产品，之后才能查看流水、修订或校准持仓。</span>
              <button title="打开初始化导入，创建账户并录入期初持仓" onClick={onStartOnboarding}>去初始化导入</button>
            </article>
          </div>
        )}
        <div className="recordList">
          {products.map((product) => (
            <article
              aria-label={`产品 ${product.name}`}
              className={product.id === selectedProduct?.id ? 'recordItem productChoiceItem selectedProduct' : 'recordItem productChoiceItem'}
              key={product.id}
            >
              <strong data-testid="record-product-name">{product.name}</strong>
              <span>{product.archived === true ? '已存档排后' : product.status === 'open' ? '当前持仓' : '已赎回排后'}</span>
              <div className="buttonRow compactActionRow singleLineActionRow" aria-label={`${product.name} 记录入口`}>
                <button aria-label={`查看 ${product.id}`} title="查看该产品的全部操作明细；当前持仓产品排在前面" onClick={() => setSelectedProductId(product.id)}>查看</button>
                {product.status === 'open' && product.archived !== true && (
                  <>
                    <button title="回到快速记录并预选这个产品的买入动作" onClick={() => onStartQuickRecord(product.id, 'buy')}>买入</button>
                    <button title="回到快速记录并预选这个产品的卖出或赎回动作" onClick={() => onStartQuickRecord(product.id, 'redeem')}>卖出</button>
                    <button title="回到快速记录并预选这个产品的估值动作" onClick={() => onStartQuickRecord(product.id, 'valuation')}>估值</button>
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>
      <section className="panel">
        <h2>账户现金流</h2>
        <p className="helperText">入金和出金是账户级现金流，不属于任何单个产品，但会影响组合 XIRR 和导出快照。</p>
        <div className="recordList">
          {visibleAccountCashFlows.map((event) => (
            <article className="recordItem" key={event.id}>
              <strong>
                {event.id} · {eventLabel(event.type)}
              </strong>
              <span>
                {event.date} · 账户 {event.accountId} · 金额 {formatMaybeInvestmentAmount(event.amount, event.currency)} · {event.currency}
              </span>
              <button title="选择这笔账户现金流作为修订对象" onClick={() => setSelectedEventId(event.id)}>选择 {event.id}</button>
            </article>
          ))}
        </div>
      </section>
      <section className="panel">
        <h2>操作明细</h2>
        <div className="recordList">
          {events.map((event) => (
            <article className="recordItem" key={event.id}>
              <strong>
                {event.id} · {eventLabel(event.type)}
              </strong>
              <span title={event.dataQuality === undefined ? undefined : `dataQuality=${event.dataQuality}`}>
                {event.date} · 金额 {formatMaybeInvestmentAmount(event.amount, event.currency)} · 份额 {formatMaybeNumber(event.quantity)} · 市值{' '}
                {formatMaybeInvestmentAmount(event.marketValue, event.currency)} · 成本 {formatMaybeInvestmentAmount(event.costBasis, event.currency)} · 币种 {event.currency} · 数据质量{' '}
                {ledgerDataQualityLabel(event.dataQuality)} · 原因 {event.reason ?? '-'}
              </span>
              {eventQualityHint(event) && <span>{eventQualityHint(event)}</span>}
              <button title="选择这笔既有操作作为修订对象" onClick={() => setSelectedEventId(event.id)}>选择 {event.id}</button>
            </article>
          ))}
        </div>
        <p className="helperText">先在操作明细中选择某一笔既有操作，再在修订工作区保存修订。</p>
      </section>
      <section className="panel">
        <h2>修订工作区</h2>
        <div className="buttonRow">
          <span className="statusPill warning" title="保存修订会从被修订日期起重放后续操作，并拒绝会导致后续卖出/赎回超持仓的修改">重放校验</span>
        </div>
        {revisionStatus && <p role="status">{revisionStatus}</p>}
        <div className="recordList">
          <article className="recordItem">
            <strong>当前选中：{selectedEvent ? `${selectedEvent.id} · ${eventLabel(selectedEvent.type)}` : '尚未选择'}</strong>
            <span>
              原金额 {formatMaybeInvestmentAmount(selectedEvent?.amount, selectedEvent?.currency)}，原份额 {formatMaybeNumber(selectedEvent?.quantity)}，原市值{' '}
              {formatMaybeInvestmentAmount(selectedEvent?.marketValue, selectedEvent?.currency)}，原成本 {formatMaybeInvestmentAmount(selectedEvent?.costBasis, selectedEvent?.currency)}
            </span>
          </article>
          <article className="recordItem">
            <strong>影响范围：从被修订日期起重算该产品后续状态</strong>
            <span>重算会更新当前持仓、市值收益、月度/年度收益和导出快照。</span>
          </article>
        </div>
        <div className="formGrid">
          <label>
            修订后金额
            <input value={revisionAmount} onChange={(event) => setRevisionAmount(event.target.value)} />
          </label>
          {revisionUsesQuantity && (
            <label>
              修订后份额
              <input value={revisionQuantity} onChange={(event) => setRevisionQuantity(event.target.value)} />
            </label>
          )}
          <label>
            修订后市值
            <input value={revisionMarketValue} onChange={(event) => setRevisionMarketValue(event.target.value)} />
          </label>
          <label>
            修订后成本
            <input value={revisionCostBasis} onChange={(event) => setRevisionCostBasis(event.target.value)} />
          </label>
          <label>
            修订原因
            <input value={revisionReason} onChange={(event) => setRevisionReason(event.target.value)} />
          </label>
          <label>
            修订证据备注
            <input value={revisionEvidence} onChange={(event) => setRevisionEvidence(event.target.value)} />
          </label>
        </div>
        <div className="recordList" aria-label="修订字段差异">
          {revisionDiffRows.map((row) => (
            <article className="recordItem diffItem" data-testid="revision-diff-row" key={row.field}>
              <strong>{row.text}</strong>
              <span>将写入修订并触发后续重算</span>
            </article>
          ))}
        </div>
        <div className="recordList">
          {revisions.map((revision) => (
            <article className="recordItem" key={revision.id}>
              <strong>修订历史 · {revision.reason}</strong>
              <span>{revision.revisedAt}</span>
            </article>
          ))}
        </div>
        <button title="保存修订历史，从被修订日期起重算后续状态，并校验后续卖出/赎回是否超出持仓" onClick={() => void reviseOperation()}>保存修订</button>
      </section>
      <section className="panel">
        <h2>持仓状态校准</h2>
        <div className="buttonRow">
          <span className="statusPill warning" title="校准用于建立新的份额、市值和成本状态锚点；校准差额不会直接计为投资收益">状态锚点，不是收益</span>
        </div>
        <p className="helperText">当历史流水混乱时，用某日真实份额、市值和成本建立新的状态锚点。</p>
        {calibrationStatus && <p role="status">{calibrationStatus}</p>}
        <div className="recordList">
          <article className="recordItem">
            <strong>校准产品：{selectedProduct?.name ?? '暂无产品'}</strong>
            <span>校准前参考：{selectedProductEvent ? `${selectedProductEvent.id} · ${formatMaybeInvestmentAmount(selectedProductEvent.marketValue, selectedProductEvent.currency)}` : '暂无操作明细'}</span>
          </article>
        </div>
        <div className="recordList" aria-label="校准前后对比">
          {calibrationDiffRows.map((row) => (
            <article className="recordItem diffItem" data-testid="calibration-diff-row" key={row.field}>
              <strong>{row.text}</strong>
              <span>校准后作为新的状态锚点</span>
            </article>
          ))}
        </div>
        <div className="formGrid">
          <label>
            校准日期
            <input type="date" value={calibrationDate} onChange={(event) => setCalibrationDate(event.target.value)} />
          </label>
          {calibrationUsesQuantity && (
            <label>
              校准份额
              <input value={calibrationQuantity} onChange={(event) => setCalibrationQuantity(event.target.value)} />
            </label>
          )}
          <label>
            校准市值
            <input value={calibrationMarketValue} onChange={(event) => setCalibrationMarketValue(event.target.value)} />
          </label>
          <label>
            校准成本
            <input value={calibrationCostBasis} onChange={(event) => setCalibrationCostBasis(event.target.value)} />
          </label>
          <label>
            校准原因
            <input value={calibrationReason} onChange={(event) => setCalibrationReason(event.target.value)} />
          </label>
          <label>
            证据备注
            <input value={calibrationEvidence} onChange={(event) => setCalibrationEvidence(event.target.value)} />
          </label>
        </div>
        <button
          title="创建 position_reconciliation 状态锚点；不会把校准差额计为投资收益，会校验后续卖出/赎回是否超出持仓"
          onClick={() => void saveCalibration()}
        >
          保存校准快照
        </button>
      </section>
      </div>
    </main>
  );
}

function Analysis({
  accounts,
  ranking,
  baselines,
  timeSeries,
  chartSeries,
  qualityIssues,
  acceptedRiskCount,
  asOfDate,
  onRankingChanged,
  onBaselinesChanged,
  onTimeSeriesChanged,
  onChartSeriesChanged,
  onDataChanged
}: {
  accounts: Account[];
  ranking: RankingItem[];
  baselines: BaselineCard[];
  timeSeries: TimeSeriesPoint[];
  chartSeries: ChartSeries[];
  qualityIssues: DataQualityIssue[];
  acceptedRiskCount: number;
  asOfDate: string;
  onRankingChanged: (ranking: RankingItem[]) => void;
  onBaselinesChanged: (baselines: BaselineCard[]) => void;
  onTimeSeriesChanged: (points: TimeSeriesPoint[]) => void;
  onChartSeriesChanged: (series: ChartSeries[]) => void;
  onDataChanged: () => void;
}) {
  const [period, setPeriod] = useState<AnalysisPeriodValue>('ytd');
  const [year, setYear] = useState(() => asOfDate.slice(0, 4));
  const [accountId, setAccountId] = useState('all');
  const [status, setStatus] = useState<AnalysisStatusValue>('all');
  const [currency, setCurrency] = useState<AnalysisCurrencyValue>('all');
  const [kind, setKind] = useState<AnalysisKindValue>('all');
  const [sortBy, setSortBy] = useState<AnalysisSortValue>('profit');
  const [returnScope, setReturnScope] = useState<AnalysisReturnScopeValue>('post_onboarding');
  const [chartMode, setChartMode] = useState<'portfolio' | 'product' | 'baseline'>('portfolio');
  const [fxRefreshStatus, setFxRefreshStatus] = useState('');
  const [analysisStatus, setAnalysisStatus] = useState('');
  const visibleChartSeries = chartSeries.filter((series) => series.kind === chartMode);
  const fxQualityIssues = qualityIssues.filter((issue) => issue.type === 'missing_fx_rate' || issue.type === 'fallback_fx');
  const selectedAnalysisAccount = accounts.find((account) => account.id === accountId);
  const analysisScopeSummary = `当前分析口径：${[
    periodLabel(period, year),
    ...(accountId === 'all' ? [] : [selectedAnalysisAccount!.name]),
    statusLabel(status),
    currencyLabel(currency),
    kindLabel(kind),
    sortLabel(sortBy),
    returnScopeLabel(returnScope),
    analysisInclusionLabel(status)
  ].join(' · ')}`;

  useEffect(() => {
    let cancelled = false;

    async function refreshAnalysis() {
      const yearError = period === 'specific_year' ? analysisYearError(year, asOfDate) : '';
      if (yearError !== '') {
        setAnalysisStatus(yearError);
        return;
      }
      setAnalysisStatus('');
      const params = new URLSearchParams({
        period: period === 'specific_year' ? 'year' : period,
        asOfDate,
        status,
        currency,
        kind,
        sortBy,
        sortDirection: sortBy === 'productName' ? 'asc' : 'desc',
        returnScope
      });
      if (accountId !== 'all') {
        params.set('accountId', accountId);
      }
      if (period === 'specific_year') {
        params.set('year', year);
      }

      const [rankingResponse, baselinesResponse] = await Promise.all([
        fetch(`/api/analytics/ranking?${params.toString()}`),
        fetch(`/api/analytics/baselines?${params.toString()}`)
      ]);
      if (!rankingResponse.ok || !baselinesResponse.ok) {
        if (!cancelled) {
          setAnalysisStatus('收益分析刷新失败，请检查筛选条件或稍后重试');
        }
        return;
      }
      const rankingJson = (await rankingResponse.json()) as { ranking: RankingItem[]; timeSeries?: TimeSeriesPoint[]; chartSeries?: ChartSeries[] };
      const baselinesJson = (await baselinesResponse.json()) as { baselines: BaselineCard[] };
      if (!cancelled) {
        onRankingChanged(rankingJson.ranking);
        onTimeSeriesChanged(rankingJson.timeSeries ?? []);
        onChartSeriesChanged(rankingJson.chartSeries ?? []);
        onBaselinesChanged(baselinesJson.baselines);
      }
    }

    void refreshAnalysis();

    return () => {
      cancelled = true;
    };
  }, [accountId, asOfDate, currency, kind, onBaselinesChanged, onChartSeriesChanged, onRankingChanged, onTimeSeriesChanged, period, returnScope, sortBy, status, year]);

  async function refreshUsdCny() {
    const response = await fetch('/api/providers/refresh', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kinds: ['USD_CNY'], dates: fxRefreshDatesForIssues(fxQualityIssues, asOfDate) })
    });
    if (response.ok) {
      const body = (await response.json()) as { inserted: number; skipped: number };
      setFxRefreshStatus(`USD/CNY 已刷新：新增 ${body.inserted}，跳过 ${body.skipped}`);
      onDataChanged();
    } else {
      setFxRefreshStatus('USD/CNY 刷新失败');
    }
  }

  return (
    <main className="pageSurface">
      <header className="pageHeader analysisHeroHeader">
        <div>
          <span className="eyebrow">收益工作台</span>
          <h1>收益分析</h1>
        </div>
        <div className="analysisHeroStats" aria-label="分析页核心信号">
          <span title="当前筛选条件下参与排序和图表的产品数量">资产 {ranking.length}</span>
          <span title="当前时间段可用于比较的指数、汇率折算或国债基准数量">基准 {baselines.length}</span>
          <span title="缺失汇率或使用 fallback 汇率的事项数量">汇率风险 {fxQualityIssues.length}</span>
          <span className="statusPill info" title={analysisScopeSummary}>
            <LineChart aria-hidden="true" />
            当前筛选
          </span>
        </div>
      </header>
      <section className="panel analysisControls analysisControlDeck" aria-label="分析条件指挥台">
        <div className="sectionTitle">
          <h2>分析时间段</h2>
          <span className="statusPill info" title={`时间段：${analysisScopeSummary}`}>{periodLabel(period, year)}</span>
        </div>
        {analysisStatus && <p role="status">{analysisStatus}</p>}
        <div className="formGrid">
          <label className="primaryFilter">
            分析时间段
            <select value={period} onChange={(event) => setPeriod(event.target.value as AnalysisPeriodValue)}>
              <option value="month">本月</option>
              <option value="year">今年</option>
              <option value="ytd">今年年初至今</option>
              <option value="trailing_year">最近一年</option>
              <option value="specific_year">指定年份</option>
            </select>
          </label>
          <label className="secondaryFilter">
            指定年份
            <input value={year} onChange={(event) => setYear(event.target.value)} />
          </label>
          <label className="secondaryFilter">
            分析账户
            <select value={accountId} onChange={(event) => setAccountId(event.target.value)}>
              <option value="all">全部账户</option>
              {accounts.map((account) => (
                <option value={account.id} key={`analysis-account-${account.id}`}>
                  {account.name}
                </option>
              ))}
            </select>
          </label>
          <label className="primaryFilter">
            资产状态
            <select value={status} onChange={(event) => setStatus(event.target.value as AnalysisStatusValue)}>
              <option value="all">全部</option>
              <option value="open">当前持仓</option>
              <option value="closed">已赎回</option>
            </select>
          </label>
          <label className="secondaryFilter">
            币种
            <select value={currency} onChange={(event) => setCurrency(event.target.value as AnalysisCurrencyValue)}>
              <option value="all">全部</option>
              <option value="CNY">CNY</option>
              <option value="USD">USD</option>
            </select>
          </label>
          <label className="secondaryFilter">
            产品类型
            <select value={kind} onChange={(event) => setKind(event.target.value as AnalysisKindValue)}>
              <option value="all">全部</option>
              <option value="bank_wealth">银行理财</option>
              <option value="off_exchange_fund">场外基金</option>
              <option value="exchange_traded_fund">场内基金</option>
              <option value="stock">股票</option>
              <option value="cash">现金</option>
            </select>
          </label>
          <label className="primaryFilter">
            排序指标
            <select value={sortBy} onChange={(event) => setSortBy(event.target.value as AnalysisSortValue)}>
              <option value="profit">收益金额</option>
              <option value="returnRate">收益率</option>
              <option value="xirr">XIRR</option>
              <option value="twr">TWR</option>
              <option value="annualizedReturn">年化收益率</option>
              <option value="maxDrawdown">最大回撤</option>
              <option value="marketValue">持有规模</option>
              <option value="productName">产品名称</option>
            </select>
          </label>
        </div>
      </section>
      <section className="panel methodologyPanel">
        <div className="sectionTitle">
          <h2>收益口径</h2>
          <span className="statusPill info" title={`收益口径：${analysisScopeSummary}`}>口径说明</span>
        </div>
        <div className="formGrid">
          <label>
            收益口径
            <select value={returnScope} onChange={(event) => setReturnScope(event.target.value as AnalysisReturnScopeValue)}>
              <option value="post_onboarding">建账后精确</option>
              <option value="opening_cost_estimate">含期初成本估算</option>
            </select>
          </label>
        </div>
        <div className="insightStrip" aria-label="收益口径关键提示">
          <span title="缺少完整历史流水时，默认展示建账后精确收益；用户提供历史成本后才展示估算收益。">建账后精确</span>
          <span title="金额、收益、趋势和排序统一按 CNY 折算；USD 产品仍保留原币标签，缺失或 fallback 汇率会进入数据质量事项。">CNY 折算</span>
          {acceptedRiskCount > 0 && <span title="已接受风险仍会出现在本页分析、PDF 和 Codex API 导出中">已接受风险 {acceptedRiskCount} 项</span>}
        </div>
      </section>
      {fxRefreshStatus && <p role="status">{fxRefreshStatus}</p>}
      {fxQualityIssues.length > 0 && (
        <section className="panel">
          <h2>汇率风险处理</h2>
          <p className="helperText">这些问题会影响 USD 产品折算后的 CNY 收益、趋势和排序。刷新后后台会补齐缓存，导出仍会保留刷新前的数据质量标记。</p>
          <div className="recordList">
            {fxQualityIssues.map((issue) => (
              <article className="recordItem" key={issue.id}>
                <strong>{issue.message}</strong>
                <span>{issue.productId ?? '组合'} · {issue.suggestedAction ?? '刷新 USD/CNY 汇率'}</span>
              </article>
            ))}
          </div>
          <button onClick={() => void refreshUsdCny()}>刷新 USD/CNY 汇率</button>
        </section>
      )}
      <div className="analysisWorkbench" aria-label="收益分析工作台">
      <section className={baselines.length === 0 ? 'panel baselinePanel baselineGallery emptyBaselinePanel' : 'panel baselinePanel baselineGallery'} aria-label="基准数字和来源">
        <div className="sectionTitle">
          <h2>基准对比</h2>
          <span className="statusPill info" title="基准卡片合并展示区间收益、来源和计算细节；指数基准可通过图形和 tooltip 查看区间起止值，国债基准展示年利率和按日折算。">来源可信度</span>
        </div>
        <div className="metricGrid">
          {baselines.length === 0 ? (
            <BaselineEmptyState />
          ) : (
            baselines.map((baseline) => (
              <article className={`baselineCard ${baselineCardToneClass(baseline.kind)}`} key={baseline.kind} title={baselineDetailText(baseline)}>
                <span>{baseline.label}</span>
                <strong>{baseline.annualRate ? `年利率 ${(baseline.annualRate * 100).toFixed(2)}% · 按日折算` : formatPercent(baseline.returnRate)}</strong>
                <BaselineMiniChart baseline={baseline} />
                <p className="baselineMeta">{baselineVisibleMeta(baseline)}</p>
              </article>
            ))
          )}
        </div>
      </section>
      <section className="panel">
        <h2>资产收益排行</h2>
        <PerformanceMap items={ranking} />
        <div className="recordList">
          {ranking.map((item) => (
            <article className="recordItem" key={item.productId}>
              <strong>{item.productName ?? item.productId}</strong>
              <span title="产品排行按单个产品计算收益金额、收益率、XIRR、TWR 和持有规模；它不包含账户现金，也不同于期间明细的组合范围指标。">
                {formatCny(item.profit)} · {formatPercent(item.returnRate ?? 0)} · XIRR {formatPercent(item.xirr ?? item.returnRate ?? 0)} · TWR {formatPercent(item.twr ?? item.returnRate ?? 0)} · 年化 {formatPercent(item.annualizedReturn ?? item.xirr ?? item.returnRate ?? 0)} · 最大回撤 {formatPercent(item.maxDrawdown ?? 0)} · {item.status === 'open' ? '当前持仓' : '已赎回'} · {item.currency ?? 'CNY'}
              </span>
              {shortSampleTooltip(item.sampleDays) && (
                <span className="statusPill warning" title={shortSampleTooltip(item.sampleDays)}>
                  短样本 {item.sampleDays} 天
                </span>
              )}
            </article>
          ))}
        </div>
      </section>
      <section className="panel">
        <div className="sectionTitle">
          <h2>收益趋势图</h2>
          <span className="iconHint" title="组合趋势看总收益金额，产品趋势看单项资产，基准趋势看区间收益率；图中数据点可悬停或键盘聚焦查看具体值。">
            <Info aria-hidden="true" />
          </span>
        </div>
        <div className="buttonRow chartModeTabs" aria-label="图表模式">
          <button className={chartMode === 'portfolio' ? 'active chartTab portfolioChartTab' : 'chartTab portfolioChartTab'} onClick={() => setChartMode('portfolio')} title="查看组合级收益金额趋势">
            <Activity aria-hidden="true" />
            组合
          </button>
          <button className={chartMode === 'product' ? 'active chartTab productChartTab' : 'chartTab productChartTab'} onClick={() => setChartMode('product')} title="查看单个产品收益贡献趋势">
            <PieChart aria-hidden="true" />
            产品
          </button>
          <button className={chartMode === 'baseline' ? 'active chartTab baselineChartTab' : 'chartTab baselineChartTab'} onClick={() => setChartMode('baseline')} title="查看指数或国债基准趋势">
            <LineChart aria-hidden="true" />
            基准
          </button>
        </div>
        <div className="multiLineChart timeSeriesExplorer" aria-label="收益趋势图">
          {visibleChartSeries.length === 0 && <EmptyTrendChart />}
          {visibleChartSeries.map((series) => (
            <article className="lineSeries" key={series.id}>
              <strong>{series.kind === 'baseline' ? `${series.label}线` : series.kind === 'product' ? `${series.label} 产品线` : series.label}</strong>
              <SeriesLineChart series={series} />
            </article>
          ))}
        </div>
      </section>
      </div>
      <section className="panel">
        <h2>期间明细</h2>
        {timeSeries.length > 0 && <PeriodReturnTimeline points={timeSeries} />}
        <div className="recordList">
          {timeSeries.length === 0 && <p className="emptyState">暂无期间明细</p>}
          {timeSeries.map((point) => (
            <article className="recordItem" key={point.label}>
              <strong>{point.label}</strong>
              <span title="期间明细的期末总资产包含所选范围内的产品市值和账户现金；净入金按分析期内账户入金/出金和产品现金流折算为 CNY，期初已在账户里的现金不算本期新流入；产品排行中的持有规模仍只表示单个产品市值。">
                收益 {formatCny(point.profit)} · 收益率 {formatPercent(point.returnRate ?? 0)} · XIRR {formatPercent(point.xirr ?? 0)} · TWR{' '}
                {formatPercent(point.twr ?? 0)} · 净入金 {formatCny(point.netInflow ?? 0)} · 期末总资产 {formatCny(point.marketValue)}
              </span>
              {shortSampleTooltip(point.sampleDays) && (
                <span className="statusPill warning" title={shortSampleTooltip(point.sampleDays)}>
                  短样本 {point.sampleDays} 天
                </span>
              )}
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}

function Sources({
  baselineDataPoints,
  productValuationPoints,
  products,
  jobs,
  providers,
  asOfDate,
  onBaselineDataPointsChanged,
  onProvidersChanged
}: {
  baselineDataPoints: BaselineDataPoint[];
  productValuationPoints: ProductValuationDataPoint[];
  products: Product[];
  jobs: JobRun[];
  providers: ProviderConfig[];
  asOfDate: string;
  onBaselineDataPointsChanged: (points: BaselineDataPoint[]) => void;
  onProvidersChanged: (providers: ProviderConfig[]) => void;
}) {
  const [providerStatus, setProviderStatus] = useState('');
  const [providerRefreshStatus, setProviderRefreshStatus] = useState('');
  const [selectedSourceKind, setSelectedSourceKind] = useState('all');
  const filteredBaselineDataPoints = selectedSourceKind === 'all'
    ? baselineDataPoints
    : baselineDataPoints.filter((point) => point.kind === selectedSourceKind);
  const dataSourceTrends = createDataSourceTrends(filteredBaselineDataPoints);
  const productAcquisitionTasks = createProductAcquisitionTasks(products, productValuationPoints, asOfDate);
  const autoAcquisitionCount = productAcquisitionTasks.filter((task) => task.mode === 'auto').length;
  const fallbackAcquisitionCount = productAcquisitionTasks.filter((task) => task.mode === 'fallback').length;
  const coveredAcquisitionCount = productAcquisitionTasks.filter((task) => task.latestPoint !== undefined).length;
  const latestProductRefreshJob = latestJobByType(jobs, 'product_valuation_refresh');
  const latestProductBackfillJob = latestJobByType(jobs, 'product_valuation_backfill');

  async function enableProvider(provider: ProviderConfig) {
    const updated = { ...provider, enabled: true };
    const response = await fetch(`/api/providers/${encodeURIComponent(provider.id)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(updated)
    });
    if (response.ok) {
      onProvidersChanged(providers.map((candidate) => (candidate.id === provider.id ? updated : candidate)));
      setProviderStatus('Provider 配置已保存');
    } else {
      setProviderStatus('Provider 配置保存失败');
    }
  }

  async function refreshProviders() {
    const response = await fetch('/api/providers/refresh', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        kinds: selectedSourceKind === 'all'
          ? ['USD_CNY', 'SSE50_CLOSE', 'CSI300_CLOSE', 'SP500_CLOSE', 'NASDAQ100_CLOSE', 'CN_SAVINGS_BOND_5Y']
          : [selectedSourceKind],
        dates: [asOfDate]
      })
    });
    if (response.ok) {
      const body = (await response.json()) as { inserted: number; skipped: number };
      const pointsResponse = await fetch('/api/data-sources/baseline-points');
      const pointsBody = (await pointsResponse.json()) as { baselineDataPoints: BaselineDataPoint[] };
      onBaselineDataPointsChanged(pointsBody.baselineDataPoints);
      setProviderRefreshStatus(`Provider 已刷新：新增 ${body.inserted}，跳过 ${body.skipped}`);
    } else {
      const body = (await response.json().catch(() => ({}))) as { message?: string; inserted?: number; skipped?: number };
      const progressText =
        body.inserted === undefined || body.skipped === undefined ? '' : `：已新增 ${body.inserted}，跳过 ${body.skipped}`;
      const messageText = body.message ? `${progressText ? '；' : '：'}${body.message}` : '';
      setProviderRefreshStatus(`Provider 刷新失败${progressText}${messageText}`);
    }
  }

  const providersMissingEnv = providers.filter((provider) => provider.envKeyName.trim() !== '' && !provider.enabled);
  const enabledProviderCount = providers.filter((provider) => provider.enabled).length;

  return (
    <main className="pageSurface">
      <header className="pageHeader sourceHeroHeader">
        <div>
          <span className="eyebrow">行情与基准缓存</span>
          <h1>数据源</h1>
        </div>
        <button className="primaryAction heroAction providerRefreshCommand" title="从已配置 provider 增量补齐指数、汇率和国债缓存" onClick={() => void refreshProviders()}>
          <RefreshCw aria-hidden="true" />
          刷新真实 Provider
        </button>
      </header>
      <section className="sourceStatusBoard" aria-label="数据源工作台状态">
        <article className="sourceSummaryLane cache" aria-label="缓存状态" title="本地缓存的指数、汇率和国债收益率输入数量。">
          <Database aria-hidden="true" />
          <span>缓存状态</span>
          <strong>缓存点 {baselineDataPoints.length}</strong>
          <small>{baselineDataPoints.length === 0 ? '等待后台补齐' : '本地 SQLite'}</small>
        </article>
        <article className="sourceSummaryLane trend" aria-label="趋势状态" title="按数据类型聚合后的可检查时序。">
          <LineChart aria-hidden="true" />
          <span>趋势状态</span>
          <strong>时序 {dataSourceTrends.length} 组</strong>
          <small>可悬停/聚焦检查点位</small>
        </article>
        <article className="sourceSummaryLane provider" aria-label="Provider 状态" title="已启用 Provider 会参与增量刷新；未启用项仍可手动记账。">
          <ShieldCheck aria-hidden="true" />
          <span>Provider</span>
          <strong>Provider {enabledProviderCount}/{providers.length} 启用</strong>
          <small>{providers.length === 0 ? '未配置' : '本机配置'}</small>
        </article>
        <article className="sourceSummaryLane risk" aria-label="配置风险" title="需要本机环境变量但尚未启用的 Provider 数量。">
          <AlertTriangle aria-hidden="true" />
          <span>配置风险</span>
          <strong>待配置 {providersMissingEnv.length} 项</strong>
          <small>{providersMissingEnv.length === 0 ? '暂无阻塞' : providersMissingEnv.map((provider) => provider.envKeyName).join('，')}</small>
        </article>
        <article className="sourceSummaryLane product" aria-label="产品估值状态" title="当前持仓产品的净值/市值获取覆盖情况。">
          <Activity aria-hidden="true" />
          <span>产品估值</span>
          <strong>产品估值 {coveredAcquisitionCount}/{productAcquisitionTasks.length} 覆盖</strong>
          <small>自动 {autoAcquisitionCount} · 手动/沿用 {fallbackAcquisitionCount}</small>
        </article>
      </section>
      <section className="panel sourceSelectorPanel">
        <label>
          数据源筛选
          <select value={selectedSourceKind} onChange={(event) => setSelectedSourceKind(event.target.value)}>
            {dataSourceFilterOptions().map((option) => (
              <option value={option.value} key={`source-filter-${option.value}`}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </section>
      <div className="sourceWorkbench" aria-label="数据源工作区">
      <section className="panel sourceTrendPanel primarySourceTrendPanel" aria-label="缓存时序趋势">
        <h2>缓存时序趋势</h2>
        <div className="multiLineChart" aria-label="数据源缓存时序趋势">
          {dataSourceTrends.map((trend) => (
            <article className="lineSeries" key={`source-trend-${trend.kind}`}>
              <strong>
                {baselinePointKindLabel(trend.kind)} · {trend.points.length} 个缓存点 · {trend.startDate} -&gt; {trend.endDate}
              </strong>
              <DataSourceSparkline trend={trend} />
            </article>
          ))}
        </div>
      </section>
      <section className="panel productAcquisitionPanel" aria-label="产品估值获取任务">
        <header className="panelHeader">
          <h2>产品净值/市值获取任务</h2>
          <span>每日刷新 + 100天回补</span>
        </header>
        <div className="summaryStrip">
          <article>
            <span>覆盖情况</span>
            <strong>产品估值 {coveredAcquisitionCount}/{productAcquisitionTasks.length} 覆盖</strong>
            <small>自动 {autoAcquisitionCount} · 手动/沿用 {fallbackAcquisitionCount}</small>
          </article>
          <article>
            <span>最近刷新</span>
            <strong>{latestProductRefreshJob ? `产品估值刷新：${jobRunDetail(latestProductRefreshJob)}` : '产品估值刷新：尚未运行'}</strong>
            <small>写入当前持仓估值</small>
          </article>
          <article>
            <span>最近回补</span>
            <strong>{latestProductBackfillJob ? `产品估值回补：${jobRunDetail(latestProductBackfillJob)}` : '产品估值回补：尚未运行'}</strong>
            <small>新初始化产品过去100天</small>
          </article>
        </div>
        <div className="recordList productAcquisitionList">
          {productAcquisitionTasks.map((task) => (
            <article className={task.mode === 'auto' ? 'recordItem productAcquisitionItem auto' : 'recordItem productAcquisitionItem fallback'} key={`product-acquisition-${task.product.id}`}>
              <strong>{task.product.name} · {task.mode === 'auto' ? '自动刷新' : '手动/沿用'} · {task.product.providerSymbol ?? task.product.market ?? '-'}</strong>
              <span>{productAcquisitionLatestText(task)}</span>
              <span>{productAcquisitionBackfillText(task)}</span>
            </article>
          ))}
          {productAcquisitionTasks.length === 0 && (
            <article className="recordItem">
              <strong>暂无持仓产品需要估值获取</strong>
              <span>创建或导入持仓后，这里会显示每日刷新和100天回补状态。</span>
            </article>
          )}
        </div>
      </section>
      <section className="panel sourceCachePanel compactSourceCachePanel" aria-label="基准数据缓存">
        <h2 title="本地 SQLite 表 baseline_data_points，用来缓存指数、汇率和国债收益率等基准输入。">基准数据缓存</h2>
        <div className="recordList">
          {filteredBaselineDataPoints.map((point) => (
            <article className="recordItem" key={point.id}>
              <strong title={point.kind}>{baselinePointKindLabel(point.kind)}</strong>
              <span>
                {point.date} · {point.value} · {point.source}{fallbackSuffix(point.fallback)}
              </span>
            </article>
          ))}
        </div>
      </section>
      <section className="panel">
        <h2>Provider 配置</h2>
        {providerStatus && <p role="status">{providerStatus}</p>}
        {providerRefreshStatus && <p role="status">{providerRefreshStatus}</p>}
        {providerStatus === 'Provider 配置保存失败' && (
          <p className="helperText">检查环境变量 MARKET_DATA_API_KEY 是否已在本机配置；未配置时可继续手动录入净值/价格。</p>
        )}
        {providerRefreshStatus === 'Provider 刷新失败' && (
          <p className="helperText">下一步：检查 Provider 配置或网络后重试；也可以保留缓存并去快速记录手动登记估值。</p>
        )}
        <div className="recordList">
          {providers.map((provider) => (
            <article className="recordItem" key={provider.id}>
              <strong>{provider.name}</strong>
              <span title={`kind=${provider.kind}; id=${provider.id}; notes=${provider.notes}`}>
                {providerKindLabel(provider.kind)} · {provider.enabled ? '已启用' : '未启用'} · {provider.envKeyName || '无需密钥'} · {providerNotesLabel(provider)}
              </span>
              {!provider.enabled && <button title={`启用 provider 配置：${provider.id}`} onClick={() => void enableProvider(provider)}>启用 {provider.name}</button>}
            </article>
          ))}
        </div>
      </section>
      <section className="panel">
        <h2>Provider 健康检查</h2>
        <div className="recordList">
          {providersMissingEnv.map((provider) => (
            <article className="recordItem" key={`missing-env-${provider.id}`}>
              <strong>待配置环境变量：{provider.envKeyName}</strong>
              <span>配置后再启用 {provider.name}；密钥只保存在本机环境变量，不进入导出 API。</span>
            </article>
          ))}
          <article className="recordItem">
            <strong>缓存缺口由后台任务补齐</strong>
            <span>启动后只请求缺失日期和新公告，避免每次打开页面都访问外部服务。</span>
          </article>
          <article className="recordItem">
            <strong>失败不阻塞记账</strong>
            <span>行情、汇率或国债 provider 失败时保留缓存值，并生成数据质量事项。</span>
          </article>
        </div>
      </section>
      </div>
    </main>
  );
}

function Jobs({
  jobs,
  backups,
  products,
  pendingEntries,
  recurringPlans,
  qualityIssues,
  acceptedRiskCount,
  asOfDate,
  onPendingConfirmed,
  onQualityIssuesChanged,
  onAcceptedRiskCountChanged,
  onDataChanged,
  onOpenRecordDetails,
  onStartValuation,
  onOpenDataSources,
  onStartOnboarding
}: {
  jobs: JobRun[];
  backups: BackupSnapshot[];
  products: Product[];
  pendingEntries: PendingEntry[];
  recurringPlans: RecurringPlan[];
  qualityIssues: DataQualityIssue[];
  acceptedRiskCount: number;
  asOfDate: string;
  onPendingConfirmed: (entries: PendingEntry[]) => void;
  onQualityIssuesChanged: (issues: DataQualityIssue[]) => void;
  onAcceptedRiskCountChanged: (updater: (currentCount: number) => number) => void;
  onDataChanged: () => void;
  onOpenRecordDetails: (productId: string, eventId?: string) => void;
  onStartValuation: (productId: string) => void;
  onOpenDataSources: () => void;
  onStartOnboarding: () => void;
}) {
  const [localBackups, setLocalBackups] = useState(backups);
  const latestBackup = localBackups[0];
  const [backupStatus, setBackupStatus] = useState('');
  const [pdfStatus, setPdfStatus] = useState('');
  const [apiStatus, setApiStatus] = useState('');
  const [apiSnapshotSummary, setApiSnapshotSummary] = useState('');
  const [restoreStatus, setRestoreStatus] = useState('');
  const [recurringJobStatus, setRecurringJobStatus] = useState('');
  const [taskPendingStatus, setTaskPendingStatus] = useState('');
  const [confirmedMissingQuantity, setConfirmedMissingQuantity] = useState<{ productId: string; eventId: string } | undefined>(undefined);
  const [recurringGenerationDate, setRecurringGenerationDate] = useState(asOfDate);
  const [nonTradingDatesInput, setNonTradingDatesInput] = useState('');
  const [tradingDatesInput, setTradingDatesInput] = useState('');
  const [qualityStatus, setQualityStatus] = useState('');
  const [qualityTypeFilter, setQualityTypeFilter] = useState('all');
  const [qualitySeverityFilter, setQualitySeverityFilter] = useState('all');
  const filteredQualityIssues = qualityIssues
    .filter((issue) => qualityTypeFilter === 'all' || issue.type === qualityTypeFilter)
    .filter((issue) => qualitySeverityFilter === 'all' || (issue.severity ?? 'warning') === qualitySeverityFilter);
  const qualitySummary = summarizeQualityIssues(qualityIssues);
  const fallbackFxCount = countQualityIssuesByType(qualityIssues, 'fallback_fx');
  const providerTimeoutCount = countQualityIssuesByType(qualityIssues, 'provider_timeout');
  const pendingEntryCount = pendingEntries.length;
  const failedJobCount = jobs.filter((job) => job.status === 'failed').length;

  useEffect(() => {
    setLocalBackups(backups);
  }, [backups]);

  async function runBackup() {
    const response = await fetch('/api/backups', { method: 'POST' });
    const body = response.ok ? ((await response.json()) as { backup?: BackupSnapshot }) : {};
    if (body.backup) {
      setLocalBackups([body.backup, ...localBackups]);
    }
    setBackupStatus(response.ok ? '备份已创建' : '备份失败');
  }

  async function exportPdf() {
    const response = await fetch('/api/export/pdf', { method: 'POST' });
    setPdfStatus(response.ok ? 'PDF 已生成' : 'PDF 导出失败');
  }

  async function previewCodexApi() {
    const response = await fetch('/api/export/analysis-snapshot', { method: 'GET' });
    if (!response.ok) {
      setApiStatus('Codex API 快照读取失败');
      setApiSnapshotSummary('');
      return;
    }
    const snapshot = (await response.json()) as {
      accounts: unknown[];
      products: unknown[];
      ledgerEvents: unknown[];
      dataQualityIssues: Array<{ status?: string }>;
    };
    const openRiskCount = snapshot.dataQualityIssues.filter((issue) => issue.status !== 'accepted').length;
    const acceptedRiskSnapshotCount = snapshot.dataQualityIssues.filter((issue) => issue.status === 'accepted').length;
    setApiSnapshotSummary(
      `API 快照摘要：账户 ${snapshot.accounts.length} 个 · 产品 ${snapshot.products.length} 个 · 流水 ${snapshot.ledgerEvents.length} 条 · 打开风险 ${openRiskCount} 项 · 已接受风险 ${acceptedRiskSnapshotCount} 项`
    );
    setApiStatus('Codex API 快照已读取');
  }

  async function restoreBackup() {
    if (!latestBackup) {
      setRestoreStatus('没有可恢复的备份');
      return;
    }
    const response = await fetch(`/api/backups/${encodeURIComponent(latestBackup.id)}/restore`, { method: 'POST' });
    setRestoreStatus(response.ok ? '数据库已恢复' : '恢复失败');
    if (response.ok) {
      onDataChanged();
    }
  }

  async function generateRecurringEntries() {
    if (!isValidIsoDate(recurringGenerationDate)) {
      setRecurringJobStatus('请输入有效定投生成日期');
      return;
    }
    const nonTradingDates = parseIsoDateListInput(nonTradingDatesInput);
    const tradingDates = parseIsoDateListInput(tradingDatesInput);
    if (nonTradingDates === null || tradingDates === null) {
      setRecurringJobStatus('请输入有效交易日历日期');
      return;
    }
    const tradingCalendar =
      nonTradingDates.length > 0 || tradingDates.length > 0
        ? {
            ...(nonTradingDates.length > 0 ? { nonTradingDates } : {}),
            ...(tradingDates.length > 0 ? { tradingDates } : {})
          }
        : undefined;
    const response = await fetch('/api/jobs/recurring-investments/generate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        date: recurringGenerationDate,
        ...(tradingCalendar ? { tradingCalendar } : {})
      })
    });
    if (response.ok) {
      const body = (await response.json()) as { generated: number; skipped: number; skipReasons?: Array<{ reason: string; count: number }> };
      setRecurringJobStatus(recurringGenerationStatusWithReasons(body.generated, body.skipped, body.skipReasons));
      onDataChanged();
    } else {
      setRecurringJobStatus('到期定投生成失败');
    }
  }

  async function confirmPending(entry: PendingEntry) {
    const response = await fetch(`/api/pending-entries/${encodeURIComponent(entry.id)}/confirm`, { method: 'POST' });
    if (response.ok) {
      const requiresQuantity = pendingEntryRequiresQuantity(entry, products);
      onPendingConfirmed(pendingEntries.filter((candidate) => candidate.id !== entry.id));
      onDataChanged();
      setConfirmedMissingQuantity(
        requiresQuantity && entry.event.productId !== undefined
          ? { productId: entry.event.productId, eventId: entry.event.id }
          : undefined
      );
      setTaskPendingStatus(
        requiresQuantity
          ? '定投已确认；这笔记录缺少真实成交份额，请到数据质量事项或记录明细中补充'
          : '定投已确认'
      );
      return;
    }
    setTaskPendingStatus(await apiFailureStatus(response, '定投确认失败'));
  }

  async function rejectPending(entry: PendingEntry) {
    const response = await fetch(`/api/pending-entries/${encodeURIComponent(entry.id)}/reject`, { method: 'POST' });
    if (response.ok) {
      onPendingConfirmed(pendingEntries.filter((candidate) => candidate.id !== entry.id));
      onDataChanged();
      setConfirmedMissingQuantity(undefined);
      setTaskPendingStatus('定投已拒绝');
      return;
    }
    setTaskPendingStatus(await apiFailureStatus(response, '定投拒绝失败'));
  }

  async function resolveQualityIssue(issue: DataQualityIssue, status: 'resolved' | 'accepted') {
    const response = await fetch(`/api/data-quality/issues/${encodeURIComponent(issue.id)}/resolve`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status })
    });
    if (response.ok) {
      onQualityIssuesChanged(qualityIssues.filter((candidate) => candidate.id !== issue.id));
      if (status === 'accepted') {
        onAcceptedRiskCountChanged((currentCount) => currentCount + 1);
      }
      setQualityStatus(status === 'resolved' ? '已解决：该事项不再出现在打开问题列表。' : '已接受风险：问题未修复，导出仍会携带风险标记。');
    } else {
      setQualityStatus('数据质量处理失败');
    }
  }

  async function acceptFilteredQualityIssues() {
    const results = await Promise.all(
      filteredQualityIssues.map((issue) =>
        fetch(`/api/data-quality/issues/${encodeURIComponent(issue.id)}/resolve`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ status: 'accepted' })
        })
      )
    );
    if (results.every((response) => response.ok)) {
      const acceptedIds = new Set(filteredQualityIssues.map((issue) => issue.id));
      onQualityIssuesChanged(qualityIssues.filter((issue) => !acceptedIds.has(issue.id)));
      onAcceptedRiskCountChanged((currentCount) => currentCount + acceptedIds.size);
      setQualityStatus('当前筛选事项已接受风险：问题未修复，导出仍会携带风险标记。');
    } else {
      setQualityStatus('数据质量处理失败');
    }
  }

  async function refreshUsdCnyFromIssue(issue: DataQualityIssue) {
    const response = await fetch('/api/providers/refresh', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kinds: ['USD_CNY'], dates: fxRefreshDatesForIssues([issue], asOfDate) })
    });
    if (response.ok) {
      const body = (await response.json()) as { inserted: number; skipped: number };
      setQualityStatus(`USD/CNY 已刷新：新增 ${body.inserted}，跳过 ${body.skipped}`);
      onDataChanged();
    } else {
      setQualityStatus('USD/CNY 刷新失败');
    }
  }

  return (
    <main className="pageSurface">
      <header className="pageHeader taskHeroHeader">
        <div>
          <span className="eyebrow">数据质量与后台任务</span>
          <h1>任务中心</h1>
        </div>
        <span className="statusPill info" title="数据质量事项会影响持仓、收益分析和导出；未确认定投确认后才进入正式账本。">
          <ListChecks aria-hidden="true" />
          优先处理风险
        </span>
      </header>
      <section className="taskStatusBoard" aria-label="任务中心状态">
        <article className="taskSummaryLane risk" aria-label="数据风险状态" title="打开的数据质量事项会影响金额、收益率、基准折算或导出可信度。">
          <AlertTriangle aria-hidden="true" />
          <span>数据风险</span>
          <strong>打开风险 {qualityIssues.length}</strong>
          <small>错误 {qualitySummary.error} · 警告 {qualitySummary.warning} · 提示 {qualitySummary.info}</small>
        </article>
        <article className="taskSummaryLane pending" aria-label="待确认定投状态" title="自动生成的定投确认前不会进入正式账本。">
          <Activity aria-hidden="true" />
          <span>待确认定投</span>
          <strong>未确认定投 {pendingEntryCount}</strong>
          <small>{pendingEntryCount === 0 ? '暂无待确认' : '确认后入账'}</small>
        </article>
        <article className="taskSummaryLane jobs" aria-label="后台任务状态" title="后台任务负责定投生成、数据质量扫描、行情/汇率/基准缓存刷新。">
          <RefreshCw aria-hidden="true" />
          <span>后台任务</span>
          <strong>后台任务 {jobs.length}</strong>
          <small>失败 {failedJobCount}</small>
        </article>
        <article className="taskSummaryLane backup" aria-label="备份恢复状态" title="导入、修订、恢复前建议创建本地 SQLite 备份。">
          <ShieldCheck aria-hidden="true" />
          <span>备份恢复</span>
          <strong>{latestBackup?.createdAt ? formatDashboardBackupStatus([latestBackup]) : '尚无备份'}</strong>
          <small>{restoreStatus || backupStatus ? '最近动作已反馈' : '可随时备份'}</small>
        </article>
      </section>
      <div className="taskWorkbench" aria-label="任务中心工作区">
      <section className="panel taskSecondaryPanel" aria-label="后台任务工作区">
        <h2>后台任务</h2>
        {recurringJobStatus && <p role="status">{recurringJobStatus}</p>}
        <div className="formGrid">
          <label>
            定投生成日期
            <input value={recurringGenerationDate} onChange={(event) => setRecurringGenerationDate(event.target.value)} />
          </label>
          <label>
            非交易日
            <input
              title="逗号、空格或换行分隔，例如节假日、临时休市日；这些日期不会生成定投"
              placeholder="2026-06-19"
              value={nonTradingDatesInput}
              onChange={(event) => setNonTradingDatesInput(event.target.value)}
            />
          </label>
          <label>
            调休交易日
            <input
              title="逗号、空格或换行分隔，例如周末调休交易日；这些日期会按交易日生成定投"
              placeholder="2026-06-20"
              value={tradingDatesInput}
              onChange={(event) => setTradingDatesInput(event.target.value)}
            />
          </label>
        </div>
        <span className="statusPill info" title="定投按交易日历执行：非交易日会跳过，调休交易日会补生成，生成结果仍需确认后才入账。">交易日历执行</span>
        <button onClick={() => void generateRecurringEntries()}>生成到期定投</button>
        <div className="recordList">
          {jobs.map((job) => (
            <article className="recordItem" key={job.id}>
              <strong>{jobRunLabels[job.type] ?? job.type}</strong>
              <span>{jobRunDetail(job)}</span>
            </article>
          ))}
        </div>
      </section>
      <section className="panel pendingEntriesPanel" aria-label="待确认定投工作区">
        <h2>待确认定投</h2>
        {taskPendingStatus && <p role="status">{taskPendingStatus}</p>}
        {confirmedMissingQuantity && (
          <button
            title="打开刚确认的定投买入记录，补充真实成交份额"
            onClick={() => onOpenRecordDetails(confirmedMissingQuantity.productId, confirmedMissingQuantity.eventId)}
          >
            补充成交份额
          </button>
        )}
        <div className="recordList">
          {pendingEntries.length === 0 && <p className="emptyState">暂无待确认定投</p>}
          {pendingEntries.map((entry) => (
            <article className="recordItem" key={`task-pending-${entry.id}`}>
              <strong>{pendingEntryLabel(entry, products, recurringPlans)}</strong>
              <div className="buttonRow">
                <button onClick={() => void confirmPending(entry)}>确认入账</button>
                <button onClick={() => void rejectPending(entry)}>拒绝入账</button>
              </div>
            </article>
          ))}
        </div>
      </section>
      <section className="panel secondaryExportPanel" aria-label="备份与导出次要操作">
        <h2>备份与导出</h2>
        <div className="summaryStrip" aria-label="备份与导出摘要">
          <article title="导出前口径：建账后精确 · 包含已赎回产品 · CNY 基准 · PDF/API 将携带数据质量标记">
            <span>导出口径</span>
            <strong>建账后精确</strong>
          </article>
          <article title={`数据风险摘要：fallback 汇率 ${fallbackFxCount} 项 · Provider 超时 ${providerTimeoutCount} 项 · 未确认定投 ${pendingEntryCount} 笔 · 已接受风险 ${acceptedRiskCount} 项`}>
            <span>数据风险</span>
            <strong>{fallbackFxCount + providerTimeoutCount + pendingEntryCount + acceptedRiskCount} 项</strong>
          </article>
          <article title={`未确认定投：${pendingEntryCount} 笔`}>
            <span>未确认定投</span>
            <strong>{pendingEntryCount} 笔</strong>
          </article>
          <article title={latestBackup?.createdAt ? `最近备份：${latestBackup.createdAt}` : '尚无备份'}>
            <span>最近备份</span>
            <strong>{latestBackup?.createdAt ? formatDashboardBackupStatus([latestBackup]) : '尚无备份'}</strong>
          </article>
        </div>
        <p className="helperText">恢复数据库前会先创建当前数据库安全副本；恢复后请重新检查收益口径和数据质量事项。</p>
        {backupStatus && <p role="status">{backupStatus}</p>}
        {pdfStatus && <p role="status">{pdfStatus}</p>}
        {apiStatus && <p role="status">{apiStatus}</p>}
        {apiSnapshotSummary && <p>{apiSnapshotSummary}</p>}
        <p className="helperText">Codex 分析 API：/api/export/analysis-snapshot</p>
        {restoreStatus && <p role="status">{restoreStatus}</p>}
        <div className="buttonRow">
          <button title="创建本地 SQLite 备份，供导入、修订、恢复前回滚" onClick={runBackup}>备份数据库</button>
          <button title="恢复最近备份，恢复前会先保留当前数据库安全副本" onClick={restoreBackup}>恢复数据库</button>
          <button title="导出当前组合 PDF 汇总，并携带收益口径和数据质量标记" onClick={exportPdf}>导出 PDF</button>
          <button title="读取结构化分析快照，供 Codex 做进一步投资分析" onClick={() => void previewCodexApi()}>预览 Codex API</button>
        </div>
      </section>
      <section className="panel qualityWorkbenchPanel" aria-label="数据质量工作区">
        <h2>数据质量事项</h2>
        <section className="panelSubsection">
          <h3>数据质量摘要</h3>
          <div className="buttonRow">
            <span>打开事项：{qualityIssues.length}</span>
            <span>错误：{qualitySummary.error}</span>
            <span>警告：{qualitySummary.warning}</span>
            <span>提示：{qualitySummary.info}</span>
            <span>当前筛选：{filteredQualityIssues.length}/{qualityIssues.length} 项</span>
          </div>
          <p>{qualityIssues.length === 0 ? '数据质量检查：没有打开的数据质量事项' : `数据质量检查：还有 ${qualityIssues.length} 项数据质量事项`}</p>
          {acceptedRiskCount > 0 && <p>已接受风险仍会在分析快照和导出中出现：{acceptedRiskCount} 项</p>}
        </section>
        <div className="formGrid">
          <label>
            问题类型
            <select value={qualityTypeFilter} onChange={(event) => setQualityTypeFilter(event.target.value)}>
              <option value="all">全部</option>
              <option value="missing_cost_basis">缺失成本</option>
              <option value="fallback_fx">fallback 汇率</option>
              <option value="missing_fx_rate">缺少汇率</option>
              <option value="provider_timeout">Provider 超时</option>
              <option value="estimated_quantity">估算数量</option>
              <option value="stale_manual_valuation">手动估值过期</option>
              <option value="orphan_product_event">缺失产品资料</option>
            </select>
          </label>
          <label>
            严重级别
            <select value={qualitySeverityFilter} onChange={(event) => setQualitySeverityFilter(event.target.value)}>
              <option value="all">全部</option>
              <option value="error">错误</option>
              <option value="warning">警告</option>
              <option value="info">提示</option>
            </select>
          </label>
        </div>
        {qualityStatus && <p role="status">{qualityStatus}</p>}
        <button
          disabled={filteredQualityIssues.length === 0}
          title="批量接受当前筛选出来的问题风险，不会修复底层数据"
          onClick={() => void acceptFilteredQualityIssues()}
        >
          接受当前筛选风险
        </button>
        <div className="recordList">
          {filteredQualityIssues.length === 0 && <p className="emptyState">暂无数据质量事项</p>}
          {filteredQualityIssues.map((issue) => (
            <article className="recordItem" key={issue.id}>
              <strong>{issue.message}</strong>
              <span title={`severity=${issue.severity ?? 'warning'} · type=${issue.type ?? 'unknown'}`}>
                {qualitySeverityLabel(issue.severity)} · {qualityIssueTypeLabel(issue.type)} · {issue.productId ?? '组合'} · {issue.suggestedAction ?? '检查并处理'}
              </span>
              <button
                aria-label={`标记已解决：${issue.message}`}
                title="仅在已经补齐数据或确认问题不再存在时使用；解决后该事项不再显示为打开问题"
                onClick={() => void resolveQualityIssue(issue, 'resolved')}
              >
                标记已解决
              </button>
              <button
                aria-label={`接受风险：${issue.message}`}
                title="不修复问题，只承认风险；导出和分析仍会携带该风险标记"
                onClick={() => void resolveQualityIssue(issue, 'accepted')}
              >
                接受风险
              </button>
              {issue.type === 'orphan_product_event' && (
                <button
                  aria-label={`补充产品资料：${issue.message}`}
                  title={`打开初始化导入，补充该 productId 的产品资料或重新导入期初持仓；问题编号 ${issue.id}`}
                  onClick={onStartOnboarding}
                >
                  补充产品资料
                </button>
              )}
              {issue.productId && issue.type !== 'orphan_product_event' && (
                <button
                  aria-label={`查看相关记录：${issue.message}`}
                  title={`打开对应产品的记录明细，并尽量选中相关流水；问题编号 ${issue.id}`}
                  onClick={() => onOpenRecordDetails(issue.productId as string, dataQualityIssueEventId(issue))}
                >
                  查看相关记录
                </button>
              )}
              {(issue.type === 'missing_fx_rate' || issue.type === 'fallback_fx') && (
                <button aria-label={`刷新 USD/CNY 汇率：${issue.message}`} title={`从 provider 增量补齐 USD/CNY 汇率缓存；问题编号 ${issue.id}`} onClick={() => void refreshUsdCnyFromIssue(issue)}>
                  刷新 USD/CNY 汇率
                </button>
              )}
              {issue.type === 'provider_timeout' && (
                <button aria-label={`查看 Provider 健康检查：${issue.message}`} title={`打开数据源页检查 provider 配置、环境变量和缓存健康状态；问题编号 ${issue.id}`} onClick={onOpenDataSources}>
                  查看 Provider 健康检查
                </button>
              )}
              {issue.type === 'stale_manual_valuation' && issue.productId && (
                <button aria-label={`登记估值：${issue.message}`} title={`回到总览快速记录，并预选该产品的估值动作；产品 ${issue.productId}`} onClick={() => onStartValuation(issue.productId as string)}>
                  登记估值
                </button>
              )}
            </article>
          ))}
        </div>
      </section>
      </div>
    </main>
  );
}

function summarizeQualityIssues(issues: DataQualityIssue[]): { error: number; warning: number; info: number } {
  return issues.reduce(
    (summary, issue) => {
      const severity = issue.severity ?? 'warning';
      return { ...summary, [severity]: summary[severity] + 1 };
    },
    { error: 0, warning: 0, info: 0 }
  );
}

function countQualityIssuesByType(issues: DataQualityIssue[], type: string): number {
  return issues.filter((issue) => issue.type === type).length;
}

function qualitySeverityLabel(severity: DataQualityIssue['severity'] | undefined): string {
  const labels: Record<NonNullable<DataQualityIssue['severity']>, string> = {
    error: '错误',
    warning: '警告',
    info: '提示'
  };
  return labels[severity ?? 'warning'];
}

function qualityIssueTypeLabel(type: string | undefined): string {
  const labels: Record<string, string> = {
    missing_cost_basis: '缺失成本',
    fallback_fx: 'fallback 汇率',
    missing_fx_rate: '缺少汇率',
    provider_timeout: 'Provider 超时',
    estimated_quantity: '估算数量',
    stale_manual_valuation: '手动估值过期',
    orphan_product_event: '缺失产品资料'
  };
  return type === undefined ? '未分类问题' : labels[type] ?? type;
}

function fxRefreshDatesForIssues(issues: DataQualityIssue[], fallbackDate: string): string[] {
  const issueDates = issues
    .map((issue) => fxIssueDate(issue.id))
    .filter((date): date is string => date !== undefined);
  const uniqueDates = [...new Set(issueDates)];
  return uniqueDates.length > 0 ? uniqueDates : [fallbackDate];
}

function fxIssueDate(issueId: string): string | undefined {
  return issueId.match(/^(?:missing_fx_rate|fallback_fx):USD_CNY:(\d{4}-\d{2}-\d{2})$/)?.[1];
}

function periodLabel(period: AnalysisPeriodValue, year: string): string {
  if (period === 'month') {
    return '本月';
  }
  if (period === 'year') {
    return '今年';
  }
  if (period === 'specific_year') {
    return isValidAnalysisYear(year) ? `${year} 年` : '指定年份待填写';
  }
  if (period === 'trailing_year') {
    return '最近一年';
  }
  return '今年年初至今';
}

function statusLabel(status: AnalysisStatusValue): string {
  if (status === 'open') {
    return '当前持仓';
  }
  if (status === 'closed') {
    return '已赎回';
  }
  return '全部资产';
}

function analysisInclusionLabel(status: AnalysisStatusValue): string {
  if (status === 'open') {
    return '排行仅当前持仓';
  }
  if (status === 'closed') {
    return '排行仅已赎回产品';
  }
  return '包含已赎回产品';
}

function currencyLabel(currency: AnalysisCurrencyValue): string {
  return currency === 'all' ? '全部币种' : currency;
}

function kindLabel(kind: AnalysisKindValue): string {
  const labels: Record<AnalysisKindValue, string> = {
    all: '全部类型',
    bank_wealth: '银行理财',
    off_exchange_fund: '场外基金',
    exchange_traded_fund: '场内基金',
    stock: '股票',
    cash: '现金'
  };
  return labels[kind];
}

function kindLabelForProduct(kind: ProductKind | undefined): string {
  if (kind === undefined) {
    return '产品';
  }
  return kindLabel(kind);
}

function accountTypeLabel(type: string): string {
  const labels: Record<string, string> = {
    bank_wealth: '银行理财',
    brokerage: '证券账户',
    cash: '现金账户',
    fund_platform: '基金平台'
  };
  return labels[type] ?? type;
}

function defaultFundFeeRuleForAccountType(type: string | undefined): FeeRule {
  if (type === 'bank_wealth' || type === 'cash') {
    return 'manual_net';
  }
  return 'fund_channel_0.12%';
}

function defaultStockFeeRuleForAccountType(type: string | undefined): FeeRule {
  if (type === 'brokerage') {
    return 'brokerage_0.03%';
  }
  if (type === 'bank_wealth' || type === 'cash') {
    return 'manual_net';
  }
  return 'fund_channel_0.12%';
}

function feeRuleLabel(rule: FeeRule): string {
  const labels: Record<FeeRule, string> = {
    'fund_channel_0.12%': '场外基金渠道费率 0.12%',
    'brokerage_0.03%': '股票账户默认费率 0.03%',
    manual_net: '手动净额',
    custom_rate: '自定义费率'
  };
  return labels[rule];
}

function feeRuleOptions(scope: 'account' | 'trade'): Array<{ value: FeeRule; label: string }> {
  return [
    { value: 'fund_channel_0.12%', label: scope === 'account' ? '场外基金渠道费率 0.12%' : '场外基金渠道费率 0.12%' },
    { value: 'brokerage_0.03%', label: '股票账户默认费率 0.03%' },
    { value: 'custom_rate', label: '自定义费率' },
    { value: 'manual_net', label: '手动净额（金额已是净额）' }
  ];
}

function productFeeRuleOptions(): Array<{ value: ProductFeeRuleInput; label: string }> {
  return [
    { value: 'inherit', label: '继承账户默认规则' },
    ...feeRuleOptions('account')
  ];
}

function productFeeRuleDisplay(product: Product, accounts: Account[]): string {
  if (product.feeRule === undefined) {
    return `继承账户 ${feeRuleLabel(defaultFeeRuleForProduct(product, accounts))}`;
  }
  return `${feeRuleLabel(product.feeRule)}${product.feeRate === undefined ? '' : ` ${rateToPercentInput(product.feeRate)}%`}`;
}

function productReadonlyFields(product: Product, accounts: Account[], labelPrefix: string): Array<{ label: string; value: string }> {
  const account = accounts.find((candidate) => candidate.id === product.accountId);
  return [
    { label: `${labelPrefix}名称`, value: product.name },
    { label: `${labelPrefix}代码`, value: product.code ?? '-' },
    { label: `${labelPrefix}归属账户`, value: account?.name ?? product.accountId },
    { label: `${labelPrefix}类型`, value: kindLabelForProduct(product.kind) },
    { label: `${labelPrefix}币种`, value: product.currency },
    { label: `${labelPrefix}市场/渠道`, value: product.market ?? '-' },
    { label: `${labelPrefix}估值方式`, value: valuationSourceLabel(product.valuationSource) },
    { label: `${labelPrefix}手续费规则`, value: productFeeRuleDisplay(product, accounts) }
  ];
}

function accountFeeRuleDisplay(rule: FeeRule, customRate: number | undefined): string {
  return `${feeRuleLabel(rule)}${rule === 'custom_rate' && customRate !== undefined ? ` ${rateToPercentInput(customRate)}%` : ''}`;
}

function accountReadonlyFields(account: Account, labelPrefix: string): Array<{ label: string; value: string }> {
  const fundRule = account.defaultFundFeeRule ?? account.defaultFeeRule ?? defaultFundFeeRuleForAccountType(account.type);
  const stockRule = account.defaultStockFeeRule ?? defaultStockFeeRuleForAccountType(account.type);
  return [
    { label: `${labelPrefix}名称`, value: account.name },
    { label: `${labelPrefix}类型`, value: accountTypeLabel(account.type) },
    { label: `${labelPrefix}币种`, value: account.baseCurrency },
    { label: `${labelPrefix}基金默认手续费规则`, value: accountFeeRuleDisplay(fundRule, account.defaultFundFeeRate) },
    { label: `${labelPrefix}股票/场内默认手续费规则`, value: accountFeeRuleDisplay(stockRule, account.defaultStockFeeRate) }
  ];
}

export function resolveOpeningPositionValues({
  usesQuantity,
  quantity,
  marketValue,
  unitValue
}: {
  usesQuantity: boolean;
  quantity: string;
  marketValue: string;
  unitValue: string;
}): { quantity?: number; marketValue: number; error?: string } {
  const marketValueProvided = marketValue.trim() !== '';
  const parsedMarketValue = marketValueProvided ? Number(marketValue) : undefined;
  if (!usesQuantity) {
    if (parsedMarketValue === undefined || !Number.isFinite(parsedMarketValue) || parsedMarketValue <= 0) {
      return { marketValue: 0, error: '请输入有效当前市值' };
    }
    return { marketValue: roundMoney(parsedMarketValue) };
  }

  const quantityProvided = quantity.trim() !== '';
  const unitValueProvided = unitValue.trim() !== '';
  const parsedQuantity = quantityProvided ? Number(quantity) : undefined;
  const parsedUnitValue = unitValueProvided ? Number(unitValue) : undefined;
  if (quantityProvided && (parsedQuantity === undefined || !Number.isFinite(parsedQuantity) || parsedQuantity <= 0)) {
    return { marketValue: 0, error: '请输入有效期初份额/数量' };
  }
  if (marketValueProvided && (parsedMarketValue === undefined || !Number.isFinite(parsedMarketValue) || parsedMarketValue <= 0)) {
    return { marketValue: 0, error: '请输入有效当前市值' };
  }
  if (unitValueProvided && (parsedUnitValue === undefined || !Number.isFinite(parsedUnitValue) || parsedUnitValue <= 0)) {
    return { marketValue: 0, error: '请输入有效期初单位净值' };
  }

  const providedCount = [quantityProvided, marketValueProvided, unitValueProvided].filter(Boolean).length;
  if (providedCount < 2) {
    return { marketValue: 0, error: '请填写期初份额/数量、当前市值、期初单位净值中的任意两项' };
  }

  let resolvedQuantity = parsedQuantity;
  if (resolvedQuantity === undefined) {
    resolvedQuantity = (parsedMarketValue as number) / (parsedUnitValue as number);
  }
  let resolvedMarketValue = parsedMarketValue;
  if (resolvedMarketValue === undefined) {
    resolvedMarketValue = (parsedQuantity as number) * (parsedUnitValue as number);
  }
  return { quantity: roundQuantity(resolvedQuantity), marketValue: roundMoney(resolvedMarketValue) };
}

function resolveOpeningPositionUiValues({
  usesQuantity,
  quantity,
  marketValue,
  unitValue
}: {
  usesQuantity: boolean;
  quantity: string;
  marketValue: string;
  unitValue: string;
}): { quantity: string; marketValue: string; unitValue: string; derivedField?: 'quantity' | 'marketValue' | 'unitValue' } {
  if (!usesQuantity) {
    return { quantity, marketValue, unitValue };
  }
  const quantityProvided = quantity.trim() !== '';
  const marketValueProvided = marketValue.trim() !== '';
  const unitValueProvided = unitValue.trim() !== '';
  const parsedQuantity = Number(quantity);
  const parsedMarketValue = Number(marketValue);
  const parsedUnitValue = Number(unitValue);
  if (!marketValueProvided && quantityProvided && unitValueProvided && parsedQuantity > 0 && parsedUnitValue > 0) {
    return { quantity, unitValue, marketValue: formatInputNumber(roundMoney(parsedQuantity * parsedUnitValue)), derivedField: 'marketValue' };
  }
  if (!quantityProvided && marketValueProvided && unitValueProvided && parsedMarketValue > 0 && parsedUnitValue > 0) {
    return { quantity: formatInputNumber(roundQuantity(parsedMarketValue / parsedUnitValue)), unitValue, marketValue, derivedField: 'quantity' };
  }
  if (!unitValueProvided && quantityProvided && marketValueProvided && parsedQuantity > 0 && parsedMarketValue > 0) {
    return { quantity, unitValue: formatInputNumber(roundQuantity(parsedMarketValue / parsedQuantity)), marketValue, derivedField: 'unitValue' };
  }
  return { quantity, marketValue, unitValue };
}

function productMarketOptions(): Array<{ value: ProductMarket; label: string }> {
  return [
    { value: 'CN_FUND', label: '场外基金 CN_FUND' },
    { value: 'SSE', label: '上交所 SSE' },
    { value: 'SZSE', label: '深交所 SZSE' },
    { value: 'HKEX', label: '港交所 HKEX' },
    { value: 'NASDAQ', label: 'NASDAQ' },
    { value: 'NYSE', label: 'NYSE' },
    { value: 'BANK_MANUAL', label: '银行理财手动' },
    { value: 'MANUAL', label: '手动维护' }
  ];
}

function productRequiresCode(kind: ProductKind): boolean {
  return kind === 'stock' || kind === 'exchange_traded_fund' || kind === 'off_exchange_fund';
}

function defaultMarketForProductKind(kind: ProductKind): ProductMarket {
  if (kind === 'off_exchange_fund') {
    return 'CN_FUND';
  }
  if (kind === 'stock' || kind === 'exchange_traded_fund') {
    return 'SSE';
  }
  if (kind === 'bank_wealth') {
    return 'BANK_MANUAL';
  }
  return 'MANUAL';
}

function defaultValuationSourceForProductKind(kind: ProductKind): ValuationSource {
  return kind === 'bank_wealth' || kind === 'cash' ? 'manual' : 'auto';
}

function providerSymbolForProduct(market: ProductMarket, code: string): string | undefined {
  const normalizedCode = normalizedOptionalText(code);
  return normalizedCode === undefined ? undefined : `${market}:${normalizedCode}`;
}

function normalizedOptionalText(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function percentInputToRate(value: string): number | undefined {
  return roundQuantity(Math.max(0, Number(value)) / 100);
}

function rateToPercentInput(value: number | undefined): string {
  return value === undefined ? '' : String(roundQuantity(value * 100));
}

function valuationSourceLabel(source: ValuationSource | undefined): string {
  return source === 'auto' ? '自动估值' : '手动估值';
}

function productStatusLabel(status: Product['status']): string {
  return status === 'closed' ? '已清仓' : '持有中';
}

function productAvailabilityLabel(product: Product): string {
  return product.archived === true ? '已存档' : productStatusLabel(product.status);
}

function buildProductValuationPoints(events: LedgerEventRow[]): ProductValuationPoint[] {
  let quantity: number | undefined;
  return [...events]
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    .flatMap((event): ProductValuationPoint[] => {
      if ((event.type === 'opening_position' || event.type === 'position_reconciliation') && event.quantity !== undefined) {
        quantity = event.quantity;
      } else if (event.type === 'buy' && event.quantity !== undefined) {
        quantity = (quantity ?? 0) + event.quantity;
      } else if ((event.type === 'sell' || event.type === 'redeem') && event.quantity !== undefined) {
        quantity = Math.max(0, (quantity ?? 0) - event.quantity);
      }

      if (event.marketValue === undefined || !Number.isFinite(event.marketValue)) {
        return [];
      }

      const unitValue = quantity !== undefined && quantity > 0 ? roundQuantity(event.marketValue / quantity) : undefined;
      return [{ id: event.id, date: event.date, marketValue: event.marketValue, unitValue }];
    });
}

function quickActionLabel(recordType: QuickRecordType): string {
  const labels: Record<QuickRecordType, string> = {
    deposit: '入金',
    withdrawal: '出金',
    buy: '买入',
    valuation: '估值',
    redeem: '卖出/赎回'
  };
  return labels[recordType];
}

function sortLabel(sortBy: AnalysisSortValue): string {
  const labels: Record<AnalysisSortValue, string> = {
    profit: '按收益金额排序',
    returnRate: '按收益率排序',
    xirr: '按XIRR排序',
    twr: '按TWR排序',
    annualizedReturn: '按年化收益率排序',
    maxDrawdown: '按最大回撤排序',
    marketValue: '按持有规模排序',
    productName: '按产品名称排序'
  };
  return labels[sortBy];
}

function returnScopeLabel(returnScope: AnalysisReturnScopeValue): string {
  return returnScope === 'opening_cost_estimate' ? '含期初成本估算' : '建账后精确';
}

function formatCny(value: number): string {
  if (!Number.isFinite(value)) {
    return '-';
  }
  return `¥${roundMoney(value).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatCurrencyAmount(value: number, currency: 'CNY' | 'USD'): string {
  const symbols: Record<'CNY' | 'USD', string> = { CNY: '¥', USD: '$' };
  return `${currency} ${symbols[currency]}${roundMoney(value).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatInvestmentAmount(value: number, currency: string | undefined): string {
  return currency === 'USD' ? formatCurrencyAmount(value, 'USD') : formatCny(value);
}

function formatInputMoney(value: string, currency: 'CNY' | 'USD'): string {
  if (value.trim() === '') {
    return '-';
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? formatInvestmentAmount(parsed, currency) : '-';
}

function formatMaybeInvestmentAmount(value: number | undefined, currency: string | undefined): string {
  return value === undefined || !Number.isFinite(value) ? '-' : formatInvestmentAmount(value, currency);
}

function formatMaybeUnitValue(value: number | undefined): string {
  return value === undefined || !Number.isFinite(value) ? '-' : roundQuantity(value).toFixed(4);
}

function formatPercent(value: number): string {
  if (!Number.isFinite(value)) {
    return '-';
  }
  return `${value >= 0 ? '+' : ''}${(value * 100).toFixed(2)}%`;
}

function clampRatio(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(Math.max(value, 0), 1);
}

function portfolioRatio(part: number, total: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0) {
    return 0;
  }
  return clampRatio(part / total);
}

function normalizedReturnGauge(returnRate: number): number {
  return clampRatio((returnRate + 0.05) / 0.2);
}

function riskGaugeValue(issueCount: number): number {
  return clampRatio(1 - issueCount / 6);
}

function MiniGauge({
  label,
  tone,
  value,
  title
}: {
  label: string;
  tone: 'cash' | 'yield' | 'risk' | 'benchmark' | 'data';
  value: number;
  title: string;
}) {
  const progress = Math.max(clampRatio(value) * 100, 3);
  return (
    <svg className={`miniGauge ${tone}Gauge`} viewBox="0 0 44 44" role="img" aria-label={label}>
      <title>{title}</title>
      <circle className="gaugeTrack" cx="22" cy="22" fill="none" pathLength="100" r="15" />
      <circle
        className="gaugeProgress"
        cx="22"
        cy="22"
        fill="none"
        pathLength="100"
        r="15"
        strokeDasharray={`${progress} ${100 - progress}`}
      />
      <circle className="gaugeDot" cx="22" cy="7" r="3" />
    </svg>
  );
}

function MetricGlyph({
  label,
  title,
  variant,
  value,
  tone = 'positive'
}: {
  label: string;
  title: string;
  variant: 'asset' | 'cash' | 'profit' | 'xirr' | 'twr';
  value?: number;
  tone?: 'positive' | 'negative';
}) {
  const ratio = Math.max(clampRatio(value ?? 0.68), 0.08);
  const sweep = Math.round(ratio * 72);
  const gaugeEnd = 14 + sweep;
  const profitClass = tone === 'negative' ? 'negative' : 'positive';

  if (variant === 'cash') {
    const progress = Math.max(ratio * 100, 4);
    return (
      <svg className="metricGlyph cashGlyph" viewBox="0 0 86 44" role="img" aria-label={label}>
        <title>{title}</title>
        <circle className="glyphTrack" cx="22" cy="22" fill="none" pathLength="100" r="15" />
        <circle className="glyphProgress" cx="22" cy="22" fill="none" pathLength="100" r="15" strokeDasharray={`${progress} ${100 - progress}`} />
        <path className="glyphWave" d="M46 29 C53 20, 60 34, 67 24 S79 26, 82 18" fill="none" />
      </svg>
    );
  }

  if (variant === 'profit') {
    return (
      <svg className={`metricGlyph profitGlyph ${profitClass}`} viewBox="0 0 86 44" role="img" aria-label={label}>
        <title>{title}</title>
        <path className="glyphPulseBase" d="M8 24 H24 L31 13 L40 33 L49 18 L57 24 H78" fill="none" />
        <circle className="glyphNode" cx="49" cy="18" r="4" />
        <circle className="glyphNode ghost" cx="31" cy="13" r="3" />
      </svg>
    );
  }

  if (variant === 'xirr' || variant === 'twr') {
    return (
      <svg className={`metricGlyph ${variant}Glyph`} viewBox="0 0 86 44" role="img" aria-label={label}>
        <title>{title}</title>
        <path className="glyphArcTrack" d="M14 34 A24 24 0 0 1 72 34" fill="none" pathLength="100" />
        <path className="glyphArcProgress" d="M14 34 A24 24 0 0 1 72 34" fill="none" pathLength="100" strokeDasharray={`${ratio * 100} ${100 - ratio * 100}`} />
        <line className="glyphNeedle" x1="43" x2={gaugeEnd} y1="34" y2="15" />
        <circle className="glyphHub" cx="43" cy="34" r="3.5" />
      </svg>
    );
  }

  return (
    <svg className="metricGlyph assetGlyph" viewBox="0 0 86 44" role="img" aria-label={label}>
      <title>{title}</title>
      <polygon className="glyphArea" points="8,34 8,27 23,29 38,18 53,22 70,10 78,14 78,34" />
      <polyline className="glyphLine" fill="none" points="8,27 23,29 38,18 53,22 70,10 78,14" />
      <circle className="glyphNode" cx="70" cy="10" r="4" />
    </svg>
  );
}

function shortSampleTooltip(sampleDays: number | undefined): string | undefined {
  if (sampleDays === undefined || sampleDays <= 0 || sampleDays >= 365) {
    return undefined;
  }
  return `样本期 ${sampleDays} 天，不足一年；XIRR 和年化收益率会把短期波动放大，请结合收益金额、净入金和 TWR 一起判断。`;
}

export interface CompositionSlice {
  label: string;
  value: number;
  displayValue: string;
  className: string;
}

function createPortfolioComposition(items: RankingItem[]): CompositionSlice[] {
  const marketValueItems = items.flatMap((item) => {
    const marketValue = item.marketValue;
    return marketValue !== undefined && marketValue > 0 ? [{ item, marketValue }] : [];
  });
  if (marketValueItems.length === 0) {
    return [{ label: '暂无持仓结构', value: 1, displayValue: '-', className: 'neutral' }];
  }
  return marketValueItems.slice(0, 4).map(({ item, marketValue }, index) => ({
    label: item.productName ?? item.productId,
    value: marketValue,
    displayValue: formatCny(marketValue),
    className: `tone${index + 1}`
  }));
}

export function PortfolioCompositionChart({ items }: { items: CompositionSlice[] }) {
  const [activeSliceLabel, setActiveSliceLabel] = useState<string | undefined>(items[0]?.label);
  const total = items.reduce((sum, item) => sum + item.value, 0);
  let offset = 0;
  const slices = items.map((item) => {
    const ratio = item.value / total;
    const currentOffset = offset;
    offset += ratio;
    return { ...item, ratio, offset: currentOffset };
  });
  const activeSlice = slices.find((slice) => slice.label === activeSliceLabel) ?? slices[0]!;

  return (
    <figure className="compositionChart interactiveCompositionChart allocationDonut" aria-label="组合资产结构图">
      <figcaption>
        <span>
          <PieChart aria-hidden="true" />
          资产结构
        </span>
        <strong>{items.length} 项</strong>
      </figcaption>
      <svg viewBox="0 0 120 120" role="img" aria-label="组合资产结构交互环图">
        <title>组合资产结构交互环图</title>
        {slices.map((slice) => (
          <circle
            aria-label={`${slice.label} 资产结构切片`}
            className={slice.label === activeSlice.label ? `compositionSlice ${slice.className} active` : `compositionSlice ${slice.className}`}
            cx="60"
            cy="60"
            fill="none"
            key={`composition-${slice.label}`}
            onFocus={() => setActiveSliceLabel(slice.label)}
            onMouseEnter={() => setActiveSliceLabel(slice.label)}
            pathLength="1"
            r="42"
            strokeDasharray={`${slice.ratio} ${1 - slice.ratio}`}
            strokeDashoffset={-slice.offset}
            tabIndex={0}
          >
            <title>{`${slice.label} · ${slice.displayValue}`}</title>
          </circle>
        ))}
        <circle className="compositionHole" cx="60" cy="60" r="26" />
      </svg>
      <div className="compositionCenter chartReadout" aria-label="资产结构当前读数">
        <span>{activeSlice.label}</span>
        <strong>{(activeSlice.ratio * 100).toFixed(1)}%</strong>
        <small>{activeSlice.displayValue}</small>
      </div>
      <div className="compositionLegend">
        {slices.map((slice) => (
          <span className={slice.label === activeSlice.label ? 'active' : ''} key={`composition-legend-${slice.label}`}>
            <i className={slice.className} />
            <em>{slice.label}</em>
            <b aria-label="资产结构占比条" style={{ width: `${Math.max(slice.ratio * 100, 2)}%` }} />
          </span>
        ))}
      </div>
      <strong className="compositionActiveReadout chartReadout">
        当前结构 {activeSlice.label} · {activeSlice.displayValue} · {(activeSlice.ratio * 100).toFixed(1)}%
      </strong>
    </figure>
  );
}

function EmptyPerformanceMap() {
  return (
    <figure className="performanceMap emptyChartState">
      <svg viewBox="0 0 680 260" role="img" aria-label="空排行收益矩阵">
        <title>空排行收益矩阵</title>
        <rect className="mapQuadrant mapQuadrantPositive" x="340" y="34" width="306" height="92" />
        <rect className="mapQuadrant mapQuadrantWatch" x="34" y="126" width="306" height="100" />
        <line className="mapAxis" x1="34" x2="646" y1="126" y2="126" />
        <line className="mapAxis" x1="340" x2="340" y1="34" y2="226" />
        <circle className="ghostPoint positive" cx="448" cy="86" r="20" />
        <circle className="ghostPoint neutral" cx="276" cy="112" r="14" />
        <circle className="ghostPoint negative" cx="214" cy="176" r="18" />
        <text className="mapQuadrantLabel" x="634" y="54" textAnchor="end">高收益贡献</text>
        <text className="mapQuadrantLabel" x="48" y="210">需要复盘</text>
      </svg>
      <figcaption>
        <span>低收益率</span>
        <strong className="emptyStateTitle">暂无排行数据</strong>
        <span>高收益率</span>
      </figcaption>
    </figure>
  );
}

function PerformanceMap({ items }: { items: RankingItem[] }) {
  const [activeProductId, setActiveProductId] = useState<string | undefined>(items[0]?.productId);
  if (items.length === 0) {
    return <EmptyPerformanceMap />;
  }
  const width = 680;
  const height = 260;
  const padding = 34;
  const rateValues = items.map((item) => item.returnRate ?? 0);
  const profitValues = items.map((item) => item.profit);
  const marketValues = items.map((item) => item.marketValue ?? 0);
  const minRate = Math.min(...rateValues, 0);
  const maxRate = Math.max(...rateValues, 0);
  const minProfit = Math.min(...profitValues, 0);
  const maxProfit = Math.max(...profitValues, 0);
  const maxMarketValue = Math.max(...marketValues, 1);
  const rateRange = Math.max(maxRate - minRate, 0.0001);
  const profitRange = Math.max(maxProfit - minProfit, 1);
  const activeItem = items.find((item) => item.productId === activeProductId) ?? items[0]!;
  const xAxisY = height - padding - ((0 - minProfit) / profitRange) * (height - padding * 2);
  const yAxisX = padding + ((0 - minRate) / rateRange) * (width - padding * 2);

  return (
    <figure
      className="performanceMap interactiveBubbleMap quadrantReturnMap"
      aria-label="资产收益率-金额-规模矩阵"
      title="横轴为收益率，纵轴为收益金额，圆点大小代表持有规模；悬停或键盘聚焦可查看单个产品。"
    >
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="资产收益率-金额-规模矩阵图">
        <title>资产收益率-金额-规模矩阵图</title>
        <rect className="mapQuadrant mapQuadrantPositive" x={yAxisX} y={padding} width={width - padding - yAxisX} height={xAxisY - padding} />
        <rect className="mapQuadrant mapQuadrantWatch" x={padding} y={xAxisY} width={yAxisX - padding} height={height - padding - xAxisY} />
        <line className="mapAxis" x1={padding} x2={width - padding} y1={xAxisY} y2={xAxisY} />
        <line className="mapAxis" x1={yAxisX} x2={yAxisX} y1={padding} y2={height - padding} />
        <text className="mapQuadrantLabel" x={width - padding - 12} y={padding + 18} textAnchor="end">高收益贡献</text>
        <text className="mapQuadrantLabel" x={padding + 12} y={height - padding - 12}>需要复盘</text>
        <text className="mapAxisLabel" x={width - padding} y={height - 8}>收益率</text>
        <text className="mapAxisLabel" x="8" y={padding}>收益金额</text>
        {items.map((item) => {
          const returnRate = item.returnRate ?? 0;
          const marketValue = item.marketValue ?? 0;
          const x = padding + ((returnRate - minRate) / rateRange) * (width - padding * 2);
          const y = height - padding - ((item.profit - minProfit) / profitRange) * (height - padding * 2);
          const radius = 7 + Math.sqrt(marketValue / maxMarketValue) * 15;
          const tone = item.profit > 0 ? 'positive' : item.profit < 0 ? 'negative' : 'neutral';
          const label = item.productName ?? item.productId;
          return (
            <circle
              aria-label={`${label} 收益表现点`}
              className={activeItem.productId === item.productId ? `mapPoint ${tone} active` : `mapPoint ${tone}`}
              cx={x}
              cy={y}
              data-tone={tone}
              key={`performance-${item.productId}`}
              onFocus={() => setActiveProductId(item.productId)}
              onMouseEnter={() => setActiveProductId(item.productId)}
              r={radius}
              tabIndex={0}
            >
              <title>{`${label} · 收益 ${formatCny(item.profit)} · 收益率 ${formatPercent(returnRate)} · 规模 ${formatCny(marketValue)}`}</title>
            </circle>
          );
        })}
      </svg>
      <figcaption>
        <span>低收益率</span>
        <strong>
          当前选中 {activeItem.productName ?? activeItem.productId} · 收益 {formatCny(activeItem.profit)} · 收益率 {formatPercent(activeItem.returnRate ?? 0)} · 规模 {formatCny(activeItem.marketValue ?? 0)}
        </strong>
        <span>高收益率</span>
      </figcaption>
    </figure>
  );
}

function EmptyTrendChart() {
  return (
    <figure className="lineChart emptyTrendChart">
      <svg viewBox="0 0 620 190" role="img" aria-label="空趋势折线图">
        <title>空趋势折线图</title>
        <line className="axis" x1="26" x2="594" y1="164" y2="164" />
        <line className="zeroLine" x1="26" x2="594" y1="96" y2="96" />
        <polygon className="area" points="26,164 26,128 168,118 310,88 452,104 594,62 594,164" />
        <polyline className="line" fill="none" points="26,128 168,118 310,88 452,104 594,62" />
        <circle className="point active" cx="594" cy="62" r="5" />
      </svg>
      <figcaption>
        <span>起点</span>
        <strong className="emptyStateTitle">暂无趋势数据</strong>
        <span>终点</span>
      </figcaption>
    </figure>
  );
}

interface ProductValuationPoint {
  id: string;
  date: string;
  marketValue: number;
  unitValue?: number;
}

function ProductValuationTimeline({ product, events }: { product: Product; events: LedgerEventRow[] }) {
  const points = buildProductValuationPoints(events);
  const [activePointId, setActivePointId] = useState<string | undefined>(undefined);

  if (points.length === 0) {
    return (
      <figure className="productValuationTimeline emptyTrendChart" aria-label="产品总市值与单位净值时序图" title="后台或手动登记估值后，这里会按日期展示该产品的总市值和可推算的单位净值。">
        <svg viewBox="0 0 680 220" role="img" aria-label="产品估值空时序图">
          <title>产品估值空时序图</title>
          <line className="axis" x1="34" x2="646" y1="184" y2="184" />
          <polygon className="area" points="34,184 34,140 187,126 340,112 493,94 646,72 646,184" />
          <polyline className="line" fill="none" points="34,140 187,126 340,112 493,94 646,72" />
          <circle className="point active" cx="646" cy="72" r="5" />
        </svg>
        <figcaption>
          <span>{product.name}</span>
          <strong className="emptyStateTitle">暂无估值时序</strong>
          <span>{valuationSourceLabel(product.valuationSource)}</span>
        </figcaption>
      </figure>
    );
  }

  const width = 680;
  const height = 220;
  const padding = 34;
  const marketValues = points.map((point) => point.marketValue);
  const unitValues = points.map((point) => point.unitValue).filter((value): value is number => value !== undefined);
  const marketMin = Math.min(...marketValues);
  const marketMax = Math.max(...marketValues);
  const unitMin = unitValues.length > 0 ? Math.min(...unitValues) : 0;
  const unitMax = unitValues.length > 0 ? Math.max(...unitValues) : 1;
  const marketRange = Math.max(marketMax - marketMin, 1);
  const unitRange = Math.max(unitMax - unitMin, 1);
  const chartPoints = points.map((point, index) => {
    const x = padding + (points.length === 1 ? (width - padding * 2) / 2 : (index / (points.length - 1)) * (width - padding * 2));
    const marketY = height - padding - ((point.marketValue - marketMin) / marketRange) * (height - padding * 2);
    const unitY = point.unitValue === undefined ? undefined : height - padding - ((point.unitValue - unitMin) / unitRange) * (height - padding * 2);
    return { ...point, x, marketY, unitY };
  });
  const marketLine = chartPoints.map((point) => `${point.x},${point.marketY}`).join(' ');
  const unitLine = chartPoints.filter((point) => point.unitY !== undefined).map((point) => `${point.x},${point.unitY}`).join(' ');
  const marketArea = `${padding},${height - padding} ${marketLine} ${width - padding},${height - padding}`;
  const activePoint = chartPoints.find((point) => point.id === activePointId) ?? chartPoints[chartPoints.length - 1]!;

  return (
    <figure className="productValuationTimeline dualLineChart" aria-label="产品总市值与单位净值时序图" title="总市值来自估值、期初或校准快照；单位净值按当日总市值除以已登记份额/数量推算。">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${product.name} 总市值与单位净值时序图`}>
        <title>{product.name} 总市值与单位净值时序图</title>
        <line className="axis" x1={padding} x2={width - padding} y1={height - padding} y2={height - padding} />
        <polygon className="marketArea" points={marketArea} />
        <polyline className="marketLine" fill="none" points={marketLine} />
        {unitLine !== '' && <polyline className="unitLine" fill="none" points={unitLine} />}
        {chartPoints.map((point) => (
          <circle
            aria-label={`${point.date} 总市值点`}
            className={point.id === activePoint.id ? 'marketPoint active' : 'marketPoint'}
            cx={point.x}
            cy={point.marketY}
            key={`market-${point.id}`}
            onFocus={() => setActivePointId(point.id)}
            onMouseEnter={() => setActivePointId(point.id)}
            r="5"
            tabIndex={0}
          >
            <title>{`${point.date} · 总市值 ${formatInvestmentAmount(point.marketValue, product.currency)} · 单位净值 ${formatMaybeUnitValue(point.unitValue)}`}</title>
          </circle>
        ))}
        {chartPoints.flatMap((point) =>
          point.unitY === undefined
            ? []
            : [
                <circle
                  aria-label={`${point.date} 单位净值点`}
                  className={point.id === activePoint.id ? 'unitPoint active' : 'unitPoint'}
                  cx={point.x}
                  cy={point.unitY}
                  key={`unit-${point.id}`}
                  onFocus={() => setActivePointId(point.id)}
                  onMouseEnter={() => setActivePointId(point.id)}
                  r="4"
                  tabIndex={0}
                >
                  <title>{`${point.date} · 单位净值 ${formatMaybeUnitValue(point.unitValue)}`}</title>
                </circle>
              ]
        )}
      </svg>
      <figcaption>
        <span>总市值</span>
        <strong>
          当前点 {activePoint.date} · 总市值 {formatInvestmentAmount(activePoint.marketValue, product.currency)} · 单位净值 {formatMaybeUnitValue(activePoint.unitValue)}
        </strong>
        <span>单位净值</span>
      </figcaption>
    </figure>
  );
}

function PeriodReturnTimeline({ points }: { points: TimeSeriesPoint[] }) {
  const [activePointIndex, setActivePointIndex] = useState(points.length - 1);
  const width = 680;
  const height = 210;
  const padding = 34;
  const values = points.flatMap((point) => [point.profit, point.netInflow ?? 0, point.marketValue]);
  const min = Math.min(...values, 0);
  const max = Math.max(...values, 0);
  const range = Math.max(max - min, 1);
  const barZeroY = height - padding - ((0 - min) / range) * (height - padding * 2);
  const chartPoints = points.map((point, index) => {
    const x = padding + (points.length === 1 ? (width - padding * 2) / 2 : (index / (points.length - 1)) * (width - padding * 2));
    const profitY = height - padding - ((point.profit - min) / range) * (height - padding * 2);
    const marketY = height - padding - ((point.marketValue - min) / range) * (height - padding * 2);
    const inflowY = height - padding - (((point.netInflow ?? 0) - min) / range) * (height - padding * 2);
    return { ...point, x, profitY, marketY, inflowY };
  });
  const marketLine = chartPoints.map((point) => `${point.x},${point.marketY}`).join(' ');
  const profitLine = chartPoints.map((point) => `${point.x},${point.profitY}`).join(' ');
  const marketArea = `${padding},${height - padding} ${marketLine} ${width - padding},${height - padding}`;
  const activePoint = chartPoints[Math.min(activePointIndex, chartPoints.length - 1)]!;

  return (
    <figure
      className="periodTimeline comboChart cashFlowTimeline"
      aria-label="期间收益-净入金交互时间轴"
      title="面积线表示期末资产，收益折线表示期间收益，竖向条表示净入金；净入金按分析期内现金流折算为 CNY，期初已经在账户里的现金不算本期新流入。"
    >
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="期间收益-净入金组合图">
        <title>期间收益-净入金组合图</title>
        <line className="axis" x1={padding} x2={width - padding} y1={barZeroY} y2={barZeroY} />
        <polygon className="marketArea" points={marketArea} />
        <polyline className="marketLine" fill="none" points={marketLine} />
        <polyline className="profitLine" fill="none" points={profitLine} />
        {chartPoints.map((point) => {
          const inflow = point.netInflow ?? 0;
          const y = Math.min(point.inflowY, barZeroY);
          const barHeight = Math.max(Math.abs(barZeroY - point.inflowY), 2);
          return (
            <rect
              className={inflow >= 0 ? 'inflowBar positive' : 'inflowBar negative'}
              height={barHeight}
              key={`inflow-${point.label}`}
              width="18"
              x={point.x - 9}
              y={y}
            >
              <title>{`${point.label} · 净入金 ${formatCny(inflow)}`}</title>
            </rect>
          );
        })}
        {chartPoints.map((point, index) => (
          <circle
            aria-label={`${point.label} 期间收益点`}
            className={point.label === activePoint.label ? 'timelinePoint active' : 'timelinePoint'}
            cx={point.x}
            cy={point.profitY}
            key={`period-profit-${point.label}`}
            onFocus={() => setActivePointIndex(index)}
            onMouseEnter={() => setActivePointIndex(index)}
            r="5"
            tabIndex={0}
          >
            <title>{`${point.label} · 收益 ${formatCny(point.profit)} · 净入金 ${formatCny(point.netInflow ?? 0)} · 期末 ${formatCny(point.marketValue)}`}</title>
          </circle>
        ))}
      </svg>
      <figcaption>
        <span>期末资产</span>
        <strong>
          {activePoint.label} · 收益 {formatCny(activePoint.profit)} · 净入金 {formatCny(activePoint.netInflow ?? 0)} · 期末 {formatCny(activePoint.marketValue)}
        </strong>
        <span>期间收益</span>
        <span>净入金</span>
      </figcaption>
    </figure>
  );
}

function SeriesLineChart({ series }: { series: ChartSeries }) {
  const [activePointLabel, setActivePointLabel] = useState<string | undefined>(undefined);
  if (series.points.length === 0) {
    return <EmptyTrendChart />;
  }
  const width = 620;
  const height = 190;
  const padding = 26;
  const values = series.points.map((point) => point.value);
  const min = Math.min(...values, 0);
  const max = Math.max(...values, 0);
  const range = Math.max(max - min, 1);
  const points = series.points.map((point, index) => {
    const x = padding + (series.points.length === 1 ? 0 : (index / (series.points.length - 1)) * (width - padding * 2));
    const y = height - padding - ((point.value - min) / range) * (height - padding * 2);
    return { ...point, x, y };
  });
  const line = points.map((point) => `${point.x},${point.y}`).join(' ');
  const area = `${padding},${height - padding} ${line} ${width - padding},${height - padding}`;
  const zeroY = height - padding - ((0 - min) / range) * (height - padding * 2);
  const formatPointValue = (value: number) => series.kind === 'baseline' ? formatPercent(value) : formatCny(value);
  const firstPoint = points[0]!;
  const lastPoint = points[points.length - 1]!;
  const activePoint = points.find((point) => point.label === activePointLabel) ?? lastPoint;

  return (
    <figure className={`lineChart ${series.kind}`} title={`${series.label}：悬停数据点查看日期和值`}>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${series.label}趋势线`}>
        <title>{series.label}趋势线</title>
        <line className="axis" x1={padding} x2={width - padding} y1={height - padding} y2={height - padding} />
        <line className="zeroLine" x1={padding} x2={width - padding} y1={zeroY} y2={zeroY} />
        <polygon className="area" points={area} />
        <polyline className="line" fill="none" points={line} />
        {points.map((point) => (
          <circle
            aria-label={`${series.label} ${point.label} 数据点`}
            className={point.label === activePoint.label ? 'point active' : 'point'}
            cx={point.x}
            cy={point.y}
            key={`${series.id}-${point.label}`}
            onFocus={() => setActivePointLabel(point.label)}
            onMouseEnter={() => setActivePointLabel(point.label)}
            r="4"
            tabIndex={0}
          >
            <title>{`${point.label} · ${formatPointValue(point.value)}`}</title>
          </circle>
        ))}
      </svg>
      <figcaption>
        <span>{firstPoint.label}</span>
        <strong>当前点 {activePoint.label} · {formatPointValue(activePoint.value)}</strong>
        <span>{lastPoint.label}</span>
      </figcaption>
    </figure>
  );
}

function DataSourceSparkline({ trend }: { trend: ReturnType<typeof createDataSourceTrends>[number] }) {
  const [activePointId, setActivePointId] = useState<string | undefined>(trend.points[trend.points.length - 1]?.id);
  const width = 520;
  const height = 126;
  const padding = 18;
  const label = baselinePointKindLabel(trend.kind);
  const values = trend.points.map((point) => point.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = Math.max(max - min, 1);
  const points = trend.points.map((point, index) => {
    const x = padding + (trend.points.length === 1 ? (width - padding * 2) / 2 : (index / (trend.points.length - 1)) * (width - padding * 2));
    const y = height - padding - ((point.value - min) / range) * (height - padding * 2);
    return { ...point, x, y };
  });
  const line = points.map((point) => `${point.x},${point.y}`).join(' ');
  const area = `${padding},${height - padding} ${line} ${width - padding},${height - padding}`;
  const activePoint = points.find((point) => point.id === activePointId) ?? points[points.length - 1]!;

  return (
    <figure className="sourceSparkline">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${label}缓存折线图`}>
        <title>{label}缓存折线图</title>
        <polygon className="area" points={area} />
        <polyline className="line" fill="none" points={line} />
        {points.map((point) => (
          <circle
            aria-label={`${label} ${point.date} 缓存点`}
            className={activePoint.id === point.id ? 'point active' : 'point'}
            cx={point.x}
            cy={point.y}
            key={`${trend.kind}-${point.date}`}
            onFocus={() => setActivePointId(point.id)}
            onMouseEnter={() => setActivePointId(point.id)}
            r="4"
            tabIndex={0}
          >
              <title>{`${point.date} ${point.value} ${point.currency}${fallbackSuffix(point.fallback)}`}</title>
            </circle>
          ))}
        </svg>
        <figcaption className="sourceTrendMeta" title="缓存点明细通过图中点位查看，避免把每一天的原始数值平铺到页面上。">
        <strong>当前点 {activePoint.date} · {activePoint.value} {activePoint.currency} · 来源 {activePoint.source}{fallbackSuffix(activePoint.fallback)}</strong>
        <span>{trend.startDate} → {trend.endDate}</span>
        <span>{trend.points.length} 个缓存点</span>
        <span>{label}</span>
      </figcaption>
    </figure>
  );
}

function baselinePointKindLabel(kind: string): string {
  const labels: Record<string, string> = {
    SSE50_CLOSE: '上证50收盘点位',
    CSI300_CLOSE: '沪深300收盘点位',
    SP500_CLOSE: '标普500收盘点位',
    NASDAQ100_CLOSE: '纳斯达克100收盘点位',
    USD_CNY: 'USD/CNY 汇率',
    CN_SAVINGS_BOND_5Y: '五年期储蓄国债年利率'
  };
  return labels[kind] ?? kind;
}

function dataSourceFilterOptions(): Array<{ value: string; label: string }> {
  return [
    { value: 'all', label: '全部数据源' },
    { value: 'SSE50_CLOSE', label: '上证50' },
    { value: 'CSI300_CLOSE', label: '沪深300' },
    { value: 'SP500_CLOSE', label: '标普500' },
    { value: 'NASDAQ100_CLOSE', label: '纳斯达克100' },
    { value: 'USD_CNY', label: 'USD/CNY' },
    { value: 'CN_SAVINGS_BOND_5Y', label: '储蓄国债' }
  ];
}

function providerKindLabel(kind: ProviderConfig['kind']): string {
  const labels: Record<ProviderConfig['kind'], string> = {
    fx: '汇率数据',
    market: '行情/指数数据',
    baseline: '基准收益数据'
  };
  return labels[kind];
}

function providerNotesLabel(provider: ProviderConfig): string {
  if (provider.envKeyName === '') {
    return '无需 API Key，可直接刷新 USD/CNY 汇率';
  }
  return '密钥只读取本机环境变量，不会写入数据库或导出快照';
}

function BaselineMiniChart({ baseline }: { baseline: BaselineCard }) {
  const width = 180;
  const height = 62;
  const padding = 10;
  if (baseline.kind === 'CN_SAVINGS_BOND_5Y') {
    const annualRate = baseline.annualRate ?? baseline.returnRate;
    const days = baseline.days ?? 0;
    const progress = Math.min(Math.max(days / 365, 0), 1);
    const progressX = padding + progress * (width - padding * 2);
    const trendClass = baseline.returnRate >= 0 ? 'positive' : 'negative';

    return (
      <svg className={`baselineSpark bondYieldSpark ${trendClass}`} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${baseline.label} 年化收益折算图`}>
        <title>{baselineDetailText(baseline)}</title>
        <line className="axis" x1={padding} x2={width - padding} y1="44" y2="44" />
        <line className="yieldTrack" x1={padding} x2={width - padding} y1="30" y2="30" />
        <line className="yieldProgress" x1={padding} x2={progressX} y1="30" y2="30" />
        <circle className="point" cx={progressX} cy="30" r="5">
          <title>{`${days} 天 · ${formatPercent(baseline.returnRate)}`}</title>
        </circle>
        <text className="bondRateLabel" x={padding} y="18">{(annualRate * 100).toFixed(2)}%</text>
        <text className="bondDayLabel" x={width - padding} y="54" textAnchor="end">{days} 天</text>
      </svg>
    );
  }

  const startValue = baseline.startValue ?? 0;
  const endValue = baseline.endValue ?? baseline.returnRate;
  const min = Math.min(startValue, endValue);
  const max = Math.max(startValue, endValue);
  const range = Math.max(max - min, 0.0001);
  const yForValue = (value: number) => height - padding - ((value - min) / range) * (height - padding * 2);
  const startY = yForValue(startValue);
  const endY = yForValue(endValue);
  const trendClass = baseline.returnRate >= 0 ? 'positive' : 'negative';
  const startCandleY = Math.min(startY + 6, height - padding - 4);

  return (
    <svg className={`baselineSpark indexKlineSpark ${trendClass}`} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${baseline.label} 区间指数 K 线图`}>
      <title>{baselineDetailText(baseline)}</title>
      <line className="axis" x1={padding} x2={width - padding} y1={height - padding} y2={height - padding} />
      <line className="wick" x1="36" x2="36" y1={startY - 9} y2={startY + 9} />
      <rect className="candle startCandle" x="27" y={startCandleY - 12} width="18" height="12" rx="2" />
      <polyline className="line" fill="none" points={`36,${startY} 90,${(startY + endY) / 2} 144,${endY}`} />
      <line className="wick" x1="144" x2="144" y1={endY - 11} y2={endY + 11} />
      <rect className="candle endCandle" x="135" y={Math.min(endY, startY)} width="18" height={Math.max(Math.abs(endY - startY), 8)} rx="2" />
      <circle className="point" cx={width - padding} cy={endY} r="4">
        <title>{formatPercent(baseline.returnRate)}</title>
      </circle>
    </svg>
  );
}

function BaselineEmptyState() {
  return (
    <article className="baselineCard emptyBaselineCard" title="基准输入会从本地缓存读取；后台任务补齐指数、汇率或国债利率后，这里会显示区间收益和来源。">
      <span>等待基准数据</span>
      <strong>缓存补齐后显示</strong>
      <svg className="baselineSpark empty" viewBox="0 0 180 62" role="img" aria-label="空基准 K 线预览">
        <title>空基准 K 线预览</title>
        <line className="axis" x1="10" x2="170" y1="34" y2="34" />
        <line className="wick" x1="28" x2="152" y1="42" y2="20" />
        <rect className="candle" x="72" y="22" width="36" height="18" rx="3" />
        <circle className="point" cx="152" cy="20" r="4" />
      </svg>
      <p className="baselineMeta">指数、汇率和国债缓存由数据源页或后台任务补齐。</p>
    </article>
  );
}

function baselineCardToneClass(kind: string): string {
  if (kind === 'CSI300') {
    return 'equityBenchmark';
  }
  if (kind === 'SP500') {
    return 'globalBenchmark';
  }
  if (kind === 'CN_SAVINGS_BOND_5Y') {
    return 'fixedIncomeBenchmark';
  }
  return 'dataBenchmark';
}

function baselineVisibleMeta(baseline: BaselineCard): string {
  const source = baseline.source ?? '本地缓存';
  if (baseline.kind === 'CN_SAVINGS_BOND_5Y') {
    const annualRate = baseline.annualRate ?? 0;
    const days = baseline.days ?? 0;
    return `${source} · 年利率 ${(annualRate * 100).toFixed(2)}% · ${days} 天${fallbackSuffix(baseline.rateFallback)}`;
  }
  if (baseline.kind === 'SP500') {
    return `${source} · 指数 ${dateRangeLabel(baseline.startDate, baseline.endDate, baseline.startFallback, baseline.endFallback)} · FX ${dateRangeLabel(baseline.startFxDate, baseline.endFxDate, baseline.startFxFallback, baseline.endFxFallback)}`;
  }
  return `${source} · ${dateRangeLabel(baseline.startDate, baseline.endDate, baseline.startFallback, baseline.endFallback)}`;
}

function baselineDetailText(baseline: BaselineCard): string {
  if (baseline.kind === 'CSI300') {
    return `沪深300 K线详情：起点 ${baseline.startValue ?? '-'}（${dateLabel(baseline.startDate, baseline.startFallback)}），终点 ${baseline.endValue ?? '-'}（${dateLabel(baseline.endDate, baseline.endFallback)}），来源 ${baseline.source ?? '本地缓存'}`;
  }
  if (baseline.kind === 'SP500') {
    return `标普500 K线详情：起点 ${baseline.startValue ?? '-'}（${dateLabel(baseline.startDate, baseline.startFallback)}），终点 ${baseline.endValue ?? '-'}（${dateLabel(baseline.endDate, baseline.endFallback)}），USD/CNY 起点 ${baseline.startFxRate ?? '-'}（${dateLabel(baseline.startFxDate, baseline.startFxFallback)}），终点 ${baseline.endFxRate ?? '-'}（${dateLabel(baseline.endFxDate, baseline.endFxFallback)}），折算为 CNY 基准收益`;
  }
  if (baseline.kind === 'CN_SAVINGS_BOND_5Y') {
    const annualRate = baseline.annualRate ? (baseline.annualRate * 100).toFixed(2) : '0.00';
    const days = baseline.days ?? 0;
    return `国债折算详情：年利率 ${annualRate}%，利率日 ${dateLabel(baseline.rateDate, baseline.rateFallback)}，来源 ${baseline.source ?? '本地缓存'}，天数 ${days}，${annualRate}% × ${days} / 365 = ${formatPercent(baseline.returnRate)}`;
  }
  return `Baseline 详情：${baseline.label}`;
}

function dateRangeLabel(startDate: string | undefined, endDate: string | undefined, startFallback: boolean | undefined, endFallback: boolean | undefined): string {
  if (startDate === undefined && endDate === undefined) {
    return '当前区间';
  }
  return `${dateLabel(startDate, startFallback)} → ${dateLabel(endDate, endFallback)}`;
}

function dateLabel(date: string | undefined, fallback: boolean | undefined): string {
  return `${date ?? '-'}${fallbackSuffix(fallback)}`;
}

function fallbackSuffix(fallback: boolean | undefined): string {
  return fallback === true ? ' · fallback' : '';
}

function eventLabel(type: string): string {
  return (
    {
      opening_position: '期初持仓',
      deposit: '入金',
      withdrawal: '出金',
      buy: '买入',
      sell: '卖出',
      redeem: '赎回',
      valuation: '估值',
      position_reconciliation: '校准快照',
      closed_position_summary: '已清仓汇总'
    }[type] ?? type
  );
}

function eventQualityHint(event: LedgerEventRow): string | undefined {
  if (event.type === 'buy' && event.dataQuality === 'manual_estimate' && event.quantity === undefined) {
    return '缺少成交份额：选择这笔记录后，在修订后份额中补充真实成交份额';
  }
  return undefined;
}

function defaultRevisionReason(event: LedgerEventRow): string {
  if (event.type === 'opening_position' && (event.dataQuality === 'market_value_only' || event.costBasis === undefined)) {
    return '补充历史成本';
  }
  if (event.type === 'buy' && event.dataQuality === 'manual_estimate' && event.quantity === undefined) {
    return '补充真实成交份额';
  }
  return '';
}

function defaultRevisionEvidence(event: LedgerEventRow): string {
  if (event.type === 'opening_position' && (event.dataQuality === 'market_value_only' || event.costBasis === undefined)) {
    return '来源：平台持仓成本或成交记录';
  }
  if (event.type === 'buy' && event.dataQuality === 'manual_estimate' && event.quantity === undefined) {
    return '来源：成交确认或定投扣款记录';
  }
  return '';
}

function ledgerDataQualityLabel(dataQuality: LedgerEventRow['dataQuality']): string {
  const labels: Record<string, string> = {
    exact_history: '完整历史记录',
    opening_cost_known: '已知成本期初持仓',
    market_value_only: '仅知道当前市值',
    manual_estimate: '手动估算待补正',
    reconciled_snapshot: '校准状态锚点'
  };
  return dataQuality === undefined ? '-' : labels[dataQuality] ?? dataQuality;
}

function normalizeRecordRevisionReplacement(replacement: Partial<LedgerEventRow>, targetEvent: LedgerEventRow, targetProduct?: Product): Partial<LedgerEventRow> {
  if (
    (targetEvent.type === 'opening_position' || targetEvent.type === 'position_reconciliation') &&
    targetProduct?.kind === 'cash' &&
    (replacement.marketValue !== undefined || replacement.costBasis !== undefined)
  ) {
    const cashValue = replacement.marketValue ?? replacement.costBasis!;
    return {
      ...replacement,
      marketValue: cashValue,
      costBasis: cashValue,
      dataQuality: targetEvent.type === 'opening_position' ? 'opening_cost_known' : 'reconciled_snapshot'
    };
  }
  if (
    targetEvent.type === 'opening_position' &&
    targetEvent.dataQuality === 'market_value_only' &&
    replacement.dataQuality === undefined &&
    replacement.costBasis !== undefined &&
    Number.isFinite(replacement.costBasis) &&
    replacement.costBasis >= 0
  ) {
    return { ...replacement, dataQuality: 'opening_cost_known' };
  }
  if (
    targetEvent.type === 'buy' &&
    targetEvent.dataQuality === 'manual_estimate' &&
    replacement.dataQuality === undefined &&
    replacement.quantity !== undefined &&
    Number.isFinite(replacement.quantity) &&
    replacement.quantity > 0
  ) {
    return { ...replacement, dataQuality: 'exact_history' };
  }
  return replacement;
}

function defaultRecordEventId(events: LedgerEventRow[], focusedEventId: string | undefined): string {
  const focusedEvent = events.find((event) => event.id === focusedEventId);
  if (focusedEvent) {
    return focusedEvent.id;
  }
  const missingCostEvent = events.find(
    (event) =>
      (event.type === 'opening_position' || event.type === 'position_reconciliation') &&
      (event.costBasis === undefined || event.dataQuality === 'market_value_only')
  );
  return missingCostEvent?.id ?? events[0]?.id ?? '';
}

function formatInputNumber(value: number | undefined): string {
  return value === undefined ? '' : String(value);
}

function calculateNetAmount(amount: number, recordType: string, feeRule: FeeRule, customFeeRate?: number): number {
  if (recordType !== 'buy' || feeRule === 'manual_net') {
    return amount;
  }

  const feeRate = feeRateForRule(feeRule, customFeeRate);
  return amount * (1 - feeRate);
}

function feeRateForRule(feeRule: FeeRule, customFeeRate = 0): number {
  if (feeRule === 'custom_rate') {
    return customFeeRate;
  }
  return feeRule === 'brokerage_0.03%' ? 0.0003 : 0.0012;
}

function isExchangeTradedProduct(product: Product | undefined): boolean {
  return product?.kind === 'stock' || product?.kind === 'exchange_traded_fund';
}

function defaultFeeRuleForProduct(product: Pick<Product, 'accountId' | 'kind' | 'feeRule'> | undefined, accounts: Account[]): FeeRule {
  if (product?.feeRule !== undefined) {
    return product.feeRule;
  }
  const account = accounts.find((candidate) => candidate.id === product?.accountId);
  if (product?.kind === 'stock' || product?.kind === 'exchange_traded_fund') {
    return account?.defaultStockFeeRule ?? account?.defaultFeeRule ?? defaultStockFeeRuleForAccountType(account?.type);
  }
  if (product?.kind === 'off_exchange_fund') {
    return account?.defaultFundFeeRule ?? account?.defaultFeeRule ?? defaultFundFeeRuleForAccountType(account?.type);
  }
  if (product?.kind === 'bank_wealth' || account?.type === 'bank_wealth') {
    return 'manual_net';
  }
  return account?.defaultFundFeeRule ?? account?.defaultFeeRule ?? defaultFundFeeRuleForAccountType(account?.type);
}

function defaultFeeRateForProduct(product: Pick<Product, 'accountId' | 'kind' | 'feeRule' | 'feeRate'> | undefined, accounts: Account[]): number | undefined {
  if (product?.feeRule === 'custom_rate') {
    return product.feeRate;
  }
  const account = accounts.find((candidate) => candidate.id === product?.accountId);
  if (product?.kind === 'stock' || product?.kind === 'exchange_traded_fund') {
    return account?.defaultStockFeeRule === 'custom_rate' ? account.defaultStockFeeRate : undefined;
  }
  if (product?.kind === 'off_exchange_fund') {
    return account?.defaultFundFeeRule === 'custom_rate' ? account.defaultFundFeeRate : undefined;
  }
  return undefined;
}

function estimateQuantity(netAmount: number, price: number): number {
  return price <= 0 ? 0 : roundQuantity(netAmount / price);
}

function formatMaybeNumber(value: number | undefined): string {
  return value === undefined || !Number.isFinite(value) ? '-' : String(value);
}

function numberFromInput(value: string): number {
  return Number(value);
}

function optionalFiniteNumberFromInput(value: string): number | undefined | null {
  const trimmed = value.trim();
  if (trimmed === '') {
    return undefined;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

type DiffKind = 'money' | 'number';
type DiffField = 'amount' | 'quantity' | 'marketValue' | 'costBasis';

interface DiffRow {
  field: DiffField;
  text: string;
}

function buildDiffRows(
  event: LedgerEventRow | undefined,
  fields: Array<[DiffField, string, string, DiffKind]>,
  currency: string | undefined
): DiffRow[] {
  if (!event) {
    return [];
  }

  return fields
    .map(([field, label, nextInput, kind]) => {
      const parsedNextValue = optionalFiniteNumberFromInput(nextInput);
      const previousValue = event[field];
      const nextValue = parsedNextValue === null ? previousValue : parsedNextValue;
      return {
        field,
        text: `${label}：${formatDiffValue(previousValue, kind, currency)} -> ${formatDiffValue(nextValue, kind, currency)}`,
        changed: previousValue !== nextValue
      };
    })
    .filter((row) => row.changed)
    .map(({ field, text }) => ({ field, text }));
}

function formatDiffValue(value: number | undefined, kind: DiffKind, currency: string | undefined): string {
  if (value === undefined) {
    return '-';
  }

  return kind === 'money' ? formatInvestmentAmount(value, currency) : formatMaybeNumber(value);
}

function withEvidence(reason: string, evidence: string): string {
  const trimmedEvidence = evidence.trim();
  return trimmedEvidence === '' ? reason : `${reason}；证据：${trimmedEvidence}`;
}

function formatDashboardBackupStatus(backups: BackupSnapshot[]): string {
  const latestBackup = backups[0];
  if (!latestBackup) {
    return '本地 SQLite · 尚无备份';
  }

  return `本地 SQLite · 最近备份 ${formatBackupDateTime(latestBackup.createdAt)}`;
}

function formatOnboardingBackupStatus(backups: BackupSnapshot[]): string {
  const latestBackup = backups[0];
  if (!latestBackup) {
    return '当前备份状态：尚无备份';
  }

  return `当前备份状态：最近备份 ${formatBackupDateTime(latestBackup.createdAt)}`;
}

function formatBackupDateTime(value: string): string {
  const date = value.slice(0, 10);
  const time = value.slice(11, 16);
  return date === todayIsoDate() ? `今天 ${time}` : `${date} ${time}`;
}

function isValidIsoDate(value: string): boolean {
  if (!isoDatePattern.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isValidAnalysisYear(value: string, asOfDate?: string): boolean {
  return analysisYearError(value, asOfDate) === '';
}

function analysisYearError(value: string, asOfDate?: string): string {
  if (!/^(19|[2-9]\d)\d{2}$/.test(value)) {
    return '请输入有效分析年份';
  }
  if (asOfDate !== undefined && Number(value) > Number(asOfDate.slice(0, 4))) {
    return '请输入不晚于当前年份的分析年份';
  }
  return '';
}

function parseIsoDateListInput(value: string): string[] | null {
  const trimmed = value.trim();
  const dates = trimmed === '' ? [] : trimmed.split(/[\s,，;；]+/);
  return dates.some((date) => !isValidIsoDate(date)) ? null : dates;
}

async function apiFailureStatus(response: Response, fallback: string): Promise<string> {
  const detail = apiFailureDetail(await response.text());
  return detail === '' ? fallback : `${fallback}：${detail}`;
}

async function fetchProductMetadataByCode(code: string): Promise<{ metadata?: ProductMetadata; status: string }> {
  const normalizedCode = code.trim();
  if (normalizedCode === '') {
    return { status: '请先填写产品代码' };
  }

  const response = await fetch(`/api/product-metadata?code=${encodeURIComponent(normalizedCode)}`);
  if (response.ok) {
    const body = (await response.json()) as { metadata?: ProductMetadata };
    if (body.metadata === undefined) {
      return { status: '产品代码查询返回无效' };
    }
    return {
      metadata: body.metadata,
      status: `已根据代码 ${body.metadata.code} 填入 ${body.metadata.name}`
    };
  }
  if (response.status === 404) {
    return { status: '未找到该产品代码，请手动填写名称和类型' };
  }
  return { status: await apiFailureStatus(response, '产品代码查询失败') };
}

async function jsonOr<T>(response: Response, fallback: T): Promise<T> {
  return response.ok ? await response.json() as T : fallback;
}

function apiFailureDetail(bodyText: string): string {
  if (bodyText.includes('"invalid_ledger_event"') && bodyText.includes('"amount"')) {
    return '金额无效';
  }
  if (bodyText.includes('"invalid_ledger_event"') && bodyText.includes('"quantity"')) {
    return '份额无效、超过当前持仓，或被同日校准/未来流水影响';
  }
  if (bodyText.includes('"invalid_ledger_event"') && bodyText.includes('"productId"')) {
    return '产品无效、已关闭、与账户不匹配，或估值前还有待处理现金流';
  }
  if (bodyText.includes('"invalid_ledger_event"') && bodyText.includes('"marketValue"')) {
    return '市值无效';
  }
  if (bodyText.includes('"invalid_ledger_event"') && bodyText.includes('"costBasis"')) {
    return '成本无效';
  }
  if (bodyText.includes('"invalid_ledger_event"') && bodyText.includes('"date"')) {
    return '日期无效';
  }
  if (bodyText.includes('"invalid_ledger_event"') && bodyText.includes('"id"')) {
    return '记录编号已存在，请刷新待确认记录或检查是否已经入账';
  }
  if (bodyText.includes('"invalid_account"') && bodyText.includes('"id"')) {
    return '账户名称不能为空或已存在';
  }
  if (bodyText.includes('"invalid_product"') && bodyText.includes('"id"')) {
    return '产品名称不能为空或已存在';
  }
  if (bodyText.includes('"invalid_product"') && bodyText.includes('"accountId"')) {
    return '账户无效';
  }
  if (bodyText.includes('"invalid_product"') && bodyText.includes('"currency"')) {
    return '产品币种必须和账户币种一致';
  }
  if (bodyText.includes('"product_has_ledger_records"')) {
    return '已有流水记录的产品不能删除，请改为存档';
  }
  if (bodyText.includes('"opening_import_failed"')) {
    return '导入过程中失败，账本未写入任何行，请保留备份并重试';
  }
  if (bodyText.includes('"invalid_recurring_plan"')) {
    return recurringPlanFailureDetail(bodyText);
  }
  return '';
}

function recurringPlanFailureDetail(bodyText: string): string {
  const detailsByField: Record<string, string> = {
    id: '定投计划已存在，请调整频率或先处理原计划',
    productId: '定投产品无效、已关闭或不支持定投',
    accountId: '定投产品与账户不匹配',
    amount: '定投金额无效',
    currency: '定投币种必须和产品币种一致',
    frequency: '定投频率无效',
    nextRunDate: '下次生成日期无效',
    status: '定投状态无效'
  };
  return Object.entries(detailsByField).find(([field]) => bodyText.includes(`"field":"${field}"`))?.[1] ?? '定投计划参数无效';
}

function todayIsoDate(): string {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, '0');
  const day = String(today.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function slugify(value: string): string {
  return value.trim().toLowerCase().replaceAll(/\s+/g, '-');
}

function createClientId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function roundQuantity(value: number): number {
  return Math.round((value + Number.EPSILON) * 1_000_000) / 1_000_000;
}
