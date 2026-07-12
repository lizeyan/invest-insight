import { expect, test, type Page } from '@playwright/test';

const ids = {
  fundAccount: 'full-chain-fund-account',
  brokerAccount: 'full-chain-broker-account',
  fund: 'full-chain-fund',
  etf: 'full-chain-etf',
  stock: 'full-chain-stock',
  wealth: 'full-chain-wealth',
  openingNew: 'full-chain-opening-new',
  csvProduct: 'full-chain-csv',
  closedProduct: 'full-chain-closed'
};

test('local full-chain investment bookkeeping journey works from setup to analysis and operations', async ({ page }) => {
  await page.goto('/', { waitUntil: 'commit' });
  await expect(page.getByRole('heading', { name: '投资总览' })).toBeVisible({ timeout: 30_000 });

  await createAccount(page, ids.fundAccount, 'fund_platform', 'CNY');
  await createAccount(page, ids.brokerAccount, 'brokerage', 'CNY');
  await editAccountFees(page, ids.brokerAccount);

  await openPage(page, 'nav-products', '产品管理');
  await assertAutomaticProductCodeRequired(page, ids.fund, ids.fundAccount);
  await createProduct(page, { name: ids.fund, accountId: ids.fundAccount, kind: 'off_exchange_fund', code: '110020', market: 'CN_FUND', valuation: 'auto' });
  await createProduct(page, { name: ids.etf, accountId: ids.brokerAccount, kind: 'exchange_traded_fund', code: '510300', market: 'SSE', valuation: 'auto' });
  await createProduct(page, { name: ids.stock, accountId: ids.brokerAccount, kind: 'stock', code: '600000', market: 'SSE', valuation: 'auto', feeRule: 'custom_rate', feeRate: '0.025' });
  await createProduct(page, { name: ids.wealth, accountId: ids.fundAccount, kind: 'bank_wealth', market: 'BANK_MANUAL', valuation: 'manual' });
  await expect(page.getByLabel('选中产品操作')).toContainText(`${ids.wealth} · 银行理财 · CNY · 持有中`);

  await importOpeningPositions(page);
  await recordDailyActivity(page);
  await createAndProcessRecurringPlan(page);
  await reviseAndReconcileRecords(page);
  await verifyAnalysisAndSources(page);
  await verifyTaskCenterExports(page);
});

async function openPage(page: Page, testId: string, heading: string) {
  await page.getByTestId(testId).click({ force: true });
  await expect(page.getByRole('heading', { name: heading })).toBeVisible();
}

async function createAccount(page: Page, name: string, type: string, currency: 'CNY' | 'USD') {
  await openPage(page, 'nav-accounts', '账户管理');
  await expect(page.getByText('天天基金 · 基金平台 · CNY')).toBeVisible();
  await page.getByLabel('账户名称').fill(name);
  await page.getByLabel('账户类型').selectOption(type);
  await page.getByLabel('账户币种').selectOption(currency);
  await page.getByRole('button', { name: '创建账户' }).click({ force: true });
  await expect(page.getByText('账户已创建')).toBeVisible();
  await expect(page.getByText(`${name} · ${accountTypeText(type)} · ${currency}`)).toBeVisible();
}

async function editAccountFees(page: Page, name: string) {
  const card = page.locator('.managementSecondaryPanel .recordItem').filter({ hasText: name });
  await card.getByRole('button', { name: '编辑账户' }).click({ force: true });
  await page.getByLabel('基金默认手续费规则').selectOption('manual_net');
  await page.getByLabel('股票/场内默认手续费规则').selectOption('manual_net');
  await page.getByRole('button', { name: '保存账户修改' }).click({ force: true });
  await expect(page.getByText('账户已更新')).toBeVisible();
  await expect(card.getByText(/基金费率 手动净额 · 股票费率 手动净额/)).toBeVisible();
}

async function assertAutomaticProductCodeRequired(page: Page, name: string, accountId: string) {
  await page.getByLabel('产品名称').fill(name);
  await page.getByLabel('产品代码').fill('');
  await page.getByLabel('归属账户').selectOption(accountId);
  await page.getByLabel('产品类型').selectOption('off_exchange_fund');
  await page.getByLabel('估值方式').selectOption('auto');
  await page.getByRole('button', { name: '创建产品' }).click({ force: true });
  await expect(page.getByText('请填写产品代码，或改为手动估值')).toBeVisible();
}

async function createProduct(
  page: Page,
  product: {
    name: string;
    accountId: string;
    kind: string;
    code?: string;
    market: string;
    valuation: 'auto' | 'manual';
    feeRule?: string;
    feeRate?: string;
  }
) {
  await page.getByLabel('产品名称').fill(product.name);
  await page.getByLabel('产品代码').fill(product.code ?? '');
  await page.getByLabel('归属账户').selectOption(product.accountId);
  await page.getByLabel('产品类型').selectOption(product.kind);
  await page.getByLabel('交易市场/渠道').selectOption(product.market);
  await page.getByLabel('估值方式').selectOption(product.valuation);
  if (product.feeRule) {
    await page.getByLabel('产品手续费规则').selectOption(product.feeRule);
  }
  if (product.feeRate) {
    await page.getByLabel('产品自定义费率（%）').fill(product.feeRate);
  }
  await page.getByRole('button', { name: '创建产品' }).click({ force: true });
  await expect(page.getByText('产品已创建')).toBeVisible();
  await page.getByLabel('产品管理账户').selectOption(product.accountId);
  await expect(page.getByLabel('选中产品操作')).toContainText(new RegExp(`${product.name} · .* · CNY · 持有中`));
}

async function importOpeningPositions(page: Page) {
  await openPage(page, 'nav-onboarding', '初始化导入');
  await page.getByLabel('初始化导入使用账户').selectOption(ids.brokerAccount);
  await expect(page.getByLabel('已有账户名称')).toHaveValue(ids.brokerAccount);
  await page.getByLabel('初始化导入使用产品').selectOption(ids.stock);
  await expect(page.getByLabel('已有产品名称')).toHaveValue(ids.stock);
  await expect(page.getByLabel('新产品名称')).toHaveCount(0);
  await page.getByLabel('建账日期').fill('2026-06-15');
  await page.getByLabel('期初份额/数量').fill('100');
  await page.getByLabel('当前市值').fill('');
  await page.getByLabel('期初单位净值').fill('2.5');
  await page.getByLabel('历史成本').fill('200');
  await page.getByRole('button', { name: '导入期初持仓' }).click({ force: true });
  await expect(page.getByText('期初持仓已导入')).toBeVisible();

  await page.getByRole('button', { name: '我只有当前市值' }).click({ force: true });
  await page.getByLabel('初始化导入使用账户').selectOption(ids.fundAccount);
  await page.getByLabel('初始化导入使用产品').selectOption('__new_product__');
  await page.getByLabel('产品名称', { exact: true }).fill(ids.openingNew);
  await page.getByLabel('期初产品代码').fill('000001');
  await page.getByLabel('期初产品估值方式').selectOption('manual');
  await page.getByLabel('当前市值').fill('500');
  await page.getByRole('button', { name: '导入期初持仓' }).click({ force: true });
  await expect(page.getByText('期初持仓已导入')).toBeVisible();

  await page.getByRole('button', { name: '我要批量导入' }).click({ force: true });
  await page.getByLabel('批量粘贴 CSV').fill([
    'accountId,productId,productName,date,currency,quantity,marketValue,costBasis',
    `${ids.fundAccount},${ids.csvProduct},${ids.csvProduct},2026-06-16,CNY,100,120,100`
  ].join('\n'));
  await page.getByRole('button', { name: '预览批量导入' }).click({ force: true });
  await expect(page.getByText('将导入 1 条期初持仓')).toBeVisible();
  await page.getByRole('button', { name: '提交批量导入' }).click({ force: true });
  await expect(page.getByText('批量期初持仓已导入')).toBeVisible();

  await page.getByRole('button', { name: '我要补已清仓收益' }).click({ force: true });
  await page.getByLabel('已清仓归属账户').selectOption(ids.brokerAccount);
  await page.getByLabel('已清仓使用产品').selectOption('__new_product__');
  await page.getByLabel('已清仓产品名称').fill(ids.closedProduct);
  await page.getByLabel('已清仓产品类型').selectOption('stock');
  await page.getByLabel('已清仓币种').selectOption('CNY');
  await page.getByLabel('已清仓到账金额').fill('180');
  await page.getByLabel('已清仓成本').fill('150');
  await page.getByLabel('已清仓日期').fill('2026-06-17');
  await page.getByRole('button', { name: '导入已清仓收益汇总' }).click({ force: true });
  await expect(page.getByText('已清仓收益汇总已导入')).toBeVisible();
  await expect(page.getByLabel('已有已清仓产品名称')).toHaveValue(ids.closedProduct);
}

async function recordDailyActivity(page: Page) {
  await openPage(page, 'nav-quickRecord', '快速记录');
  const quickRecord = page.getByLabel('快速记录指挥区');
  await quickRecord.getByTestId('quick-product-select').selectOption(ids.stock);
  await expect(quickRecord.getByLabel('快速记录产品名称')).toHaveValue(ids.stock);

  await quickRecord.getByLabel('记录日期').fill('2026-06-20');
  await quickRecord.getByLabel('金额', { exact: true }).fill('1000');
  await quickRecord.getByLabel('数量/份额').fill('10');
  await quickRecord.getByTestId('quick-fee-rule-select').selectOption('manual_net');
  await quickRecord.getByRole('button', { name: '保存记录' }).click({ force: true });
  await expect(page.getByText('记录已保存')).toBeVisible();

  await quickRecord.getByRole('button', { name: '卖出/赎回' }).click({ force: true });
  await quickRecord.getByLabel('记录日期').fill('2026-06-21');
  await quickRecord.getByLabel('实际到账金额').fill('300');
  await quickRecord.getByLabel('赎回/卖出份额').fill('2');
  await quickRecord.getByRole('button', { name: '保存记录' }).click({ force: true });
  await expect(page.getByText('记录已保存')).toBeVisible();

  await quickRecord.getByRole('button', { name: '估值' }).click({ force: true });
  await quickRecord.getByLabel('记录日期').fill('2026-06-22');
  await quickRecord.getByLabel('当前市值').fill('1500');
  await expect(page.getByText(/自动核验/)).toBeVisible();
  await page.getByText('我已确认前序现金流已登记').click({ force: true });
  await quickRecord.getByRole('button', { name: '保存记录' }).click({ force: true });
  await expect(page.getByText('记录已保存')).toBeVisible();

  await quickRecord.getByRole('button', { name: '入金' }).click({ force: true });
  await quickRecord.getByRole('combobox', { name: '账户' }).selectOption(ids.brokerAccount);
  await quickRecord.getByLabel('记录日期').fill('2026-06-23');
  await quickRecord.getByLabel('金额', { exact: true }).fill('2000');
  await quickRecord.getByRole('button', { name: '保存记录' }).click({ force: true });
  await expect(page.getByText('记录已保存')).toBeVisible();

  await quickRecord.getByRole('button', { name: '出金' }).click({ force: true });
  await quickRecord.getByRole('combobox', { name: '账户' }).selectOption(ids.brokerAccount);
  await quickRecord.getByLabel('记录日期').fill('2026-06-24');
  await quickRecord.getByLabel('金额', { exact: true }).fill('200');
  await quickRecord.getByRole('button', { name: '保存记录' }).click({ force: true });
  await expect(page.getByText('记录已保存')).toBeVisible();

  await quickRecord.getByRole('button', { name: '买入' }).click({ force: true });
  await quickRecord.getByTestId('quick-product-select').selectOption(ids.wealth);
  await expect(quickRecord.getByLabel('数量/份额')).toHaveCount(0);
  await quickRecord.getByLabel('金额', { exact: true }).fill('800');
  await quickRecord.getByRole('button', { name: '保存记录' }).click({ force: true });
  await expect(page.getByText('记录已保存')).toBeVisible();
}

async function createAndProcessRecurringPlan(page: Page) {
  await openPage(page, 'nav-overview', '投资总览');
  await page.getByTestId('recurring-product-select').selectOption(ids.stock);
  await expect(page.getByLabel('定投产品名称')).toHaveValue(ids.stock);
  await page.getByLabel('定投金额').fill('300');
  await page.getByLabel('定投频率').selectOption('monthly');
  await page.getByLabel('下次生成日期').fill('2026-06-23');
  await page.getByRole('button', { name: '保存定投计划' }).click({ force: true });
  await expect(page.getByText('定投计划已保存')).toBeVisible();

  await openPage(page, 'nav-jobs', '任务中心');
  await page.getByLabel('定投生成日期').fill('2026-06-23');
  await page.getByRole('button', { name: '生成到期定投' }).click({ force: true });
  await expect(page.getByText(/到期定投已生成/)).toBeVisible();
  const pending = page.locator('.pendingEntriesPanel .recordItem').filter({ hasText: ids.stock }).first();
  await expect(pending).toBeVisible();
  await pending.getByRole('button', { name: '确认入账' }).click({ force: true });
  await expect(page.getByText(/定投已确认/)).toBeVisible();
}

async function reviseAndReconcileRecords(page: Page) {
  await openPage(page, 'nav-records', '记录明细');
  await page.getByRole('button', { name: `查看 ${ids.stock}` }).click({ force: true });
  await expect(page.getByTestId('record-product-name').filter({ hasText: ids.stock })).toBeVisible();
  await page.getByRole('button', { name: /选择 opening-/ }).first().click({ force: true });
  await page.getByLabel('修订后成本').fill('210');
  await page.getByLabel('修订原因').fill('full-chain revision');
  await page.getByRole('button', { name: '保存修订' }).click({ force: true });
  await expect(page.getByText('修订已保存')).toBeVisible();

  await page.getByLabel('校准日期').fill('2026-06-24');
  await page.getByLabel('校准份额').fill('120');
  await page.getByLabel('校准市值').fill('1800');
  await page.getByLabel('校准成本').fill('1000');
  await page.getByLabel('校准原因').fill('full-chain reconcile');
  await page.getByRole('button', { name: '保存校准快照' }).click({ force: true });
  await expect(page.getByText('校准快照已保存')).toBeVisible();
}

async function verifyAnalysisAndSources(page: Page) {
  await openPage(page, 'nav-analysis', '收益分析');
  await expect(page.getByText('当前筛选')).toBeVisible();
  await expect(page.getByLabel('分析页核心信号')).toBeVisible();
  await page.getByLabel('排序指标').selectOption('xirr');
  await page.getByLabel('排序指标').selectOption('twr');
  await page.getByLabel('分析时间段').selectOption('specific_year');
  await page.getByRole('textbox', { name: '指定年份' }).fill('2026');
  await page.getByRole('combobox', { name: '资产状态' }).selectOption('open');
  await page.getByRole('combobox', { name: '产品类型' }).selectOption('stock');
  await page.getByRole('combobox', { name: '收益口径' }).selectOption('opening_cost_estimate');
  await expect(page.getByText('当前筛选')).toHaveAttribute('title', /2026 年/);
  await expect(page.getByLabel('收益趋势图')).toBeVisible();

  await openPage(page, 'nav-sources', '数据源');
  await expect(page.getByText('基准数据缓存')).toBeVisible();
  await page.getByRole('button', { name: '刷新真实 Provider' }).click({ force: true });
  await expect(page.getByText(/Provider (已刷新|刷新失败)/)).toBeVisible();
}

async function verifyTaskCenterExports(page: Page) {
  await openPage(page, 'nav-jobs', '任务中心');
  await expect(page.getByRole('heading', { name: '后台任务' })).toBeVisible();
  await expect(page.getByRole('button', { name: '备份数据库' })).toBeVisible();
  await page.getByRole('button', { name: '备份数据库' }).click({ force: true });
  await expect(page.getByText('备份已创建')).toBeVisible();
  await page.getByRole('button', { name: '恢复数据库' }).click({ force: true });
  await expect(page.getByText('数据库已恢复')).toBeVisible();
  await page.getByRole('button', { name: '预览 Codex API' }).click({ force: true });
  await expect(page.getByText('Codex API 快照已读取')).toBeVisible();
  await expect(page.getByText(/API 快照摘要：账户/)).toBeVisible();
  await page.getByRole('button', { name: '导出 PDF' }).click({ force: true });
  await expect(page.getByText('PDF 已生成')).toBeVisible();
}

function accountTypeText(type: string): string {
  return type === 'brokerage' ? '证券账户' : type === 'fund_platform' ? '基金平台' : type;
}
