import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App, PortfolioCompositionChart, resolveOpeningPositionValues } from '../../src/ui/App';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('App shell', () => {
  it('resolves opening-position values when one of quantity or market value is omitted', () => {
    expect(resolveOpeningPositionValues({ usesQuantity: true, quantity: '', marketValue: '300', unitValue: '3' })).toMatchObject({
      quantity: 100,
      marketValue: 300
    });
    expect(resolveOpeningPositionValues({ usesQuantity: true, quantity: '100', marketValue: '', unitValue: '2.5' })).toMatchObject({
      quantity: 100,
      marketValue: 250
    });
  });

  it('renders dashboard summary, next action, data-quality issue, and backup status', async () => {
    const fetchMock = mockFetch({ acceptedRiskCount: 2 });
    const today = testTodayIsoDate();
    const user = userEvent.setup();

    render(<App />);

    expect(await screen.findByRole('heading', { name: '投资总览' })).toBeInTheDocument();
    expect(screen.getAllByText('¥97,511.36').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('XIRR')).toBeInTheDocument();
    expect(screen.getByText('TWR')).toBeInTheDocument();
    expect(screen.getByText('+9.35%')).toBeInTheDocument();
    expect(screen.getByText('确认 1 笔定投')).toBeInTheDocument();
    expect(screen.getByText('缺失成本')).toBeInTheDocument();
    expect(screen.getByText('已接受风险 2 项')).toBeInTheDocument();
    expect(screen.getByText('本地 SQLite · 最近备份 2026-06-18 09:00')).toBeInTheDocument();
    expect(screen.getByLabelText('核心组合指标')).toBeInTheDocument();
    expect(screen.getByLabelText('总览主操作')).toBeInTheDocument();
    expect(screen.getByText('组合总资产')).toBeInTheDocument();
    expect(screen.getByTitle('组合总资产、建账后收益和 XIRR 均来自本地 SQLite 账本的当前派生状态。')).toHaveClass('heroHeadlineMetric');
    expect(screen.getByRole('button', { name: '导入持仓' })).toHaveClass('primaryAction', 'heroAction');
    expect(screen.getByRole('button', { name: '打开任务中心' })).toHaveClass('secondaryAction', 'heroAction');
    expect(screen.getByText('总资产').closest('article')).toHaveClass('heroMetric', 'total');
    expect(screen.getByText('本月收益')).toBeInTheDocument();
    expect(screen.getByText('¥320.00 · +3.20%')).toBeInTheDocument();
    expect(screen.queryByLabelText('快速记录指挥区')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '快速记录' })).toBeInTheDocument();
    expect(screen.getByLabelText('组合资产结构图')).toBeInTheDocument();
    expect(screen.getAllByText('主动基金').length).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledWith(`/api/portfolio/summary?asOfDate=${today}`);
    expect(fetchMock).toHaveBeenCalledWith(`/api/analytics/ranking?period=ytd&asOfDate=${today}`);
    expect(fetchMock).toHaveBeenCalledWith(`/api/analytics/baselines?period=ytd&asOfDate=${today}`);
    expect(fetchMock).toHaveBeenCalledWith(`/api/data-quality/issues?asOfDate=${today}`);
    await user.click(screen.getByRole('button', { name: '处理待办' }));
    expect(await screen.findByRole('heading', { name: '任务中心' })).toBeInTheDocument();
    expect(screen.getByLabelText('备份与导出摘要')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '任务与导出' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '投资总览' }));
    await user.click(await screen.findByRole('button', { name: '处理数据质量' }));
    expect(await screen.findByRole('heading', { name: '任务中心' })).toBeInTheDocument();
    expect(screen.getByText('数据质量事项')).toBeInTheDocument();
  });

  it('moves quick record into a standalone navigation page', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);

    expect(await screen.findByRole('heading', { name: '投资总览' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '快速记录' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '快速记录' }));

    expect(await screen.findByRole('heading', { name: '快速记录', level: 1 })).toBeInTheDocument();
    expect(screen.getByLabelText('快速记录对象')).toBeInTheDocument();
    expect(screen.getByLabelText('快速记录指挥区')).toHaveClass('commandPanel');
  });

  it('keeps quick-record operation details in tooltips instead of visible explanatory copy', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '快速记录' }));

    expect(await screen.findByRole('heading', { name: '快速记录', level: 1 })).toBeInTheDocument();
    expect(screen.queryByText('低频动作不要混进日常记录')).not.toBeInTheDocument();
    expect(screen.queryByText('选对象 · 记金额 · 保存')).not.toBeInTheDocument();
    expect(screen.queryByText('先选记录对象，再选择记录动作；买入、估值和卖出/赎回会写入当前产品，入金和出金只写入账户。')).not.toBeInTheDocument();
    expect(screen.getByTitle('先选记录对象，再选择记录动作；买入、估值和卖出/赎回会写入当前产品，入金和出金只写入账户。')).toBeInTheDocument();
  });

  it('uses a semantic investment-workbench visual system instead of flat action rows', async () => {
    mockFetch();

    render(<App />);

    expect(await screen.findByRole('navigation', { name: '投资记账主导航' })).toHaveClass('sideNav');
    expect(await screen.findByLabelText('投资工作台状态概览')).toBeInTheDocument();
    expect(screen.queryByLabelText('投资工作台视觉系统')).not.toBeInTheDocument();
    expect(screen.getByLabelText('资金状态')).toHaveClass('briefingLane', 'cash');
    expect(screen.getByLabelText('收益状态')).toHaveClass('briefingLane', 'yield');
    expect(screen.getByLabelText('风险状态')).toHaveClass('briefingLane', 'risk');
    expect(screen.getByTitle('资金、收益、风险、基准和数据源使用固定语义色，帮助快速扫视状态。')).toBeInTheDocument();
    expect(screen.getByLabelText('账户现金流动作')).toHaveClass('actionGroup', 'cash');
    expect(screen.getByLabelText('产品交易动作')).toHaveClass('actionGroup', 'trade');
    expect(screen.getByLabelText('估值更新动作')).toHaveClass('actionGroup', 'valuation');
    expect(screen.getByRole('button', { name: '入金' })).toHaveClass('cashCommand');
    expect(screen.getByRole('button', { name: '卖出/赎回' })).toHaveClass('sellCommand');
    expect(screen.getByRole('button', { name: '买入' })).toHaveClass('dominantAction');
    expect(screen.getByRole('button', { name: '估值' })).toHaveClass('valuationAction');
    expect(screen.getByRole('button', { name: '保存记录' })).toHaveClass('saveCommand');
  });

  it('adds visual hierarchy through status gauges and priority-sized commands', async () => {
    mockFetch();

    render(<App />);

    expect(await screen.findByLabelText('投资工作台状态概览')).toHaveClass('briefingBoard', 'portfolioPulseBoard');
    expect(screen.getByLabelText('资金状态仪表')).toHaveClass('miniGauge', 'cashGauge');
    expect(screen.getByLabelText('收益状态仪表')).toHaveClass('miniGauge', 'yieldGauge');
    expect(screen.getByLabelText('风险状态仪表')).toHaveClass('miniGauge', 'riskGauge');
    expect(screen.getByLabelText('基准状态仪表')).toHaveClass('miniGauge', 'benchmarkGauge');
    expect(screen.getByRole('button', { name: '买入' })).toHaveClass('heroCommandButton', 'primaryCommandButton');
    expect(screen.getByRole('button', { name: '卖出/赎回' })).toHaveClass('heroCommandButton', 'dangerCommandButton');
    expect(screen.getByRole('button', { name: '估值' })).toHaveClass('heroCommandButton', 'quietCommandButton');
    expect(screen.queryByText('资金、收益、风险、基准和数据源使用固定语义色')).not.toBeInTheDocument();
  });

  it('uses distinct metric visualizations for dashboard money, cash, profit, XIRR, and TWR', async () => {
    mockFetch();

    render(<App />);

    expect(await screen.findByLabelText('总资产趋势微图')).toHaveClass('metricGlyph', 'assetGlyph');
    expect(screen.getByLabelText('账户现金流动性环')).toHaveClass('metricGlyph', 'cashGlyph');
    expect(screen.getByLabelText('建账后收益脉冲图')).toHaveClass('metricGlyph', 'profitGlyph');
    expect(screen.getByLabelText('XIRR 年化仪表')).toHaveClass('metricGlyph', 'xirrGlyph');
    expect(screen.getByLabelText('TWR 对比仪表')).toHaveClass('metricGlyph', 'twrGlyph');
    expect(screen.queryByLabelText('总资产柱状图')).not.toBeInTheDocument();
  });

  it('frames quick record as a focused command workspace with selected target context', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);

    const focusCard = await screen.findByLabelText('快速记录焦点卡');
    expect(focusCard).toHaveClass('quickFocusCard', 'buy');
    expect(within(focusCard).getByText('买入')).toBeInTheDocument();
    expect(within(focusCard).getByText('易方达沪深300ETF联接')).toBeInTheDocument();
    expect(screen.getByLabelText('快速记录内容区')).toHaveClass('quickRecordWorkspace');
    await user.click(screen.getByRole('button', { name: '估值' }));
    expect(screen.getByLabelText('快速记录焦点卡')).toHaveClass('quickFocusCard', 'valuation');
    expect(within(screen.getByLabelText('快速记录焦点卡')).getByText('估值')).toBeInTheDocument();
  });

  it('turns the portfolio composition into an interactive allocation chart', async () => {
    mockFetch({
      ranking: [
        { productId: 'active-fund', productName: '主动基金', status: 'open', currency: 'CNY', kind: 'off_exchange_fund', profit: 200, returnRate: 0.2, marketValue: 1200 },
        { productId: 'bond-fund', productName: '稳健债基', status: 'open', currency: 'CNY', kind: 'off_exchange_fund', profit: 20, returnRate: 0.02, marketValue: 800 }
      ]
    });

    render(<App />);

    const compositionChart = await screen.findByLabelText('组合资产结构图');
    expect(compositionChart).toHaveClass('interactiveCompositionChart', 'allocationDonut');
    expect(screen.getByLabelText('组合资产结构交互环图')).toBeInTheDocument();
    expect(screen.getByLabelText('资产结构当前读数')).toHaveClass('compositionCenter', 'chartReadout');
    expect(screen.getAllByLabelText('资产结构占比条')).toHaveLength(2);
    fireEvent.focus(screen.getByLabelText('主动基金 资产结构切片'));
    expect(screen.getByText('当前结构 主动基金 · ¥1,200.00 · 60.0%')).toBeInTheDocument();
    fireEvent.mouseEnter(screen.getByLabelText('稳健债基 资产结构切片'));
    expect(screen.getByText('当前结构 稳健债基 · ¥800.00 · 40.0%')).toBeInTheDocument();
  });

  it('keeps baseline calculation details in tooltips while showing compact visual source cards', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '收益分析' }));

    expect(screen.queryByText('Return Analysis')).not.toBeInTheDocument();
    expect(screen.getByLabelText('分析页核心信号')).toBeInTheDocument();
    expect(screen.getByText('资产 1')).toBeInTheDocument();
    expect(screen.getByText('基准 3')).toBeInTheDocument();
    expect(screen.getByLabelText('分析条件指挥台')).toHaveClass('analysisControlDeck');
    expect(screen.getByLabelText('分析时间段').closest('label')).toHaveClass('primaryFilter');
    expect(screen.getByLabelText('币种').closest('label')).toHaveClass('secondaryFilter');
    expect(screen.getByText('收益工作台')).toBeInTheDocument();
    expect(screen.getByLabelText('收益分析工作台')).toHaveClass('analysisWorkbench');
    const csi300Card = (await screen.findByText('沪深300 基准')).closest('article');
    const sp500Card = screen.getByText('标普500 基准').closest('article');
    expect(csi300Card).not.toBeNull();
    expect(sp500Card).not.toBeNull();
    expect(csi300Card).toHaveAttribute('title', expect.stringContaining('沪深300 K线详情'));
    expect(sp500Card).toHaveAttribute('title', expect.stringContaining('标普500 K线详情'));
    expect(within(csi300Card as HTMLElement).queryByText(/沪深300 K线详情/, { selector: 'p' })).not.toBeInTheDocument();
    expect(within(sp500Card as HTMLElement).queryByText(/标普500 K线详情/, { selector: 'p' })).not.toBeInTheDocument();
    expect(within(csi300Card as HTMLElement).getByLabelText('沪深300 基准 区间指数 K 线图')).toBeInTheDocument();
    expect(within(csi300Card as HTMLElement).getByText('fixture · 2026-01-01 → 2026-06-18')).toBeInTheDocument();
    expect(within(sp500Card as HTMLElement).getByText('fixture · 指数 2026-01-01 → 2026-06-18 · FX 2026-01-01 → 2026-06-18')).toBeInTheDocument();
    expect(screen.getByText('储蓄国债基准')).toBeInTheDocument();
    expect(screen.getByLabelText('储蓄国债基准 年化收益折算图')).toBeInTheDocument();
    expect(screen.getByText('fixture · 年利率 1.70% · 168 天 · fallback')).toBeInTheDocument();
    expect(screen.queryByText('1.70% × 168 / 365 = +0.78%')).not.toBeInTheDocument();
    expect(screen.getByText('储蓄国债基准').closest('article')).toHaveAttribute('title', expect.stringContaining('1.70% × 168 / 365 = +0.78%'));
  });

  it('classifies analysis charts by the financial question they answer', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '收益分析' }));

    expect(await screen.findByLabelText('基准数字和来源')).toHaveClass('baselineGallery');
    expect(screen.getByLabelText('资产收益率-金额-规模矩阵')).toHaveClass('interactiveBubbleMap', 'quadrantReturnMap');
    expect(screen.getByLabelText('收益趋势图')).toHaveClass('timeSeriesExplorer');
    expect(screen.getByLabelText('期间收益-净入金交互时间轴')).toHaveClass('comboChart', 'cashFlowTimeline');
    expect(screen.getByText('沪深300 基准').closest('article')).toHaveClass('equityBenchmark');
    expect(screen.getByText('标普500 基准').closest('article')).toHaveClass('globalBenchmark');
    expect(screen.getByText('储蓄国债基准').closest('article')).toHaveClass('fixedIncomeBenchmark');
  });

  it('uses visual chart empty states instead of plain empty analysis blocks', async () => {
    mockFetch({ ranking: [], baselines: [], omitInitialTimeSeries: true });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '收益分析' }));

    expect(await screen.findByLabelText('空基准 K 线预览')).toBeInTheDocument();
    expect(screen.getByLabelText('空排行收益矩阵')).toBeInTheDocument();
    expect(screen.getByLabelText('空趋势折线图')).toBeInTheDocument();
    expect(screen.getByText('暂无排行数据')).toHaveClass('emptyStateTitle');
    expect(screen.getByText('暂无趋势数据')).toHaveClass('emptyStateTitle');
    expect(screen.getByText('暂无期间明细')).toBeInTheDocument();
  });

  it('shows when no local database backup exists on the dashboard', async () => {
    mockFetch({ backups: [] });

    render(<App />);

    expect(await screen.findByRole('heading', { name: '投资总览' })).toBeInTheDocument();
    expect(screen.getByText('本地 SQLite · 尚无备份')).toBeInTheDocument();
  });

  it('defaults accepted risk count to zero when the data-quality API omits it', async () => {
    mockFetch({ omitAcceptedRiskCount: true });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '收益分析' }));

    expect(screen.queryByText(/已接受风险仍影响本页分析和导出/)).not.toBeInTheDocument();
  });

  it('shows an explicit empty composition state when ranking has no market values', async () => {
    mockFetch({ ranking: [] });

    render(<App />);

    expect(await screen.findByLabelText('组合资产结构图')).toBeInTheDocument();
    expect(screen.getAllByText('暂无持仓结构').length).toBeGreaterThan(0);
  });

  it('turns the first-use dashboard into a designed onboarding launchpad', async () => {
    mockFetch({
      products: [],
      ranking: [],
      summary: { onboardingProgress: { confirmedProducts: 0, totalProducts: 0, percent: 0 }, dataQualityIssues: [], nextActions: [] }
    });

    render(<App />);

    expect(await screen.findByLabelText('首次建账启动台')).toHaveClass('emptyOnboardingLaunchpad');
    expect(screen.getByLabelText('首次建账路径')).toHaveClass('emptyJourneyRail');
    expect(screen.getByLabelText('步骤：导入账户和产品')).toHaveClass('launchStep', 'accountStep');
    expect(screen.getByLabelText('步骤：登记期初持仓')).toHaveClass('launchStep', 'positionStep');
    expect(screen.getByLabelText('步骤：开始日常记录')).toHaveClass('launchStep', 'recordStep');
    expect(screen.getByRole('button', { name: '开始初始化导入' })).toHaveClass('primaryAction');
    expect(screen.queryByText('资金、收益、风险、基准和数据源使用固定语义色')).not.toBeInTheDocument();
  });

  it('uses product ids in the composition chart when ranking names are absent', async () => {
    mockFetch({
      ranking: [
        { productId: 'stock-001', status: 'open', profit: 100, marketValue: 2400 },
        { productId: 'zero-value', status: 'open', profit: 0, marketValue: 0 }
      ]
    });

    render(<App />);

    expect(await screen.findByLabelText('组合资产结构图')).toBeInTheDocument();
    expect(screen.getAllByText('stock-001').length).toBeGreaterThan(0);
    expect(screen.queryByText('zero-value')).not.toBeInTheDocument();
  });

  it('keeps the allocation chart readable when the active slice disappears', () => {
    const { rerender } = render(
      <PortfolioCompositionChart
        items={[
          { label: '主动基金', value: 1200, displayValue: '¥1,200.00', className: 'tone1' },
          { label: '稳健债基', value: 800, displayValue: '¥800.00', className: 'tone2' }
        ]}
      />
    );

    fireEvent.focus(screen.getByLabelText('主动基金 资产结构切片'));
    rerender(
      <PortfolioCompositionChart
        items={[{ label: '稳健债基', value: 800, displayValue: '¥800.00', className: 'tone2' }]}
      />
    );

    expect(screen.getByText('当前结构 稳健债基 · ¥800.00 · 100.0%')).toBeInTheDocument();
  });

  it('styles negative dashboard return metrics without changing displayed values', async () => {
    mockFetch({ summary: { totalProfit: -120, xirr: -0.03, twr: -0.02 } });

    render(<App />);

    expect(await screen.findByText('¥-120.00')).toBeInTheDocument();
    expect(screen.getByText('-3.00%')).toBeInTheDocument();
    expect(screen.getByText('-2.00%')).toBeInTheDocument();
    expect(screen.getByLabelText('建账后收益脉冲图')).toHaveClass('negative');
  });

  it('defaults missing dashboard XIRR and TWR to zero for populated portfolios', async () => {
    mockFetch({
      summary: {
        currentMonthProfit: undefined as unknown as number,
        currentMonthReturnRate: undefined as unknown as number,
        xirr: undefined as unknown as number,
        twr: undefined as unknown as number
      }
    });

    render(<App />);

    expect(await screen.findByLabelText('核心组合指标')).toBeInTheDocument();
    expect(screen.getByText('¥0.00 · +0.00%')).toBeInTheDocument();
    expect(screen.getAllByText('+0.00%').length).toBeGreaterThanOrEqual(2);
  });

  it('formats same-day dashboard backups as today', async () => {
    mockFetch({ backups: [{ id: 'backup-today', createdAt: `${testTodayIsoDate()}T08:30:00.000Z`, status: 'available' }] });

    render(<App />);

    expect(await screen.findByRole('heading', { name: '投资总览' })).toBeInTheDocument();
    expect(screen.getByText('本地 SQLite · 最近备份 今天 08:30')).toBeInTheDocument();
  });

  it('renders a dash instead of technical text for invalid money or return values', async () => {
    mockFetch({
      summary: {
        totalMarketValue: Number.NaN,
        xirr: 'not-a-return' as unknown as number,
        twr: 'not-a-return' as unknown as number,
        currentMonthReturnRate: 'not-a-return' as unknown as number
      }
    });

    render(<App />);

    expect(await screen.findByRole('heading', { name: '投资总览' })).toBeInTheDocument();
    expect(screen.getAllByText('-').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
  });

  it('shows record details with open products before redeemed products', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));

    await waitFor(() => expect(screen.getByText('当前持仓优先')).toBeInTheDocument());
    const productNames = screen.getAllByTestId('record-product-name').map((node) => node.textContent);

    expect(productNames).toEqual(['易方达沪深300ETF联接', '已赎回短债基金']);
    expect(screen.getByText('先在操作明细中选择某一笔既有操作，再在修订工作区保存修订。')).toBeInTheDocument();
    expect(screen.getByText('账户现金流')).toBeInTheDocument();
    expect(screen.getByText('deposit-fund · 入金')).toBeInTheDocument();
    expect(screen.getByText('withdraw-fund · 出金')).toBeInTheDocument();
  });

  it('keeps product record actions in a single compact row without repeating product ids', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));

    const productCard = await screen.findByLabelText('产品 易方达沪深300ETF联接');
    const actionRow = within(productCard).getByLabelText('易方达沪深300ETF联接 记录入口');
    expect(actionRow).toHaveClass('compactActionRow', 'singleLineActionRow');
    expect(within(actionRow).getByText('查看')).toBeInTheDocument();
    expect(within(actionRow).getByRole('button', { name: '买入' })).toBeInTheDocument();
    expect(within(actionRow).getByRole('button', { name: '卖出' })).toBeInTheDocument();
    expect(within(actionRow).getByRole('button', { name: '估值' })).toBeInTheDocument();
    expect(within(actionRow).getByText('查看')).not.toHaveTextContent('fund-001');
    expect(within(actionRow).getByText('查看')).not.toHaveTextContent('易方达');
  });

  it('shows archived products in record details without new operation actions', async () => {
    mockFetch({
      products: [
        { id: 'archived-fund', accountId: 'fund-account', name: '存档基金', kind: 'off_exchange_fund', currency: 'CNY', status: 'open', archived: true }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));

    const productCard = await screen.findByLabelText('产品 存档基金');
    expect(productCard).toHaveTextContent('已存档排后');
    expect(within(productCard).queryByRole('button', { name: '买入' })).not.toBeInTheDocument();
    expect(within(productCard).queryByRole('button', { name: '卖出' })).not.toBeInTheDocument();
    expect(within(productCard).queryByRole('button', { name: '估值' })).not.toBeInTheDocument();
  });

  it('only shows account cash flows for the selected product account', async () => {
    mockFetch({
      accountCashFlowsResponse: Promise.resolve(response({
        events: [
          { id: 'deposit-fund-account', date: '2026-06-18', type: 'deposit', accountId: 'fund-account', currency: 'CNY', amount: 5000 },
          { id: 'deposit-broker-account', date: '2026-06-18', type: 'deposit', accountId: 'broker', currency: 'CNY', amount: 5000 }
        ]
      }))
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));

    expect(await screen.findByText('deposit-fund-account · 入金')).toBeInTheDocument();
    expect(screen.queryByText('deposit-broker-account · 入金')).not.toBeInTheDocument();
    expect(screen.getByText('账户现金流 1')).toBeInTheDocument();
  });

  it('presents record details as a revision workbench with status lanes and selected product context', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));

    expect(await screen.findByLabelText('记录工作台状态')).toHaveClass('recordStatusBoard');
    expect(screen.getByLabelText('产品范围')).toHaveClass('recordSummaryLane', 'product');
    expect(screen.getByText('产品 2')).toBeInTheDocument();
    expect(screen.getByText('当前持仓 1 · 已赎回 1')).toBeInTheDocument();
    expect(screen.getByLabelText('操作范围')).toHaveClass('recordSummaryLane', 'operation');
    expect(screen.getByText('操作 3')).toBeInTheDocument();
    expect(screen.getByText('账户现金流 2')).toBeInTheDocument();
    expect(screen.getByLabelText('修订范围')).toHaveClass('recordSummaryLane', 'revision');
    expect(await screen.findByText('修订历史 1')).toBeInTheDocument();
    expect(screen.getByLabelText('备份状态')).toHaveClass('recordSummaryLane', 'backup');
    expect(screen.getByText('最近备份 2026-06-18 09:00')).toBeInTheDocument();
    expect(screen.getByLabelText('产品记录选择区')).toHaveClass('productSelectorPanel');
    expect(screen.getByLabelText('记录明细工作区')).toHaveClass('recordWorkbench');
    expect(screen.getByLabelText('产品 易方达沪深300ETF联接')).toHaveClass('selectedProduct');
  });

  it('keeps record details usable before any product has been created', async () => {
    mockFetch({
      products: [],
      summary: { onboardingProgress: { confirmedProducts: 0, totalProducts: 0, percent: 0 }, dataQualityIssues: [], nextActions: [] }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));

    expect(await screen.findByRole('heading', { name: '记录明细' })).toBeInTheDocument();
    expect(screen.getByText('暂无产品，先到初始化导入创建账户和期初持仓。')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '去初始化导入' }));
    expect(await screen.findByRole('heading', { name: '初始化导入' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '记录明细' }));
    await user.click(screen.getByRole('button', { name: '保存校准快照' }));
    expect(await screen.findByText('请先创建或选择产品')).toBeInTheDocument();
  });

  it('allows account cash-flow records to be selected and revised', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.click(await screen.findByRole('button', { name: '选择 deposit-fund' }));

    expect(screen.getByText('当前选中：deposit-fund · 入金')).toBeInTheDocument();
    expect(screen.queryByLabelText('修订后份额')).not.toBeInTheDocument();
    await user.clear(screen.getByLabelText('修订后金额'));
    await user.type(screen.getByLabelText('修订后金额'), '5200');
    await user.clear(screen.getByLabelText('修订原因'));
    await user.type(screen.getByLabelText('修订原因'), '银行流水补正');
    await user.click(screen.getByRole('button', { name: '保存修订' }));

    expect(await screen.findByText('修订已保存')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events/deposit-fund',
      expect.objectContaining({
        method: 'PATCH',
        body: expect.stringContaining('"amount":5200')
      })
    );
  });

  it('explains product selection and revision prerequisites without inert action buttons', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));

    expect(await screen.findByRole('button', { name: '查看 fund-001' })).toHaveAttribute('title', '查看该产品的全部操作明细；当前持仓产品排在前面');
    expect(screen.getByText('先在操作明细中选择某一笔既有操作，再在修订工作区保存修订。')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '选择记录后修订' })).not.toBeInTheDocument();
  });

  it('surfaces concise safety cues before revision and calibration submissions', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));

    expect(await screen.findByText('状态锚点，不是收益')).toBeInTheDocument();
    expect(screen.getByText('重放校验')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '保存修订' })).toHaveAttribute(
      'title',
      '保存修订历史，从被修订日期起重算后续状态，并校验后续卖出/赎回是否超出持仓'
    );
    expect(screen.getByRole('button', { name: '保存校准快照' })).toHaveAttribute(
      'title',
      '创建 position_reconciliation 状态锚点；不会把校准差额计为投资收益，会校验后续卖出/赎回是否超出持仓'
    );
  });

  it('shows currency, data quality, and reasons in product operation details', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));

    await waitFor(() => expect(screen.getAllByText(/open-fund · 期初持仓/).length).toBeGreaterThan(0));
    expect(screen.getByText(/币种 CNY · 数据质量 已知成本期初持仓 · 原因 -/)).toHaveAttribute('title', 'dataQuality=opening_cost_known');
    expect(screen.getByText(/buy-more · 买入/)).toBeInTheDocument();
    expect(screen.getByText(/币种 CNY · 数据质量 手动估算待补正 · 原因 定投确认/)).toHaveAttribute('title', 'dataQuality=manual_estimate');
    expect(screen.queryByText(/数据质量 opening_cost_known/)).not.toBeInTheDocument();
    expect(screen.queryByText(/数据质量 manual_estimate/)).not.toBeInTheDocument();
  });

  it('shows original-currency amounts in USD product operation details and revision context', async () => {
    mockFetch({
      products: [
        { id: 'usd-fund', accountId: 'usd-account', name: '美元基金', kind: 'off_exchange_fund', currency: 'USD', status: 'open' }
      ],
      productEventsByProduct: {
        'usd-fund': [
          {
            id: 'usd-open',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'usd-account',
            productId: 'usd-fund',
            currency: 'USD',
            quantity: 10,
            marketValue: 1200,
            costBasis: 1000,
            dataQuality: 'opening_cost_known'
          },
          {
            id: 'usd-buy',
            date: '2026-06-19',
            type: 'buy',
            accountId: 'usd-account',
            productId: 'usd-fund',
            currency: 'USD',
            amount: 100,
            quantity: 0.8,
            dataQuality: 'exact_history'
          }
        ]
      }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.click(await screen.findByRole('button', { name: '查看 usd-fund' }));

    expect(await screen.findByText(/金额 - · 份额 10 · 市值 USD \$1,200\.00 · 成本 USD \$1,000\.00 · 币种 USD/)).toBeInTheDocument();
    expect(screen.getByText(/金额 USD \$100\.00 · 份额 0\.8 · 市值 - · 成本 - · 币种 USD/)).toBeInTheDocument();
    expect(screen.queryByText(/市值 ¥1,200\.00 · 成本 ¥1,000\.00 · 币种 USD/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '选择 usd-buy' }));

    expect(await screen.findByText(/原金额 USD \$100\.00，原份额 0\.8，原市值 -，原成本 -/)).toBeInTheDocument();
    await user.clear(screen.getByLabelText('修订后金额'));
    await user.type(screen.getByLabelText('修订后金额'), '110');
    expect(screen.getByText('金额：USD $100.00 -> USD $110.00')).toBeInTheDocument();
  });

  it('falls back to raw labels for unknown record data-quality markers', async () => {
    mockFetch({
      productEventsResponse: Promise.resolve(response({
        events: [
          {
            id: 'unknown-quality-event',
            date: '2026-06-20',
            type: 'manual_note',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            dataQuality: 'provider_imported'
          }
        ]
      }))
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));

    expect(await screen.findByText(/数据质量 provider_imported/)).toHaveAttribute('title', 'dataQuality=provider_imported');
  });

  it('flags amount-only recurring buys in record details so users can add the missing quantity', async () => {
    mockFetch({
      productEventsResponse: Promise.resolve(response({
        events: [
          {
            id: 'recurring-buy-missing-quantity',
            date: '2026-06-19',
            type: 'buy',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            amount: 1000,
            dataQuality: 'manual_estimate',
            reason: '定投确认'
          }
        ]
      }))
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));

    await waitFor(() => expect(screen.getAllByText(/recurring-buy-missing-quantity · 买入/).length).toBeGreaterThan(0));
    expect(screen.getByText('缺少成交份额：选择这笔记录后，在修订后份额中补充真实成交份额')).toBeInTheDocument();
  });

  it('updates record-detail data quality immediately after revising an estimated buy quantity', async () => {
    mockFetch({
      productEventsResponse: Promise.resolve(response({
        events: [
          {
            id: 'recurring-buy-missing-quantity',
            date: '2026-06-19',
            type: 'buy',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            amount: 1000,
            dataQuality: 'manual_estimate',
            reason: '定投确认'
          }
        ]
      }))
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.click(await screen.findByRole('button', { name: '选择 recurring-buy-missing-quantity' }));
    await user.clear(await screen.findByLabelText('修订后份额'));
    await user.type(screen.getByLabelText('修订后份额'), '952.38');
    await user.clear(screen.getByLabelText('修订原因'));
    await user.type(screen.getByLabelText('修订原因'), '补充真实成交份额');
    await user.click(screen.getByRole('button', { name: '保存修订' }));

    expect(await screen.findByText('修订已保存')).toBeInTheDocument();
    expect(screen.getAllByText(/份额 952.38/).length).toBeGreaterThan(0);
    expect(screen.getByText(/数据质量 完整历史记录/)).toBeInTheDocument();
    expect(screen.queryByText('缺少成交份额：选择这笔记录后，在修订后份额中补充真实成交份额')).not.toBeInTheDocument();
  });

  it('updates record-detail data quality immediately after revising a market-value-only opening cost', async () => {
    mockFetch({
      productEventsResponse: Promise.resolve(response({
        events: [
          {
            id: 'market-only-open',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            quantity: 100,
            marketValue: 3000,
            dataQuality: 'market_value_only'
          }
        ]
      }))
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.click(await screen.findByRole('button', { name: '选择 market-only-open' }));
    await user.clear(await screen.findByLabelText('修订后成本'));
    await user.type(screen.getByLabelText('修订后成本'), '2600');
    expect(screen.getByLabelText('修订原因')).toHaveValue('补充历史成本');
    expect(screen.getByLabelText('修订证据备注')).toHaveValue('来源：平台持仓成本或成交记录');
    await user.click(screen.getByRole('button', { name: '保存修订' }));

    expect(await screen.findByText('修订已保存')).toBeInTheDocument();
    expect(screen.getAllByText(/成本 ¥2,600.00/).length).toBeGreaterThan(0);
    expect(screen.getByText(/数据质量 已知成本期初持仓/)).toBeInTheDocument();
  });

  it('refreshes default revision reason when switching between data-quality records', async () => {
    mockFetch({
      productEventsResponse: Promise.resolve(response({
        events: [
          {
            id: 'market-only-open',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            quantity: 100,
            marketValue: 3000,
            dataQuality: 'market_value_only'
          },
          {
            id: 'recurring-buy-missing-quantity',
            date: '2026-06-19',
            type: 'buy',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            amount: 1000,
            dataQuality: 'manual_estimate',
            reason: '定投确认'
          }
        ]
      }))
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.click(await screen.findByRole('button', { name: '选择 market-only-open' }));

    expect(await screen.findByLabelText('修订原因')).toHaveValue('补充历史成本');
    expect(screen.getByLabelText('修订证据备注')).toHaveValue('来源：平台持仓成本或成交记录');

    await user.click(screen.getByRole('button', { name: '选择 recurring-buy-missing-quantity' }));

    expect(await screen.findByLabelText('修订原因')).toHaveValue('补充真实成交份额');
    expect(screen.getByLabelText('修订证据备注')).toHaveValue('来源：成交确认或定投扣款记录');
  });

  it('loads product events and revises a selected existing operation from record details', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.click(await screen.findByRole('button', { name: '选择 open-fund' }));
    await user.clear(await screen.findByLabelText('修订后金额'));
    await user.type(screen.getByLabelText('修订后金额'), '100');
    await user.clear(screen.getByLabelText('修订后份额'));
    await user.type(screen.getByLabelText('修订后份额'), '80');
    await user.clear(screen.getByLabelText('修订后市值'));
    await user.type(screen.getByLabelText('修订后市值'), '99000');
    await user.clear(await screen.findByLabelText('修订后成本'));
    await user.type(screen.getByLabelText('修订后成本'), '89000');
    await user.clear(screen.getByLabelText('修订原因'));
    await user.type(screen.getByLabelText('修订原因'), '期初成本录错');
    await user.type(screen.getByLabelText('修订证据备注'), '截图编号 R-001');
    expect(screen.getByText('成本：¥88,000.00 -> ¥89,000.00')).toBeInTheDocument();
    expect(screen.getByText('市值：¥97,511.36 -> ¥99,000.00')).toBeInTheDocument();
    expect(screen.getAllByTestId('revision-diff-row')).toHaveLength(4);
    await user.clear(screen.getByLabelText('修订原因'));
    await user.type(screen.getByLabelText('修订原因'), '本次修订即时显示');
    await user.click(screen.getByRole('button', { name: '保存修订' }));

    expect(await screen.findByText('修订已保存')).toBeInTheDocument();
    expect(await screen.findByText('修订历史 · 本次修订即时显示；证据：截图编号 R-001')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products/fund-001/ledger-events',
      expect.objectContaining({ method: 'GET' })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events/open-fund',
      expect.objectContaining({
        method: 'PATCH',
        body: expect.stringContaining('"costBasis":89000')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events/open-fund',
      expect.objectContaining({
        body: expect.stringContaining('本次修订即时显示')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events/open-fund',
      expect.objectContaining({
        body: expect.stringContaining('截图编号 R-001')
      })
    );
  });

  it('does not rewrite blank non-applicable revision fields as zero', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.click(await screen.findByRole('button', { name: '选择 open-fund' }));
    expect(await screen.findByLabelText('修订后金额')).toHaveValue('');
    await user.clear(screen.getByLabelText('修订后成本'));
    await user.type(screen.getByLabelText('修订后成本'), '89000');
    expect(screen.queryByText('金额：- -> ¥0.00')).not.toBeInTheDocument();
    await user.clear(screen.getByLabelText('修订原因'));
    await user.type(screen.getByLabelText('修订原因'), '只修正成本');
    await user.click(screen.getByRole('button', { name: '保存修订' }));

    expect(await screen.findByText('修订已保存')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events/open-fund',
      expect.objectContaining({
        method: 'PATCH',
        body: expect.stringContaining('"costBasis":89000')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events/open-fund',
      expect.objectContaining({
        body: expect.not.stringContaining('"amount":0')
      })
    );
  });

  it('blocks revision saving with invalid numeric fields', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.click(await screen.findByRole('button', { name: '选择 open-fund' }));
    await user.clear(await screen.findByLabelText('修订后成本'));
    await user.type(screen.getByLabelText('修订后成本'), 'abc');
    await user.clear(screen.getByLabelText('修订原因'));
    await user.type(screen.getByLabelText('修订原因'), '成本录错');
    await user.click(screen.getByRole('button', { name: '保存修订' }));

    expect(await screen.findByText('请输入有效修订后成本')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/ledger-events/open-fund', expect.objectContaining({ method: 'PATCH' }));
  });

  it('surfaces server quantity validation details when revision saving fails', async () => {
    mockFetch({ revisionError: { error: 'invalid_ledger_event', field: 'quantity' } });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.click(await screen.findByRole('button', { name: '选择 open-fund' }));
    await user.clear(screen.getByLabelText('修订原因'));
    await user.type(screen.getByLabelText('修订原因'), '份额录错');
    await user.click(screen.getByRole('button', { name: '保存修订' }));

    expect(await screen.findByText('修订失败：份额无效、超过当前持仓，或被同日校准/未来流水影响')).toBeInTheDocument();
  });

  it('requires explicit reasons before revision and calibration are saved', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.click(await screen.findByRole('button', { name: '选择 open-fund' }));

    expect(await screen.findByText('修订/校准前建议备份')).toBeInTheDocument();
    expect(screen.getByTitle('修订和校准会触发后续状态重算；如果还会导出 PDF 或 Codex API，导出结果也会使用重算后的账本状态。')).toHaveClass('workbenchNotice');
    await user.click(screen.getByRole('button', { name: '保存修订' }));
    expect(await screen.findByText('请填写修订原因')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/ledger-events/open-fund', expect.objectContaining({ method: 'PATCH' }));

    await user.click(screen.getByRole('button', { name: '保存校准快照' }));
    expect(await screen.findByText('请填写校准原因')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/products/fund-001/reconcile-position', expect.objectContaining({ method: 'POST' }));
  });

  it('creates a local backup directly from record details before revision or calibration', async () => {
    const fetchMock = mockFetch({ backups: [] });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.click(await screen.findByRole('button', { name: '备份数据库' }));

    expect(await screen.findByText('修订前备份已创建')).toBeInTheDocument();
    expect(screen.getByText(/当前备份状态：最近备份/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/backups', expect.objectContaining({ method: 'POST' }));
  });

  it('shows record-detail backup failure state without leaving the page', async () => {
    mockFetch({ failWrites: true, backups: [] });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.click(await screen.findByRole('button', { name: '备份数据库' }));

    expect(await screen.findByText('修订前备份失败')).toBeInTheDocument();
    expect(screen.getByText('当前备份状态：尚无备份')).toBeInTheDocument();
  });

  it('surfaces calibration validation details when saving fails', async () => {
    mockFetch({ calibrationError: { error: 'invalid_ledger_event', field: 'quantity' } });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.clear(await screen.findByLabelText('校准原因'));
    await user.type(screen.getByLabelText('校准原因'), '平台对账');
    await user.click(screen.getByRole('button', { name: '保存校准快照' }));

    expect(await screen.findByText('校准快照保存失败：份额无效、超过当前持仓，或被同日校准/未来流水影响')).toBeInTheDocument();
  });

  it('handles a selected product without event history before revision', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.click(await screen.findByRole('button', { name: '查看 closed-fund' }));
    await user.click(await screen.findByRole('button', { name: '保存修订' }));

    expect(await screen.findByText('请先选择一笔操作')).toBeInTheDocument();
  });

  it('submits a position reconciliation from a full calibration form', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.clear(await screen.findByLabelText('校准日期'));
    await user.type(screen.getByLabelText('校准日期'), '2026-06-20');
    await user.clear(screen.getByLabelText('校准份额'));
    await user.type(screen.getByLabelText('校准份额'), '90000');
    await user.clear(screen.getByLabelText('校准市值'));
    await user.type(screen.getByLabelText('校准市值'), '120000');
    await user.clear(screen.getByLabelText('校准成本'));
    await user.type(screen.getByLabelText('校准成本'), '100000');
    await user.clear(screen.getByLabelText('校准原因'));
    await user.type(screen.getByLabelText('校准原因'), '券商对账');
    await user.type(screen.getByLabelText('证据备注'), '截图编号 A-001');
    expect(screen.getByText('份额：82410.55 -> 90000')).toBeInTheDocument();
    expect(screen.getByText('市值：¥97,511.36 -> ¥120,000.00')).toBeInTheDocument();
    expect(screen.getByText('成本：¥88,000.00 -> ¥100,000.00')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '保存校准快照' }));

    expect(await screen.findByText('校准快照已保存')).toBeInTheDocument();
    expect(await screen.findByText('reconcile-fund-001-2026-06-20 · 校准快照')).toBeInTheDocument();
    expect(screen.getByText(/数据质量 校准状态锚点/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products/fund-001/reconcile-position',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"marketValue":120000')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products/fund-001/reconcile-position',
      expect.objectContaining({
        body: expect.stringContaining('截图编号 A-001')
      })
    );
  });

  it('refreshes dashboard totals after saving a position reconciliation', async () => {
    mockFetch({
      summary: { totalMarketValue: 97511.36, totalProfit: 9511.36 },
      summaryAfterLedgerEvent: { totalMarketValue: 120000, totalProfit: 20000 }
    });
    const user = userEvent.setup();

    render(<App />);
    await waitFor(() => expect(screen.getAllByText('¥97,511.36').length).toBeGreaterThanOrEqual(1));
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.clear(await screen.findByLabelText('校准日期'));
    await user.type(screen.getByLabelText('校准日期'), '2026-06-20');
    await user.clear(screen.getByLabelText('校准份额'));
    await user.type(screen.getByLabelText('校准份额'), '90000');
    await user.clear(screen.getByLabelText('校准市值'));
    await user.type(screen.getByLabelText('校准市值'), '120000');
    await user.clear(screen.getByLabelText('校准成本'));
    await user.type(screen.getByLabelText('校准成本'), '100000');
    await user.clear(screen.getByLabelText('校准原因'));
    await user.type(screen.getByLabelText('校准原因'), '券商对账');
    await user.click(screen.getByRole('button', { name: '保存校准快照' }));

    expect(await screen.findByText('校准快照已保存')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '投资总览' }));
    await waitFor(() => expect(screen.getAllByText('¥120,000.00').length).toBeGreaterThanOrEqual(1));
    expect(screen.getAllByText('¥20,000.00').length).toBeGreaterThanOrEqual(1);
  });

  it('submits a position reconciliation without cost basis when the user only knows current state', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.clear(await screen.findByLabelText('校准日期'));
    await user.type(screen.getByLabelText('校准日期'), '2026-06-20');
    await user.clear(screen.getByLabelText('校准份额'));
    await user.type(screen.getByLabelText('校准份额'), '90000');
    await user.clear(screen.getByLabelText('校准市值'));
    await user.type(screen.getByLabelText('校准市值'), '120000');
    await user.clear(screen.getByLabelText('校准成本'));
    await user.clear(screen.getByLabelText('校准原因'));
    await user.type(screen.getByLabelText('校准原因'), '平台只显示份额和市值');
    await user.click(screen.getByRole('button', { name: '保存校准快照' }));

    expect(await screen.findByText('校准快照已保存')).toBeInTheDocument();
    const request = fetchMock.mock.calls.find(([url]) => url === '/api/products/fund-001/reconcile-position');
    expect(request).toBeDefined();
    expect(JSON.parse((request![1] as RequestInit).body as string)).toMatchObject({
      id: 'reconcile-fund-001-2026-06-20',
      quantity: 90000,
      marketValue: 120000,
      reason: '平台只显示份额和市值'
    });
    expect(JSON.parse((request![1] as RequestInit).body as string)).not.toHaveProperty('costBasis');
  });

  it('submits a bank wealth position reconciliation without fake quantity', async () => {
    const fetchMock = mockFetch({
      products: [
        { id: 'wealth-001', accountId: 'bank', name: '招银理财稳健', kind: 'bank_wealth', currency: 'CNY', status: 'open' }
      ],
      accounts: [{ id: 'bank', name: '招商银行理财', type: 'bank_wealth', baseCurrency: 'CNY' }],
      productEventsByProduct: {
        'wealth-001': [
          {
            id: 'open-wealth',
            date: '2026-01-01',
            type: 'opening_position',
            accountId: 'bank',
            productId: 'wealth-001',
            currency: 'CNY',
            marketValue: 2000,
            costBasis: 2000,
            dataQuality: 'opening_cost_known'
          }
        ]
      }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.click(await screen.findByRole('button', { name: '查看 wealth-001' }));
    await user.clear(await screen.findByLabelText('校准市值'));
    await user.type(screen.getByLabelText('校准市值'), '2300');
    await user.clear(screen.getByLabelText('校准成本'));
    await user.type(screen.getByLabelText('校准成本'), '2100');
    await user.clear(screen.getByLabelText('校准原因'));
    await user.type(screen.getByLabelText('校准原因'), '银行理财平台对账');

    expect(screen.queryByLabelText('校准份额')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '保存校准快照' }));

    expect(await screen.findByText('校准快照已保存')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products/wealth-001/reconcile-position',
      expect.objectContaining({
        body: expect.not.stringContaining('"quantity"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products/wealth-001/reconcile-position',
      expect.objectContaining({
        body: expect.stringContaining('"marketValue":2300')
      })
    );
  });

  it('does not show revision quantity fields for bank wealth records', async () => {
    mockFetch({
      products: [
        { id: 'wealth-001', accountId: 'bank', name: '招银理财稳健', kind: 'bank_wealth', currency: 'CNY', status: 'open' }
      ],
      accounts: [{ id: 'bank', name: '招商银行理财', type: 'bank_wealth', baseCurrency: 'CNY' }],
      productEventsByProduct: {
        'wealth-001': [
          {
            id: 'open-wealth',
            date: '2026-01-01',
            type: 'opening_position',
            accountId: 'bank',
            productId: 'wealth-001',
            currency: 'CNY',
            marketValue: 2000,
            costBasis: 2000,
            dataQuality: 'opening_cost_known'
          }
        ]
      }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.click(await screen.findByRole('button', { name: '查看 wealth-001' }));
    await user.clear(await screen.findByLabelText('修订后市值'));
    await user.type(screen.getByLabelText('修订后市值'), '2300');
    await user.clear(screen.getByLabelText('修订原因'));
    await user.type(screen.getByLabelText('修订原因'), '银行理财市值修订');

    expect(await screen.findByText('当前选中：open-wealth · 期初持仓')).toBeInTheDocument();
    expect(screen.queryByLabelText('修订后份额')).not.toBeInTheDocument();
    expect(screen.queryByText(/份额：/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '保存修订' }));

    expect(await screen.findByText('修订已保存')).toBeInTheDocument();
  });

  it('does not show quantity fields for cash record revisions or reconciliation', async () => {
    const fetchMock = mockFetch({
      products: [
        { id: 'cash-cny', accountId: 'cash-account', name: '账户现金', kind: 'cash', currency: 'CNY', status: 'open' }
      ],
      accounts: [{ id: 'cash-account', name: '现金账户', type: 'cash', baseCurrency: 'CNY' }],
      productEventsByProduct: {
        'cash-cny': [
          {
            id: 'open-cash-cny',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'cash-account',
            productId: 'cash-cny',
            currency: 'CNY',
            marketValue: 5000,
            costBasis: 5000,
            dataQuality: 'opening_cost_known'
          }
        ]
      }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.click(await screen.findByRole('button', { name: '查看 cash-cny' }));

    expect(await screen.findByText('当前选中：open-cash-cny · 期初持仓')).toBeInTheDocument();
    expect(screen.queryByLabelText('修订后份额')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('校准份额')).not.toBeInTheDocument();
    await user.clear(screen.getByLabelText('校准市值'));
    await user.type(screen.getByLabelText('校准市值'), '6000');
    await user.clear(screen.getByLabelText('校准成本'));
    await user.type(screen.getByLabelText('校准成本'), '3000');
    await user.clear(screen.getByLabelText('校准原因'));
    await user.type(screen.getByLabelText('校准原因'), '现金余额对账');
    await user.click(screen.getByRole('button', { name: '保存校准快照' }));

    expect(await screen.findByText('校准快照已保存')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products/cash-cny/reconcile-position',
      expect.objectContaining({
        body: expect.not.stringContaining('"quantity"')
      })
    );
  });

  it('keeps cash record revisions profit-neutral in the submitted patch body', async () => {
    const fetchMock = mockFetch({
      products: [
        { id: 'cash-cny', accountId: 'cash-account', name: '账户现金', kind: 'cash', currency: 'CNY', status: 'open' }
      ],
      accounts: [{ id: 'cash-account', name: '现金账户', type: 'cash', baseCurrency: 'CNY' }],
      productEventsByProduct: {
        'cash-cny': [
          {
            id: 'open-cash-cny',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'cash-account',
            productId: 'cash-cny',
            currency: 'CNY',
            marketValue: 5000,
            costBasis: 5000,
            dataQuality: 'opening_cost_known'
          }
        ]
      }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.click(await screen.findByRole('button', { name: '查看 cash-cny' }));
    await user.clear(await screen.findByLabelText('修订后市值'));
    await user.type(screen.getByLabelText('修订后市值'), '6500');
    await user.clear(screen.getByLabelText('修订原因'));
    await user.type(screen.getByLabelText('修订原因'), '现金起点金额修正');
    await user.click(screen.getByRole('button', { name: '保存修订' }));

    expect(await screen.findByText('修订已保存')).toBeInTheDocument();
    const revisionRequest = fetchMock.mock.calls.find(([url, init]) => url === '/api/ledger-events/open-cash-cny' && init?.method === 'PATCH');
    expect(JSON.parse((revisionRequest![1] as RequestInit).body as string)).toMatchObject({
      replacement: {
        marketValue: 6500,
        costBasis: 6500,
        dataQuality: 'opening_cost_known'
      }
    });
  });

  it('keeps cash reconciliation revisions profit-neutral in the submitted patch body', async () => {
    const fetchMock = mockFetch({
      products: [
        { id: 'cash-cny', accountId: 'cash-account', name: '账户现金', kind: 'cash', currency: 'CNY', status: 'open' }
      ],
      accounts: [{ id: 'cash-account', name: '现金账户', type: 'cash', baseCurrency: 'CNY' }],
      productEventsByProduct: {
        'cash-cny': [
          {
            id: 'open-cash-cny',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'cash-account',
            productId: 'cash-cny',
            currency: 'CNY',
            marketValue: 5000,
            costBasis: 5000,
            dataQuality: 'opening_cost_known'
          },
          {
            id: 'reconcile-cash-cny',
            date: '2026-06-19',
            type: 'position_reconciliation',
            accountId: 'cash-account',
            productId: 'cash-cny',
            currency: 'CNY',
            marketValue: 6000,
            costBasis: 6000,
            dataQuality: 'reconciled_snapshot',
            reason: '现金余额对账'
          }
        ]
      }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.click(await screen.findByRole('button', { name: '查看 cash-cny' }));
    await user.click(await screen.findByRole('button', { name: '选择 reconcile-cash-cny' }));
    await user.clear(await screen.findByLabelText('修订后市值'));
    await user.clear(screen.getByLabelText('修订后成本'));
    await user.type(screen.getByLabelText('修订后成本'), '7000');
    await user.clear(screen.getByLabelText('修订原因'));
    await user.type(screen.getByLabelText('修订原因'), '现金校准金额修正');
    await user.click(screen.getByRole('button', { name: '保存修订' }));

    expect(await screen.findByText('修订已保存')).toBeInTheDocument();
    const revisionRequest = fetchMock.mock.calls.find(([url, init]) => url === '/api/ledger-events/reconcile-cash-cny' && init?.method === 'PATCH');
    expect(JSON.parse((revisionRequest![1] as RequestInit).body as string)).toMatchObject({
      replacement: {
        marketValue: 7000,
        costBasis: 7000,
        dataQuality: 'reconciled_snapshot'
      }
    });
  });

  it('allows position reconciliation to zero holdings for a closed product state', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.clear(await screen.findByLabelText('校准日期'));
    await user.type(screen.getByLabelText('校准日期'), '2026-06-20');
    await user.clear(screen.getByLabelText('校准份额'));
    await user.type(screen.getByLabelText('校准份额'), '0');
    await user.clear(screen.getByLabelText('校准市值'));
    await user.type(screen.getByLabelText('校准市值'), '0');
    await user.clear(screen.getByLabelText('校准成本'));
    await user.type(screen.getByLabelText('校准成本'), '0');
    await user.clear(screen.getByLabelText('校准原因'));
    await user.type(screen.getByLabelText('校准原因'), '券商显示已清仓');
    await user.click(screen.getByRole('button', { name: '保存校准快照' }));

    expect(await screen.findByText('校准快照已保存')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products/fund-001/reconcile-position',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"quantity":0')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products/fund-001/reconcile-position',
      expect.objectContaining({
        body: expect.stringContaining('"marketValue":0')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products/fund-001/reconcile-position',
      expect.objectContaining({
        body: expect.stringContaining('"costBasis":0')
      })
    );
  });

  it.each([
    ['校准日期', '', '请输入有效校准日期'],
    ['校准份额', 'abc', '请输入有效校准份额'],
    ['校准市值', 'abc', '请输入有效校准市值'],
    ['校准成本', 'abc', '请输入有效校准成本']
  ])('blocks position reconciliation with invalid %s', async (label, value, message) => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.clear(await screen.findByLabelText('校准原因'));
    await user.type(screen.getByLabelText('校准原因'), '券商对账');
    await user.clear(screen.getByLabelText(label));
    if (value !== '') {
      await user.type(screen.getByLabelText(label), value);
    }
    await user.click(screen.getByRole('button', { name: '保存校准快照' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/products/fund-001/reconcile-position', expect.objectContaining({ method: 'POST' }));
  });

  it('does not show NaN in calibration or revision diff previews while inputs are invalid', async () => {
    const user = userEvent.setup();

    mockFetch();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.clear(await screen.findByLabelText('校准成本'));
    await user.type(screen.getByLabelText('校准成本'), 'abc');

    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
  });


  it('shows analysis, data sources, and export/backup tasks from navigation', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);

    await user.click(await screen.findByRole('button', { name: '收益分析' }));
    expect(await screen.findByText('基准对比')).toBeInTheDocument();
    expect(screen.queryByText('当前分析口径：今年年初至今 · 全部资产 · 全部币种 · 全部类型 · 按收益金额排序 · 建账后精确 · 包含已赎回产品')).not.toBeInTheDocument();
    expect(screen.getByTitle('当前分析口径：今年年初至今 · 全部资产 · 全部币种 · 全部类型 · 按收益金额排序 · 建账后精确 · 包含已赎回产品')).toBeInTheDocument();
    expect(screen.getByText('CNY 折算')).toHaveAttribute(
      'title',
      '金额、收益、趋势和排序统一按 CNY 折算；USD 产品仍保留原币标签，缺失或 fallback 汇率会进入数据质量事项。'
    );
    expect(screen.getByText('沪深300 基准')).toBeInTheDocument();
    expect(screen.getByText('标普500 基准')).toBeInTheDocument();
    expect(screen.getByText('年利率 1.70% · 按日折算')).toBeInTheDocument();
    expect(screen.getByText('主动基金')).toBeInTheDocument();
    expect(screen.getAllByText(/¥200\.00/).length).toBeGreaterThan(0);
    expect(screen.getByTitle('产品排行按单个产品计算收益金额、收益率、XIRR、TWR 和持有规模；它不包含账户现金，也不同于期间明细的组合范围指标。')).toBeInTheDocument();
    expect(screen.getByText(/XIRR\s+\+20\.00% · TWR\s+\+20\.00% · 年化\s+\+20\.00% · 最大回撤\s+\+0\.00%/)).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'XIRR' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'TWR' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '年化收益率' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '最大回撤' })).toBeInTheDocument();
    expect(screen.getByText('收益趋势图')).toBeInTheDocument();
    expect(screen.getByLabelText('收益分析工作台')).toBeInTheDocument();
    expect(screen.getByLabelText('资产收益率-金额-规模矩阵')).toHaveClass('interactiveBubbleMap');
    expect(screen.getByText('高收益贡献')).toBeInTheDocument();
    expect(screen.getByText('需要复盘')).toBeInTheDocument();
    expect(screen.queryByLabelText('资产收益横向排行图')).not.toBeInTheDocument();
    fireEvent.mouseEnter(screen.getByLabelText('主动基金 收益表现点'));
    expect(screen.getByText('当前选中 主动基金 · 收益 ¥200.00 · 收益率 +20.00% · 规模 ¥1,200.00')).toBeInTheDocument();
    expect(screen.getByText('组合收益')).toBeInTheDocument();
    expect(screen.queryByText('图表模式')).not.toBeInTheDocument();
    fireEvent.mouseEnter(screen.getByLabelText('组合收益 2026-06 数据点'));
    expect(screen.getByText('当前点 2026-06 · ¥200.00')).toBeInTheDocument();
    fireEvent.focus(screen.getByLabelText('组合收益 2026-06 数据点'));
    expect(screen.getByText('当前点 2026-06 · ¥200.00')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '基准' }));
    expect(screen.getByText('沪深300 基准线')).toBeInTheDocument();
    expect(screen.getByText('标普500 基准线')).toBeInTheDocument();
    expect(screen.getAllByTitle(/沪深300 K线详情/).length).toBeGreaterThan(0);
    expect(screen.getAllByTitle(/标普500 K线详情/).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: '产品' }));
    expect(screen.getByText('主动基金 产品线')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '组合' }));
    expect(screen.getByText('组合收益')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '数据源' }));
    expect(await screen.findByText('基准数据缓存')).toBeInTheDocument();
    expect(screen.queryByText('baseline_data_points')).not.toBeInTheDocument();
    expect(screen.getAllByText('沪深300收盘点位').length).toBeGreaterThan(0);
    expect(screen.queryByText('CSI300_CLOSE')).not.toBeInTheDocument();
    expect(screen.getByText('Provider 配置')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '任务中心' }));
    expect(await screen.findByText('Baseline 数据补齐')).toBeInTheDocument();
    expect(screen.getByLabelText('备份与导出摘要')).toBeInTheDocument();
    expect(screen.getByTitle('导出前口径：建账后精确 · 包含已赎回产品 · CNY 基准 · PDF/API 将携带数据质量标记')).toBeInTheDocument();
    expect(screen.getByTitle('未确认定投：1 笔')).toBeInTheDocument();
    expect(screen.getByText('数据质量事项')).toBeInTheDocument();
    expect(screen.getAllByText('缺失成本').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: '备份数据库' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '导出 PDF' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '投资总览' }));
    expect(await screen.findByRole('heading', { name: '投资总览' })).toBeInTheDocument();
  });

  it('shows losses distinctly in the interactive performance map', async () => {
    mockFetch({
      ranking: [
        { productId: 'loss-fund', productName: '回撤基金', status: 'open', currency: 'CNY', kind: 'off_exchange_fund', profit: -80, returnRate: -0.04, marketValue: 1600 },
        { productId: 'cash-product', productName: '现金管理', status: 'open', currency: 'CNY', kind: 'bank_wealth', profit: 0 }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '收益分析' }));

    const lossPoint = screen.getByLabelText('回撤基金 收益表现点');
    expect(lossPoint).toHaveAttribute('data-tone', 'negative');
    fireEvent.focus(lossPoint);
    expect(screen.getByText('当前选中 回撤基金 · 收益 ¥-80.00 · 收益率 -4.00% · 规模 ¥1,600.00')).toBeInTheDocument();
    expect(screen.getByLabelText('现金管理 收益表现点')).toHaveAttribute('data-tone', 'neutral');
  });

  it('updates analysis ranking with period, filter, and sort controls', async () => {
    const fetchMock = mockFetch({
      rankingByQuery: [
        {
          match: 'kind=stock',
          ranking: []
        },
        {
          match: 'period=trailing_year',
          ranking: [{ productId: 'closed-fund', productName: '已赎回短债基金', status: 'closed', currency: 'CNY', kind: 'off_exchange_fund', profit: 180, returnRate: 0.0023, marketValue: 0 }],
          timeSeries: [{ label: '2026-06', profit: 180, marketValue: 0 }],
          chartSeries: [{ id: 'portfolio-profit', label: '组合收益', kind: 'portfolio', points: [{ label: '2026-06', value: 180 }] }]
        }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '收益分析' }));
    await user.selectOptions(screen.getByLabelText('分析时间段'), 'month');
    await user.selectOptions(screen.getByLabelText('资产状态'), 'open');
    expect(screen.getByTitle('当前分析口径：本月 · 当前持仓 · 全部币种 · 全部类型 · 按收益金额排序 · 建账后精确 · 排行仅当前持仓')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('产品类型'), 'bank_wealth');
    await user.selectOptions(screen.getByLabelText('排序指标'), 'marketValue');
    expect(screen.getByTitle('当前分析口径：本月 · 当前持仓 · 全部币种 · 银行理财 · 按持有规模排序 · 建账后精确 · 排行仅当前持仓')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('产品类型'), 'off_exchange_fund');
    expect(screen.getByTitle('当前分析口径：本月 · 当前持仓 · 全部币种 · 场外基金 · 按持有规模排序 · 建账后精确 · 排行仅当前持仓')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('产品类型'), 'exchange_traded_fund');
    expect(screen.getByTitle('当前分析口径：本月 · 当前持仓 · 全部币种 · 场内基金 · 按持有规模排序 · 建账后精确 · 排行仅当前持仓')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('产品类型'), 'cash');
    expect(screen.getByTitle('当前分析口径：本月 · 当前持仓 · 全部币种 · 现金 · 按持有规模排序 · 建账后精确 · 排行仅当前持仓')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('kind=cash'));

    await user.selectOptions(screen.getByLabelText('分析时间段'), 'trailing_year');
    await user.selectOptions(screen.getByLabelText('资产状态'), 'closed');
    await user.selectOptions(screen.getByLabelText('产品类型'), 'all');
    await user.selectOptions(screen.getByLabelText('排序指标'), 'returnRate');

    expect(await screen.findByText('已赎回短债基金')).toBeInTheDocument();
    expect(screen.getByTitle('当前分析口径：最近一年 · 已赎回 · 全部币种 · 全部类型 · 按收益率排序 · 建账后精确 · 排行仅已赎回产品')).toBeInTheDocument();
    expect(screen.getAllByText(/\+0\.23%/).length).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('period=trailing_year'));
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('status=closed'));
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('sortBy=returnRate'));

    await user.selectOptions(screen.getByLabelText('分析时间段'), 'year');
    expect(screen.getByTitle('当前分析口径：今年 · 已赎回 · 全部币种 · 全部类型 · 按收益率排序 · 建账后精确 · 排行仅已赎回产品')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/period=year(?!.*year=)/));

    await user.selectOptions(screen.getByLabelText('分析时间段'), 'specific_year');
    await user.clear(screen.getByLabelText('指定年份'));
    await user.type(screen.getByLabelText('指定年份'), '2025');
    await user.selectOptions(screen.getByLabelText('币种'), 'USD');
    await user.selectOptions(screen.getByLabelText('产品类型'), 'stock');
    await user.selectOptions(screen.getByLabelText('排序指标'), 'productName');

    await waitFor(() => expect(screen.queryByText('已赎回短债基金')).not.toBeInTheDocument());
    expect(screen.getByTitle('当前分析口径：2025 年 · 已赎回 · USD · 股票 · 按产品名称排序 · 建账后精确 · 排行仅已赎回产品')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('year=2025'));
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('currency=USD'));
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('kind=stock'));
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('sortDirection=asc'));

    await user.selectOptions(screen.getByLabelText('排序指标'), 'xirr');
    expect(screen.getByTitle('当前分析口径：2025 年 · 已赎回 · USD · 股票 · 按XIRR排序 · 建账后精确 · 排行仅已赎回产品')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('sortBy=xirr'));
    await user.selectOptions(screen.getByLabelText('排序指标'), 'maxDrawdown');
    expect(screen.getByTitle('当前分析口径：2025 年 · 已赎回 · USD · 股票 · 按最大回撤排序 · 建账后精确 · 排行仅已赎回产品')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('sortBy=maxDrawdown'));
  });

  it('lets users switch analysis return scope instead of showing a static methodology label', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '收益分析' }));

    expect(screen.getByLabelText('收益口径')).toHaveValue('post_onboarding');
    await user.selectOptions(screen.getByLabelText('收益口径'), 'opening_cost_estimate');

    expect(screen.getByText('口径说明')).toHaveAttribute(
      'title',
      expect.stringContaining('含期初成本估算')
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('returnScope=opening_cost_estimate')));
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/analytics/baselines?'));
  });

  it('lets users filter analysis by investment account', async () => {
    const fetchMock = mockFetch({
      rankingByQuery: [
        {
          match: 'accountId=broker',
          ranking: [{ productId: 'broker-stock', productName: '券商股票', status: 'open', currency: 'CNY', kind: 'stock', profit: 80, returnRate: 0.08, marketValue: 1080 }],
          timeSeries: [{ label: '2026-06', profit: 80, marketValue: 1080 }],
          chartSeries: [{ id: 'portfolio-profit', label: '组合收益', kind: 'portfolio', points: [{ label: '2026-06', value: 80 }] }]
        }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '收益分析' }));
    await user.selectOptions(screen.getByLabelText('分析账户'), 'broker');

    expect(await screen.findByText('券商股票')).toBeInTheDocument();
    expect(screen.getByTitle('当前分析口径：今年年初至今 · 华泰证券 · 全部资产 · 全部币种 · 全部类型 · 按收益金额排序 · 建账后精确 · 包含已赎回产品')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('accountId=broker'));
    await user.selectOptions(screen.getByLabelText('分析账户'), 'all');
    expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/analytics\/ranking\?(?!.*accountId=broker).*status=all/));
  });

  it('blocks specific-year analysis refresh while the year input is invalid', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '收益分析' }));
    await user.selectOptions(screen.getByLabelText('分析时间段'), 'specific_year');
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('year=2026')));
    const callsBeforeInvalidYear = fetchMock.mock.calls.length;
    await user.clear(screen.getByLabelText('指定年份'));
    await user.type(screen.getByLabelText('指定年份'), '20x');

    expect(await screen.findByText('请输入有效分析年份')).toBeInTheDocument();
    expect(fetchMock.mock.calls).toHaveLength(callsBeforeInvalidYear);

    await user.clear(screen.getByLabelText('指定年份'));
    await user.type(screen.getByLabelText('指定年份'), '2025');

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('year=2025')));
    expect(screen.queryByText('请输入有效分析年份')).not.toBeInTheDocument();
  });

  it('blocks specific-year analysis refresh for future years', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();
    const nextYear = String(Number(testTodayIsoDate().slice(0, 4)) + 1);

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '收益分析' }));
    await user.selectOptions(screen.getByLabelText('分析时间段'), 'specific_year');
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining(`year=${testTodayIsoDate().slice(0, 4)}`)));
    const callsBeforeFutureYear = fetchMock.mock.calls.length;
    await user.clear(screen.getByLabelText('指定年份'));
    await user.type(screen.getByLabelText('指定年份'), nextYear);

    expect(await screen.findByText('请输入不晚于当前年份的分析年份')).toBeInTheDocument();
    expect(fetchMock.mock.calls).toHaveLength(callsBeforeFutureYear);
  });

  it('shows fallback details for unknown baseline cards', async () => {
    mockFetch({ baselines: [{ kind: 'CUSTOM_BASELINE', label: '自定义基准', returnRate: 0.0123 }] });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '收益分析' }));

    expect(await screen.findByRole('heading', { name: '基准对比' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '基准可信度' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('基准数字和来源')).toBeInTheDocument();
    expect(screen.getByText('自定义基准')).toBeInTheDocument();
    expect(screen.getAllByTitle('Baseline 详情：自定义基准').length).toBeGreaterThan(0);
  });

  it('shows fallback values for incomplete savings-bond baseline details', async () => {
    mockFetch({ baselines: [{ kind: 'CN_SAVINGS_BOND_5Y', label: '储蓄国债基准', returnRate: -0.001 }] });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '收益分析' }));

    await screen.findByRole('heading', { name: '基准对比' });
    expect(screen.getAllByTitle('国债折算详情：年利率 0.00%，利率日 -，来源 本地缓存，天数 0，0.00% × 0 / 365 = -0.10%').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('储蓄国债基准 年化收益折算图')).toHaveClass('negative');
  });

  it('runs backup and PDF export actions from the task page', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));
    await user.click(await screen.findByRole('button', { name: '备份数据库' }));
    await user.click(await screen.findByRole('button', { name: '导出 PDF' }));
    const summaryFetchesBeforeRestore = fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/portfolio/summary')).length;
    await user.click(await screen.findByRole('button', { name: '恢复数据库' }));

    expect(await screen.findByText('备份已创建')).toBeInTheDocument();
    expect(await screen.findByText('PDF 已生成')).toBeInTheDocument();
    expect(await screen.findByText('数据库已恢复')).toBeInTheDocument();
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/portfolio/summary')).length).toBeGreaterThan(summaryFetchesBeforeRestore)
    );
    expect(fetchMock).toHaveBeenCalledWith('/api/backups', expect.objectContaining({ method: 'POST' }));
    expect(fetchMock).toHaveBeenCalledWith('/api/export/pdf', expect.objectContaining({ method: 'POST' }));
    expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/^\/api\/backups\/.+\/restore$/), expect.objectContaining({ method: 'POST' }));
  });

  it('previews the Codex analysis API snapshot from the task page', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));
    await user.click(await screen.findByRole('button', { name: '预览 Codex API' }));

    expect(await screen.findByText('Codex API 快照已读取')).toBeInTheDocument();
    expect(screen.getByText('API 快照摘要：账户 2 个 · 产品 2 个 · 流水 1 条 · 打开风险 1 项 · 已接受风险 1 项')).toBeInTheDocument();
    expect(screen.getByText(/\/api\/export\/analysis-snapshot/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/export/analysis-snapshot', expect.objectContaining({ method: 'GET' }));
  });

  it('shows Codex analysis API preview failure state', async () => {
    mockFetch({ failWrites: true });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));
    await user.click(await screen.findByRole('button', { name: '预览 Codex API' }));

    expect(await screen.findByText('Codex API 快照读取失败')).toBeInTheDocument();
    expect(screen.queryByText(/API 快照摘要/)).not.toBeInTheDocument();
  });

  it('handles data-quality issue actions from the task page', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));
    await user.click(await screen.findByRole('button', { name: '接受风险：缺失成本' }));

    expect(await screen.findByText('已接受风险：问题未修复，导出仍会携带风险标记。')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/data-quality/issues/missing-cost/resolve',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"status":"accepted"')
      })
    );
  });

  it('opens the affected record from a data-quality issue', async () => {
    mockFetch({
      qualityIssues: [
        {
          id: 'estimated_quantity:recurring-buy-missing-quantity',
          type: 'estimated_quantity',
          severity: 'info',
          message: '缺少成交份额',
          suggestedAction: '在记录明细中修订这笔买入，补充真实成交份额',
          productId: 'fund-001',
          createdAt: '2026-06-19T09:00:00.000Z'
        }
      ],
      productEventsResponse: Promise.resolve(response({
        events: [
          {
            id: 'recurring-buy-missing-quantity',
            date: '2026-06-19',
            type: 'buy',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            amount: 1000,
            dataQuality: 'manual_estimate',
            reason: '定投确认'
          }
        ]
      }))
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));
    await user.click(await screen.findByRole('button', { name: '查看相关记录：缺少成交份额' }));

    expect(await screen.findByRole('heading', { name: '记录明细' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText(/recurring-buy-missing-quantity · 买入/).length).toBeGreaterThan(0));
    expect(screen.getByText('当前选中：recurring-buy-missing-quantity · 买入')).toBeInTheDocument();
    expect(screen.getByText('缺少成交份额：选择这笔记录后，在修订后份额中补充真实成交份额')).toBeInTheDocument();
  });

  it('opens estimated-quantity records whose event ids contain colons', async () => {
    mockFetch({
      qualityIssues: [
        {
          id: 'estimated_quantity:recurring-buy:sip-001:2026-06-18',
          type: 'estimated_quantity',
          severity: 'info',
          message: '定投缺少成交份额',
          suggestedAction: '在记录明细中修订这笔买入，补充真实成交份额',
          productId: 'fund-001',
          createdAt: '2026-06-19T09:00:00.000Z'
        }
      ],
      productEventsResponse: Promise.resolve(response({
        events: [
          {
            id: 'open-before-colon-event',
            date: '2026-06-01',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            quantity: 100,
            marketValue: 1000,
            costBasis: 1000
          },
          {
            id: 'recurring-buy:sip-001:2026-06-18',
            date: '2026-06-18',
            type: 'buy',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            amount: 1000,
            dataQuality: 'manual_estimate',
            reason: '定投确认'
          }
        ]
      }))
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));
    await user.click(await screen.findByRole('button', { name: '查看相关记录：定投缺少成交份额' }));

    expect(await screen.findByRole('heading', { name: '记录明细' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('当前选中：recurring-buy:sip-001:2026-06-18 · 买入')).toBeInTheDocument());
  });

  it('opens the missing-cost ledger row from a data-quality issue', async () => {
    mockFetch({
      qualityIssues: [
        {
          id: 'missing_cost_basis:fund-001',
          type: 'missing_cost_basis',
          severity: 'warning',
          message: '缺失校准成本',
          suggestedAction: '补充校准成本',
          productId: 'fund-001',
          createdAt: '2026-06-19T09:00:00.000Z'
        }
      ],
      productEventsResponse: Promise.resolve(response({
        events: [
          {
            id: 'open-fund-cost-known',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            quantity: 100,
            marketValue: 3000,
            costBasis: 2600,
            dataQuality: 'opening_cost_known'
          },
          {
            id: 'reconcile-missing-cost',
            date: '2026-06-19',
            type: 'position_reconciliation',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            quantity: 120,
            marketValue: 3600,
            dataQuality: 'reconciled_snapshot',
            reason: '平台对账'
          }
        ]
      }))
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));
    await user.click(await screen.findByRole('button', { name: '查看相关记录：缺失校准成本' }));

    expect(await screen.findByRole('heading', { name: '记录明细' })).toBeInTheDocument();
    expect(await screen.findByText('当前选中：reconcile-missing-cost · 校准快照')).toBeInTheDocument();
    expect(screen.getByText('成本：- -> ¥100,000.00')).toBeInTheDocument();
  });

  it('starts valuation recording from a stale manual valuation issue', async () => {
    mockFetch({
      qualityIssues: [
        {
          id: 'stale_manual_valuation:fund-001',
          type: 'stale_manual_valuation',
          severity: 'info',
          message: '手动估值过期',
          suggestedAction: '刷新行情或手动登记当前市值',
          productId: 'fund-001',
          createdAt: '2026-06-19T09:00:00.000Z'
        }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));
    await user.click(await screen.findByRole('button', { name: '登记估值：手动估值过期' }));

    expect(await screen.findByRole('heading', { name: '投资总览' })).toBeInTheDocument();
    expect(screen.getByLabelText('产品')).toHaveValue('fund-001');
    expect(screen.getByLabelText('当前市值')).toBeInTheDocument();
    expect(await screen.findByText('自动核验通过：没有待确认现金流，可登记估值。')).toBeInTheDocument();
  });

  it('refreshes USD/CNY directly from FX data-quality issues on the task page', async () => {
    const fetchMock = mockFetch({
      qualityIssues: [
        {
          id: 'missing_fx_rate:USD_CNY:2026-06-18',
          type: 'missing_fx_rate',
          severity: 'error',
          message: '缺少 USD/CNY 汇率',
          suggestedAction: '刷新 USD/CNY 汇率',
          productId: 'usd-fund',
          createdAt: '2026-06-18T09:08:00.000Z'
        }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));
    await user.click(await screen.findByRole('button', { name: '刷新 USD/CNY 汇率：缺少 USD/CNY 汇率' }));

    expect(await screen.findByText('USD/CNY 已刷新：新增 3，跳过 0')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/providers/refresh',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"USD_CNY"')
      })
    );
  });

  it('refreshes the exact missing USD/CNY date from FX data-quality issue ids', async () => {
    const fetchMock = mockFetch({
      qualityIssues: [
        {
          id: 'missing_fx_rate:USD_CNY:2026-01-15',
          type: 'missing_fx_rate',
          severity: 'error',
          message: '缺少 USD/CNY 汇率',
          suggestedAction: '刷新 USD/CNY 汇率',
          productId: 'usd-fund',
          createdAt: '2026-06-18T09:08:00.000Z'
        }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));
    await user.click(await screen.findByRole('button', { name: '刷新 USD/CNY 汇率：缺少 USD/CNY 汇率' }));

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/providers/refresh',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ kinds: ['USD_CNY'], dates: ['2026-01-15'] })
      })
    );
  });

  it('shows a task-page USD/CNY refresh failure state from FX data-quality issues', async () => {
    mockFetch({
      failWrites: true,
      qualityIssues: [
        {
          id: 'fallback_fx:USD_CNY:2026-06-18',
          type: 'fallback_fx',
          severity: 'warning',
          message: 'fallback 汇率',
          suggestedAction: '刷新 USD/CNY 汇率',
          productId: 'usd-fund',
          createdAt: '2026-06-18T09:08:00.000Z'
        }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));
    await user.click(await screen.findByRole('button', { name: '刷新 USD/CNY 汇率：fallback 汇率' }));

    expect(await screen.findByText('USD/CNY 刷新失败')).toBeInTheDocument();
  });

  it('opens provider health checks from provider-timeout data-quality issues', async () => {
    mockFetch({
      qualityIssues: [
        {
          id: 'provider-timeout',
          type: 'provider_timeout',
          severity: 'error',
          message: 'Provider 超时',
          suggestedAction: '检查 provider 配置',
          createdAt: '2026-06-18T09:10:00.000Z'
        },
        {
          id: 'unknown-quality',
          type: 'unknown_quality',
          severity: 'info',
          message: '未知质量事项',
          suggestedAction: '检查数据来源',
          createdAt: '2026-06-18T09:11:00.000Z'
        }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));
    await user.click(await screen.findByRole('button', { name: '查看 Provider 健康检查：Provider 超时' }));

    expect(await screen.findByRole('heading', { name: '数据源' })).toBeInTheDocument();
    expect(screen.getByText('Provider 健康检查')).toBeInTheDocument();
    expect(screen.getByText('失败不阻塞记账')).toBeInTheDocument();
  });

  it('filters, resolves, accepts, and batch-accepts data-quality issues', async () => {
    const fetchMock = mockFetch({
      qualityIssues: [
        {
          id: 'missing-cost',
          type: 'missing_cost_basis',
          severity: 'warning',
          message: '缺失成本',
          suggestedAction: '补充期初成本',
          productId: 'closed-fund',
          createdAt: '2026-06-18T09:00:00.000Z'
        },
        {
          id: 'fallback-fx',
          type: 'fallback_fx',
          severity: 'info',
          message: 'fallback 汇率',
          suggestedAction: '刷新 USD/CNY',
          productId: 'usd-fund',
          createdAt: '2026-06-18T09:05:00.000Z'
        },
        {
          id: 'missing-fx',
          type: 'missing_fx_rate',
          severity: 'error',
          message: '缺少 USD/CNY 汇率',
          suggestedAction: '刷新 USD/CNY 汇率',
          productId: 'usd-fund',
          createdAt: '2026-06-18T09:08:00.000Z'
        },
        {
          id: 'provider-timeout',
          type: 'provider_timeout',
          severity: 'error',
          message: 'Provider 超时',
          suggestedAction: '检查 provider 配置',
          createdAt: '2026-06-18T09:10:00.000Z'
        },
        {
          id: 'unknown-quality',
          type: 'unknown_quality',
          severity: 'info',
          message: '未知质量事项',
          suggestedAction: '检查数据来源',
          createdAt: '2026-06-18T09:11:00.000Z'
        }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));

    expect(await screen.findByText('数据质量摘要')).toBeInTheDocument();
    expect(screen.getByTitle('数据风险摘要：fallback 汇率 1 项 · Provider 超时 1 项 · 未确认定投 1 笔 · 已接受风险 0 项')).toBeInTheDocument();
    expect(screen.getByText('打开事项：5')).toBeInTheDocument();
    expect(screen.getByText('当前筛选：5/5 项')).toBeInTheDocument();
    expect(screen.getByText('错误：2')).toBeInTheDocument();
    expect(screen.getByText('警告：1')).toBeInTheDocument();
    expect(screen.getByText('提示：2')).toBeInTheDocument();
    expect(screen.queryByText('open: 5')).not.toBeInTheDocument();
    expect(screen.queryByText('error: 2')).not.toBeInTheDocument();
    expect(screen.queryByText('warning: 1')).not.toBeInTheDocument();
    expect(screen.queryByText('info: 2')).not.toBeInTheDocument();
    expect(screen.getByText('数据质量检查：还有 5 项数据质量事项')).toBeInTheDocument();
    expect(screen.queryByText('导出前检查：还有 5 项数据质量事项')).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: '缺少汇率' })).toBeInTheDocument();
    expect(screen.getByText('警告 · 缺失成本 · closed-fund · 补充期初成本')).toHaveAttribute(
      'title',
      'severity=warning · type=missing_cost_basis'
    );
    expect(screen.getByText('错误 · 缺少汇率 · usd-fund · 刷新 USD/CNY 汇率')).toHaveAttribute(
      'title',
      'severity=error · type=missing_fx_rate'
    );
    expect(screen.getByText('提示 · unknown_quality · 组合 · 检查数据来源')).toHaveAttribute(
      'title',
      'severity=info · type=unknown_quality'
    );
    expect(screen.queryByText(/warning · missing_cost_basis/)).not.toBeInTheDocument();
    expect(screen.queryByText(/error · missing_fx_rate/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '标记已解决：缺失成本' })).toHaveAttribute(
      'title',
      '仅在已经补齐数据或确认问题不再存在时使用；解决后该事项不再显示为打开问题'
    );
    expect(screen.getByRole('button', { name: '接受风险：缺失成本' })).toHaveAttribute(
      'title',
      '不修复问题，只承认风险；导出和分析仍会携带该风险标记'
    );
    expect(screen.getByRole('button', { name: '接受当前筛选风险' })).toHaveAttribute(
      'title',
      '批量接受当前筛选出来的问题风险，不会修复底层数据'
    );

    await user.selectOptions(screen.getByLabelText('问题类型'), 'fallback_fx');
    expect(screen.getByText('当前筛选：1/5 项')).toBeInTheDocument();
    expect(screen.getAllByText('fallback 汇率').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: '标记已解决：缺失成本' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '标记已解决：fallback 汇率' }));
    expect(await screen.findByText('已解决：该事项不再出现在打开问题列表。')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/data-quality/issues/fallback-fx/resolve',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"status":"resolved"')
      })
    );

    await user.selectOptions(screen.getByLabelText('问题类型'), 'all');
    await user.selectOptions(screen.getByLabelText('问题类型'), 'missing_fx_rate');
    expect(screen.getByText('当前筛选：1/4 项')).toBeInTheDocument();
    expect(screen.getByText('缺少 USD/CNY 汇率')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '标记已解决：Provider 超时' })).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('问题类型'), 'all');
    await user.click(screen.getByRole('button', { name: '接受风险：缺失成本' }));
    expect(await screen.findByText('已接受风险仍会在分析快照和导出中出现：1 项')).toBeInTheDocument();
    expect(screen.getByTitle('数据风险摘要：fallback 汇率 0 项 · Provider 超时 1 项 · 未确认定投 1 笔 · 已接受风险 1 项')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/data-quality/issues/missing-cost/resolve',
      expect.objectContaining({
        body: expect.stringContaining('"status":"accepted"')
      })
    );

    await user.selectOptions(screen.getByLabelText('严重级别'), 'error');
    expect(screen.getByText('当前筛选：2/3 项')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '接受当前筛选风险' }));
    expect(await screen.findByText('已接受风险仍会在分析快照和导出中出现：3 项')).toBeInTheDocument();
    expect(screen.getByTitle('数据风险摘要：fallback 汇率 0 项 · Provider 超时 0 项 · 未确认定投 1 笔 · 已接受风险 3 项')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/data-quality/issues/provider-timeout/resolve',
      expect.objectContaining({
        body: expect.stringContaining('"status":"accepted"')
      })
    );
    expect(await screen.findByText('当前筛选事项已接受风险：问题未修复，导出仍会携带风险标记。')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '收益分析' }));
    await user.click(screen.getByRole('button', { name: '任务中心' }));
    expect(await screen.findByText('已接受风险仍会在分析快照和导出中出现：3 项')).toBeInTheDocument();
  });

  it('prioritizes data-quality work on the task-center page', async () => {
    mockFetch({
      qualityIssues: [
        {
          id: 'missing-cost',
          type: 'missing_cost_basis',
          severity: 'warning',
          message: '缺失成本',
          suggestedAction: '补充期初成本',
          productId: 'fund-001'
        },
        {
          id: 'missing-fx',
          type: 'missing_fx_rate',
          severity: 'error',
          message: '缺少 USD/CNY 汇率',
          suggestedAction: '刷新 USD/CNY 汇率',
          productId: 'usd-fund'
        }
      ],
      jobs: [
        { id: 'job-ok', type: 'data_quality_scan', status: 'success' },
        { id: 'job-failed', type: 'market_refresh', status: 'failed', error: 'timeout' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));

    expect(await screen.findByLabelText('任务中心状态')).toHaveClass('taskStatusBoard');
    expect(screen.getByLabelText('数据风险状态')).toHaveClass('taskSummaryLane', 'risk');
    expect(screen.getByText('打开风险 2')).toBeInTheDocument();
    expect(screen.getByText('错误 1 · 警告 1 · 提示 0')).toBeInTheDocument();
    expect(screen.getByLabelText('待确认定投状态')).toHaveClass('taskSummaryLane', 'pending');
    expect(screen.getByText('未确认定投 1')).toBeInTheDocument();
    expect(screen.getByLabelText('后台任务状态')).toHaveClass('taskSummaryLane', 'jobs');
    expect(screen.getByText('后台任务 2')).toBeInTheDocument();
    expect(screen.getByText('失败 1')).toBeInTheDocument();
    expect(screen.getByLabelText('任务中心工作区')).toHaveClass('taskWorkbench');
    expect(screen.getByLabelText('数据质量工作区')).toHaveClass('qualityWorkbenchPanel');
    expect(screen.getByLabelText('后台任务工作区')).toHaveClass('taskSecondaryPanel');
    expect(screen.getByLabelText('备份与导出次要操作')).toHaveClass('secondaryExportPanel');
  });

  it('lets users confirm pending recurring entries from the task center', async () => {
    const fetchMock = mockFetch({
      productEventsResponse: Promise.resolve(response({
        events: [
          {
            id: 'sip-buy-001',
            date: '2026-06-18',
            type: 'buy',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            amount: 1000,
            dataQuality: 'manual_estimate',
            reason: '定投确认'
          }
        ]
      }))
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));

    expect(await screen.findByText('待确认定投 · 易方达沪深300ETF联接 · 2026-06-18 · ¥1,000.00')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '确认入账' }));

    expect(await screen.findByText('定投已确认；这笔记录缺少真实成交份额，请到数据质量事项或记录明细中补充')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/pending-entries/pending-confirm/confirm', expect.objectContaining({ method: 'POST' }));
    expect(screen.queryByText('待确认定投 · 易方达沪深300ETF联接 · 2026-06-18 · ¥1,000.00')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '补充成交份额' }));

    expect(await screen.findByRole('heading', { name: '记录明细' })).toBeInTheDocument();
    expect(screen.getByText('当前选中：sip-buy-001 · 买入')).toBeInTheDocument();
  });

  it('shows an explicit task-center empty state when there are no pending recurring entries', async () => {
    mockFetch({ pendingEntries: [] });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));

    expect(await screen.findByText('暂无待确认定投')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '确认入账' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '拒绝入账' })).not.toBeInTheDocument();
  });

  it('shows an explicit task-center empty state when there are no data-quality issues', async () => {
    mockFetch({ qualityIssues: [] });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));

    expect(await screen.findByText('数据质量检查：没有打开的数据质量事项')).toBeInTheDocument();
    expect(screen.getByText('暂无数据质量事项')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '接受当前筛选风险' })).toBeDisabled();
  });

  it('lets users reject pending recurring entries from the task center', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));
    await user.click(await screen.findByRole('button', { name: '拒绝入账' }));

    expect(await screen.findByText('定投已拒绝')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/pending-entries/pending-confirm/reject', expect.objectContaining({ method: 'POST' }));
    expect(screen.queryByText('待确认定投 · 易方达沪深300ETF联接 · 2026-06-18 · ¥1,000.00')).not.toBeInTheDocument();
  });

  it('confirms complete pending recurring entries from the task center without quantity warnings', async () => {
    mockFetch({
      pendingEntries: [
        {
          id: 'pending-complete',
          planId: 'sip-001',
          status: 'pending',
          generatedAt: '2026-06-18T09:00:00.000Z',
          event: {
            id: 'sip-buy-complete',
            date: '2026-06-18',
            productId: 'fund-001',
            amount: 1000,
            quantity: 900,
            currency: 'CNY'
          }
        }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));
    await user.click(await screen.findByRole('button', { name: '确认入账' }));

    expect(await screen.findByText('定投已确认')).toBeInTheDocument();
    expect(screen.queryByText('这笔记录缺少真实成交份额')).not.toBeInTheDocument();
  });

  it('keeps task-center pending entries visible when confirm or reject fails', async () => {
    const fetchMock = mockFetch({
      pendingConfirmError: { error: 'invalid_ledger_event', field: 'productId' },
      pendingRejectError: { error: 'failed' }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));
    await user.click(await screen.findByRole('button', { name: '确认入账' }));

    expect(await screen.findByText('定投确认失败：产品无效、已关闭、与账户不匹配，或估值前还有待处理现金流')).toBeInTheDocument();
    expect(screen.getByText('待确认定投 · 易方达沪深300ETF联接 · 2026-06-18 · ¥1,000.00')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '拒绝入账' }));

    expect(await screen.findByText('定投拒绝失败')).toBeInTheDocument();
    expect(screen.getByText('待确认定投 · 易方达沪深300ETF联接 · 2026-06-18 · ¥1,000.00')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/pending-entries/pending-confirm/confirm', expect.objectContaining({ method: 'POST' }));
    expect(fetchMock).toHaveBeenCalledWith('/api/pending-entries/pending-confirm/reject', expect.objectContaining({ method: 'POST' }));
  });

  it('shows data-quality issue failure state', async () => {
    mockFetch({ failWrites: true });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));
    await user.click(await screen.findByRole('button', { name: '接受风险：缺失成本' }));

    expect(await screen.findByText('数据质量处理失败')).toBeInTheDocument();
  });

  it('shows batch data-quality failure state', async () => {
    mockFetch({ failWrites: true });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));
    await user.click(await screen.findByRole('button', { name: '接受当前筛选风险' }));

    expect(await screen.findByText('数据质量处理失败')).toBeInTheDocument();
  });

  it('surfaces user-oriented workflow guidance across setup, records, analysis, and data sources', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);

    expect(await screen.findByRole('heading', { name: '投资总览' })).toBeInTheDocument();
    expect(screen.getByText('补齐账本入口')).toBeInTheDocument();
    expect(screen.queryByText('已有基金、股票或理财产品从这里建账，避免把历史持仓伪造成今日买入。')).not.toBeInTheDocument();
    expect(screen.getByTitle('已有基金、股票或理财产品从这里建账，避免把历史持仓伪造成今日买入。')).toBeInTheDocument();
    expect(screen.getByTitle('先选记录对象，再选择记录动作；买入、估值和卖出/赎回会写入当前产品，入金和出金只写入账户。')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '初始化导入' }));
    expect(await screen.findByText('先选你的建账场景')).toBeInTheDocument();
    expect(screen.getByText('我只有当前市值')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '记录明细' }));
    expect(await screen.findByText('修订工作区')).toBeInTheDocument();
    expect(screen.getByText('影响范围：从被修订日期起重算该产品后续状态')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '收益分析' }));
    expect(await screen.findByRole('heading', { name: '收益口径' })).toBeInTheDocument();
    expect(screen.getAllByText('建账后精确').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('基准数字和来源')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '数据源' }));
    expect(await screen.findByText('Provider 健康检查')).toBeInTheDocument();
    expect(screen.getByText('缓存缺口由后台任务补齐')).toBeInTheDocument();
  });

  it('shows data-source cache trends grouped by kind', async () => {
    mockFetch({
      baselineDataPoints: [
        { id: 'CSI300_CLOSE:2026-06-17', kind: 'CSI300_CLOSE', value: 3900, date: '2026-06-17', source: 'fixture', currency: 'CNY' },
        { id: 'CSI300_CLOSE:2026-06-18', kind: 'CSI300_CLOSE', value: 3977.55, date: '2026-06-18', source: 'fixture', currency: 'CNY' },
        { id: 'USD_CNY:2026-06-17', kind: 'USD_CNY', value: 7.17, date: '2026-06-17', source: 'fixture', currency: 'CNY' },
        { id: 'USD_CNY:2026-06-18', kind: 'USD_CNY', value: 7.18, date: '2026-06-18', source: 'fixture', currency: 'CNY' },
        { id: 'CN_SAVINGS_BOND_5Y:2026-06-10', kind: 'CN_SAVINGS_BOND_5Y', value: 0.017, date: '2026-06-10', source: 'fixture', currency: 'CNY' },
        { id: 'CUSTOM_KIND:2026-06-18', kind: 'CUSTOM_KIND', value: 1.23, date: '2026-06-18', source: 'fixture', currency: 'CNY' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '数据源' }));

    expect(await screen.findByRole('heading', { name: '缓存时序趋势' })).toBeInTheDocument();
    expect(screen.getByText('沪深300收盘点位 · 2 个缓存点 · 2026-06-17 -> 2026-06-18')).toBeInTheDocument();
    expect(screen.getByText('USD/CNY 汇率 · 2 个缓存点 · 2026-06-17 -> 2026-06-18')).toBeInTheDocument();
    expect(screen.getByText('五年期储蓄国债年利率 · 1 个缓存点 · 2026-06-10 -> 2026-06-10')).toBeInTheDocument();
    expect(screen.getByText('CUSTOM_KIND · 1 个缓存点 · 2026-06-18 -> 2026-06-18')).toBeInTheDocument();
    expect(screen.getByLabelText('沪深300收盘点位缓存折线图')).toBeInTheDocument();
    expect(screen.getByLabelText('USD/CNY 汇率缓存折线图')).toBeInTheDocument();
    expect(screen.getAllByText('2026-06-18 3977.55 CNY').length).toBeGreaterThan(0);
    expect(screen.getAllByText('2026-06-18 7.18 CNY').length).toBeGreaterThan(0);
  });

  it('shows a top data-source selector for requested stock indices and filters cache visibility', async () => {
    mockFetch({
      baselineDataPoints: [
        { id: 'SSE50_CLOSE:2026-06-18', kind: 'SSE50_CLOSE', value: 2650, date: '2026-06-18', source: 'fixture', currency: 'CNY' },
        { id: 'CSI300_CLOSE:2026-06-18', kind: 'CSI300_CLOSE', value: 3977.55, date: '2026-06-18', source: 'fixture', currency: 'CNY' },
        { id: 'SP500_CLOSE:2026-06-18', kind: 'SP500_CLOSE', value: 5200, date: '2026-06-18', source: 'fixture', currency: 'USD' },
        { id: 'NASDAQ100_CLOSE:2026-06-18', kind: 'NASDAQ100_CLOSE', value: 18000, date: '2026-06-18', source: 'fixture', currency: 'USD' },
        { id: 'USD_CNY:2026-06-18', kind: 'USD_CNY', value: 7.18, date: '2026-06-18', source: 'fixture', currency: 'CNY' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '数据源' }));

    expect(await screen.findByLabelText('数据源筛选')).toHaveValue('all');
    expect(screen.getByRole('option', { name: '上证50' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '沪深300' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '标普500' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '纳斯达克100' })).toBeInTheDocument();
    expect(screen.getByLabelText('缓存时序趋势')).toHaveClass('sourceTrendPanel', 'primarySourceTrendPanel');
    expect(screen.getByLabelText('数据源工作区').firstElementChild).toBe(screen.getByLabelText('缓存时序趋势'));
    expect(screen.getByText('上证50收盘点位 · 1 个缓存点 · 2026-06-18 -> 2026-06-18')).toBeInTheDocument();
    expect(screen.getByText('纳斯达克100收盘点位 · 1 个缓存点 · 2026-06-18 -> 2026-06-18')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('数据源筛选'), 'NASDAQ100_CLOSE');
    expect(screen.getByText('纳斯达克100收盘点位 · 1 个缓存点 · 2026-06-18 -> 2026-06-18')).toBeInTheDocument();
    expect(screen.queryByText('上证50收盘点位 · 1 个缓存点 · 2026-06-18 -> 2026-06-18')).not.toBeInTheDocument();
    expect(screen.getByLabelText('基准数据缓存')).toHaveTextContent('纳斯达克100收盘点位');
  });

  it('refreshes only the selected data source when a specific source is selected', async () => {
    const fetchMock = mockFetch({
      baselineDataPoints: [
        { id: 'NASDAQ100_CLOSE:2026-06-18', kind: 'NASDAQ100_CLOSE', value: 18000, date: '2026-06-18', source: 'fixture', currency: 'USD' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '数据源' }));
    await user.selectOptions(screen.getByLabelText('数据源筛选'), 'NASDAQ100_CLOSE');
    await user.click(screen.getByRole('button', { name: '刷新真实 Provider' }));

    expect(await screen.findByText('Provider 已刷新：新增 3，跳过 0')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/providers/refresh',
      expect.objectContaining({
        body: JSON.stringify({ kinds: ['NASDAQ100_CLOSE'], dates: [testTodayIsoDate()] })
      })
    );
  });

  it('presents data sources as a cache/provider workbench with status lanes', async () => {
    mockFetch({
      baselineDataPoints: [
        { id: 'CSI300_CLOSE:2026-06-17', kind: 'CSI300_CLOSE', value: 3900, date: '2026-06-17', source: 'fixture', currency: 'CNY' },
        { id: 'USD_CNY:2026-06-18', kind: 'USD_CNY', value: 7.18, date: '2026-06-18', source: 'fixture', currency: 'CNY' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '数据源' }));

    expect(await screen.findByLabelText('数据源工作台状态')).toHaveClass('sourceStatusBoard');
    expect(screen.getByLabelText('缓存状态')).toHaveClass('sourceSummaryLane', 'cache');
    expect(screen.getByText('缓存点 2')).toBeInTheDocument();
    expect(screen.getByLabelText('趋势状态')).toHaveClass('sourceSummaryLane', 'trend');
    expect(screen.getByText('时序 2 组')).toBeInTheDocument();
    expect(screen.getByLabelText('Provider 状态')).toHaveClass('sourceSummaryLane', 'provider');
    expect(screen.getByText('Provider 1/2 启用')).toBeInTheDocument();
    expect(screen.getByLabelText('配置风险')).toHaveClass('sourceSummaryLane', 'risk');
    expect(screen.getByText('待配置 1 项')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '刷新真实 Provider' })).toHaveClass('providerRefreshCommand');
    expect(screen.getByLabelText('数据源工作区')).toHaveClass('sourceWorkbench');
  });

  it('shows product valuation acquisition tasks on the data-source page', async () => {
    mockFetch({
      products: [
        { id: 'stock-001', accountId: 'broker', name: '招商银行', kind: 'stock', currency: 'CNY', status: 'open', code: '600036', market: 'SSE', valuationSource: 'auto', providerSymbol: 'SSE:600036' },
        { id: 'wealth-001', accountId: 'fund-account', name: '银行理财', kind: 'bank_wealth', currency: 'CNY', status: 'open', code: '103554', market: 'BANK_MANUAL', valuationSource: 'manual' },
        { id: 'closed-fund', accountId: 'fund-account', name: '已赎回基金', kind: 'off_exchange_fund', currency: 'CNY', status: 'closed', code: '110020', market: 'CN_FUND', valuationSource: 'auto', providerSymbol: 'CN_FUND:110020' }
      ],
      productValuationPoints: [
        { id: 'stock-001:2026-04-04', productId: 'stock-001', date: '2026-04-04', unitValue: 29.5, marketValue: 2950, currency: 'CNY', source: 'fixture', fallback: false },
        { id: 'stock-001:2026-07-12', productId: 'stock-001', date: '2026-07-12', unitValue: 32.5, marketValue: 3250, currency: 'CNY', source: 'fixture', fallback: false },
        { id: 'stock-001:2026-07-12:z', productId: 'stock-001', date: '2026-07-12', unitValue: 33.5, marketValue: 3350, currency: 'CNY', source: 'fixture-late', fallback: false },
        { id: 'wealth-001:2026-07-12', productId: 'wealth-001', date: '2026-07-12', unitValue: 1.2, marketValue: 1200, currency: 'CNY', source: 'manual carry-forward', fallback: true }
      ],
      jobs: [
        { id: 'product_valuation_refresh:2026-07-12T16:00:00.000Z', type: 'product_valuation_refresh', status: 'success', finishedAt: '2026-07-12T16:00:00.000Z', generatedRecords: 2, skippedRecords: 0 },
        { id: 'product_valuation_refresh:z', type: 'product_valuation_refresh', status: 'success', finishedAt: '2026-07-12T16:00:00.000Z', generatedRecords: 3, skippedRecords: 1 },
        { id: 'product_valuation_backfill:2026-07-12T16:00:00.000Z', type: 'product_valuation_backfill', status: 'success', finishedAt: '2026-07-12T16:00:00.000Z', generatedRecords: 100, skippedRecords: 0 }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '数据源' }));

    const panel = await screen.findByLabelText('产品估值获取任务');
    expect(panel).toHaveClass('productAcquisitionPanel');
    expect(within(panel).getByText('产品估值 2/2 覆盖')).toBeInTheDocument();
    expect(within(panel).getByText('自动 1 · 手动/沿用 1')).toBeInTheDocument();
    expect(within(panel).getByText('招商银行 · 自动刷新 · SSE:600036')).toBeInTheDocument();
    expect(within(panel).getByText('最近 2026-07-12 · 单位净值 33.5000 · 市值 ¥3,350.00')).toBeInTheDocument();
    expect(within(panel).getByText('100天回补 3/100 · 2026-04-04 -> 2026-07-12')).toBeInTheDocument();
    expect(within(panel).getByText('银行理财 · 手动/沿用 · BANK_MANUAL')).toBeInTheDocument();
    expect(within(panel).getByText('最近 2026-07-12 · 单位净值 1.2000 · 市值 ¥1,200.00 · fallback')).toBeInTheDocument();
    expect(within(panel).getByText('产品估值刷新：成功 · 最近运行 2026-07-12T16:00:00.000Z · 生成 3 · 跳过 1')).toBeInTheDocument();
    expect(within(panel).getByText('产品估值回补：成功 · 最近运行 2026-07-12T16:00:00.000Z · 生成 100 · 跳过 0')).toBeInTheDocument();
    expect(within(panel).queryByText('已赎回基金 · 自动刷新')).not.toBeInTheDocument();
  });

  it('shows an empty product acquisition state when there are no current holdings', async () => {
    mockFetch({
      products: [],
      productValuationPoints: [],
      jobs: [
        { id: 'product-refresh-skipped', type: 'product_valuation_refresh', status: 'skipped' },
        { id: 'product-refresh-success', type: 'product_valuation_refresh', status: 'success', finishedAt: '2026-07-12T16:00:00.000Z', generatedRecords: 0, skippedRecords: 0 }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '数据源' }));

    const panel = await screen.findByLabelText('产品估值获取任务');
    expect(within(panel).getByText('产品估值 0/0 覆盖')).toBeInTheDocument();
    expect(within(panel).getByText('产品估值刷新：成功 · 最近运行 2026-07-12T16:00:00.000Z · 生成 0 · 跳过 0')).toBeInTheDocument();
    expect(within(panel).getByText('产品估值回补：尚未运行')).toBeInTheDocument();
    expect(within(panel).getByText('暂无持仓产品需要估值获取')).toBeInTheDocument();
  });

  it('shows empty data-source workbench states before cache points or providers exist', async () => {
    mockFetch({ baselineDataPoints: [], providers: [] });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '数据源' }));

    expect(await screen.findByText('缓存点 0')).toBeInTheDocument();
    expect(screen.getByText('等待后台补齐')).toBeInTheDocument();
    expect(screen.getByText('Provider 0/0 启用')).toBeInTheDocument();
    expect(screen.getByText('未配置')).toBeInTheDocument();
    expect(screen.getByText('待配置 0 项')).toBeInTheDocument();
    expect(screen.getByText('暂无阻塞')).toBeInTheDocument();
  });

  it('lets users inspect individual cached data-source points from the trend chart', async () => {
    mockFetch({
      baselineDataPoints: [
        { id: 'USD_CNY:2026-06-17', kind: 'USD_CNY', value: 7.17, date: '2026-06-17', source: 'fixture', currency: 'CNY' },
        { id: 'USD_CNY:2026-06-18', kind: 'USD_CNY', value: 7.18, date: '2026-06-18', source: 'fixture', currency: 'CNY', fallback: true }
      ],
      refreshedBaselineDataPoints: [
        { id: 'USD_CNY:2026-06-19', kind: 'USD_CNY', value: 7.19, date: '2026-06-19', source: 'provider', currency: 'CNY' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '数据源' }));

    const laterPoint = await screen.findByLabelText('USD/CNY 汇率 2026-06-18 缓存点');
    fireEvent.focus(laterPoint);

    expect(screen.getByText('当前点 2026-06-18 · 7.18 CNY · 来源 fixture · fallback')).toBeInTheDocument();
    expect(screen.queryByText('2026-06-18 7.18 CNY · fallback', { selector: 'figcaption span' })).not.toBeInTheDocument();
    expect(screen.getByTitle('缓存点明细通过图中点位查看，避免把每一天的原始数值平铺到页面上。')).toHaveClass('sourceTrendMeta');
    fireEvent.mouseEnter(screen.getByLabelText('USD/CNY 汇率 2026-06-17 缓存点'));
    expect(screen.getByText('当前点 2026-06-17 · 7.17 CNY · 来源 fixture')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '刷新真实 Provider' }));
    expect(await screen.findByText('Provider 已刷新：新增 3，跳过 0')).toBeInTheDocument();
    expect(screen.getByText('当前点 2026-06-19 · 7.19 CNY · 来源 provider')).toBeInTheDocument();
  });

  it('falls back when data-quality issue has no suggested action', async () => {
    mockFetch({ qualityIssues: [{ id: 'fallback-issue', message: 'fallback 汇率' }] });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));
    await user.selectOptions(screen.getByLabelText('严重级别'), 'warning');

    expect(await screen.findByText(/检查并处理/)).toBeInTheDocument();
  });

  it('shows orphan product data-quality issues with a user-facing label', async () => {
    mockFetch({
      qualityIssues: [
        {
          id: 'orphan_product_event:orphan-product',
          type: 'orphan_product_event',
          severity: 'error',
          productId: 'orphan-product',
          message: '缺少产品资料',
          suggestedAction: '补充产品资料或清理孤儿流水',
          createdAt: '2026-06-18T10:00:00.000Z'
        }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));

    expect(await screen.findByText('错误 · 缺失产品资料 · orphan-product · 补充产品资料或清理孤儿流水')).toHaveAttribute(
      'title',
      'severity=error · type=orphan_product_event'
    );
    expect(screen.queryByRole('button', { name: '查看相关记录：缺少产品资料' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '补充产品资料：缺少产品资料' }));

    expect(await screen.findByRole('heading', { name: '初始化导入' })).toBeInTheDocument();
  });

  it('filters orphan product data-quality issues with user-facing option labels', async () => {
    mockFetch({
      qualityIssues: [
        {
          id: 'orphan_product_event:orphan-product',
          type: 'orphan_product_event',
          severity: 'error',
          productId: 'orphan-product',
          message: '缺少产品资料',
          suggestedAction: '补充产品资料或清理孤儿流水',
          createdAt: '2026-06-18T10:00:00.000Z'
        },
        {
          id: 'missing-cost',
          type: 'missing_cost_basis',
          severity: 'warning',
          productId: 'fund-001',
          message: '缺失成本',
          suggestedAction: '补充期初成本',
          createdAt: '2026-06-18T10:05:00.000Z'
        }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));

    expect(screen.getByRole('option', { name: '缺失产品资料' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '错误' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '警告' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '提示' })).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('问题类型'), 'orphan_product_event');

    expect(screen.getByText('缺少产品资料')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '标记已解决：缺失成本' })).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('问题类型'), 'all');
    await user.selectOptions(screen.getByLabelText('严重级别'), 'warning');

    expect(screen.getByRole('button', { name: '标记已解决：缺失成本' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '标记已解决：缺少产品资料' })).not.toBeInTheDocument();
  });

  it('surfaces FX data-quality issues on analysis and refreshes USD/CNY there', async () => {
    const fetchMock = mockFetch({
      qualityIssues: [
        {
          id: 'missing-fx',
          type: 'missing_fx_rate',
          severity: 'error',
          message: '缺少 USD/CNY 汇率',
          suggestedAction: '刷新 USD/CNY 汇率',
          productId: 'usd-fund',
          createdAt: '2026-06-18T10:00:00.000Z'
        }
      ],
      qualityIssuesAfterProviderRefresh: []
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '收益分析' }));

    expect(await screen.findByText('汇率风险处理')).toBeInTheDocument();
    expect(screen.getByText('缺少 USD/CNY 汇率')).toBeInTheDocument();
    expect(screen.getByText('usd-fund · 刷新 USD/CNY 汇率')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '刷新 USD/CNY 汇率' }));

    expect(await screen.findByText('USD/CNY 已刷新：新增 3，跳过 0')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('汇率风险处理')).not.toBeInTheDocument());
    expect(screen.queryByText('缺少 USD/CNY 汇率')).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/providers/refresh',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"USD_CNY"')
      })
    );
  });

  it('shows analysis FX refresh failure state', async () => {
    mockFetch({
      failWrites: true,
      qualityIssues: [
        {
          id: 'fallback-fx',
          type: 'fallback_fx',
          severity: 'warning',
          message: 'fallback 汇率',
          createdAt: '2026-06-18T10:00:00.000Z'
        }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '收益分析' }));
    expect(await screen.findByText('组合 · 刷新 USD/CNY 汇率')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: '刷新 USD/CNY 汇率' }));

    expect(await screen.findByText('USD/CNY 刷新失败')).toBeInTheDocument();
  });

  it('shows and handles pending recurring entries on the dashboard', async () => {
    const fetchMock = mockFetch({
      qualityIssuesAfterLedgerEvent: [
        {
          id: 'estimated_quantity:sip-buy-001',
          type: 'estimated_quantity',
          severity: 'info',
          productId: 'fund-001',
          message: '缺少成交份额',
          suggestedAction: '在记录明细中修订这笔买入，补充真实成交份额'
        }
      ]
    });
    const user = userEvent.setup();

    render(<App />);

    expect(await screen.findByText('待确认定投')).toBeInTheDocument();
    expect(screen.getByText('待确认定投 · 易方达沪深300ETF联接 · 2026-06-18 · ¥1,000.00')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '确认入账' }));

    expect(await screen.findByText('定投已确认；这笔记录缺少真实成交份额，请到数据质量事项或记录明细中补充')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '处理成交份额' }));

    expect(await screen.findByRole('heading', { name: '任务中心' })).toBeInTheDocument();
    expect(await screen.findByText('缺少成交份额')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/pending-entries/pending-confirm/confirm', expect.objectContaining({ method: 'POST' }));
  });

  it('refreshes dashboard summary, next action, and data-quality state after confirming a recurring entry', async () => {
    mockFetch({
      summary: {
        totalMarketValue: 1000,
        totalProfit: 0,
        nextActions: [{ id: 'confirm-sip', label: '确认 1 笔定投' }],
        dataQualityIssues: []
      },
      summaryAfterLedgerEvent: {
        totalMarketValue: 2000,
        totalProfit: 0,
        nextActions: [],
        dataQualityIssues: [{ id: 'estimated_quantity:sip-buy-001', message: '缺少成交份额' }]
      },
      pendingEntriesAfterLedgerEvent: [],
      qualityIssuesAfterLedgerEvent: [
        {
          id: 'estimated_quantity:sip-buy-001',
          type: 'estimated_quantity',
          severity: 'info',
          productId: 'fund-001',
          message: '缺少成交份额'
        }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    expect(await screen.findByText('确认 1 笔定投')).toBeInTheDocument();
    expect(screen.getAllByText('¥1,000.00').length).toBeGreaterThanOrEqual(1);
    await user.click(screen.getByRole('button', { name: '确认入账' }));

    expect(await screen.findByText('定投已确认；这笔记录缺少真实成交份额，请到数据质量事项或记录明细中补充')).toBeInTheDocument();
    expect(await screen.findByText('暂无待办')).toBeInTheDocument();
    expect(await screen.findByText('缺少成交份额')).toBeInTheDocument();
    expect(screen.getAllByText('¥2,000.00').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('待确认定投 · 易方达沪深300ETF联接 · 2026-06-18 · ¥1,000.00')).not.toBeInTheDocument();
  });

  it('shows pending recurring frequency, product, and event date before confirmation', async () => {
    mockFetch({
      pendingEntries: [
        {
          id: 'pending-daily',
          planId: 'sip-daily',
          status: 'pending',
          generatedAt: '2026-06-20T09:00:00.000Z',
          event: {
            id: 'daily-buy',
            productId: 'fund-001',
            date: '2026-06-20',
            amount: 1000,
            currency: 'CNY'
          }
        }
      ],
      recurringPlans: [
        {
          id: 'sip-daily',
          accountId: 'fund-account',
          productId: 'fund-001',
          amount: 1000,
          currency: 'CNY',
          frequency: 'daily',
          nextRunDate: '2026-06-21',
          status: 'active'
        }
      ]
    });

    render(<App />);

    expect(await screen.findByText('每个交易日定投 · 易方达沪深300ETF联接 · 2026-06-20 · ¥1,000.00')).toBeInTheDocument();
  });

  it('confirms pending recurring entries without a missing-quantity warning when quantity is present', async () => {
    mockFetch({
      pendingEntries: [
        {
          id: 'pending-with-quantity',
          planId: 'sip-daily',
          status: 'pending',
          generatedAt: '2026-06-20T09:00:00.000Z',
          event: {
            id: 'daily-buy-with-quantity',
            productId: 'fund-001',
            date: '2026-06-20',
            amount: 1000,
            quantity: 820.5,
            currency: 'CNY'
          }
        }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '确认入账' }));

    expect(await screen.findByText('定投已确认')).toBeInTheDocument();
    expect(screen.queryByText(/缺少真实成交份额/)).not.toBeInTheDocument();
  });

  it('confirms bank wealth pending recurring entries without asking for trade quantity', async () => {
    mockFetch({
      products: [
        { id: 'wealth-001', accountId: 'wealth-account', name: '稳健理财', kind: 'bank_wealth', currency: 'CNY', status: 'open' }
      ],
      pendingEntries: [
        {
          id: 'pending-wealth',
          planId: 'sip-wealth',
          status: 'pending',
          generatedAt: '2026-06-18T09:00:00.000Z',
          event: {
            id: 'wealth-buy',
            productId: 'wealth-001',
            date: '2026-06-18',
            amount: 1000,
            currency: 'CNY'
          }
        }
      ],
      recurringPlans: [
        {
          id: 'sip-wealth',
          accountId: 'wealth-account',
          productId: 'wealth-001',
          amount: 1000,
          currency: 'CNY',
          frequency: 'monthly',
          nextRunDate: '2026-07-18',
          status: 'active'
        }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    expect(await screen.findByText('每月定投 · 稳健理财 · 2026-06-18 · ¥1,000.00')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: '确认入账' }));

    expect(await screen.findByText('定投已确认')).toBeInTheDocument();
    expect(screen.queryByText(/缺少真实成交份额/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '处理成交份额' })).not.toBeInTheDocument();
  });

  it('shows weekly and monthly pending recurring labels', async () => {
    mockFetch({
      pendingEntries: [
        {
          id: 'pending-weekly',
          planId: 'sip-weekly',
          status: 'pending',
          generatedAt: '2026-06-19T09:00:00.000Z',
          event: { id: 'weekly-buy', productId: 'fund-001', date: '2026-06-19', amount: 500, currency: 'CNY' }
        },
        {
          id: 'pending-monthly',
          planId: 'sip-monthly',
          status: 'pending',
          generatedAt: '2026-06-20T09:00:00.000Z',
          event: { id: 'monthly-buy', productId: 'fund-001', date: '2026-06-20', amount: 800, currency: 'CNY' }
        }
      ],
      recurringPlans: [
        {
          id: 'sip-weekly',
          accountId: 'fund-account',
          productId: 'fund-001',
          amount: 500,
          currency: 'CNY',
          frequency: 'weekly',
          nextRunDate: '2026-06-26',
          status: 'active'
        },
        {
          id: 'sip-monthly',
          accountId: 'fund-account',
          productId: 'fund-001',
          amount: 800,
          currency: 'CNY',
          frequency: 'monthly',
          nextRunDate: '2026-07-20',
          status: 'active'
        }
      ]
    });

    render(<App />);

    expect(await screen.findByText('每周定投 · 易方达沪深300ETF联接 · 2026-06-19 · ¥500.00')).toBeInTheDocument();
    expect(screen.getByText('每月定投 · 易方达沪深300ETF联接 · 2026-06-20 · ¥800.00')).toBeInTheDocument();
  });

  it('shows USD recurring plan and pending amounts without a CNY symbol', async () => {
    mockFetch({
      products: [
        { id: 'usd-fund', accountId: 'usd-account', name: '美元基金', currency: 'USD', status: 'open' }
      ],
      pendingEntries: [
        {
          id: 'pending-usd',
          planId: 'sip-usd',
          status: 'pending',
          generatedAt: '2026-06-18T09:00:00.000Z',
          event: { id: 'usd-buy', productId: 'usd-fund', date: '2026-06-18', amount: 100, currency: 'USD' }
        }
      ],
      recurringPlans: [
        {
          id: 'sip-usd',
          accountId: 'usd-account',
          productId: 'usd-fund',
          amount: 100,
          currency: 'USD',
          frequency: 'monthly',
          nextRunDate: '2026-07-18',
          status: 'active'
        }
      ]
    });

    render(<App />);

    expect(await screen.findByText('每月定投 · 美元基金 · 2026-06-18 · USD $100.00')).toBeInTheDocument();
    expect(screen.getByText('USD $100.00 · 每月定投 · 下次 2026-07-18 · 执行中')).toBeInTheDocument();
    expect(screen.queryByText(/每月定投 · 美元基金 · 2026-06-18 · ¥100\.00/)).not.toBeInTheDocument();
    expect(screen.queryByText(/monthly · 下次 2026-07-18 · active/)).not.toBeInTheDocument();
  });

  it('rejects pending recurring entries from the dashboard', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);

    expect(await screen.findByText('待确认定投')).toBeInTheDocument();
    expect(screen.getByText('待确认定投 · 易方达沪深300ETF联接 · 2026-06-18 · ¥1,000.00')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '拒绝入账' }));

    expect(await screen.findByText('定投已拒绝')).toBeInTheDocument();
    expect(screen.queryByText('待确认定投 · 易方达沪深300ETF联接 · 2026-06-18 · ¥1,000.00')).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/pending-entries/pending-confirm/reject', expect.objectContaining({ method: 'POST' }));
  });

  it('creates recurring plans from the dashboard and can trigger due generation', async () => {
    const today = testTodayIsoDate();
    const fetchMock = mockFetch({
      products: [
        { id: 'fund-001', accountId: 'fund-account', name: '易方达沪深300ETF联接', kind: 'off_exchange_fund', currency: 'CNY', status: 'open' },
        { id: 'stock-001', accountId: 'broker', name: '贵州茅台', kind: 'stock', currency: 'CNY', status: 'open', code: '600519', market: 'SSE', valuationSource: 'auto' }
      ],
      recurringPlans: [
        {
          id: 'sip-existing',
          accountId: 'fund-account',
          productId: 'fund-001',
          amount: 500,
          currency: 'CNY',
          frequency: 'weekly',
          nextRunDate: '2026-06-25',
          status: 'active'
        },
        {
          id: 'sip-other',
          accountId: 'broker',
          productId: 'stock-001',
          amount: 600,
          currency: 'CNY',
          frequency: 'monthly',
          nextRunDate: '2026-06-26',
          status: 'active'
        }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    expect(await screen.findByText('定投计划')).toBeInTheDocument();
    expect(screen.getByText('sip-existing')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '暂停 sip-existing' }));
    expect(await screen.findByText('定投计划已暂停')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/recurring-plans/sip-existing',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ status: 'paused' })
      })
    );
    await user.click(screen.getByRole('button', { name: '恢复 sip-existing' }));
    expect(await screen.findByText('定投计划已恢复')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/recurring-plans/sip-existing',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ status: 'active' })
      })
    );
    await user.selectOptions(screen.getByLabelText('定投产品'), 'stock-001');
    expect(screen.getByLabelText('定投产品名称')).toHaveValue('贵州茅台');
    expect(screen.getByLabelText('定投产品代码')).toHaveValue('600519');
    expect(screen.getByLabelText('定投产品归属账户')).toHaveValue('华泰证券');
    expect(screen.getByLabelText('定投产品类型')).toHaveValue('股票');
    expect(screen.getByLabelText('定投产品市场/渠道')).toHaveValue('SSE');
    expect(screen.getByLabelText('定投产品估值方式')).toHaveValue('自动估值');
    expect(screen.getByLabelText('定投产品名称')).toHaveAttribute('readonly');
    await user.clear(screen.getByLabelText('定投金额'));
    await user.type(screen.getByLabelText('定投金额'), '1500');
    await user.selectOptions(screen.getByLabelText('定投频率'), 'monthly');
    await user.clear(screen.getByLabelText('下次生成日期'));
    await user.type(screen.getByLabelText('下次生成日期'), '2026-06-18');
    await user.click(screen.getByRole('button', { name: '保存定投计划' }));
    expect(await screen.findByText('定投计划已保存')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/recurring-plans',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"productId":"stock-001"')
      })
    );

    await user.click(screen.getByRole('button', { name: '任务中心' }));
    await user.click(await screen.findByRole('button', { name: '生成到期定投' }));
    expect(await screen.findByText('到期定投已生成：1，跳过 0')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/jobs/recurring-investments/generate',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining(today)
      })
    );

    await user.clear(screen.getByLabelText('定投生成日期'));
    await user.type(screen.getByLabelText('定投生成日期'), '2026-06-22');
    await user.type(screen.getByLabelText('非交易日'), '2026-06-19');
    await user.type(screen.getByLabelText('调休交易日'), '2026-06-20');
    await user.click(screen.getByRole('button', { name: '生成到期定投' }));
    expect(await screen.findByText('到期定投已生成：1，跳过 0')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/jobs/recurring-investments/generate',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          date: '2026-06-22',
          tradingCalendar: {
            nonTradingDates: ['2026-06-19'],
            tradingDates: ['2026-06-20']
          }
        })
      })
    );
    await user.clear(screen.getByLabelText('调休交易日'));
    await user.click(screen.getByRole('button', { name: '生成到期定投' }));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/jobs/recurring-investments/generate',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          date: '2026-06-22',
          tradingCalendar: {
            nonTradingDates: ['2026-06-19']
          }
        })
      })
    );

    await user.clear(screen.getByLabelText('非交易日'));
    await user.type(screen.getByLabelText('调休交易日'), '2026-06-20');
    await user.click(screen.getByRole('button', { name: '生成到期定投' }));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/jobs/recurring-investments/generate',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          date: '2026-06-22',
          tradingCalendar: {
            tradingDates: ['2026-06-20']
          }
        })
      })
    );
  });

  it('shows recurring plan and generation failure states', async () => {
    mockFetch({ failWrites: true });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '保存定投计划' }));
    expect(await screen.findByText('定投计划保存失败')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '任务中心' }));
    await user.click(await screen.findByRole('button', { name: '生成到期定投' }));
    expect(await screen.findByText('到期定投生成失败')).toBeInTheDocument();
  });

  it('shows pause and resume failure states for recurring plans', async () => {
    mockFetch({
      recurringPlanStatusError: { error: 'failed' },
      recurringPlans: [
        {
          id: 'sip-active',
          accountId: 'fund-account',
          productId: 'fund-001',
          amount: 500,
          currency: 'CNY',
          frequency: 'weekly',
          nextRunDate: '2026-06-25',
          status: 'active'
        },
        {
          id: 'sip-paused',
          accountId: 'fund-account',
          productId: 'fund-001',
          amount: 800,
          currency: 'CNY',
          frequency: 'monthly',
          nextRunDate: '2026-06-26',
          status: 'paused'
        }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '暂停 sip-active' }));
    expect(await screen.findByText('定投计划暂停失败')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '恢复 sip-paused' }));
    expect(await screen.findByText('定投计划恢复失败')).toBeInTheDocument();
  });

  it('surfaces recurring plan validation details when saving fails', async () => {
    const cases = [
      ['id', '定投计划保存失败：定投计划已存在，请调整频率或先处理原计划'],
      ['productId', '定投计划保存失败：定投产品无效、已关闭或不支持定投'],
      ['accountId', '定投计划保存失败：定投产品与账户不匹配'],
      ['amount', '定投计划保存失败：定投金额无效'],
      ['currency', '定投计划保存失败：定投币种必须和产品币种一致'],
      ['frequency', '定投计划保存失败：定投频率无效'],
      ['nextRunDate', '定投计划保存失败：下次生成日期无效'],
      ['status', '定投计划保存失败：定投状态无效'],
      ['unknown', '定投计划保存失败：定投计划参数无效']
    ] as const;

    for (const [field, message] of cases) {
      vi.restoreAllMocks();
      cleanup();
      mockFetch({ recurringPlanError: { error: 'invalid_recurring_plan', field } });
      const user = userEvent.setup();

      render(<App />);
      await user.click(await screen.findByRole('button', { name: '保存定投计划' }));

      expect(await screen.findByText(message)).toBeInTheDocument();
    }
  });

  it('refreshes pending summary after generating due recurring entries', async () => {
    mockFetch({
      pendingEntries: [],
      summary: { nextActions: [], dataQualityIssues: [] },
      recurringGenerationResult: { generated: 1, skipped: 0 },
      pendingEntriesAfterRecurringGeneration: [
        {
          id: 'pending-generated',
          planId: 'sip-001',
          status: 'pending',
          generatedAt: '2026-06-21T09:00:00.000Z',
          event: {
            id: 'recurring-buy-generated',
            date: '2026-06-21',
            productId: 'fund-001',
            amount: 1000,
            currency: 'CNY'
          }
        }
      ],
      summaryAfterRecurringGeneration: {
        nextActions: [{ id: 'confirm-sip', label: '确认 1 笔定投' }],
        dataQualityIssues: []
      }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));
    expect(await screen.findByTitle('未确认定投：0 笔')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: '生成到期定投' }));

    expect(await screen.findByText('到期定投已生成：1，跳过 0')).toBeInTheDocument();
    expect(await screen.findByTitle('未确认定投：1 笔')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '投资总览' }));
    expect(await screen.findByText('确认 1 笔定投')).toBeInTheDocument();
  });

  it('explains skipped recurring generation results', async () => {
    mockFetch({ recurringGenerationResult: { generated: 0, skipped: 2 } });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));
    await user.click(await screen.findByRole('button', { name: '生成到期定投' }));

    expect(await screen.findByText('到期定投已生成：0，跳过 2；跳过通常表示非交易日、产品已关闭或该日期已经生成过')).toBeInTheDocument();
  });

  it('shows concrete recurring generation skip reasons when the API provides them', async () => {
    mockFetch({
      recurringGenerationResult: {
        generated: 0,
        skipped: 5,
        skipReasons: [
          { reason: 'non_trading_day', count: 1 },
          { reason: 'product_closed', count: 1 },
          { reason: 'duplicate_pending', count: 1 },
          { reason: 'missing_reference', count: 1 },
          { reason: 'provider_deferred', count: 1 }
        ]
      }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));
    await user.click(await screen.findByRole('button', { name: '生成到期定投' }));

    expect(await screen.findByText('到期定投已生成：0，跳过 5；非交易日 1，产品已关闭 1，该日期已生成过 1，计划引用缺失 1，provider_deferred 1')).toBeInTheDocument();
  });

  it('blocks recurring generation when trading-calendar dates are invalid', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '任务中心' }));
    const callsBeforeGenerate = fetchMock.mock.calls.length;
    await user.clear(screen.getByLabelText('定投生成日期'));
    await user.type(screen.getByLabelText('定投生成日期'), '2026-02-31');
    await user.type(screen.getByLabelText('非交易日'), '2026-06-19');
    await user.click(screen.getByRole('button', { name: '生成到期定投' }));

    expect(await screen.findByText('请输入有效定投生成日期')).toBeInTheDocument();
    expect(fetchMock.mock.calls).toHaveLength(callsBeforeGenerate);

    await user.clear(screen.getByLabelText('定投生成日期'));
    await user.type(screen.getByLabelText('定投生成日期'), '2026-06-22');
    await user.type(screen.getByLabelText('调休交易日'), '2026-13-01');
    await user.click(screen.getByRole('button', { name: '生成到期定投' }));

    expect(await screen.findByText('请输入有效交易日历日期')).toBeInTheDocument();
    expect(fetchMock.mock.calls).toHaveLength(callsBeforeGenerate);
  });

  it('blocks recurring plan creation before a product exists', async () => {
    const fetchMock = mockFetch({ accounts: [], products: [], omitRecurringPlansResponse: true });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '保存定投计划' }));

    expect(await screen.findByText('请先创建或导入一个产品，再保存定投计划')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/recurring-plans', expect.objectContaining({ method: 'POST' }));
  });

  it('blocks recurring plan creation with invalid amount input', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.clear(await screen.findByLabelText('定投金额'));
    await user.type(screen.getByLabelText('定投金额'), 'abc');
    await user.click(screen.getByRole('button', { name: '保存定投计划' }));

    expect(await screen.findByText('请输入有效定投金额')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/recurring-plans', expect.objectContaining({ method: 'POST' }));
  });

  it('blocks recurring plan creation with an invalid next run date', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.clear(await screen.findByLabelText('下次生成日期'));
    await user.type(screen.getByLabelText('下次生成日期'), '2026-02-31');
    await user.click(screen.getByRole('button', { name: '保存定投计划' }));

    expect(await screen.findByText('请输入有效下次生成日期')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/recurring-plans', expect.objectContaining({ method: 'POST' }));
  });

  it('creates a quick-record buy ledger event from the dashboard form', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '买入' }));
    await user.clear(screen.getByLabelText('金额'));
    await user.type(screen.getByLabelText('金额'), '2000');
    await user.clear(screen.getByLabelText('数量/份额'));
    await user.type(screen.getByLabelText('数量/份额'), '1888.88');
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(await screen.findByText('记录已保存')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"amount":1997.6')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"feeRule":"fund_channel_0.12%"')
      })
    );
  });

  it('refreshes dashboard summary and data-quality state after saving a valuation record', async () => {
    mockFetch({
      summary: {
        totalMarketValue: 1000,
        totalProfit: 0,
        dataQualityIssues: [{ id: 'stale_manual_valuation:fund-001', message: '手动估值过期' }]
      },
      summaryAfterLedgerEvent: {
        totalMarketValue: 1200,
        totalProfit: 200,
        dataQualityIssues: []
      },
      qualityIssues: [
        {
          id: 'stale_manual_valuation:fund-001',
          type: 'stale_manual_valuation',
          severity: 'info',
          productId: 'fund-001',
          message: '手动估值过期'
        }
      ],
      qualityIssuesAfterLedgerEvent: []
    });
    const user = userEvent.setup();

    render(<App />);
    expect(await screen.findByText('手动估值过期')).toBeInTheDocument();
    expect(screen.getAllByText('¥1,000.00').length).toBeGreaterThanOrEqual(1);
    await user.click(screen.getByRole('button', { name: '估值' }));
    await user.clear(screen.getByLabelText('当前市值'));
    await user.type(screen.getByLabelText('当前市值'), '1200');
    await user.click(screen.getByLabelText('我已确认前序现金流已登记'));
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(await screen.findByText('记录已保存')).toBeInTheDocument();
    expect(await screen.findByText('暂无异常')).toBeInTheDocument();
    expect(screen.getAllByText('¥1,200.00').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('手动估值过期')).not.toBeInTheDocument();
  });

  it('uses unique ledger event ids for repeated quick records', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '买入' }));
    await user.click(screen.getByRole('button', { name: '保存记录' }));
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    const ledgerBodies = fetchMock.mock.calls
      .filter(([url, init]) => String(url).endsWith('/api/ledger-events') && init && typeof init === 'object' && init.method === 'POST')
      .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as { id: string });

    expect(ledgerBodies).toHaveLength(2);
    expect(new Set(ledgerBodies.map((body) => body.id)).size).toBe(2);
  });

  it('uses unique quick-record ids after the dashboard is remounted', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    const firstRender = render(<App />);
    await user.click(await screen.findByRole('button', { name: '买入' }));
    await user.click(screen.getByRole('button', { name: '保存记录' }));
    firstRender.unmount();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '买入' }));
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    const ledgerBodies = fetchMock.mock.calls
      .filter(([url, init]) => String(url).endsWith('/api/ledger-events') && init && typeof init === 'object' && init.method === 'POST')
      .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as { id: string });

    expect(ledgerBodies).toHaveLength(2);
    expect(new Set(ledgerBodies.map((body) => body.id)).size).toBe(2);
  });

  it('blocks quick-record saves with invalid amount input', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '买入' }));
    await user.clear(screen.getByLabelText('金额'));
    await user.type(screen.getByLabelText('金额'), 'abc');
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(await screen.findByText('请输入有效金额')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/ledger-events', expect.objectContaining({ method: 'POST' }));
  });

  it('blocks estimated-quantity quick records with invalid trade price', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '买入' }));
    await user.clear(screen.getByLabelText('数量/份额'));
    await user.clear(screen.getByLabelText('成交价格'));
    await user.type(screen.getByLabelText('成交价格'), 'abc');
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(await screen.findByText('请输入有效成交价格')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/ledger-events', expect.objectContaining({ method: 'POST' }));
  });

  it('blocks quick-record saves with invalid manual quantity input', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '买入' }));
    await user.clear(screen.getByLabelText('数量/份额'));
    await user.type(screen.getByLabelText('数量/份额'), 'abc');
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(await screen.findByText('请输入有效数量/份额')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/ledger-events', expect.objectContaining({ method: 'POST' }));
  });

  it('lets quick-record users choose the target product and saves that product/account', async () => {
    const fetchMock = mockFetch({
      products: [
        { id: 'fund-001', accountId: 'fund-account', name: '易方达沪深300ETF联接', kind: 'off_exchange_fund', currency: 'CNY', status: 'open' },
        { id: 'stock-001', accountId: 'broker', name: '贵州茅台', kind: 'stock', currency: 'CNY', status: 'open', code: '600519', market: 'SSE', valuationSource: 'auto', feeRule: 'custom_rate', feeRate: 0.00025 }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.selectOptions(await screen.findByLabelText('产品'), 'stock-001');
    expect(screen.getByLabelText('快速记录产品名称')).toHaveValue('贵州茅台');
    expect(screen.getByLabelText('快速记录产品代码')).toHaveValue('600519');
    expect(screen.getByLabelText('快速记录产品归属账户')).toHaveValue('华泰证券');
    expect(screen.getByLabelText('快速记录产品类型')).toHaveValue('股票');
    expect(screen.getByLabelText('快速记录产品市场/渠道')).toHaveValue('SSE');
    expect(screen.getByLabelText('快速记录产品估值方式')).toHaveValue('自动估值');
    expect(screen.getByLabelText('快速记录产品手续费规则')).toHaveValue('自定义费率 0.025%');
    expect(screen.getByLabelText('快速记录产品名称')).toHaveAttribute('readonly');
    expect(screen.queryByLabelText('新产品名称')).not.toBeInTheDocument();
    await user.clear(screen.getByLabelText('金额'));
    await user.type(screen.getByLabelText('金额'), '3000');
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(await screen.findByText('记录已保存')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"productId":"stock-001"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"accountId":"broker"')
      })
    );
  });

  it('uses the selected quick-record date when saving a product transaction', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.clear(await screen.findByLabelText('记录日期'));
    await user.type(screen.getByLabelText('记录日期'), '2026-06-15');
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(await screen.findByText('记录已保存')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"date":"2026-06-15"')
      })
    );
  });

  it('uses the selected quick-record date when checking valuation readiness', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.clear(await screen.findByLabelText('记录日期'));
    await user.type(screen.getByLabelText('记录日期'), '2026-06-15');
    await user.click(screen.getByRole('button', { name: '估值' }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith('/api/products/fund-001/valuation-readiness?date=2026-06-15')
    );
  });

  it('blocks quick-record saving with an invalid record date', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.clear(await screen.findByLabelText('记录日期'));
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(await screen.findByText('请输入有效记录日期')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/ledger-events', expect.objectContaining({ method: 'POST' }));
  });

  it('blocks quick-record saving with an impossible calendar date', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    fireEvent.change(await screen.findByLabelText('记录日期'), { target: { value: '2026-02-31' } });
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(await screen.findByText('请输入有效记录日期')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/ledger-events', expect.objectContaining({ method: 'POST' }));
  });

  it('shows the quick-record product target before the action buttons', async () => {
    mockFetch();

    render(<App />);

    const productSelect = await screen.findByLabelText('产品');
    const buyButton = screen.getByRole('button', { name: '买入' });
    expect(productSelect.compareDocumentPosition(buyButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTitle('先选记录对象，再选择记录动作；买入、估值和卖出/赎回会写入当前产品，入金和出金只写入账户。')).toBeInTheDocument();
  });

  it('makes creating a quick-record product explicit instead of hiding it inside the product select', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);

    expect(await screen.findByLabelText('产品')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '选择已有产品' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: '新建产品' }));

    expect(screen.getByRole('button', { name: '新建产品' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('新产品名称')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '选择已有产品' }));

    expect(screen.getByRole('button', { name: '选择已有产品' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByLabelText('新产品名称')).not.toBeInTheDocument();
    expect(screen.getByLabelText('产品')).toHaveValue('fund-001');
  });

  it('shows the new quick-record product name before the action buttons', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '新建产品' }));

    const productName = screen.getByLabelText('新产品名称');
    const depositButton = screen.getByRole('button', { name: '入金' });
    expect(productName.compareDocumentPosition(depositButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(productName).toHaveAttribute('placeholder', '填写产品名称或代码');
  });

  it('keeps closed products out of the quick-record product selector', async () => {
    mockFetch();

    render(<App />);

    expect(await screen.findByLabelText('产品')).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: '已赎回短债基金' })).not.toBeInTheDocument();
  });

  it('keeps cash products out of the quick-record product selector', async () => {
    mockFetch({
      products: [
        { id: 'cash-cny', accountId: 'fund-account', name: '账户现金', kind: 'cash', currency: 'CNY', status: 'open' },
        { id: 'fund-001', accountId: 'fund-account', name: '易方达沪深300ETF联接', kind: 'off_exchange_fund', currency: 'CNY', status: 'open' }
      ]
    });

    render(<App />);

    const quickProductSelect = await screen.findByTestId('quick-product-select');
    expect(within(quickProductSelect).getByRole('option', { name: '易方达沪深300ETF联接' })).toBeInTheDocument();
    expect(within(quickProductSelect).queryByRole('option', { name: '账户现金' })).not.toBeInTheDocument();
  });

  it('forces a new quick-record product when every existing product is closed', async () => {
    mockFetch({
      products: [
        { id: 'closed-fund', accountId: 'fund-account', name: '已赎回短债基金', currency: 'CNY', status: 'closed' }
      ]
    });

    render(<App />);

    expect(await screen.findByLabelText('新产品名称')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '选择已有产品' })).toBeDisabled();
    expect(screen.queryByText('没有可选产品，请先在这里新建产品再保存记录。')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新建产品' })).toHaveAttribute('title', '没有可选产品，请先在这里新建产品再保存记录。');
    expect(screen.queryByRole('option', { name: '已赎回短债基金' })).not.toBeInTheDocument();
  });

  it('lets quick-record users create a missing product inline before saving a buy', async () => {
    const fetchMock = mockFetch({
      products: [],
      accounts: [
        { id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' },
        { id: 'broker', name: '美股券商', type: 'brokerage', baseCurrency: 'USD' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);

    expect(await screen.findByRole('button', { name: '新建产品' })).toHaveAttribute('title', '没有可选产品，请先在这里新建产品再保存记录。');
    await user.clear(screen.getByLabelText('新产品名称'));
    await user.type(screen.getByLabelText('新产品名称'), 'tesla-us');
    await user.clear(screen.getByLabelText('新产品代码'));
    await user.type(screen.getByLabelText('新产品代码'), 'TSLA');
    await user.selectOptions(screen.getByLabelText('归属账户'), 'broker');
    await user.selectOptions(screen.getByLabelText('新产品类型'), 'stock');
    await user.selectOptions(screen.getByLabelText('新产品市场/渠道'), 'NASDAQ');
    await user.selectOptions(screen.getByLabelText('新产品币种'), 'USD');
    await user.clear(screen.getByLabelText('金额'));
    await user.type(screen.getByLabelText('金额'), '5000');
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(await screen.findByText('记录已保存')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"id":"tesla-us"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products',
      expect.objectContaining({
        body: expect.stringContaining('"accountId":"broker"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products',
      expect.objectContaining({
        body: expect.stringContaining('"currency":"USD"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"productId":"tesla-us"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"accountId":"broker"')
      })
    );
  });

  it('syncs quick-record new product currency from the selected account before saving', async () => {
    const fetchMock = mockFetch({
      products: [],
      accounts: [
        { id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' },
        { id: 'usd-account', name: '美元券商', type: 'brokerage', baseCurrency: 'USD' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.selectOptions(await screen.findByLabelText('归属账户'), 'usd-account');
    await user.clear(screen.getByLabelText('新产品代码'));
    await user.type(screen.getByLabelText('新产品代码'), 'QQQ');

    expect(screen.getByLabelText('新产品币种')).toHaveValue('USD');
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(await screen.findByText('记录已保存')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products',
      expect.objectContaining({
        body: expect.stringContaining('"accountId":"usd-account"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products',
      expect.objectContaining({
        body: expect.stringContaining('"currency":"USD"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"currency":"USD"')
      })
    );
  });

  it('blocks quick-record new product save when product currency does not match the selected account', async () => {
    const fetchMock = mockFetch({
      products: [],
      accounts: [
        { id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' },
        { id: 'usd-account', name: '美元券商', type: 'brokerage', baseCurrency: 'USD' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.selectOptions(await screen.findByLabelText('归属账户'), 'usd-account');
    await user.selectOptions(screen.getByLabelText('新产品币种'), 'CNY');
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(await screen.findByText('新产品币种必须和归属账户币种一致')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/products', expect.objectContaining({ method: 'POST' }));
    expect(fetchMock).not.toHaveBeenCalledWith('/api/ledger-events', expect.objectContaining({ method: 'POST' }));
  });

  it('lets quick-record users switch from an existing product to creating a new product', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.selectOptions(await screen.findByLabelText('产品'), '__new_product__');
    await user.clear(screen.getByLabelText('新产品名称'));
    await user.type(screen.getByLabelText('新产品名称'), 'new-etf');
    await user.clear(screen.getByLabelText('新产品代码'));
    await user.type(screen.getByLabelText('新产品代码'), '510300');
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(await screen.findByText('记录已保存')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products',
      expect.objectContaining({
        body: expect.stringContaining('"id":"new-etf"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"productId":"new-etf"')
      })
    );
  });

  it('keeps quick record renderable before any product exists', async () => {
    const fetchMock = mockFetch({ products: [] });
    const user = userEvent.setup();

    render(<App />);
    expect(await screen.findByLabelText('新产品名称')).toBeInTheDocument();
    await user.type(screen.getByLabelText('新产品代码'), '510300');
    await user.click(await screen.findByRole('button', { name: '保存记录' }));

    expect(await screen.findByText('记录已保存')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products',
      expect.objectContaining({
        body: expect.stringContaining('"id":"新产品"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"accountId":"fund-account"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"productId":"新产品"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"currency":"CNY"')
      })
    );
  });

  it('blocks inline quick-record product creation before an account exists', async () => {
    const fetchMock = mockFetch({ accounts: [], products: [] });
    const user = userEvent.setup();

    render(<App />);
    expect(await screen.findByLabelText('新产品名称')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(await screen.findByText('请先到初始化导入创建账户，再新建产品并保存记录')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/products', expect.objectContaining({ method: 'POST' }));
    expect(fetchMock).not.toHaveBeenCalledWith('/api/ledger-events', expect.objectContaining({ method: 'POST' }));
  });

  it('stops quick-record saving when inline product creation fails', async () => {
    const fetchMock = mockFetch({ products: [], failWrites: true });
    const user = userEvent.setup();

    render(<App />);
    await user.type(await screen.findByLabelText('新产品代码'), '510300');
    await user.click(await screen.findByRole('button', { name: '保存记录' }));

    expect(await screen.findByText('产品创建失败')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products',
      expect.objectContaining({
        method: 'POST'
      })
    );
    expect(fetchMock).not.toHaveBeenCalledWith('/api/ledger-events', expect.objectContaining({ method: 'POST' }));
  });

  it('blocks account cash-flow quick records before an account exists', async () => {
    const fetchMock = mockFetch({ accounts: [], products: [] });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '入金' }));
    expect(screen.getByText('账户现金流：')).toBeInTheDocument();
    expect(screen.queryByText('如果要登记某个产品的申购、买入、赎回或估值，请切换到对应产品动作，那里可以选择或新建产品。')).not.toBeInTheDocument();
    expect(screen.getByTitle('如果要登记某个产品的申购、买入、赎回或估值，请切换到对应产品动作，那里可以选择或新建产品。')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '出金' }));
    expect(screen.getByText('账户现金流：')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(await screen.findByText('请先创建或导入一个账户，再保存账户现金流')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/ledger-events', expect.objectContaining({ method: 'POST' }));
  });

  it('uses the selected product account as a cash-flow fallback when accounts are unavailable', async () => {
    const fetchMock = mockFetch({ accounts: [] });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '入金' }));
    expect(screen.getByText('账户现金流：fund-account · ¥1,000.00')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"accountId":"fund-account"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"currency":"CNY"')
      })
    );
  });

  it('uses the selected USD product currency for account cash-flow fallback when accounts are unavailable', async () => {
    const fetchMock = mockFetch({
      accounts: [],
      products: [{ id: 'usd-fund', accountId: 'usd-account', name: '美元基金', kind: 'off_exchange_fund', currency: 'USD', status: 'open' }]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '入金' }));
    expect(screen.getByText('账户现金流：usd-account · USD $1,000.00')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"accountId":"usd-account"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"currency":"USD"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.not.objectContaining({
        body: expect.stringContaining('"currency":"CNY"')
      })
    );
  });

  it('shows account cash-flow quick-record amount in the selected USD account currency', async () => {
    mockFetch({
      accounts: [{ id: 'usd-account', name: '美元券商', type: 'brokerage', baseCurrency: 'USD' }],
      products: [{ id: 'usd-fund', accountId: 'usd-account', name: '美元基金', kind: 'off_exchange_fund', currency: 'USD', status: 'open' }]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '入金' }));
    await user.clear(screen.getByLabelText('金额'));
    await user.type(screen.getByLabelText('金额'), '200');

    expect(screen.getByText('账户现金流：美元券商 · USD $200.00')).toBeInTheDocument();
    expect(screen.queryByText('账户现金流：美元券商 · ¥200.00')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '出金' }));

    expect(screen.getByText('账户现金流：美元券商 · USD $200.00')).toBeInTheDocument();
  });

  it('explains quick-record fee, estimated quantity, and valuation prerequisites', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.clear(await screen.findByLabelText('金额'));
    await user.type(screen.getByLabelText('金额'), '2000');
    expect(await screen.findByText('净投入 ¥1,997.60')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('手续费规则'), 'brokerage_0.03%');
    expect(await screen.findByText('净投入 ¥1,999.40')).toBeInTheDocument();

    await user.clear(screen.getByLabelText('数量/份额'));
    await user.clear(screen.getByLabelText('成交价格'));
    await user.type(screen.getByLabelText('成交价格'), '2');
    expect(screen.getByText(/估算份额\s+999\.7/)).toBeInTheDocument();
    expect(screen.getByText(/估算份额\s+999\.7/)).toHaveAttribute(
      'title',
      '数量为空时会按当前价格估算，并在账本中标记为估算数量。后续可到记录明细修订真实成交份额。'
    );
    await user.click(screen.getByRole('button', { name: '保存记录' }));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"dataQuality":"manual_estimate"')
      })
    );

    await user.click(screen.getByRole('button', { name: '入金' }));
    expect(screen.queryByLabelText('产品')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('数量/份额')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('成交价格')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('手续费规则')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: '账户' }), 'broker');
    expect(screen.getByText('账户现金流：华泰证券 · ¥2,000.00')).toBeInTheDocument();
    expect(screen.queryByText('入金只记录资金进入投资账户，不改变任何产品的份额、成本或估值。')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '入金' })).toHaveAttribute('title', '入金只记录资金进入投资账户，不改变任何产品的份额、成本或估值。');
    await user.click(screen.getByRole('button', { name: '保存记录' }));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"type":"deposit"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"accountId":"broker"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.not.objectContaining({
        body: expect.stringContaining('"productId"')
      })
    );

    await user.click(screen.getByRole('button', { name: '出金' }));
    expect(screen.queryByText('出金只记录资金离开投资账户；产品卖出/赎回应使用“卖出/赎回”，避免重复计算收益。')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '出金' })).toHaveAttribute('title', '出金只记录资金离开投资账户；产品卖出/赎回应使用“卖出/赎回”，避免重复计算收益。');

    await user.click(screen.getByRole('button', { name: '卖出/赎回' }));
    expect(screen.getByLabelText('产品')).toBeInTheDocument();
    expect(screen.getByLabelText('实际到账金额')).toBeInTheDocument();
    expect(screen.getByLabelText('赎回/卖出份额')).toBeInTheDocument();
    expect(screen.queryByLabelText('金额')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('成交价格')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('手续费规则')).not.toBeInTheDocument();
    expect(screen.queryByText('赎回/卖出请登记扣完手续费后的实际到账金额。')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '卖出/赎回' })).toHaveAttribute('title', '产品层面的卖出或赎回，金额填写扣完手续费后的实际到账金额');
    await user.clear(screen.getByLabelText('实际到账金额'));
    await user.type(screen.getByLabelText('实际到账金额'), '1800');
    await user.clear(screen.getByLabelText('赎回/卖出份额'));
    await user.type(screen.getByLabelText('赎回/卖出份额'), '20');
    await user.click(screen.getByRole('button', { name: '保存记录' }));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"type":"redeem"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"amount":1800')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"quantity":20')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.not.objectContaining({
        body: expect.stringContaining('"feeRule"')
      })
    );

    await user.click(screen.getByRole('button', { name: '估值' }));
    expect(screen.getByLabelText('产品')).toBeInTheDocument();
    expect(screen.getByLabelText('当前市值')).toBeInTheDocument();
    expect(screen.queryByLabelText('金额')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('数量/份额')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('成交价格')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('手续费规则')).not.toBeInTheDocument();
    expect(await screen.findByText('自动核验通过：没有待确认现金流，可登记估值。')).toBeInTheDocument();
    expect(screen.queryByText('估值登记前请确认之前的入金、出金、买入、赎回已经登记完成。')).not.toBeInTheDocument();
    expect(screen.getByText('我已确认前序现金流已登记').closest('label')).toHaveAttribute(
      'title',
      '估值登记前请确认之前的入金、出金、买入、赎回已经登记完成。'
    );
    expect(screen.getByRole('button', { name: '保存记录' })).toBeDisabled();
    await user.click(screen.getByLabelText('我已确认前序现金流已登记'));
    expect(screen.getByRole('button', { name: '保存记录' })).toBeEnabled();
    await user.clear(screen.getByLabelText('当前市值'));
    await user.type(screen.getByLabelText('当前市值'), '2088');
    await user.click(screen.getByRole('button', { name: '保存记录' }));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"type":"valuation"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"marketValue":2088')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.not.objectContaining({
        body: expect.stringContaining('"amount":2088')
      })
    );

    await user.click(screen.getByRole('button', { name: '买入' }));
    await user.clear(screen.getByLabelText('金额'));
    await user.clear(screen.getByLabelText('数量/份额'));

    await user.click(screen.getByRole('button', { name: '保存记录' }));
    expect(await screen.findByText('请输入有效金额')).toBeInTheDocument();
  });

  it('blocks valuation quick records until automatic cash-flow checks pass', async () => {
    mockFetch({
      valuationReadiness: {
        ready: false,
        reasons: ['存在 1 笔待确认记录，请先确认或拒绝后再登记估值。'],
        blockingPendingEntryIds: ['pending-confirm']
      }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '估值' }));
    expect(await screen.findByText('自动核验未通过：存在 1 笔待确认记录，请先确认或拒绝后再登记估值。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '保存记录' })).toBeDisabled();
    await user.click(screen.getByLabelText('我已确认前序现金流已登记'));
    expect(screen.getByRole('button', { name: '保存记录' })).toBeDisabled();
  });

  it('resets valuation confirmation after changing the valuation date', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '估值' }));
    expect(await screen.findByText('自动核验通过：没有待确认现金流，可登记估值。')).toBeInTheDocument();
    await user.click(screen.getByLabelText('我已确认前序现金流已登记'));
    expect(screen.getByRole('button', { name: '保存记录' })).toBeEnabled();

    await user.clear(screen.getByLabelText('记录日期'));
    await user.type(screen.getByLabelText('记录日期'), '2026-06-15');

    expect(screen.getByLabelText('我已确认前序现金流已登记')).not.toBeChecked();
    expect(screen.getByRole('button', { name: '保存记录' })).toBeDisabled();
  });

  it('shows quick-record net investment in the selected USD product currency', async () => {
    mockFetch({
      accounts: [{ id: 'usd-account', name: '美元券商', type: 'brokerage', baseCurrency: 'USD' }],
      products: [{ id: 'usd-fund', accountId: 'usd-account', name: '美元基金', kind: 'off_exchange_fund', currency: 'USD', status: 'open' }]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.clear(await screen.findByLabelText('金额'));
    await user.type(screen.getByLabelText('金额'), '200');
    await user.selectOptions(screen.getByLabelText('手续费规则'), 'manual_net');

    expect(await screen.findByText('净投入 USD $200.00')).toBeInTheDocument();
    expect(screen.queryByText('净投入 ¥200.00')).not.toBeInTheDocument();
  });

  it('shows USD quick-record redemption and valuation amounts before saving', async () => {
    mockFetch({
      accounts: [{ id: 'usd-account', name: '美元券商', type: 'brokerage', baseCurrency: 'USD' }],
      products: [{ id: 'usd-fund', accountId: 'usd-account', name: '美元基金', kind: 'off_exchange_fund', currency: 'USD', status: 'open' }]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '卖出/赎回' }));
    await user.clear(screen.getByLabelText('实际到账金额'));
    await user.type(screen.getByLabelText('实际到账金额'), '150');

    expect(screen.getByText('实际到账 USD $150.00')).toBeInTheDocument();
    expect(screen.queryByText('实际到账 ¥150.00')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '估值' }));
    await user.clear(await screen.findByLabelText('当前市值'));
    await user.type(screen.getByLabelText('当前市值'), '1200');

    expect(screen.getByText('当前市值 USD $1,200.00')).toBeInTheDocument();
    expect(screen.queryByText('当前市值 ¥1,200.00')).not.toBeInTheDocument();
  });

  it('supports manual net amount fee rule without auto fee deduction', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.clear(await screen.findByLabelText('金额'));
    await user.type(screen.getByLabelText('金额'), '2000');
    await user.selectOptions(screen.getByLabelText('手续费规则'), 'manual_net');
    expect(await screen.findByText('净投入 ¥2,000.00')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"amount":2000')
      })
    );
  });

  it('treats a blank custom quick-record fee as a zero fee override', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.selectOptions(await screen.findByLabelText('手续费规则'), 'custom_rate');

    expect(screen.getByLabelText('本次自定义费率（%）')).toHaveValue('');
    expect(await screen.findByText('净投入 ¥1,000.00')).toBeInTheDocument();
  });

  it('defaults quick-record fees from product override before account defaults', async () => {
    mockFetch({
      accounts: [{ id: 'platform', name: '自定义平台', type: 'fund_platform', baseCurrency: 'CNY', defaultFeeRule: 'brokerage_0.03%' }],
      products: [
        { id: 'account-fee-fund', accountId: 'platform', name: '账户费率基金', kind: 'off_exchange_fund', currency: 'CNY', status: 'open' },
        { id: 'product-fee-fund', accountId: 'platform', name: '产品费率基金', kind: 'off_exchange_fund', currency: 'CNY', status: 'open', feeRule: 'manual_net' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '快速记录' }));

    await screen.findByRole('heading', { name: '快速记录', level: 1 });
    await user.selectOptions(screen.getByTestId('quick-product-select'), 'account-fee-fund');
    expect(screen.getByLabelText('手续费规则')).toHaveValue('brokerage_0.03%');

    await user.selectOptions(screen.getByTestId('quick-product-select'), 'product-fee-fund');
    expect(screen.getByLabelText('手续费规则')).toHaveValue('manual_net');
  });

  it('uses separate account fund and stock custom rates as quick-record fee defaults', async () => {
    const fetchMock = mockFetch({
      accounts: [
        {
          id: 'broker',
          name: '证券账户',
          type: 'brokerage',
          baseCurrency: 'CNY',
          defaultFundFeeRule: 'custom_rate',
          defaultFundFeeRate: 0.0015,
          defaultStockFeeRule: 'custom_rate',
          defaultStockFeeRate: 0.00025
        }
      ],
      products: [
        { id: 'fund-product', accountId: 'broker', name: '券商基金', kind: 'off_exchange_fund', currency: 'CNY', status: 'open' },
        { id: 'stock-product', accountId: 'broker', name: '券商股票', kind: 'stock', currency: 'CNY', status: 'open' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '快速记录' }));
    await screen.findByRole('heading', { name: '快速记录', level: 1 });
    await user.selectOptions(screen.getByTestId('quick-product-select'), 'fund-product');
    expect(screen.getByLabelText('手续费规则')).toHaveValue('custom_rate');
    expect(screen.getByLabelText('本次自定义费率（%）')).toHaveValue('0.15');

    await user.selectOptions(screen.getByTestId('quick-product-select'), 'stock-product');
    expect(screen.getByLabelText('本次自定义费率（%）')).toHaveValue('0.025');
    await user.clear(screen.getByLabelText('本次自定义费率（%）'));
    await user.type(screen.getByLabelText('本次自定义费率（%）'), '0.03');
    await user.clear(screen.getByLabelText('金额'));
    await user.type(screen.getByLabelText('金额'), '1000');
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(await screen.findByText('记录已保存')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/ledger-events', expect.objectContaining({ body: expect.stringContaining('"feeRate":0.0003') }));
    expect(fetchMock).toHaveBeenCalledWith('/api/ledger-events', expect.objectContaining({ body: expect.stringContaining('"feeAmount":0.3') }));
  });

  it('preserves manual net fee rule when switching quick-record product context', async () => {
    const fetchMock = mockFetch({
      products: [
        { id: 'fund-001', accountId: 'fund-account', name: '易方达沪深300ETF联接', kind: 'off_exchange_fund', currency: 'CNY', status: 'open' },
        { id: 'stock-001', accountId: 'broker', name: '贵州茅台', kind: 'stock', currency: 'CNY', status: 'open' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.clear(await screen.findByLabelText('金额'));
    await user.type(screen.getByLabelText('金额'), '2000');
    await user.selectOptions(screen.getByLabelText('手续费规则'), 'manual_net');
    await user.selectOptions(screen.getByLabelText('产品'), 'stock-001');

    expect(screen.getByLabelText('手续费规则')).toHaveValue('manual_net');
    expect(await screen.findByText('净投入 ¥2,000.00')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"feeRule":"manual_net"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"feeAmount":0')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"grossAmount":2000')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"amount":2000')
      })
    );
  });

  it('records stock redemptions as sell operations from quick record', async () => {
    const fetchMock = mockFetch({
      products: [
        { id: 'stock-001', accountId: 'broker', name: '贵州茅台', kind: 'stock', currency: 'CNY', status: 'open' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '卖出/赎回' }));
    await user.clear(screen.getByLabelText('实际到账金额'));
    await user.type(screen.getByLabelText('实际到账金额'), '1800');
    await user.clear(screen.getByLabelText('赎回/卖出份额'));
    await user.type(screen.getByLabelText('赎回/卖出份额'), '20');
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"type":"sell"')
      })
    );
  });

  it('defaults stock quick-record buys to the brokerage fee rule', async () => {
    const fetchMock = mockFetch({
      products: [
        { id: 'stock-001', accountId: 'broker', name: '贵州茅台', kind: 'stock', currency: 'CNY', status: 'open' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.clear(await screen.findByLabelText('金额'));
    await user.type(screen.getByLabelText('金额'), '2000');

    expect(screen.getByLabelText('手续费规则')).toHaveValue('brokerage_0.03%');
    expect(await screen.findByText('净投入 ¥1,999.40')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"feeRule":"brokerage_0.03%"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"amount":1999.4')
      })
    );
  });

  it('defaults bank wealth quick-record buys to manual net amount', async () => {
    const fetchMock = mockFetch({
      products: [
        { id: 'wealth-001', accountId: 'bank', name: '招银理财稳健', kind: 'bank_wealth', currency: 'CNY', status: 'open' }
      ],
      accounts: [
        { id: 'bank', name: '招商银行理财', type: 'bank_wealth', baseCurrency: 'CNY' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.clear(await screen.findByLabelText('金额'));
    await user.type(screen.getByLabelText('金额'), '2000');

    expect(screen.getByLabelText('手续费规则')).toHaveValue('manual_net');
    expect(screen.queryByLabelText('数量/份额')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('成交价格')).not.toBeInTheDocument();
    expect(await screen.findByText('净投入 ¥2,000.00')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"feeRule":"manual_net"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"amount":2000')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.not.stringContaining('"quantity"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.not.stringContaining('"dataQuality"')
      })
    );
  });

  it('records bank wealth redemptions by actual received amount without quantity', async () => {
    const fetchMock = mockFetch({
      products: [
        { id: 'wealth-001', accountId: 'bank', name: '招银理财稳健', kind: 'bank_wealth', currency: 'CNY', status: 'open' }
      ],
      accounts: [
        { id: 'bank', name: '招商银行理财', type: 'bank_wealth', baseCurrency: 'CNY' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '卖出/赎回' }));
    await user.clear(screen.getByLabelText('实际到账金额'));
    await user.type(screen.getByLabelText('实际到账金额'), '500');

    expect(screen.queryByLabelText('赎回/卖出份额')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"type":"redeem"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.stringContaining('"amount":500')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ledger-events',
      expect.objectContaining({
        body: expect.not.stringContaining('"quantity"')
      })
    );
  });

  it('switches quick-record action types and handles missing backup restore state', async () => {
    mockFetch({ backups: [] });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '估值' }));
    await user.click(screen.getByRole('button', { name: '卖出/赎回' }));
    expect(screen.getByText('期初持仓导入')).toBeInTheDocument();
    expect(screen.getByText('持仓状态校准')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '任务中心' }));
    await user.click(await screen.findByRole('button', { name: '恢复数据库' }));

    expect(await screen.findByText('没有可恢复的备份')).toBeInTheDocument();
  });

  it('shows failure states for quick record, backup, pdf, and restore actions', async () => {
    mockFetch({ failWrites: true });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '保存记录' }));
    expect(await screen.findByText('记录保存失败')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '任务中心' }));
    await user.click(await screen.findByRole('button', { name: '备份数据库' }));
    await user.click(await screen.findByRole('button', { name: '导出 PDF' }));
    await user.click(await screen.findByRole('button', { name: '恢复数据库' }));

    expect(await screen.findByText('备份失败')).toBeInTheDocument();
    expect(await screen.findByText('PDF 导出失败')).toBeInTheDocument();
    expect(await screen.findByText('恢复失败')).toBeInTheDocument();
  });

  it('surfaces server validation details when quick record saving fails', async () => {
    mockFetch({ ledgerEventError: { error: 'invalid_ledger_event', field: 'amount' } });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '保存记录' }));

    expect(await screen.findByText('记录保存失败：金额无效')).toBeInTheDocument();
  });

  it('surfaces actionable quantity details when quick record exit saving fails', async () => {
    mockFetch({ ledgerEventError: { error: 'invalid_ledger_event', field: 'quantity' } });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '卖出/赎回' }));
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(await screen.findByText('记录保存失败：份额无效、超过当前持仓，或被同日校准/未来流水影响')).toBeInTheDocument();
  });

  it('shows fallback dashboard, ranking, pending, and job labels', async () => {
    mockFetch({
      summary: { nextActions: [], dataQualityIssues: [] },
      pendingEntries: [{ id: 'pending-no-amount', planId: 'sip-x', status: 'pending', generatedAt: 'now', event: { id: 'x' } }],
      ranking: [{ productId: 'fallback-product', status: 'closed', profit: -12 }],
      jobs: [
        { id: 'job-fx', type: 'fx_refresh', status: 'success', finishedAt: '2026-06-18T09:10:00.000Z', generatedRecords: 3, skippedRecords: 1 },
        { id: 'job-market', type: 'market_refresh', status: 'failed', finishedAt: '2026-06-18T09:11:00.000Z', generatedRecords: 0, skippedRecords: 0, error: 'timeout' },
        { id: 'job-baseline', type: 'baseline_data_refresh', status: 'success' },
        { id: 'job-custom', type: 'custom_job', status: 'skipped' },
        { id: 'job-queued', type: 'custom_job', status: 'queued' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);

    expect(await screen.findByText('暂无待办')).toBeInTheDocument();
    expect(screen.getByText('暂无异常')).toBeInTheDocument();
    expect(screen.getByText('待确认定投 · 未指定产品 · now · ¥0.00')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '收益分析' }));
    expect(await screen.findByText('fallback-product')).toBeInTheDocument();
    expect(screen.getAllByText(/¥-12\.00/).length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: '任务中心' }));
    expect(await screen.findByText('汇率刷新')).toBeInTheDocument();
    expect(screen.getByText('成功 · 最近运行 2026-06-18T09:10:00.000Z · 生成 3 · 跳过 1')).toBeInTheDocument();
    expect(screen.getByText('行情刷新')).toBeInTheDocument();
    expect(screen.getByText('失败 · 最近运行 2026-06-18T09:11:00.000Z · 生成 0 · 跳过 0 · 失败原因 timeout')).toBeInTheDocument();
    expect(screen.getByText('Baseline 数据补齐')).toBeInTheDocument();
    expect(screen.getAllByText('custom_job')).toHaveLength(2);
    expect(screen.getByText('已跳过 · 最近运行 - · 生成 0 · 跳过 0')).toBeInTheDocument();
    expect(screen.getByText('queued · 最近运行 - · 生成 0 · 跳过 0')).toBeInTheDocument();
    expect(screen.queryByText('market_refresh')).not.toBeInTheDocument();
  });

  it('guides first-time users from an empty dashboard into onboarding', async () => {
    mockFetch({
      accounts: [],
      products: [],
      pendingEntries: [],
      recurringPlans: [],
      summary: {
        totalMarketValue: 0,
        totalProfit: 0,
        xirr: 0,
        twr: 0,
        onboardingProgress: { confirmedProducts: 0, totalProducts: 0, percent: 0 },
        nextActions: [],
        dataQualityIssues: []
      }
    });
    const user = userEvent.setup();

    render(<App />);

    expect(await screen.findByRole('heading', { name: '先把真实持仓放进账本' })).toBeInTheDocument();
    expect(screen.getByLabelText('首次建账启动台')).toHaveClass('emptyOnboardingLaunchpad');
    expect(screen.getByText('建账户、导持仓、再开始日常流水。')).toHaveAttribute(
      'title',
      '期初持仓会创建 opening_position 起点；已清仓收益会进入历史收益统计，不要求逐笔补历史。'
    );
    expect(screen.queryByLabelText('核心组合指标')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('组合资产结构图')).not.toBeInTheDocument();
    expect(screen.queryByText('组合总资产')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '开始初始化导入' }));

    expect(await screen.findByRole('heading', { name: '初始化导入' })).toBeInTheDocument();
  });

  it('shows revision failure state', async () => {
    mockFetch({ failWrites: true });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.click(await screen.findByRole('button', { name: '选择 open-fund' }));
    await user.type(await screen.findByLabelText('修订原因'), '验证失败提示');
    await user.click(await screen.findByRole('button', { name: '保存修订' }));

    expect(await screen.findByText('修订失败')).toBeInTheDocument();
  });

  it('shows calibration failure state', async () => {
    mockFetch({ failWrites: true });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await user.type(await screen.findByLabelText('校准原因'), '验证失败提示');
    await user.click(await screen.findByRole('button', { name: '保存校准快照' }));

    expect(await screen.findByText('校准快照保存失败')).toBeInTheDocument();
  });

  it('keeps state updates from unmounted initial load out of the UI', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          setTimeout(() => resolve(response({ products: [], baselineDataPoints: [], jobs: [], backups: [], pendingEntries: [], ranking: [], baselines: [] })), 10);
        })
    );

    const { unmount } = render(<App />);
    unmount();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(fetchMock).toHaveBeenCalled();
  });

  it('keeps delayed record event loads from updating after records unmount', async () => {
    let resolveEvents: (response: Response) => void = () => undefined;
    const productEventsResponse = new Promise<Response>((resolve) => {
      resolveEvents = resolve;
    });
    mockFetch({ productEventsResponse });
    const user = userEvent.setup();

    const { unmount } = render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    unmount();
    resolveEvents(response({ events: [] }));
    await productEventsResponse;

    expect(globalThis.fetch).toHaveBeenCalledWith('/api/products/fund-001/ledger-events', expect.objectContaining({ method: 'GET' }));
  });

  it('keeps delayed revision history loads from updating after records unmount', async () => {
    let resolveRevisions: (response: Response) => void = () => undefined;
    const revisionHistoryResponse = new Promise<Response>((resolve) => {
      resolveRevisions = resolve;
    });
    mockFetch({ revisionHistoryResponse });
    const user = userEvent.setup();

    const { unmount } = render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    await screen.findByRole('button', { name: '选择 open-fund' });
    unmount();
    resolveRevisions(response({ revisions: [] }));
    await revisionHistoryResponse;

    expect(globalThis.fetch).toHaveBeenCalledWith('/api/ledger-events/open-fund/revisions', expect.objectContaining({ method: 'GET' }));
  });

  it('keeps delayed account cash-flow loads from updating after records unmount', async () => {
    let resolveCashFlows: (response: Response) => void = () => undefined;
    const accountCashFlowsResponse = new Promise<Response>((resolve) => {
      resolveCashFlows = resolve;
    });
    const fetchMock = mockFetch({ accountCashFlowsResponse });
    const user = userEvent.setup();

    const { unmount } = render(<App />);
    await user.click(await screen.findByRole('button', { name: '记录明细' }));
    unmount();
    resolveCashFlows(response({ events: [] }));
    await accountCashFlowsResponse;

    expect(fetchMock).toHaveBeenCalledWith('/api/ledger-events?scope=account-cash-flows', expect.objectContaining({ method: 'GET' }));
  });

  it('keeps delayed valuation readiness loads from updating after overview unmount', async () => {
    const today = testTodayIsoDate();
    let resolveReadiness: (response: Response) => void = () => undefined;
    const valuationReadinessResponse = new Promise<Response>((resolve) => {
      resolveReadiness = resolve;
    });
    mockFetch({ valuationReadinessResponse });
    const user = userEvent.setup();

    const { unmount } = render(<App />);
    await user.click(await screen.findByRole('button', { name: '估值' }));
    unmount();
    resolveReadiness(response({ productId: 'fund-001', date: today, ready: true, reasons: [], blockingPendingEntryIds: [] }));
    await valuationReadinessResponse;

    expect(globalThis.fetch).toHaveBeenCalledWith(`/api/products/fund-001/valuation-readiness?date=${today}`);
  });

  it('falls back when the initial analysis response has no time-series payload', async () => {
    mockFetch({ omitInitialTimeSeries: true });
    const user = userEvent.setup();

    render(<App />);

    expect(await screen.findByRole('heading', { name: '投资总览' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '收益分析' }));
    await waitFor(() => expect(screen.queryByText('2026-06')).not.toBeInTheDocument());
  });

  it('shows an empty state when a chart series has no points', async () => {
    mockFetch({
      rankingByQuery: [
        {
          match: 'period=ytd',
          ranking: [{ productId: 'empty-chart-fund', status: 'open', profit: 0 }],
          chartSeries: [{ id: 'portfolio-empty', label: '组合收益', kind: 'portfolio', points: [] }]
        }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '收益分析' }));

    expect(await screen.findByText('暂无趋势数据')).toBeInTheDocument();
  });

  it('shows period detail rows with net inflow and return metrics', async () => {
    mockFetch({
      rankingByQuery: [
        {
          match: '/api/analytics/ranking',
          ranking: [{ productId: 'fund-001', productName: '易方达沪深300ETF联接', status: 'open', profit: 200, returnRate: 0.2 }],
          timeSeries: [
            {
              label: '2026-05',
              profit: -30,
              returnRate: -0.03,
              xirr: -0.12,
              twr: -0.03,
              netInflow: -200,
              marketValue: 800
            },
            {
              label: '2026-06',
              profit: 200,
              returnRate: 0.2,
              xirr: 0.486,
              twr: 0.2,
              netInflow: 1000,
              marketValue: 1200
            }
          ]
        }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '收益分析' }));

    expect(await screen.findByText('期间明细')).toBeInTheDocument();
    const periodTimeline = screen.getByLabelText('期间收益-净入金交互时间轴');
    expect(periodTimeline).toHaveClass('periodTimeline');
    expect(periodTimeline).toHaveAttribute(
      'title',
      '面积线表示期末资产，收益折线表示期间收益，竖向条表示净入金；净入金按分析期内现金流折算为 CNY，期初已经在账户里的现金不算本期新流入。'
    );
    expect(within(periodTimeline).getByText('期间收益')).toBeInTheDocument();
    expect(within(periodTimeline).getAllByText('净入金')).toHaveLength(1);
    fireEvent.mouseEnter(screen.getByLabelText('2026-06 期间收益点'));
    fireEvent.focus(screen.getByLabelText('2026-06 期间收益点'));
    expect(within(periodTimeline).getByText('2026-06 · 收益 ¥200.00 · 净入金 ¥1,000.00 · 期末 ¥1,200.00', { selector: 'figcaption strong' })).toBeInTheDocument();
    expect(
      screen.getByText('收益 ¥200.00 · 收益率 +20.00% · XIRR +48.60% · TWR +20.00% · 净入金 ¥1,000.00 · 期末总资产 ¥1,200.00')
    ).toBeInTheDocument();
    expect(
      screen.getAllByTitle(
        '期间明细的期末总资产包含所选范围内的产品市值和账户现金；净入金按分析期内账户入金/出金和产品现金流折算为 CNY，期初已在账户里的现金不算本期新流入；产品排行中的持有规模仍只表示单个产品市值。'
      ).length
    ).toBeGreaterThan(0);
  });

  it('marks short-sample XIRR and annualized values with a tooltip', async () => {
    mockFetch({
      rankingByQuery: [
        {
          match: '/api/analytics/ranking',
          ranking: [
            {
              productId: 'short-fund',
              productName: '短样本基金',
              status: 'open',
              profit: 30,
              returnRate: 0.03,
              xirr: 2.482,
              twr: 0.03,
              annualizedReturn: 2.482,
              sampleDays: 30
            }
          ],
          timeSeries: [
            {
              label: '2026-06',
              profit: 30,
              returnRate: 0.03,
              xirr: 2.482,
              twr: 0.03,
              netInflow: 1000,
              sampleDays: 30,
              marketValue: 1030
            }
          ]
        }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '收益分析' }));

    const sampleWarnings = await screen.findAllByText('短样本 30 天');
    expect(sampleWarnings).toHaveLength(2);
    for (const warning of sampleWarnings) {
      expect(warning).toHaveAttribute('title', '样本期 30 天，不足一年；XIRR 和年化收益率会把短期波动放大，请结合收益金额、净入金和 TWR 一起判断。');
    }
  });

  it('keeps delayed analysis refreshes from updating after analysis unmount', async () => {
    let resolveRanking: (response: Response) => void = () => undefined;
    const analysisRankingResponse = new Promise<Response>((resolve) => {
      resolveRanking = resolve;
    });
    mockFetch({ analysisRankingResponse });
    const user = userEvent.setup();

    const { unmount } = render(<App />);
    await user.click(await screen.findByRole('button', { name: '收益分析' }));
    unmount();
    resolveRanking(response({ ranking: [] }));
    await analysisRankingResponse;

    expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringContaining('/api/analytics/ranking?'));
  });

  it('keeps delayed failed analysis refreshes from updating after analysis unmount', async () => {
    let resolveRanking: (response: Response) => void = () => undefined;
    const analysisRankingResponse = new Promise<Response>((resolve) => {
      resolveRanking = resolve;
    });
    mockFetch({ analysisRankingResponse });
    const user = userEvent.setup();

    const { unmount } = render(<App />);
    await user.click(await screen.findByRole('button', { name: '收益分析' }));
    unmount();
    resolveRanking(response({ error: 'invalid_period' }, 400));
    await analysisRankingResponse;

    expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringContaining('/api/analytics/ranking?'));
  });

  it('keeps analysis page usable when ranking refresh fails', async () => {
    mockFetch({ analysisRankingResponse: Promise.resolve(response({ error: 'invalid_period' }, 400)) });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '收益分析' }));

    expect(await screen.findByText('收益分析刷新失败，请检查筛选条件或稍后重试')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '收益分析' })).toBeInTheDocument();
  });

  it('imports an opening position from the onboarding page', async () => {
    const fetchMock = mockFetch({
      accounts: [
        { id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' },
        { id: 'broker', name: '美股券商', type: 'brokerage', baseCurrency: 'USD' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.clear(screen.getByLabelText('产品名称'));
    await user.type(screen.getByLabelText('产品名称'), '沪深300指数基金');
    await user.type(screen.getByLabelText('期初份额/数量'), '100');
    await user.clear(screen.getByLabelText('当前市值'));
    await user.type(screen.getByLabelText('当前市值'), '3000');
    await user.clear(screen.getByLabelText('历史成本'));
    await user.type(screen.getByLabelText('历史成本'), '2600');
    await user.selectOptions(screen.getByLabelText('期初归属账户'), 'broker');
    await user.selectOptions(screen.getByLabelText('期初产品类型'), 'stock');
    await user.selectOptions(screen.getByLabelText('期初产品币种'), 'USD');
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    expect(await screen.findByText('期初持仓已导入')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"marketValue":3000')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.stringContaining('"accountId":"broker"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.stringContaining('"kind":"stock"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.stringContaining('"currency":"USD"')
      })
    );
  });

  it('leaves manual opening-position numeric inputs blank by default', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));

    expect(screen.getByLabelText('期初份额/数量')).toHaveValue('');
    expect(screen.getByLabelText('期初单位净值')).toHaveValue('');
    expect(screen.getByLabelText('当前市值')).toHaveValue('');
    expect(screen.getByLabelText('历史成本')).toHaveValue('');
  });

  it('derives manual opening-position market value from quantity and unit net value when current market value is blank', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.clear(screen.getByLabelText('产品名称'));
    await user.type(screen.getByLabelText('产品名称'), '单位净值导入基金');
    await user.clear(screen.getByLabelText('期初份额/数量'));
    await user.type(screen.getByLabelText('期初份额/数量'), '100');
    await user.type(screen.getByLabelText('期初单位净值'), '1.2345');
    await user.clear(screen.getByLabelText('历史成本'));
    await user.type(screen.getByLabelText('历史成本'), '120');
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    expect(await screen.findByText('期初持仓已导入')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.stringContaining('"marketValue":123.45')
      })
    );
  });

  it('blocks manual opening-position import when product currency does not match the selected account', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await fillOpeningPositionRequiredInputs(user);
    await user.selectOptions(screen.getByLabelText('期初归属账户'), 'fund-account');
    await user.selectOptions(screen.getByLabelText('期初产品币种'), 'USD');
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    expect(await screen.findByText('期初产品币种必须和归属账户币种一致')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ method: 'POST' }));
  });

  it('imports a manual opening position without cost as market-value-only', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.clear(screen.getByLabelText('产品名称'));
    await user.type(screen.getByLabelText('产品名称'), '只知道市值基金');
    await user.type(screen.getByLabelText('期初份额/数量'), '100');
    await user.clear(screen.getByLabelText('当前市值'));
    await user.type(screen.getByLabelText('当前市值'), '3000');
    await user.clear(screen.getByLabelText('历史成本'));
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    expect(await screen.findByText('期初持仓已导入')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.stringContaining('"dataQuality":"market_value_only"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.not.stringContaining('"costBasis"')
      })
    );
  });

  it('uses the market-value-only onboarding scenario to clear historical cost and import precise-from-now holdings', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.click(await screen.findByRole('button', { name: '我只有当前市值' }));
    await fillOpeningPositionRequiredInputs(user);

    expect(screen.getByRole('button', { name: '我只有当前市值' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByLabelText('历史成本')).not.toBeInTheDocument();
    expect(screen.getByText('只知道当前市值：历史成本已留空，本次导入将标记 market_value_only。')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    expect(await screen.findByText('期初持仓已导入')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.stringContaining('"dataQuality":"market_value_only"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.not.stringContaining('"costBasis"')
      })
    );
  });

  it('imports bank wealth opening positions without requiring fake quantities', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.selectOptions(screen.getByLabelText('期初产品类型'), 'bank_wealth');
    await user.type(screen.getByLabelText('当前市值'), '3000');

    expect(screen.queryByLabelText('期初份额/数量')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    expect(await screen.findByText('期初持仓已导入')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.stringContaining('"kind":"bank_wealth"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.not.stringContaining('"quantity"')
      })
    );
  });

  it('uses onboarding scenario choices to guide known-cost, batch, and closed-summary flows', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.clear(screen.getByLabelText('历史成本'));
    await user.click(screen.getByRole('button', { name: '我已经持有产品' }));

    expect(screen.getByRole('button', { name: '我已经持有产品' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('历史成本')).toHaveValue('');
    expect(screen.getByText('已持有且知道成本：请核对建账日市值和历史成本。')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '我要批量导入' }));
    expect(screen.getByRole('button', { name: '我要批量导入' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('批量导入：先粘贴 CSV 或上传文件，再预览确认。')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '我要补已清仓收益' }));
    expect(screen.getByRole('button', { name: '我要补已清仓收益' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('已清仓收益：填写到账金额和成本即可纳入历史收益。')).toBeInTheDocument();
  });

  it('uses compact tooltip-only onboarding scenarios and only shows modules for the selected scenario', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));

    const scenarioRow = await screen.findByLabelText('建账场景选择');
    expect(scenarioRow).toHaveClass('scenarioButtonRow');
    expect(within(scenarioRow).getAllByRole('button')).toHaveLength(4);
    expect(within(scenarioRow).getByRole('button', { name: '我已经持有产品' })).toHaveAttribute('title', expect.stringContaining('份额、市值、历史成本'));
    expect(screen.queryByText('按建账日登记份额、市值和可选历史成本，不要求逐笔补历史。')).not.toBeInTheDocument();
    expect(screen.getByLabelText('账户建账工作区')).toBeInTheDocument();
    expect(screen.getByLabelText('产品建账工作区')).toBeInTheDocument();
    expect(screen.getByLabelText('期初持仓工作区')).toBeInTheDocument();
    expect(screen.queryByLabelText('批量导入工作区')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('已清仓收益工作区')).not.toBeInTheDocument();

    await user.click(within(scenarioRow).getByRole('button', { name: '我要批量导入' }));
    expect(screen.getByLabelText('账户建账工作区')).toBeInTheDocument();
    expect(screen.getByLabelText('批量导入工作区')).toBeInTheDocument();
    expect(screen.queryByLabelText('产品建账工作区')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('期初持仓工作区')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('已清仓收益工作区')).not.toBeInTheDocument();

    await user.click(within(scenarioRow).getByRole('button', { name: '我要补已清仓收益' }));
    expect(screen.getByLabelText('账户建账工作区')).toBeInTheDocument();
    expect(screen.getByLabelText('已清仓收益工作区')).toBeInTheDocument();
    expect(screen.queryByLabelText('产品建账工作区')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('期初持仓工作区')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('批量导入工作区')).not.toBeInTheDocument();
  });

  it('makes market-value-only onboarding truly value-only and explains the difference', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.click(screen.getByRole('button', { name: '我只有当前市值' }));

    expect(screen.getByRole('button', { name: '我只有当前市值' })).toHaveAttribute('title', expect.stringContaining('不知道份额和历史成本'));
    expect(screen.queryByLabelText('期初份额/数量')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('期初单位净值')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('历史成本')).not.toBeInTheDocument();
    await user.clear(screen.getByLabelText('当前市值'));
    await user.type(screen.getByLabelText('当前市值'), '3000');
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    expect(await screen.findByText('期初持仓已导入')).toBeInTheDocument();
    const request = fetchMock.mock.calls.find(([url]) => url === '/api/onboarding/opening-positions');
    expect(request?.[1]?.body).toContain('"dataQuality":"market_value_only"');
    expect(request?.[1]?.body).not.toContain('"quantity"');
    expect(request?.[1]?.body).not.toContain('"costBasis"');
  });

  it('auto-calculates and locks the third opening-position quantity value', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));

    await user.clear(screen.getByLabelText('当前市值'));
    await user.clear(screen.getByLabelText('期初份额/数量'));
    await user.clear(screen.getByLabelText('期初单位净值'));
    await user.type(screen.getByLabelText('期初份额/数量'), '100');
    await user.type(screen.getByLabelText('期初单位净值'), '2.5');
    expect(screen.getByLabelText('当前市值')).toHaveValue('250');
    expect(screen.getByLabelText('当前市值')).toHaveAttribute('readonly');

    await user.clear(screen.getByLabelText('期初份额/数量'));
    await user.clear(screen.getByLabelText('期初单位净值'));
    await user.clear(screen.getByLabelText('当前市值'));
    await user.type(screen.getByLabelText('期初份额/数量'), '100');
    await user.type(screen.getByLabelText('当前市值'), '300');
    expect(screen.getByLabelText('期初单位净值')).toHaveValue('3');
    expect(screen.getByLabelText('期初单位净值')).toHaveAttribute('readonly');
  });

  it('defaults onboarding new-product valuation modes to automatic when the product type supports codes', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));

    expect(screen.getByLabelText('新产品估值方式')).toHaveValue('auto');
    expect(screen.getByLabelText('期初产品估值方式')).toHaveValue('auto');
    await user.selectOptions(screen.getByLabelText('新产品类型'), 'bank_wealth');
    expect(screen.getByLabelText('新产品估值方式')).toHaveValue('manual');
    await user.selectOptions(screen.getByLabelText('新产品类型'), 'stock');
    expect(screen.getByLabelText('新产品估值方式')).toHaveValue('auto');
  });

  it('presents initialization import as an onboarding workbench with scenario and safety status', async () => {
    mockFetch({ backups: [] });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));

    expect(await screen.findByLabelText('初始化导入状态')).toHaveClass('onboardingStatusBoard');
    expect(screen.getByLabelText('建账场景状态')).toHaveClass('onboardingSummaryLane', 'scenario');
    expect(screen.getByText('场景 已知成本')).toBeInTheDocument();
    expect(screen.getByText('单条期初持仓')).toBeInTheDocument();
    expect(screen.getByLabelText('期初持仓状态')).toHaveClass('onboardingSummaryLane', 'opening');
    expect(screen.getByText('当前市值 -')).toBeInTheDocument();
    expect(screen.getByText('历史成本 成本待补')).toBeInTheDocument();
    expect(screen.getByLabelText('批量导入状态')).toHaveClass('onboardingSummaryLane', 'batch');
    expect(screen.getByText('批量预览 0')).toBeInTheDocument();
    expect(screen.getByText('不可提交')).toBeInTheDocument();
    expect(screen.getByLabelText('导入安全状态')).toHaveClass('onboardingSummaryLane', 'backup');
    expect(screen.getByText('尚无备份')).toBeInTheDocument();
    expect(screen.getByLabelText('初始化导入工作区')).toHaveClass('onboardingWorkbench');
    expect(screen.getByLabelText('期初持仓工作区')).toHaveClass('openingWorkbenchPanel');
    expect(screen.queryByLabelText('批量导入工作区')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '我要批量导入' }));
    expect(screen.getByText('场景 批量导入')).toBeInTheDocument();
    await user.type(
      screen.getByLabelText('批量粘贴 CSV'),
      [
        'accountId,productId,productName,date,currency,quantity,marketValue,costBasis',
        'fund-account,fund-003,沪深300指数基金,2026-06-18,CNY,100,3000,2600'
      ].join('\n')
    );
    await user.click(screen.getByRole('button', { name: '预览批量导入' }));
    expect(await screen.findByText('批量预览 1')).toBeInTheDocument();
    expect(screen.getByText('可提交')).toBeInTheDocument();
  });

  it('separates account and product operations into dedicated navigation pages', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '账户管理' }));

    expect(await screen.findByRole('heading', { name: '账户管理' })).toBeInTheDocument();
    expect(screen.getByText('账户是持仓、现金流和产品币种校验的归属位置。')).toBeInTheDocument();
    expect(screen.getByText('天天基金 · 基金平台 · CNY')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '去初始化导入' })).toBeInTheDocument();

    await user.clear(screen.getByLabelText('账户名称'));
    await user.type(screen.getByLabelText('账户名称'), '美元券商账户');
    await user.selectOptions(screen.getByLabelText('账户类型'), 'brokerage');
    await user.selectOptions(screen.getByLabelText('账户币种'), 'USD');
    await user.click(screen.getByRole('button', { name: '创建账户' }));

    expect(await screen.findByText('账户已创建')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/accounts',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"baseCurrency":"USD"')
      })
    );

    await user.click(screen.getAllByRole('button', { name: '查看产品' })[0]!);
    expect(await screen.findByRole('heading', { name: '产品管理' })).toBeInTheDocument();
    expect(screen.getByText('产品挂在账户下，期初导入和日常记录都会按产品归集收益。')).toBeInTheDocument();
    expect(screen.getByLabelText('选中产品操作')).toHaveTextContent('易方达沪深300ETF联接 · 场外基金 · CNY · 持有中');
    expect(screen.getByRole('button', { name: '导入新持仓' })).toHaveClass('managementActionButton');
    expect(within(screen.getByLabelText('选中产品操作')).getByRole('button', { name: '查看明细' })).toHaveClass('managementActionButton');

    await user.click(screen.getByRole('button', { name: '导入新持仓' }));
    expect(await screen.findByRole('heading', { name: '初始化导入' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '产品管理' }));

    await user.clear(screen.getByLabelText('产品名称'));
    await user.type(screen.getByLabelText('产品名称'), '纳斯达克基金');
    await user.clear(screen.getByLabelText('产品代码'));
    await user.type(screen.getByLabelText('产品代码'), '513100');
    await user.selectOptions(screen.getByLabelText('归属账户'), '美元券商账户');
    await user.selectOptions(screen.getByLabelText('产品类型'), 'exchange_traded_fund');
    await user.selectOptions(screen.getByLabelText('交易市场/渠道'), 'NASDAQ');
    await user.selectOptions(screen.getByLabelText('产品手续费规则'), 'manual_net');
    await user.click(screen.getByRole('button', { name: '创建产品' }));

    expect(await screen.findByText('产品已创建')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"accountId":"美元券商账户"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products',
      expect.objectContaining({
        body: expect.stringContaining('"code":"513100"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products',
      expect.objectContaining({
        body: expect.stringContaining('"feeRule":"manual_net"')
      })
    );
  });

  it('deletes unused products and archives products with records from product management', async () => {
    const fetchMock = mockFetch({
      products: [
        { id: 'fund-001', accountId: 'fund-account', name: '易方达沪深300ETF联接', kind: 'off_exchange_fund', currency: 'CNY', status: 'open' },
        { id: 'unused-fund', accountId: 'fund-account', name: '误建基金', kind: 'off_exchange_fund', currency: 'CNY', status: 'open' },
        { id: 'archived-fund', accountId: 'fund-account', name: '已存档基金', kind: 'off_exchange_fund', currency: 'CNY', status: 'open', archived: true },
        { id: 'closed-fund', accountId: 'fund-account', name: '已赎回短债基金', kind: 'off_exchange_fund', currency: 'CNY', status: 'closed' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '产品管理' }));

    const productSelect = await screen.findByLabelText('产品选择');
    const productNames = within(productSelect).getAllByRole('option').map((node) => node.textContent?.split(' · ')[0]);
    expect(productNames).toEqual(['易方达沪深300ETF联接', '误建基金', '已赎回短债基金', '已存档基金']);
    await user.selectOptions(productSelect, 'unused-fund');
    await user.click(within(screen.getByLabelText('选中产品操作')).getByRole('button', { name: '删除产品' }));
    expect(await screen.findByText('产品已删除')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/products/unused-fund', expect.objectContaining({ method: 'DELETE' }));
    expect(within(screen.getByLabelText('产品选择')).queryByRole('option', { name: /误建基金/ })).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('产品选择'), 'fund-001');
    await user.click(within(screen.getByLabelText('选中产品操作')).getByRole('button', { name: '存档产品' }));
    expect(await screen.findByText('产品已存档')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/products/fund-001/archive', expect.objectContaining({ method: 'PATCH', body: expect.stringContaining('"archived":true') }));
    expect(screen.getByLabelText('选中产品操作')).toHaveTextContent('已存档');

    await user.click(screen.getByRole('button', { name: '投资总览' }));
    expect(await screen.findByLabelText('新产品名称')).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: '易方达沪深300ETF联接' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: '已存档基金' })).not.toBeInTheDocument();
  });

  it('lists products under the selected account on product management', async () => {
    mockFetch({
      accounts: [
        { id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' },
        { id: 'broker', name: '华泰证券', type: 'brokerage', baseCurrency: 'CNY' }
      ],
      products: [
        { id: 'fund-001', accountId: 'fund-account', name: '天天基金产品', kind: 'off_exchange_fund', currency: 'CNY', status: 'open' },
        { id: 'broker-stock', accountId: 'broker', name: '券商股票', kind: 'stock', currency: 'CNY', status: 'open' },
        { id: 'broker-archived', accountId: 'broker', name: '券商存档产品', kind: 'stock', currency: 'CNY', status: 'open', archived: true }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '产品管理' }));

    expect(await screen.findByLabelText('产品管理账户')).toHaveValue('fund-account');
    expect(screen.getByLabelText('产品选择')).toHaveTextContent('天天基金产品');
    expect(screen.getByLabelText('产品选择')).not.toHaveTextContent('券商股票');

    await user.selectOptions(screen.getByLabelText('产品管理账户'), 'broker');
    expect(screen.getByLabelText('产品选择')).toHaveTextContent('券商股票');
    expect(screen.getByLabelText('产品选择')).toHaveTextContent('券商存档产品');
    expect(screen.getByLabelText('产品选择')).not.toHaveTextContent('天天基金产品');
    const productNames = within(screen.getByLabelText('产品选择')).getAllByRole('option').map((node) => node.textContent?.split(' · ')[0]);
    expect(productNames).toEqual(['券商股票', '券商存档产品']);
  });

  it('shows selected product actions and a market-value plus unit-value timeline', async () => {
    const fetchMock = mockFetch({
      products: [
        { id: 'fund-001', accountId: 'fund-account', name: '易方达沪深300ETF联接', kind: 'off_exchange_fund', currency: 'CNY', status: 'open' },
        { id: 'broker-stock', accountId: 'broker', name: '券商股票', kind: 'stock', currency: 'CNY', status: 'open' }
      ],
      productEventsByProduct: {
        'fund-001': [
          {
            id: 'early-sell',
            date: '2026-06-16',
            type: 'sell',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            amount: 10,
            quantity: 10
          },
          {
            id: 'early-buy',
            date: '2026-06-17',
            type: 'buy',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            amount: 50,
            quantity: 50
          },
          {
            id: 'open-fund',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            quantity: 1000,
            marketValue: 1000,
            costBasis: 900
          },
          {
            id: 'same-day-buy-without-quantity',
            date: '2026-06-19',
            type: 'buy',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            amount: 100
          },
          {
            id: 'partial-redeem',
            date: '2026-06-19',
            type: 'redeem',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            amount: 240,
            quantity: 200
          },
          {
            id: 'auto-valuation',
            date: '2026-06-20',
            type: 'valuation',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            marketValue: 1250
          }
        ],
        'broker-stock': [
          {
            id: 'open-stock',
            date: '2026-06-19',
            type: 'opening_position',
            accountId: 'broker',
            productId: 'broker-stock',
            currency: 'CNY',
            quantity: 10,
            marketValue: 3000,
            costBasis: 2800
          }
        ]
      }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '产品管理' }));

    expect(await screen.findByLabelText('产品选择')).toHaveValue('fund-001');
    expect(fetchMock).toHaveBeenCalledWith('/api/products/fund-001/ledger-events', expect.objectContaining({ method: 'GET' }));
    expect(screen.getByLabelText('选中产品操作')).toHaveTextContent('易方达沪深300ETF联接 · 场外基金 · CNY · 持有中');
    expect(within(screen.getByLabelText('选中产品操作')).getByRole('button', { name: '记录买入' })).toBeInTheDocument();
    expect(await screen.findByLabelText('产品总市值与单位净值时序图')).toBeInTheDocument();
    expect(await screen.findByText('当前点 2026-06-20 · 总市值 ¥1,250.00 · 单位净值 1.5625')).toBeInTheDocument();
    fireEvent.mouseEnter(screen.getByLabelText('2026-06-18 总市值点'));
    expect(screen.getByText('当前点 2026-06-18 · 总市值 ¥1,000.00 · 单位净值 1.0000')).toBeInTheDocument();
    fireEvent.focus(screen.getByLabelText('2026-06-20 总市值点'));
    expect(screen.getByText('当前点 2026-06-20 · 总市值 ¥1,250.00 · 单位净值 1.5625')).toBeInTheDocument();
    fireEvent.focus(screen.getByLabelText('2026-06-20 单位净值点'));
    expect(screen.getByText('当前点 2026-06-20 · 总市值 ¥1,250.00 · 单位净值 1.5625')).toBeInTheDocument();
    fireEvent.mouseEnter(screen.getByLabelText('2026-06-18 单位净值点'));
    expect(screen.getByText('当前点 2026-06-18 · 总市值 ¥1,000.00 · 单位净值 1.0000')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('产品管理账户'), 'broker');
    expect(screen.getByLabelText('产品选择')).toHaveValue('broker-stock');
    expect(fetchMock).toHaveBeenCalledWith('/api/products/broker-stock/ledger-events', expect.objectContaining({ method: 'GET' }));
    expect(screen.getByLabelText('选中产品操作')).toHaveTextContent('券商股票 · 股票 · CNY · 持有中');
  });

  it('keeps the product valuation timeline empty when product events fail to load', async () => {
    mockFetch({ productEventsResponse: Promise.resolve(response({ error: 'failed' }, 500)) });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '产品管理' }));

    expect(await screen.findByLabelText('产品选择')).toHaveValue('fund-001');
    expect(await screen.findByText('暂无估值时序')).toBeInTheDocument();
  });

  it('shows market-value-only product timelines when quantity is unavailable', async () => {
    mockFetch({
      productEventsByProduct: {
        'fund-001': [
          {
            id: 'wealth-value',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            marketValue: 5000,
            costBasis: 5000
          }
        ]
      }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '产品管理' }));

    expect(await screen.findByText('当前点 2026-06-18 · 总市值 ¥5,000.00 · 单位净值 -')).toBeInTheDocument();
    expect(screen.queryByLabelText('2026-06-18 单位净值点')).not.toBeInTheDocument();
  });

  it('uses an empty valuation timeline when the product events response omits events', async () => {
    mockFetch({ productEventsResponse: Promise.resolve(response({})) });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '产品管理' }));

    expect(await screen.findByText('暂无估值时序')).toBeInTheDocument();
  });

  it('ignores delayed failed product event loads after leaving product management', async () => {
    let resolveProductEvents!: (response: Response) => void;
    const productEventsResponse = new Promise<Response>((resolve) => {
      resolveProductEvents = resolve;
    });
    mockFetch({ productEventsResponse });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '产品管理' }));
    await screen.findByLabelText('产品选择');
    await user.click(screen.getByRole('button', { name: '投资总览' }));
    resolveProductEvents(response({ error: 'failed' }, 500));
    await productEventsResponse;

    expect(await screen.findByRole('heading', { name: '投资总览' })).toBeInTheDocument();
  });

  it('ignores delayed successful product event loads after leaving product management', async () => {
    let resolveProductEvents!: (response: Response) => void;
    const productEventsResponse = new Promise<Response>((resolve) => {
      resolveProductEvents = resolve;
    });
    mockFetch({ productEventsResponse });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '产品管理' }));
    await screen.findByLabelText('产品选择');
    await user.click(screen.getByRole('button', { name: '投资总览' }));
    resolveProductEvents(response({ events: [{ id: 'late-value', date: '2026-06-18', type: 'valuation', accountId: 'fund-account', productId: 'fund-001', currency: 'CNY', marketValue: 1000 }] }));
    await productEventsResponse;

    expect(await screen.findByRole('heading', { name: '投资总览' })).toBeInTheDocument();
  });

  it('infers unit value when the first quantity event is a buy', async () => {
    mockFetch({
      productEventsByProduct: {
        'fund-001': [
          {
            id: 'first-buy',
            date: '2026-06-18',
            type: 'buy',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            amount: 100,
            quantity: 10,
            marketValue: 120
          }
        ]
      }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '产品管理' }));

    expect(await screen.findByText('当前点 2026-06-18 · 总市值 ¥120.00 · 单位净值 12.0000')).toBeInTheDocument();
  });

  it('shows an empty product list for the selected account without products', async () => {
    mockFetch({
      accounts: [
        { id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' },
        { id: 'empty-account', name: '空账户', type: 'fund_platform', baseCurrency: 'CNY' }
      ],
      products: [
        { id: 'fund-001', accountId: 'fund-account', name: '天天基金产品', kind: 'off_exchange_fund', currency: 'CNY', status: 'open' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '产品管理' }));
    await user.selectOptions(screen.getByLabelText('产品管理账户'), 'empty-account');

    expect(await screen.findByText('当前账户还没有产品')).toBeInTheDocument();
    expect(screen.queryByLabelText('产品选择')).not.toBeInTheDocument();
  });

  it('selects the first product-management account after accounts load', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '产品管理' }));

    expect(await screen.findByLabelText('产品管理账户')).toHaveValue('fund-account');
  });

  it('selects the first product-management account when the page opens before accounts finish loading', async () => {
    mockFetch();

    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '产品管理' }));

    expect(await screen.findByLabelText('产品管理账户')).toHaveValue('fund-account');
  });

  it('opens product management preselected to the account card action', async () => {
    mockFetch({
      accounts: [
        { id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' },
        { id: 'broker', name: '华泰证券', type: 'brokerage', baseCurrency: 'CNY' }
      ],
      products: [
        { id: 'fund-001', accountId: 'fund-account', name: '天天基金产品', kind: 'off_exchange_fund', currency: 'CNY', status: 'open' },
        { id: 'broker-stock', accountId: 'broker', name: '券商股票', kind: 'stock', currency: 'CNY', status: 'open' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '账户管理' }));
    await user.click(within(screen.getByText('华泰证券 · 证券账户 · CNY').closest('article')!).getByRole('button', { name: '查看产品' }));

    expect(await screen.findByRole('heading', { name: '产品管理' })).toBeInTheDocument();
    expect(screen.getByLabelText('产品管理账户')).toHaveValue('broker');
    expect(screen.getByLabelText('产品选择')).toHaveTextContent('券商股票');
    expect(screen.getByLabelText('产品选择')).not.toHaveTextContent('天天基金产品');
  });

  it('shows product delete and archive failure states', async () => {
    mockFetch({
      products: [
        { id: 'fund-001', accountId: 'fund-account', name: '易方达沪深300ETF联接', kind: 'off_exchange_fund', currency: 'CNY', status: 'open' }
      ],
      productDeleteError: { error: 'product_has_ledger_records' },
      productArchiveError: { error: 'failed' }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '产品管理' }));

    await user.click(within(screen.getByLabelText('选中产品操作')).getByRole('button', { name: '删除产品' }));
    expect(await screen.findByText('产品删除失败：已有流水记录的产品不能删除，请改为存档')).toBeInTheDocument();
    await user.click(within(screen.getByLabelText('选中产品操作')).getByRole('button', { name: '存档产品' }));
    expect(await screen.findByText('产品存档失败')).toBeInTheDocument();
  });

  it('archives products locally when the archive response omits the product payload', async () => {
    mockFetch({
      products: [
        { id: 'fund-001', accountId: 'fund-account', name: '易方达沪深300ETF联接', kind: 'off_exchange_fund', currency: 'CNY', status: 'open' }
      ],
      productArchiveOmitsProduct: true
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '产品管理' }));
    await user.click(within(screen.getByLabelText('选中产品操作')).getByRole('button', { name: '存档产品' }));

    expect(await screen.findByText('产品已存档')).toBeInTheDocument();
    expect(screen.getByLabelText('选中产品操作')).toHaveTextContent('已存档');
  });

  it('captures account fee defaults and blocks automatic product lookup without a code', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '账户管理' }));
    await user.selectOptions(screen.getByLabelText('账户类型'), 'bank_wealth');
    expect(screen.getByLabelText('基金默认手续费规则')).toHaveValue('manual_net');
    await user.selectOptions(screen.getByLabelText('账户类型'), 'cash');
    expect(screen.getByLabelText('基金默认手续费规则')).toHaveValue('manual_net');
    await user.selectOptions(screen.getByLabelText('账户类型'), 'fund_platform');
    await user.selectOptions(screen.getByLabelText('基金默认手续费规则'), 'brokerage_0.03%');
    await user.click(screen.getByRole('button', { name: '创建账户' }));

    expect(await screen.findByText('账户已创建')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/accounts',
      expect.objectContaining({
        body: expect.stringContaining('"defaultFeeRule":"brokerage_0.03%"')
      })
    );

    await user.click(screen.getByRole('button', { name: '产品管理' }));
    await user.selectOptions(screen.getByLabelText('产品类型'), 'cash');
    expect(screen.getByLabelText('交易市场/渠道')).toHaveValue('MANUAL');
    await user.selectOptions(screen.getByLabelText('产品类型'), 'off_exchange_fund');
    expect(screen.getByLabelText('交易市场/渠道')).toHaveValue('CN_FUND');
    await user.selectOptions(screen.getByLabelText('估值方式'), 'manual');
    await user.clear(screen.getByLabelText('产品代码'));
    await user.click(screen.getByRole('button', { name: '创建产品' }));
    expect(await screen.findByText('产品已创建')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/products', expect.objectContaining({ body: expect.not.stringContaining('"providerSymbol"') }));

    await user.click(screen.getByRole('button', { name: '初始化导入' }));
    await user.selectOptions(screen.getByLabelText('新产品估值方式'), 'auto');
    await user.clear(screen.getByLabelText('新产品代码'));
    await user.click(screen.getByRole('button', { name: '创建产品' }));
    expect(await screen.findByText('请填写产品代码，或改为手动估值')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('新产品类型'), 'bank_wealth');
    await user.selectOptions(screen.getByLabelText('新产品估值方式'), 'auto');
    await user.clear(screen.getByLabelText('新产品代码'));
    await user.click(screen.getByRole('button', { name: '创建产品' }));
    expect(await screen.findByText('产品已创建')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/products', expect.objectContaining({ body: expect.not.stringContaining('"providerSymbol"') }));

    await user.click(screen.getByRole('button', { name: '产品管理' }));
    await user.clear(screen.getByLabelText('产品代码'));
    await user.selectOptions(screen.getByLabelText('估值方式'), 'auto');
    const callsBeforeMissingCode = fetchMock.mock.calls.length;
    await user.click(screen.getByRole('button', { name: '创建产品' }));

    expect(await screen.findByText('请填写产品代码，或改为手动估值')).toBeInTheDocument();
    expect(fetchMock.mock.calls).toHaveLength(callsBeforeMissingCode);

    await user.type(screen.getByLabelText('产品代码'), '510300');
    await user.selectOptions(screen.getByLabelText('产品手续费规则'), 'custom_rate');
    await user.type(screen.getByLabelText('产品自定义费率（%）'), '0.2');
    await user.click(screen.getByRole('button', { name: '创建产品' }));
    expect(await screen.findByText('产品已创建')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/products', expect.objectContaining({ body: expect.stringContaining('"feeRate":0.002') }));
  });

  it('edits existing accounts with separate fund and stock fee rules', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '账户管理' }));
    await user.click(screen.getAllByRole('button', { name: '编辑账户' })[0]!);

    await user.clear(screen.getByLabelText('账户名称'));
    await user.type(screen.getByLabelText('账户名称'), '天天基金账户');
    await user.selectOptions(screen.getByLabelText('基金默认手续费规则'), 'custom_rate');
    await user.type(screen.getByLabelText('基金自定义费率（%）'), '0.15');
    await user.selectOptions(screen.getByLabelText('股票/场内默认手续费规则'), 'custom_rate');
    await user.type(screen.getByLabelText('股票/场内自定义费率（%）'), '0.025');
    await user.click(screen.getByRole('button', { name: '保存账户修改' }));

    expect(await screen.findByText('账户已更新')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/accounts/fund-account', expect.objectContaining({ method: 'PATCH', body: expect.stringContaining('"defaultFundFeeRate":0.0015') }));
    expect(fetchMock).toHaveBeenCalledWith('/api/accounts/fund-account', expect.objectContaining({ body: expect.stringContaining('"defaultStockFeeRate":0.00025') }));
  });

  it('persists manual-net fee edits in the account management list', async () => {
    const fetchMock = mockFetch({
      accounts: [
        { id: 'gf-fund', name: '广发基金', type: 'fund_platform', baseCurrency: 'CNY', defaultFundFeeRule: 'fund_channel_0.12%', defaultStockFeeRule: 'brokerage_0.03%' }
      ],
      products: []
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '账户管理' }));
    await user.click(screen.getByRole('button', { name: '编辑账户' }));
    await user.selectOptions(screen.getByLabelText('基金默认手续费规则'), 'manual_net');
    await user.selectOptions(screen.getByLabelText('股票/场内默认手续费规则'), 'manual_net');
    await user.click(screen.getByRole('button', { name: '保存账户修改' }));

    expect(await screen.findByText('账户已更新')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/accounts/gf-fund', expect.objectContaining({ method: 'PATCH', body: expect.stringContaining('"defaultFundFeeRule":"manual_net"') }));
    expect(fetchMock).toHaveBeenCalledWith('/api/accounts/gf-fund', expect.objectContaining({ body: expect.stringContaining('"defaultStockFeeRule":"manual_net"') }));
    expect(screen.getByText(/基金费率 手动净额 · 股票费率 手动净额/)).toBeInTheDocument();
  });

  it('shows account edit guard and update failure states', async () => {
    mockFetch({ accountError: { error: 'invalid_account', field: 'id' } });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '账户管理' }));
    await user.click(screen.getByRole('button', { name: '保存账户修改' }));
    expect(await screen.findByText('请先选择要修改的账户')).toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: '编辑账户' })[0]!);
    await user.click(screen.getByRole('button', { name: '保存账户修改' }));
    expect(await screen.findByText('账户修改失败：账户名称不能为空或已存在')).toBeInTheDocument();
  });

  it('updates product metadata defaults from product kind choices', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '产品管理' }));

    expect(screen.getByLabelText('交易市场/渠道')).toHaveValue('CN_FUND');
    expect(screen.getByLabelText('估值方式')).toHaveValue('auto');

    await user.selectOptions(screen.getByLabelText('产品类型'), 'stock');
    expect(screen.getByLabelText('交易市场/渠道')).toHaveValue('SSE');
    expect(screen.getByLabelText('估值方式')).toHaveValue('auto');

    await user.selectOptions(screen.getByLabelText('产品类型'), 'bank_wealth');
    expect(screen.getByLabelText('交易市场/渠道')).toHaveValue('BANK_MANUAL');
    expect(screen.getByLabelText('估值方式')).toHaveValue('manual');

    await user.selectOptions(screen.getByLabelText('产品类型'), 'cash');
    expect(screen.getByLabelText('交易市场/渠道')).toHaveValue('MANUAL');
    expect(screen.getByLabelText('估值方式')).toHaveValue('manual');
  });

  it('fills product management name and type from code metadata', async () => {
    const fetchMock = mockFetch({
      productMetadataByCode: {
        '600519': {
          code: '600519',
          name: '贵州茅台',
          kind: 'stock',
          market: 'SSE',
          valuationSource: 'auto'
        }
      }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '产品管理' }));

    await user.clear(screen.getByLabelText('产品代码'));
    await user.type(screen.getByLabelText('产品代码'), '600519');
    await user.click(screen.getByRole('button', { name: '根据代码获取' }));

    expect(await screen.findByText('已根据代码 600519 填入 贵州茅台')).toBeInTheDocument();
    expect(screen.getByLabelText('产品名称')).toHaveValue('贵州茅台');
    expect(screen.getByLabelText('产品类型')).toHaveValue('stock');
    expect(screen.getByLabelText('交易市场/渠道')).toHaveValue('SSE');
    expect(screen.getByLabelText('估值方式')).toHaveValue('auto');

    await user.click(screen.getByRole('button', { name: '创建产品' }));

    expect(await screen.findByText('产品已创建')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/product-metadata?code=600519');
    expect(fetchMock).toHaveBeenCalledWith('/api/products', expect.objectContaining({ body: expect.stringContaining('"name":"贵州茅台"') }));
    expect(fetchMock).toHaveBeenCalledWith('/api/products', expect.objectContaining({ body: expect.stringContaining('"kind":"stock"') }));
    expect(fetchMock).toHaveBeenCalledWith('/api/products', expect.objectContaining({ body: expect.stringContaining('"providerSymbol":"SSE:600519"') }));
  });

  it('fills product management bank wealth metadata from China Merchants Bank codes', async () => {
    const fetchMock = mockFetch({
      productMetadataByCode: {
        '8920': {
          code: '8920',
          name: '朝朝宝',
          kind: 'bank_wealth',
          market: 'BANK_MANUAL',
          valuationSource: 'manual'
        }
      }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '产品管理' }));

    await user.clear(screen.getByLabelText('产品代码'));
    await user.type(screen.getByLabelText('产品代码'), '8920');
    await user.click(screen.getByRole('button', { name: '根据代码获取' }));

    expect(await screen.findByText('已根据代码 8920 填入 朝朝宝')).toBeInTheDocument();
    expect(screen.getByLabelText('产品名称')).toHaveValue('朝朝宝');
    expect(screen.getByLabelText('产品类型')).toHaveValue('bank_wealth');
    expect(screen.getByLabelText('交易市场/渠道')).toHaveValue('BANK_MANUAL');
    expect(screen.getByLabelText('估值方式')).toHaveValue('manual');

    await user.click(screen.getByRole('button', { name: '创建产品' }));

    expect(await screen.findByText('产品已创建')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/products', expect.objectContaining({ body: expect.stringContaining('"name":"朝朝宝"') }));
    expect(fetchMock).toHaveBeenCalledWith('/api/products', expect.objectContaining({ body: expect.stringContaining('"kind":"bank_wealth"') }));
    expect(fetchMock).toHaveBeenCalledWith('/api/products', expect.objectContaining({ body: expect.stringContaining('"market":"BANK_MANUAL"') }));
    expect(fetchMock).toHaveBeenCalledWith('/api/products', expect.objectContaining({ body: expect.not.stringContaining('"providerSymbol"') }));
  });

  it('shows product metadata lookup miss and failure states', async () => {
    const user = userEvent.setup();

    mockFetch();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: '产品管理' }));
    await user.clear(screen.getByLabelText('产品代码'));
    await user.type(screen.getByLabelText('产品代码'), '999999');
    await user.click(screen.getByRole('button', { name: '根据代码获取' }));
    expect(await screen.findByText('未找到该产品代码，请手动填写名称和类型')).toBeInTheDocument();

    cleanup();
    mockFetch({ productMetadataError: { error: 'metadata_unavailable' } });
    render(<App />);
    await user.click(await screen.findByRole('button', { name: '产品管理' }));
    await user.clear(screen.getByLabelText('产品代码'));
    await user.type(screen.getByLabelText('产品代码'), '600519');
    await user.click(screen.getByRole('button', { name: '根据代码获取' }));
    expect(await screen.findByText('产品代码查询失败')).toBeInTheDocument();
  });

  it('fills onboarding new-product metadata from code lookup', async () => {
    const fetchMock = mockFetch({
      productMetadataByCode: {
        '8920': {
          code: '8920',
          name: '朝朝宝',
          kind: 'bank_wealth',
          market: 'BANK_MANUAL',
          valuationSource: 'manual'
        }
      }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.selectOptions(screen.getByLabelText('初始化导入使用产品'), '__new_product__');
    await user.clear(screen.getByLabelText('新产品代码'));
    await user.type(screen.getByLabelText('新产品代码'), '999999');
    await user.click(within(screen.getByLabelText('新产品代码').closest('label')!).getByRole('button', { name: '根据代码获取' }));
    expect(await screen.findByText('未找到该产品代码，请手动填写名称和类型')).toBeInTheDocument();

    await user.clear(screen.getByLabelText('新产品代码'));
    await user.type(screen.getByLabelText('新产品代码'), '8920');
    await user.click(within(screen.getByLabelText('新产品代码').closest('label')!).getByRole('button', { name: '根据代码获取' }));

    expect(await screen.findByText('已根据代码 8920 填入 朝朝宝')).toBeInTheDocument();
    expect(screen.getByLabelText('新产品名称')).toHaveValue('朝朝宝');
    expect(screen.getByLabelText('新产品类型')).toHaveValue('bank_wealth');
    expect(screen.getByLabelText('新产品市场/渠道')).toHaveValue('BANK_MANUAL');
    expect(screen.getByLabelText('新产品估值方式')).toHaveValue('manual');
    expect(fetchMock).toHaveBeenCalledWith('/api/product-metadata?code=8920');
  });

  it('fills opening-position product name and type from code metadata', async () => {
    const fetchMock = mockFetch({
      productMetadataByCode: {
        '510300': {
          code: '510300',
          name: '华泰柏瑞沪深300ETF',
          kind: 'exchange_traded_fund',
          market: 'SSE',
          valuationSource: 'auto'
        }
      }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    const openingPanel = screen.getByRole('region', { name: '期初持仓工作区' });

    await user.clear(within(openingPanel).getByLabelText('期初产品代码'));
    await user.type(within(openingPanel).getByLabelText('期初产品代码'), '510300');
    await user.click(within(openingPanel).getByRole('button', { name: '根据代码获取' }));

    expect(await screen.findByText('已根据代码 510300 填入 华泰柏瑞沪深300ETF')).toBeInTheDocument();
    expect(within(openingPanel).getByLabelText('产品名称')).toHaveValue('华泰柏瑞沪深300ETF');
    expect(within(openingPanel).getByLabelText('期初产品类型')).toHaveValue('exchange_traded_fund');
    expect(within(openingPanel).getByLabelText('期初产品市场/渠道')).toHaveValue('SSE');
    expect(within(openingPanel).getByLabelText('期初产品估值方式')).toHaveValue('auto');

    await fillOpeningPositionRequiredInputs(user);
    await user.click(within(openingPanel).getByRole('button', { name: '导入期初持仓' }));

    expect(await screen.findByText('期初持仓已导入')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/product-metadata?code=510300');
    expect(fetchMock).toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ body: expect.stringContaining('"name":"华泰柏瑞沪深300ETF"') }));
    expect(fetchMock).toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ body: expect.stringContaining('"kind":"exchange_traded_fund"') }));
    expect(fetchMock).toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ body: expect.stringContaining('"providerSymbol":"SSE:510300"') }));
  });

  it('fills opening-position bank wealth metadata and imports without quantity', async () => {
    const fetchMock = mockFetch({
      productMetadataByCode: {
        '103554': {
          code: '103554',
          name: '招商理财招运添进一个月持有期',
          kind: 'bank_wealth',
          market: 'BANK_MANUAL',
          valuationSource: 'manual'
        }
      }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    const openingPanel = screen.getByRole('region', { name: '期初持仓工作区' });

    await user.clear(within(openingPanel).getByLabelText('期初产品代码'));
    await user.type(within(openingPanel).getByLabelText('期初产品代码'), '103554');
    await user.click(within(openingPanel).getByRole('button', { name: '根据代码获取' }));

    expect(await screen.findByText('已根据代码 103554 填入 招商理财招运添进一个月持有期')).toBeInTheDocument();
    expect(within(openingPanel).getByLabelText('产品名称')).toHaveValue('招商理财招运添进一个月持有期');
    expect(within(openingPanel).getByLabelText('期初产品类型')).toHaveValue('bank_wealth');
    expect(within(openingPanel).getByLabelText('期初产品市场/渠道')).toHaveValue('BANK_MANUAL');
    expect(within(openingPanel).getByLabelText('期初产品估值方式')).toHaveValue('manual');
    expect(within(openingPanel).queryByLabelText('期初份额/数量')).not.toBeInTheDocument();
    expect(within(openingPanel).queryByLabelText('期初单位净值')).not.toBeInTheDocument();

    await fillOpeningPositionRequiredInputs(user);
    await user.click(within(openingPanel).getByRole('button', { name: '导入期初持仓' }));

    expect(await screen.findByText('期初持仓已导入')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ body: expect.stringContaining('"name":"招商理财招运添进一个月持有期"') }));
    expect(fetchMock).toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ body: expect.stringContaining('"kind":"bank_wealth"') }));
    expect(fetchMock).toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ body: expect.not.stringContaining('"quantity"') }));
    expect(fetchMock).toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ body: expect.not.stringContaining('"providerSymbol"') }));
  });

  it('shows opening-position product metadata empty-code and invalid-response states', async () => {
    mockFetch({ productMetadataEmptySuccess: true });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    const openingPanel = screen.getByRole('region', { name: '期初持仓工作区' });
    const openingCodeLabel = within(openingPanel).getByLabelText('期初产品代码').closest('label')!;

    await user.clear(within(openingPanel).getByLabelText('期初产品代码'));
    await user.click(within(openingCodeLabel).getByRole('button', { name: '根据代码获取' }));
    expect(await screen.findByText('请先填写产品代码')).toBeInTheDocument();

    await user.type(within(openingPanel).getByLabelText('期初产品代码'), '510300');
    await user.click(within(openingCodeLabel).getByRole('button', { name: '根据代码获取' }));
    expect(await screen.findByText('产品代码查询返回无效')).toBeInTheDocument();
  });

  it('persists metadata from onboarding product and opening forms', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.selectOptions(screen.getByLabelText('初始化导入使用账户'), '__new_account__');

    await user.selectOptions(screen.getByLabelText('基金默认手续费规则'), 'custom_rate');
    await user.type(screen.getByLabelText('基金自定义费率（%）'), '0.18');
    await user.selectOptions(screen.getByLabelText('股票/场内默认手续费规则'), 'custom_rate');
    await user.type(screen.getByLabelText('股票/场内自定义费率（%）'), '0.025');
    await user.click(screen.getByRole('button', { name: '创建账户' }));
    expect(await screen.findByText('账户已创建')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/accounts', expect.objectContaining({ body: expect.stringContaining('"defaultFundFeeRate":0.0018') }));
    expect(fetchMock).toHaveBeenCalledWith('/api/accounts', expect.objectContaining({ body: expect.stringContaining('"defaultStockFeeRate":0.00025') }));

    await user.clear(screen.getByLabelText('新产品代码'));
    await user.type(screen.getByLabelText('新产品代码'), '159919');
    await user.selectOptions(screen.getByLabelText('新产品市场/渠道'), 'SZSE');
    await user.selectOptions(screen.getByLabelText('新产品估值方式'), 'auto');
    await user.selectOptions(screen.getByLabelText('新产品手续费规则'), 'custom_rate');
    await user.type(screen.getByLabelText('新产品自定义费率（%）'), '0.16');
    await user.click(screen.getByRole('button', { name: '创建产品' }));
    expect(await screen.findByText('产品已创建')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/products', expect.objectContaining({ body: expect.stringContaining('"providerSymbol":"SZSE:159919"') }));
    expect(fetchMock).toHaveBeenCalledWith('/api/products', expect.objectContaining({ body: expect.stringContaining('"feeRate":0.0016') }));

    await user.clear(screen.getByLabelText('期初产品代码'));
    await user.type(screen.getByLabelText('期初产品代码'), '110020');
    await user.selectOptions(screen.getByLabelText('期初产品市场/渠道'), 'CN_FUND');
    await user.selectOptions(screen.getByLabelText('期初产品估值方式'), 'auto');
    await user.selectOptions(screen.getByLabelText('期初产品手续费规则'), 'custom_rate');
    await user.type(screen.getByLabelText('期初产品自定义费率（%）'), '0.14');
    await fillOpeningPositionRequiredInputs(user);
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));
    expect(await screen.findByText('期初持仓已导入')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ body: expect.stringContaining('"providerSymbol":"CN_FUND:110020"') }));
    expect(fetchMock).toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ body: expect.stringContaining('"feeRate":0.0014') }));

    await user.clear(screen.getByLabelText('已清仓产品代码'));
    await user.type(screen.getByLabelText('已清仓产品代码'), '600519');
    await user.selectOptions(screen.getByLabelText('已清仓市场/渠道'), 'SSE');
    await user.selectOptions(screen.getByLabelText('已清仓估值方式'), 'auto');
    await user.selectOptions(screen.getByLabelText('已清仓手续费规则'), 'custom_rate');
    await user.type(screen.getByLabelText('已清仓自定义费率（%）'), '0.13');
    await user.click(screen.getByRole('button', { name: '导入已清仓收益汇总' }));
    expect(await screen.findByText('已清仓收益汇总已导入')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ body: expect.stringContaining('"providerSymbol":"SSE:600519"') }));
    expect(fetchMock).toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ body: expect.stringContaining('"feeRate":0.0013') }));
  });

  it('creates manual-valued onboarding products without provider symbols', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.selectOptions(screen.getByLabelText('新产品估值方式'), 'manual');
    await user.click(screen.getByRole('button', { name: '创建产品' }));

    expect(await screen.findByText('产品已创建')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/products', expect.objectContaining({ body: expect.not.stringContaining('"providerSymbol"') }));
  });

  it('requires quick-record product code only for automatic valuation products', async () => {
    const fetchMock = mockFetch({ products: [] });
    const user = userEvent.setup();

    render(<App />);
    await screen.findByLabelText('新产品名称');
    await user.selectOptions(screen.getByLabelText('新产品估值方式'), 'auto');
    await user.click(screen.getByRole('button', { name: '保存记录' }));
    expect(await screen.findByText('请填写产品代码，或改为手动估值')).toBeInTheDocument();

    await user.type(screen.getByLabelText('新产品代码'), '510300');
    await user.selectOptions(screen.getByLabelText('新产品手续费规则'), 'manual_net');
    await user.selectOptions(screen.getByLabelText('新产品手续费规则'), 'custom_rate');
    await user.type(screen.getByLabelText('新产品自定义费率（%）'), '0.17');
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(await screen.findByText('记录已保存')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/products', expect.objectContaining({ body: expect.stringContaining('"providerSymbol":"CN_FUND:510300"') }));
    expect(fetchMock).toHaveBeenCalledWith('/api/products', expect.objectContaining({ body: expect.stringContaining('"feeRate":0.0017') }));
  });

  it('creates manual-valued quick-record products without provider symbols', async () => {
    const fetchMock = mockFetch({ products: [] });
    const user = userEvent.setup();

    render(<App />);
    await user.selectOptions(await screen.findByLabelText('新产品估值方式'), 'manual');
    await user.click(screen.getByRole('button', { name: '保存记录' }));

    expect(await screen.findByText('记录已保存')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/products', expect.objectContaining({ body: expect.not.stringContaining('"providerSymbol"') }));
  });

  it('orders initialization import as account-first steps without the opening form jumping ahead', async () => {
    mockFetch({ accounts: [] });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));

    const accountStep = await screen.findByRole('heading', { name: '第 1 步：账户' });
    const productStep = screen.getByRole('heading', { name: '第 2 步：产品' });
    const openingStep = screen.getByRole('heading', { name: '第 3 步：期初持仓' });
    expect(accountStep.compareDocumentPosition(productStep) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(productStep.compareDocumentPosition(openingStep) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText('还没有账户，先在第 1 步创建账户。')).toBeInTheDocument();
    expect(screen.getByText('账户建立后，再选择产品和导入持仓。')).toBeInTheDocument();
    expect(screen.getByLabelText('初始化导入工作区')).toHaveClass('onboardingStepWorkbench');
  });

  it('surfaces account management backend failures', async () => {
    mockFetch({ accountError: { error: 'invalid_account', field: 'id' } });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '账户管理' }));
    await user.click(screen.getByRole('button', { name: '创建账户' }));

    expect(await screen.findByText('账户创建失败：账户名称不能为空或已存在')).toBeInTheDocument();
  });

  it('keeps raw account identifiers visible when management metadata is incomplete', async () => {
    mockFetch({
      accounts: [{ id: 'custom-account', name: '火星账户', type: 'custom_account', baseCurrency: 'CNY' }],
      products: [{ id: 'orphan-product', accountId: 'unknown-account', name: '孤立产品', kind: 'stock', currency: 'CNY', status: 'open' }]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '账户管理' }));
    expect(await screen.findByText('火星账户 · custom_account · CNY')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '产品管理' }));
    expect(await screen.findByLabelText('选中产品操作')).toHaveTextContent('孤立产品 · 股票 · CNY · 持有中');
    expect(screen.getByLabelText('选中产品操作')).toHaveTextContent('归属账户：unknown-account');
  });

  it('shows management empty states and blocks product creation before accounts exist', async () => {
    const fetchMock = mockFetch({ accounts: [], products: [] });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '账户管理' }));

    expect(await screen.findByText('还没有账户')).toBeInTheDocument();
    expect(screen.getByText('先创建账户，再导入期初持仓或创建产品。')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '去初始化导入' }));
    expect(await screen.findByRole('heading', { name: '初始化导入' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '产品管理' }));
    expect(await screen.findByText('还没有产品')).toBeInTheDocument();
    expect(screen.getByText('可以先创建产品，也可以在初始化导入期初持仓时自动创建。')).toBeInTheDocument();
    expect(screen.getAllByRole('option', { name: '请先创建账户' }).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: '创建产品' }));

    expect(await screen.findByText('请先创建账户，再创建产品')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/products', expect.objectContaining({ method: 'POST' }));
  });

  it('handles product management validation, backend failures, and record navigation', async () => {
    const fetchMock = mockFetch({ productError: { error: 'invalid_product', field: 'id' } });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '产品管理' }));
    await user.clear(screen.getByLabelText('产品代码'));
    await user.type(screen.getByLabelText('产品代码'), '510300');
    await user.click(screen.getByRole('button', { name: '创建产品' }));

    expect(await screen.findByText('产品创建失败：产品名称不能为空或已存在')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/products', expect.objectContaining({ method: 'POST' }));

    await user.selectOptions(screen.getByLabelText('产品币种'), 'USD');
    await user.click(screen.getByRole('button', { name: '创建产品' }));
    expect(await screen.findByText('产品币种必须和归属账户币种一致')).toBeInTheDocument();

    await user.click(within(screen.getByLabelText('选中产品操作')).getByRole('button', { name: '查看明细' }));
    expect(await screen.findByRole('heading', { name: '记录明细' })).toBeInTheDocument();
    expect(await screen.findByText('当前选中：open-fund · 期初持仓')).toBeInTheDocument();
  });

  it('starts held-product quick records from product management and record details', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '产品管理' }));
    await user.click(within(screen.getByLabelText('选中产品操作')).getByRole('button', { name: '记录买入' }));

    expect(await screen.findByRole('heading', { name: '快速记录', level: 1 })).toBeInTheDocument();
    expect(within(screen.getByLabelText('快速记录焦点卡')).getByText('买入')).toBeInTheDocument();
    expect(within(screen.getByLabelText('快速记录焦点卡')).getByText('易方达沪深300ETF联接')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '产品管理' }));
    await user.click(within(screen.getByLabelText('选中产品操作')).getByRole('button', { name: '记录卖出/赎回' }));
    expect(await screen.findByRole('heading', { name: '快速记录', level: 1 })).toBeInTheDocument();
    expect(within(screen.getByLabelText('快速记录焦点卡')).getByText('卖出/赎回')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '产品管理' }));
    await user.click(within(screen.getByLabelText('选中产品操作')).getByRole('button', { name: '登记估值' }));
    expect(await screen.findByRole('heading', { name: '快速记录', level: 1 })).toBeInTheDocument();
    expect(within(screen.getByLabelText('快速记录焦点卡')).getByText('估值')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '记录明细' }));
    await user.click(await screen.findByRole('button', { name: '买入' }));

    expect(await screen.findByRole('heading', { name: '快速记录', level: 1 })).toBeInTheDocument();
    expect(within(screen.getByLabelText('快速记录焦点卡')).getByText('买入')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '记录明细' }));
    await user.click(await screen.findByRole('button', { name: '卖出' }));

    expect(await screen.findByRole('heading', { name: '快速记录', level: 1 })).toBeInTheDocument();
    expect(within(screen.getByLabelText('快速记录焦点卡')).getByText('卖出/赎回')).toBeInTheDocument();
    expect(within(screen.getByLabelText('快速记录焦点卡')).getByText('易方达沪深300ETF联接')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '记录明细' }));
    await user.click(await screen.findByRole('button', { name: '估值' }));

    expect(await screen.findByRole('heading', { name: '快速记录', level: 1 })).toBeInTheDocument();
    expect(within(screen.getByLabelText('快速记录焦点卡')).getByText('估值')).toBeInTheDocument();
    expect(within(screen.getByLabelText('快速记录焦点卡')).getByText('易方达沪深300ETF联接')).toBeInTheDocument();
  });

  it('uses the selected build date for manual opening-position import', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.clear(screen.getByLabelText('建账日期'));
    await user.type(screen.getByLabelText('建账日期'), '2026-06-15');
    await fillOpeningPositionRequiredInputs(user);
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    expect(await screen.findByText('期初持仓已导入')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"date":"2026-06-15"')
      })
    );
  });

  it('uses the entered opening quantity for manual opening-position import', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.clear(screen.getByLabelText('期初份额/数量'));
    await user.type(screen.getByLabelText('期初份额/数量'), '82410.55');
    await user.type(screen.getByLabelText('当前市值'), '3000');
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    expect(await screen.findByText('期初持仓已导入')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"quantity":82410.55')
      })
    );
  });

  it('blocks manual opening-position import with an invalid opening quantity', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.clear(screen.getByLabelText('期初份额/数量'));
    await user.type(screen.getByLabelText('期初份额/数量'), 'abc');
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    expect(await screen.findByText('请输入有效期初份额/数量')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ method: 'POST' }));
  });

  it('imports cash opening positions without asking for a quantity', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.selectOptions(screen.getByLabelText('期初产品类型'), 'cash');
    await user.type(screen.getByLabelText('当前市值'), '5000');

    expect(screen.queryByLabelText('期初份额/数量')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    expect(await screen.findByText('期初持仓已导入')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.stringContaining('"kind":"cash"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.not.stringContaining('"quantity"')
      })
    );
  });

  it('treats manual cash opening without cost as a known-cost cash balance', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.selectOptions(screen.getByLabelText('期初产品类型'), 'cash');
    await user.clear(screen.getByLabelText('当前市值'));
    await user.type(screen.getByLabelText('当前市值'), '5000');
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    expect(await screen.findByText('期初持仓已导入')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.stringContaining('"costBasis":5000')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.stringContaining('"dataQuality":"opening_cost_known"')
      })
    );
    expect(fetchMock).not.toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.stringContaining('"dataQuality":"market_value_only"')
      })
    );
  });

  it('does not let stale historical cost create profit for manual cash openings', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.selectOptions(screen.getByLabelText('期初产品类型'), 'cash');
    await user.clear(screen.getByLabelText('当前市值'));
    await user.type(screen.getByLabelText('当前市值'), '5000');

    expect(screen.queryByLabelText('历史成本')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    expect(await screen.findByText('期初持仓已导入')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.stringContaining('"costBasis":5000')
      })
    );
    expect(fetchMock).not.toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.stringContaining('"costBasis":88000')
      })
    );
  });

  it('blocks manual opening-position import with an invalid build date', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.clear(screen.getByLabelText('建账日期'));
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    expect(await screen.findByText('请输入有效建账日期')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ method: 'POST' }));
  });

  it('blocks manual opening-position import with invalid market value', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.type(screen.getByLabelText('期初份额/数量'), '100');
    await user.clear(screen.getByLabelText('当前市值'));
    await user.type(screen.getByLabelText('当前市值'), 'abc');
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    expect(await screen.findByText('请输入有效当前市值')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ method: 'POST' }));
  });

  it('blocks opening-position import until any two of quantity, market value, and unit NAV are present', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.clear(screen.getByLabelText('当前市值'));
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    expect(await screen.findByText('请填写期初份额/数量、当前市值、期初单位净值中的任意两项')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ method: 'POST' }));
  });

  it('blocks opening-position import with invalid unit NAV', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.clear(screen.getByLabelText('当前市值'));
    await user.type(screen.getByLabelText('期初单位净值'), 'abc');
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    expect(await screen.findByText('请输入有效期初单位净值')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ method: 'POST' }));
  });

  it('blocks cash opening-position import with invalid market value', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.selectOptions(screen.getByLabelText('期初产品类型'), 'cash');
    await user.clear(screen.getByLabelText('当前市值'));
    await user.type(screen.getByLabelText('当前市值'), 'abc');
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    expect(await screen.findByText('请输入有效当前市值')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ method: 'POST' }));
  });

  it('blocks manual opening-position import with invalid historical cost', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await fillOpeningPositionRequiredInputs(user);
    await user.clear(screen.getByLabelText('历史成本'));
    await user.type(screen.getByLabelText('历史成本'), 'abc');
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    expect(await screen.findByText('请输入有效历史成本，或留空按只知道市值建账')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ method: 'POST' }));
  });

  it('requires an account before opening-position import when no accounts exist', async () => {
    const fetchMock = mockFetch({ accounts: [] });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    expect(screen.queryAllByRole('option', { name: '默认基金账户' })).toHaveLength(0);
    expect((await screen.findAllByRole('option', { name: '请先创建账户' })).length).toBeGreaterThan(0);
    await fillOpeningPositionRequiredInputs(user);
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    expect(await screen.findByText('请先创建账户，再导入期初持仓')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ method: 'POST' }));
  });

  it('shows selected onboarding account details as read-only until creating a new account', async () => {
    mockFetch({
      accounts: [
        { id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY', defaultFundFeeRule: 'fund_channel_0.12%', defaultStockFeeRule: 'brokerage_0.03%' },
        { id: 'broker', name: '华泰证券', type: 'brokerage', baseCurrency: 'CNY', defaultFundFeeRule: 'custom_rate', defaultFundFeeRate: 0.0015, defaultStockFeeRule: 'custom_rate', defaultStockFeeRate: 0.00025 }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.selectOptions(screen.getByLabelText('初始化导入使用账户'), 'broker');

    expect(screen.getByLabelText('已有账户名称')).toHaveValue('华泰证券');
    expect(screen.getByLabelText('已有账户类型')).toHaveValue('证券账户');
    expect(screen.getByLabelText('已有账户币种')).toHaveValue('CNY');
    expect(screen.getByLabelText('已有账户基金默认手续费规则')).toHaveValue('自定义费率 0.15%');
    expect(screen.getByLabelText('已有账户股票/场内默认手续费规则')).toHaveValue('自定义费率 0.025%');
    expect(screen.getByLabelText('已有账户名称')).toHaveAttribute('readonly');
    expect(screen.queryByLabelText('账户名称')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '创建账户' })).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('初始化导入使用账户'), '__new_account__');
    expect(screen.getByLabelText('账户名称')).toHaveValue('天天基金');
    expect(screen.getByRole('button', { name: '创建账户' })).toBeInTheDocument();
  });

  it('imports an opening position into an existing onboarding account and product without creating another product', async () => {
    const fetchMock = mockFetch({
      accounts: [
        { id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' },
        { id: 'broker', name: '华泰证券', type: 'brokerage', baseCurrency: 'CNY' }
      ],
      products: [
        { id: 'fund-001', accountId: 'fund-account', name: '易方达沪深300ETF联接', kind: 'off_exchange_fund', currency: 'CNY', status: 'open' },
        { id: 'broker-etf', accountId: 'broker', name: '华泰沪深300ETF', kind: 'exchange_traded_fund', currency: 'CNY', status: 'open', code: '510300' },
        { id: 'broker-manual-fee', accountId: 'broker', name: '华泰红利ETF', kind: 'exchange_traded_fund', currency: 'CNY', status: 'open', code: '510880', feeRule: 'manual_net' },
        { id: 'broker-custom-fee', accountId: 'broker', name: '华泰创业板ETF', kind: 'exchange_traded_fund', currency: 'CNY', status: 'open', code: '159915', market: 'SZSE', valuationSource: 'auto', feeRule: 'custom_rate', feeRate: 0.002 }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.selectOptions(screen.getByLabelText('初始化导入使用账户'), 'broker');
    await user.selectOptions(screen.getByLabelText('初始化导入使用产品'), 'broker-etf');
    expect(screen.getByLabelText('已有产品名称')).toHaveValue('华泰沪深300ETF');
    expect(screen.getByLabelText('已有产品代码')).toHaveValue('510300');
    expect(screen.getByLabelText('已有产品归属账户')).toHaveValue('华泰证券');
    expect(screen.getByLabelText('已有产品类型')).toHaveValue('场内基金');
    expect(screen.getByLabelText('已有产品币种')).toHaveValue('CNY');
    expect(screen.getByLabelText('已有产品市场/渠道')).toHaveValue('-');
    expect(screen.getByLabelText('已有产品估值方式')).toHaveValue('手动估值');
    expect(screen.getByLabelText('已有产品手续费规则')).toHaveValue('继承账户 股票账户默认费率 0.03%');
    expect(screen.getByLabelText('已有产品名称')).toHaveAttribute('readonly');
    expect(screen.queryByLabelText('新产品名称')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('初始化导入使用产品'), 'broker-custom-fee');
    expect(screen.getByLabelText('已有产品名称')).toHaveValue('华泰创业板ETF');
    expect(screen.getByLabelText('已有产品市场/渠道')).toHaveValue('SZSE');
    expect(screen.getByLabelText('已有产品估值方式')).toHaveValue('自动估值');
    expect(screen.getByLabelText('已有产品手续费规则')).toHaveValue('自定义费率 0.2%');
    await user.selectOptions(screen.getByLabelText('初始化导入使用产品'), 'broker-manual-fee');
    expect(screen.getByLabelText('已有产品手续费规则')).toHaveValue('手动净额');
    await user.selectOptions(screen.getByLabelText('初始化导入使用产品'), 'broker-etf');
    await user.clear(screen.getByLabelText('期初份额/数量'));
    await user.type(screen.getByLabelText('期初份额/数量'), '1000');
    await user.clear(screen.getByLabelText('当前市值'));
    await user.type(screen.getByLabelText('当前市值'), '4200');
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    const request = fetchMock.mock.calls.find(([url, init]) => url === '/api/onboarding/opening-positions' && init?.method === 'POST');
    expect(request).toBeDefined();
    const body = JSON.parse(String((request![1] as RequestInit).body)) as { products?: unknown[]; events: Array<{ accountId: string; productId: string; quantity: number; marketValue: number }> };
    expect(body.products ?? []).toHaveLength(0);
    expect(body.events[0]).toEqual(expect.objectContaining({ accountId: 'broker', productId: 'broker-etf', quantity: 1000, marketValue: 4200 }));
  });

  it('derives opening-position market value from quantity and unit NAV', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.clear(screen.getByLabelText('当前市值'));
    await user.clear(screen.getByLabelText('期初份额/数量'));
    await user.type(screen.getByLabelText('期初份额/数量'), '100');
    await user.type(screen.getByLabelText('期初单位净值'), '2.5');
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    const request = fetchMock.mock.calls.find(([url, init]) => url === '/api/onboarding/opening-positions' && init?.method === 'POST');
    expect(request).toBeDefined();
    const body = JSON.parse(String((request![1] as RequestInit).body)) as { events: Array<{ quantity: number; marketValue: number }> };
    expect(body.events[0]).toEqual(expect.objectContaining({ quantity: 100, marketValue: 250 }));
  });

  it('derives opening-position quantity from market value and unit NAV', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.clear(screen.getByLabelText('期初份额/数量'));
    await user.clear(screen.getByLabelText('当前市值'));
    await user.type(screen.getByLabelText('当前市值'), '360');
    await user.type(screen.getByLabelText('期初单位净值'), '1.2');
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    const request = fetchMock.mock.calls.find(([url, init]) => url === '/api/onboarding/opening-positions' && init?.method === 'POST');
    expect(request).toBeDefined();
    const body = JSON.parse(String((request![1] as RequestInit).body)) as { events: Array<{ quantity: number; marketValue: number }> };
    expect(body.events[0]).toEqual(expect.objectContaining({ quantity: 300, marketValue: 360 }));
  });

  it('creates accounts and products from onboarding', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.selectOptions(screen.getByLabelText('初始化导入使用账户'), '__new_account__');
    await user.clear(screen.getByLabelText('账户名称'));
    await user.type(screen.getByLabelText('账户名称'), '华泰证券');
    await user.selectOptions(screen.getByLabelText('账户类型'), 'brokerage');
    await user.selectOptions(screen.getByLabelText('账户币种'), 'USD');
    await user.clear(screen.getByLabelText('新产品名称'));
    await user.type(screen.getByLabelText('新产品名称'), '贵州茅台');
    await user.clear(screen.getByLabelText('新产品代码'));
    await user.type(screen.getByLabelText('新产品代码'), '600519');
    await user.selectOptions(screen.getByLabelText('新产品归属账户'), 'broker');
    await user.selectOptions(screen.getByLabelText('新产品类型'), 'stock');
    await user.selectOptions(screen.getByLabelText('新产品币种'), 'CNY');
    await user.click(screen.getByRole('button', { name: '创建账户' }));
    await user.click(screen.getByRole('button', { name: '创建产品' }));

    expect(await screen.findByText('账户已创建')).toBeInTheDocument();
    expect(await screen.findByText('产品已创建')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/accounts',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"type":"brokerage"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/accounts',
      expect.objectContaining({
        body: expect.stringContaining('"baseCurrency":"USD"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products',
      expect.objectContaining({
        body: expect.stringContaining('"accountId":"华泰证券"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"kind":"stock"')
      })
    );

    await user.click(screen.getByRole('button', { name: '记录明细' }));
    expect(await screen.findByText('贵州茅台')).toBeInTheDocument();
  });

  it('selects a newly created account for subsequent onboarding forms', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.selectOptions(screen.getByLabelText('初始化导入使用账户'), '__new_account__');
    await user.clear(screen.getByLabelText('账户名称'));
    await user.type(screen.getByLabelText('账户名称'), '美元账户');
    await user.selectOptions(screen.getByLabelText('账户类型'), 'brokerage');
    await user.selectOptions(screen.getByLabelText('账户币种'), 'USD');
    await user.click(screen.getByRole('button', { name: '创建账户' }));

    expect(await screen.findByText('账户已创建')).toBeInTheDocument();
    expect(screen.getByLabelText('新产品归属账户')).toHaveValue('美元账户');
    expect(screen.getByLabelText('新产品币种')).toHaveValue('USD');
    expect(screen.getByLabelText('期初归属账户')).toHaveValue('美元账户');
    expect(screen.getByLabelText('期初产品币种')).toHaveValue('USD');
    expect(screen.getByLabelText('已清仓归属账户')).toHaveValue('美元账户');
    expect(screen.getByLabelText('已清仓币种')).toHaveValue('USD');

    await user.clear(screen.getByLabelText('新产品名称'));
    await user.type(screen.getByLabelText('新产品名称'), '纳斯达克基金');
    await user.clear(screen.getByLabelText('新产品代码'));
    await user.type(screen.getByLabelText('新产品代码'), '513100');
    await user.click(screen.getByRole('button', { name: '创建产品' }));

    expect(await screen.findByText('产品已创建')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products',
      expect.objectContaining({
        body: expect.stringContaining('"accountId":"美元账户"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/products',
      expect.objectContaining({
        body: expect.stringContaining('"currency":"USD"')
      })
    );
  });

  it('selects a newly created account for opening and closed-summary imports', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.selectOptions(screen.getByLabelText('初始化导入使用账户'), '__new_account__');
    await user.clear(screen.getByLabelText('账户名称'));
    await user.type(screen.getByLabelText('账户名称'), '美元账户');
    await user.selectOptions(screen.getByLabelText('账户类型'), 'brokerage');
    await user.selectOptions(screen.getByLabelText('账户币种'), 'USD');
    await user.click(screen.getByRole('button', { name: '创建账户' }));

    expect(await screen.findByText('账户已创建')).toBeInTheDocument();
    expect(screen.getByLabelText('期初归属账户')).toHaveValue('美元账户');
    expect(screen.getByLabelText('期初产品币种')).toHaveValue('USD');
    expect(screen.getByLabelText('已清仓归属账户')).toHaveValue('美元账户');
    expect(screen.getByLabelText('已清仓币种')).toHaveValue('USD');
  });

  it('shows account and product creation failure states', async () => {
    mockFetch({ failWrites: true });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.selectOptions(screen.getByLabelText('初始化导入使用账户'), '__new_account__');
    await user.click(screen.getByRole('button', { name: '创建账户' }));
    await user.selectOptions(screen.getByLabelText('初始化导入使用账户'), 'fund-account');
    await user.clear(screen.getByLabelText('新产品代码'));
    await user.type(screen.getByLabelText('新产品代码'), '510300');
    await user.click(screen.getByRole('button', { name: '创建产品' }));

    expect(await screen.findByText('账户创建失败')).toBeInTheDocument();
    expect(await screen.findByText('产品创建失败')).toBeInTheDocument();
  });

  it('blocks onboarding product creation when product currency does not match the selected account', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.selectOptions(screen.getByLabelText('新产品归属账户'), 'fund-account');
    await user.selectOptions(screen.getByLabelText('新产品币种'), 'USD');
    await user.click(screen.getByRole('button', { name: '创建产品' }));

    expect(await screen.findByText('新产品币种必须和归属账户币种一致')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/products', expect.objectContaining({ method: 'POST' }));
  });

  it('blocks onboarding product creation when account metadata is unavailable', async () => {
    const fetchMock = mockFetch({ accounts: [], productError: { error: 'invalid_product', field: 'currency' } });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.selectOptions(screen.getByLabelText('新产品币种'), 'USD');
    await user.click(screen.getByRole('button', { name: '创建产品' }));

    expect(await screen.findByText('请先创建账户，再创建产品')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/products', expect.objectContaining({ method: 'POST' }));
  });

  it('surfaces backend product currency mismatch when local account metadata is stale', async () => {
    mockFetch({ productError: { error: 'invalid_product', field: 'currency' } });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.clear(screen.getByLabelText('新产品代码'));
    await user.type(screen.getByLabelText('新产品代码'), '510300');
    await user.click(screen.getByRole('button', { name: '创建产品' }));

    expect(await screen.findByText('产品创建失败：产品币种必须和账户币种一致')).toBeInTheDocument();
  });

  it('keeps onboarding product currency aligned with the selected account currency', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));

    expect(screen.getByLabelText('新产品币种')).toHaveValue('CNY');
    await user.selectOptions(screen.getByLabelText('新产品归属账户'), 'broker');
    expect(screen.getByLabelText('新产品币种')).toHaveValue('CNY');

    await user.selectOptions(screen.getByLabelText('初始化导入使用账户'), '__new_account__');
    await user.selectOptions(screen.getByLabelText('账户币种'), 'USD');
    await user.clear(screen.getByLabelText('账户名称'));
    await user.type(screen.getByLabelText('账户名称'), '美元账户');
    await user.click(screen.getByRole('button', { name: '创建账户' }));
    expect(await screen.findByText('账户已创建')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('新产品归属账户'), '美元账户');
    expect(screen.getByLabelText('新产品币种')).toHaveValue('USD');
  });

  it('keeps opening and closed-summary import currencies aligned with the selected account currency', async () => {
    mockFetch({
      accounts: [
        { id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' },
        { id: 'usd-account', name: '美元券商', type: 'brokerage', baseCurrency: 'USD' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));

    expect(screen.getByLabelText('期初产品币种')).toHaveValue('CNY');
    await user.selectOptions(screen.getByLabelText('期初归属账户'), 'usd-account');
    expect(screen.getByLabelText('期初产品币种')).toHaveValue('USD');

    expect(screen.getByLabelText('已清仓币种')).toHaveValue('CNY');
    await user.selectOptions(screen.getByLabelText('已清仓归属账户'), 'usd-account');
    expect(screen.getByLabelText('已清仓币种')).toHaveValue('USD');
  });

  it('surfaces required account and product names when creation fails', async () => {
    mockFetch({
      accountError: { error: 'invalid_account', field: 'id' },
      productError: { error: 'invalid_product', field: 'id' }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.selectOptions(screen.getByLabelText('初始化导入使用账户'), '__new_account__');
    await user.clear(screen.getByLabelText('账户名称'));
    await user.clear(screen.getByLabelText('新产品名称'));
    await user.click(screen.getByRole('button', { name: '创建账户' }));
    await user.selectOptions(screen.getByLabelText('初始化导入使用账户'), 'fund-account');
    await user.clear(screen.getByLabelText('新产品名称'));
    await user.clear(screen.getByLabelText('新产品代码'));
    await user.type(screen.getByLabelText('新产品代码'), '510300');
    await user.click(screen.getByRole('button', { name: '创建产品' }));

    expect(await screen.findByText('账户创建失败：账户名称不能为空或已存在')).toBeInTheDocument();
    expect(await screen.findByText('产品创建失败：产品名称不能为空或已存在')).toBeInTheDocument();
  });

  it('surfaces duplicate account and product names without telling users names are empty', async () => {
    mockFetch({
      accountError: { error: 'invalid_account', field: 'id' },
      productError: { error: 'invalid_product', field: 'id' }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.selectOptions(screen.getByLabelText('初始化导入使用账户'), '__new_account__');
    await user.click(screen.getByRole('button', { name: '创建账户' }));
    await user.selectOptions(screen.getByLabelText('初始化导入使用账户'), 'fund-account');
    await user.clear(screen.getByLabelText('新产品代码'));
    await user.type(screen.getByLabelText('新产品代码'), '510300');
    await user.click(screen.getByRole('button', { name: '创建产品' }));

    expect(await screen.findByText('账户创建失败：账户名称不能为空或已存在')).toBeInTheDocument();
    expect(await screen.findByText('产品创建失败：产品名称不能为空或已存在')).toBeInTheDocument();
    expect(screen.queryByText('账户创建失败：账户名称不能为空')).not.toBeInTheDocument();
    expect(screen.queryByText('产品创建失败：产品名称不能为空')).not.toBeInTheDocument();
  });

  it('imports multiple opening positions from pasted CSV', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.type(
      screen.getByLabelText('批量粘贴 CSV'),
      [
        'accountId,productId,productName,date,currency,quantity,marketValue,costBasis',
        'fund-account,fund-003,沪深300指数基金,2026-06-18,CNY,100,3000,2600',
        'fund-account,fund-004,中证500指数基金,2026-06-18,CNY,80,2400,2200'
      ].join('\n')
    );
    await user.click(screen.getByRole('button', { name: '预览批量导入' }));

    expect(await screen.findByText('将导入 2 条期初持仓')).toBeInTheDocument();
    expect(screen.getByText('导入预览明细')).toBeInTheDocument();
    expect(screen.getByText('沪深300指数基金 · opening_position · CNY')).toBeInTheDocument();
    expect(screen.getByText('市值 ¥3,000.00 · 成本 ¥2,600.00 · 份额 100 · opening_cost_known')).toBeInTheDocument();
    expect(screen.getByText('中证500指数基金 · opening_position · CNY')).toBeInTheDocument();
    expect(screen.getByText('市值 ¥2,400.00 · 成本 ¥2,200.00 · 份额 80 · opening_cost_known')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '提交批量导入' }));

    expect(await screen.findByText('批量期初持仓已导入')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"productId":"fund-004"')
      })
    );
  });

  it('previews and imports bank wealth CSV opening rows without quantity', async () => {
    const fetchMock = mockFetch({
      accounts: [
        { id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' },
        { id: 'broker', name: '华泰证券', type: 'brokerage', baseCurrency: 'CNY' },
        { id: 'bank', name: '招商银行理财', type: 'bank_wealth', baseCurrency: 'CNY' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.click(screen.getByRole('button', { name: '我要批量导入' }));
    await user.type(
      screen.getByLabelText('批量粘贴 CSV'),
      [
        'accountId,productId,productName,productKind,date,currency,quantity,marketValue,costBasis',
        'bank,wealth-001,稳健理财,bank_wealth,2026-06-18,CNY,,10000,10000'
      ].join('\n')
    );
    await user.click(screen.getByRole('button', { name: '预览批量导入' }));

    expect(await screen.findByText('将导入 1 条期初持仓')).toBeInTheDocument();
    expect(screen.queryByText(/quantity 必须是数字/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '提交批量导入' }));

    expect(await screen.findByText('批量期初持仓已导入')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.stringContaining('"kind":"bank_wealth"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.not.stringContaining('"quantity"')
      })
    );
  });

  it('previews missing CSV cost basis as a warning and imports market-value-only openings', async () => {
    const fetchMock = mockFetch({
      productEventsByProduct: {
        'market-only-fund': [
          {
            id: 'market-only-open',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'market-only-fund',
            currency: 'CNY',
            quantity: 100,
            marketValue: 3000,
            dataQuality: 'market_value_only'
          }
        ]
      }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.type(
      screen.getByLabelText('批量粘贴 CSV'),
      [
        'accountId,productId,productName,date,currency,quantity,marketValue,costBasis',
        'fund-account,market-only-fund,只知道市值基金,2026-06-18,CNY,100,3000,'
      ].join('\n')
    );
    await user.click(screen.getByRole('button', { name: '预览批量导入' }));

    expect(await screen.findByText('将导入 1 条期初持仓；预览提示：2:缺失成本，将以 market_value_only 导入，收益只保证建账后精确')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '提交批量导入' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: '提交批量导入' }));

    expect(await screen.findByText('批量期初持仓已导入')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '补充 market-only-fund 成本' }));
    expect(await screen.findByRole('heading', { name: '记录明细' })).toBeInTheDocument();
    expect(await screen.findByText('当前选中：market-only-open · 期初持仓')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.stringContaining('"dataQuality":"market_value_only"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.not.stringContaining('"costBasis"')
      })
    );
  });

  it('blocks duplicate product and currency mismatch conflicts before CSV import', async () => {
    mockFetch({
      accounts: [
        { id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' },
        { id: 'broker', name: '华泰证券', type: 'brokerage', baseCurrency: 'CNY' },
        { id: 'usd-account', name: '美元券商', type: 'brokerage', baseCurrency: 'USD' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.type(
      screen.getByLabelText('批量粘贴 CSV'),
      [
        'accountId,productId,productName,date,currency,quantity,marketValue,costBasis',
        'fund-account,fund-001,易方达沪深300ETF联接,2026-06-18,CNY,100,3000,2600',
        'usd-account,closed-fund,已赎回短债基金,2026-06-18,USD,100,3000,2600'
      ].join('\n')
    );
    await user.click(screen.getByRole('button', { name: '预览批量导入' }));

    expect(await screen.findByText('2:重复产品 fund-001 已存在，请改用持仓状态校准或修订既有期初持仓；3:币种不一致：已有产品 closed-fund 是 CNY，导入行为 USD')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '提交批量导入' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '查看 closed-fund 明细' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '查看 fund-001 明细' }));

    expect(await screen.findByRole('heading', { name: '记录明细' })).toBeInTheDocument();
    expect(await screen.findByText('当前选中：open-fund · 期初持仓')).toBeInTheDocument();
  });

  it('blocks duplicate product conflicts inside the pasted CSV before import', async () => {
    mockFetch({
      accounts: [
        { id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' },
        { id: 'usd-account', name: '美元券商', type: 'brokerage', baseCurrency: 'USD' }
      ],
      products: []
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    fireEvent.change(screen.getByLabelText('批量粘贴 CSV'), {
      target: {
        value: [
          'accountId,productId,productName,date,currency,quantity,marketValue,costBasis',
          'fund-account,repeat-fund,重复基金,2026-06-18,CNY,100,3000,2600',
          'fund-account,repeat-fund,重复基金,2026-06-19,CNY,120,3600,3000',
          'fund-account,cross-currency,跨币种基金,2026-06-18,CNY,100,3000,2600',
          'usd-account,cross-currency,跨币种基金,2026-06-19,USD,100,450,400'
        ].join('\n')
      }
    });
    await user.click(screen.getByRole('button', { name: '预览批量导入' }));

    expect(await screen.findByText('3:重复产品 repeat-fund 在 CSV 中出现多次，请合并为一条期初持仓；5:币种不一致：CSV 中 productId cross-currency 首次为 CNY，当前行为 USD')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '提交批量导入' })).toBeDisabled();
  });

  it('reports account and product-kind conflicts inside duplicate CSV product rows', async () => {
    mockFetch({ products: [] });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    fireEvent.change(screen.getByLabelText('批量粘贴 CSV'), {
      target: {
        value: [
          'accountId,productId,productName,productKind,date,currency,quantity,marketValue,costBasis',
          'fund-account,repeat-account,重复账户基金,off_exchange_fund,2026-06-18,CNY,100,3000,2600',
          'broker,repeat-account,重复账户基金,off_exchange_fund,2026-06-19,CNY,120,3600,3000',
          'fund-account,repeat-kind,重复类型基金,off_exchange_fund,2026-06-18,CNY,100,3000,2600',
          'fund-account,repeat-kind,重复类型基金,stock,2026-06-19,CNY,120,3600,3000'
        ].join('\n')
      }
    });
    await user.click(screen.getByRole('button', { name: '预览批量导入' }));

    expect(await screen.findByText('3:账户不一致：CSV 中 productId repeat-account 首次账户为 fund-account，当前行为 broker；5:产品类型不一致：CSV 中 productId repeat-kind 首次为 off_exchange_fund，当前行为 stock')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '提交批量导入' })).toBeDisabled();
  });

  it('reports existing product account and product-kind conflicts before CSV import', async () => {
    mockFetch({
      products: [
        { id: 'account-conflict', accountId: 'fund-account', name: '账户冲突基金', kind: 'off_exchange_fund', currency: 'CNY', status: 'open' },
        { id: 'kind-conflict', accountId: 'fund-account', name: '类型冲突基金', kind: 'stock', currency: 'CNY', status: 'open' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    fireEvent.change(screen.getByLabelText('批量粘贴 CSV'), {
      target: {
        value: [
          'accountId,productId,productName,productKind,date,currency,quantity,marketValue,costBasis',
          'broker,account-conflict,账户冲突基金,off_exchange_fund,2026-06-18,CNY,100,3000,2600',
          'fund-account,kind-conflict,类型冲突基金,off_exchange_fund,2026-06-18,CNY,120,3600,3000'
        ].join('\n')
      }
    });
    await user.click(screen.getByRole('button', { name: '预览批量导入' }));

    expect(await screen.findByText('2:账户不一致：已有产品 account-conflict 账户为 fund-account，导入行为 broker；3:产品类型不一致：已有产品 kind-conflict 是 stock，导入行为 off_exchange_fund')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '提交批量导入' })).toBeDisabled();
  });

  it('blocks missing account and account-currency conflicts before CSV import', async () => {
    mockFetch({
      accounts: [
        { id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' },
        { id: 'usd-account', name: '美元券商', type: 'brokerage', baseCurrency: 'USD' }
      ],
      products: []
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    fireEvent.change(screen.getByLabelText('批量粘贴 CSV'), {
      target: {
        value: [
          'accountId,productId,productName,date,currency,quantity,marketValue,costBasis',
          'missing-account,missing-account-fund,缺账户基金,2026-06-18,CNY,100,3000,2600',
          'usd-account,wrong-currency-fund,币种错配基金,2026-06-18,CNY,100,3000,2600'
        ].join('\n')
      }
    });
    await user.click(screen.getByRole('button', { name: '预览批量导入' }));

    expect(await screen.findByText('2:账户不存在：CSV 中 accountId missing-account 不在当前账户列表，请先创建账户或修正 accountId；3:账户币种不一致：账户 usd-account 是 USD，导入行为 CNY')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '提交批量导入' })).toBeDisabled();
  });

  it('imports opening positions from an uploaded CSV file', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.upload(
      screen.getByLabelText('CSV 文件上传'),
      new File(
        [
          [
            'accountId,productId,productName,date,currency,quantity,marketValue,costBasis',
            'fund-account,file-fund,文件导入基金,2026-06-18,CNY,100,3000,2600'
          ].join('\n')
        ],
        'positions.csv',
        { type: 'text/csv' }
      )
    );

    expect(await screen.findByText('文件 positions.csv 已读取，将导入 1 条期初持仓')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '提交批量导入' }));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.stringContaining('"productId":"file-fund"')
      })
    );
  });

  it('shows validation errors from an uploaded CSV file', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.upload(
      screen.getByLabelText('CSV 文件上传'),
      new File(
        [
          [
            'accountId,productId,productName,date,currency,quantity,marketValue,costBasis',
            'fund-account,file-fund,文件导入基金,2026-06-18,CNY,,3000,2600'
          ].join('\n')
        ],
        'bad-positions.csv',
        { type: 'text/csv' }
      )
    );

    expect(await screen.findByText('2:quantity 必须是数字')).toBeInTheDocument();
    expect(screen.getByText('CSV 模板：accountId,productId,productName,date,currency,quantity,marketValue,costBasis；可选 productKind：bank_wealth/off_exchange_fund/exchange_traded_fund/stock/cash')).toBeInTheDocument();
    expect(screen.getByText('修复建议：请按模板补齐错误字段后重新预览；未通过预览不会写入账本。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '提交批量导入' })).toBeDisabled();
  });

  it('clears stale uploaded CSV errors when the pasted CSV is edited before re-preview', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.upload(
      screen.getByLabelText('CSV 文件上传'),
      new File(
        [
          [
            'accountId,productId,productName,date,currency,quantity,marketValue,costBasis',
            'fund-account,file-fund,文件导入基金,2026-06-18,CNY,,3000,2600'
          ].join('\n')
        ],
        'bad-positions.csv',
        { type: 'text/csv' }
      )
    );

    expect(await screen.findByText('2:quantity 必须是数字')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('批量粘贴 CSV'), {
      target: {
        value: [
          'accountId,productId,productName,date,currency,quantity,marketValue,costBasis',
          'fund-account,file-fund,文件导入基金,2026-06-18,CNY,100,3000,2600'
        ].join('\n')
      }
    });

    expect(screen.queryByText('2:quantity 必须是数字')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '预览批量导入' }));
    expect(await screen.findByText('将导入 1 条期初持仓')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '提交批量导入' })).toBeEnabled();
  });

  it('shows closed-position summary import failure state', async () => {
    mockFetch({ failWrites: true });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.click(screen.getByRole('button', { name: '导入已清仓收益汇总' }));

    expect(await screen.findByText('已清仓收益汇总导入失败')).toBeInTheDocument();
  });

  it('blocks closed-position summary import with invalid proceeds', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.clear(screen.getByLabelText('已清仓到账金额'));
    await user.type(screen.getByLabelText('已清仓到账金额'), 'abc');
    await user.click(screen.getByRole('button', { name: '导入已清仓收益汇总' }));

    expect(await screen.findByText('请输入有效已清仓到账金额')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ method: 'POST' }));
  });

  it('blocks closed-position summary import with invalid cost', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.clear(screen.getByLabelText('已清仓成本'));
    await user.type(screen.getByLabelText('已清仓成本'), 'abc');
    await user.click(screen.getByRole('button', { name: '导入已清仓收益汇总' }));

    expect(await screen.findByText('请输入有效已清仓成本')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ method: 'POST' }));
  });

  it('blocks closed-position summary import with invalid closed date', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.clear(screen.getByLabelText('已清仓日期'));
    await user.click(screen.getByRole('button', { name: '导入已清仓收益汇总' }));

    expect(await screen.findByText('请输入有效已清仓日期')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ method: 'POST' }));
  });

  it('warns users to back up before risky import and restore actions', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    expect(await screen.findByText('批量导入前建议先备份本地 SQLite 数据库；导入会一次写入多条期初持仓。')).toBeInTheDocument();
    expect(screen.getByText('当前备份状态：最近备份 2026-06-18 09:00')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '任务中心' }));
    expect(await screen.findByText('恢复数据库前会先创建当前数据库安全副本；恢复后请重新检查收益口径和数据质量事项。')).toBeInTheDocument();
  });

  it('shows missing backup state on the onboarding import page', async () => {
    mockFetch({ backups: [] });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));

    expect(await screen.findByText('当前备份状态：尚无备份')).toBeInTheDocument();
  });

  it('creates a local backup directly from the onboarding import page', async () => {
    const fetchMock = mockFetch({ backups: [] });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.click(await screen.findByRole('button', { name: '备份数据库' }));

    expect(await screen.findByText('导入前备份已创建')).toBeInTheDocument();
    expect(screen.getByText(/当前备份状态：最近备份/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/backups', expect.objectContaining({ method: 'POST' }));
  });

  it('shows onboarding backup failure state without leaving the import page', async () => {
    mockFetch({ failWrites: true, backups: [] });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.click(await screen.findByRole('button', { name: '备份数据库' }));

    expect(await screen.findByText('导入前备份失败')).toBeInTheDocument();
    expect(screen.getByText('当前备份状态：尚无备份')).toBeInTheDocument();
  });

  it('exposes tooltip titles for major import, record, data-source, and export actions', async () => {
    mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    expect(screen.getByRole('button', { name: '导入期初持仓' })).toHaveAttribute('title', '创建 opening_position 起点，不会伪造成历史买入');
    expect(screen.getByRole('button', { name: '预览批量导入' })).toHaveAttribute('title', '先检查 CSV 行、缺失成本、重复产品和币种冲突，不写入账本');
    expect(screen.getByRole('button', { name: '提交批量导入' })).toHaveAttribute('title', '确认预览无错误后一次性写入期初持仓和产品资料');
    expect(screen.getByRole('button', { name: '导入已清仓收益汇总' })).toHaveAttribute('title', '把建账前已清仓产品的收益纳入月度和年度统计');

    await user.click(screen.getByRole('button', { name: '记录明细' }));
    expect(await screen.findByRole('button', { name: '选择 open-fund' })).toHaveAttribute('title', '选择这笔既有操作作为修订对象');
    expect(screen.getByRole('button', { name: '保存修订' })).toHaveAttribute('title', '保存修订历史，从被修订日期起重算后续状态，并校验后续卖出/赎回是否超出持仓');
    expect(screen.getByRole('button', { name: '保存校准快照' })).toHaveAttribute('title', '创建 position_reconciliation 状态锚点；不会把校准差额计为投资收益，会校验后续卖出/赎回是否超出持仓');

    await user.click(screen.getByRole('button', { name: '数据源' }));
    expect(await screen.findByRole('button', { name: '刷新真实 Provider' })).toHaveAttribute('title', '从已配置 provider 增量补齐指数、汇率和国债缓存');

    await user.click(screen.getByRole('button', { name: '任务中心' }));
    expect(await screen.findByRole('button', { name: '备份数据库' })).toHaveAttribute('title', '创建本地 SQLite 备份，供导入、修订、恢复前回滚');
    expect(screen.getByRole('button', { name: '恢复数据库' })).toHaveAttribute('title', '恢复最近备份，恢复前会先保留当前数据库安全副本');
    expect(screen.getByRole('button', { name: '导出 PDF' })).toHaveAttribute('title', '导出当前组合 PDF 汇总，并携带收益口径和数据质量标记');
    expect(screen.getByRole('button', { name: '预览 Codex API' })).toHaveAttribute('title', '读取结构化分析快照，供 Codex 做进一步投资分析');
  });

  it('imports a closed-position summary from its own form', async () => {
    const fetchMock = mockFetch({
      accounts: [
        { id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' },
        { id: 'broker', name: '美股券商', type: 'brokerage', baseCurrency: 'USD' }
      ],
      productEventsByProduct: {
        '短债基金a': [
          {
            id: 'closed-summary:短债基金a:2025-12-28',
            date: '2025-12-28',
            type: 'closed_position_summary',
            accountId: 'broker',
            productId: '短债基金a',
            currency: 'USD',
            amount: 82180,
            costBasis: 80000,
            reason: '建账前已清仓收益汇总'
          }
        ]
      }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.clear(screen.getByLabelText('已清仓产品名称'));
    await user.type(screen.getByLabelText('已清仓产品名称'), '短债基金A');
    await user.clear(screen.getByLabelText('已清仓到账金额'));
    await user.type(screen.getByLabelText('已清仓到账金额'), '82180');
    await user.clear(screen.getByLabelText('已清仓成本'));
    await user.type(screen.getByLabelText('已清仓成本'), '80000');
    await user.clear(screen.getByLabelText('已清仓日期'));
    await user.type(screen.getByLabelText('已清仓日期'), '2025-12-28');
    await user.selectOptions(screen.getByLabelText('已清仓归属账户'), 'broker');
    await user.selectOptions(screen.getByLabelText('已清仓产品类型'), 'stock');
    await user.selectOptions(screen.getByLabelText('已清仓币种'), 'USD');
    expect(screen.getByText('已清仓收益预览：USD $2,180.00')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '导入已清仓收益汇总' }));

    expect(await screen.findByText('已清仓收益汇总已导入')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"type":"closed_position_summary"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.stringContaining('"amount":82180')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.stringContaining('"accountId":"broker"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.stringContaining('"kind":"stock"')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/onboarding/opening-positions',
      expect.objectContaining({
        body: expect.stringContaining('"currency":"USD"')
      })
    );
    await user.click(screen.getByRole('button', { name: '查看已清仓记录 短债基金a' }));
    expect(await screen.findByRole('heading', { name: '记录明细' })).toBeInTheDocument();
    expect(screen.getByText('短债基金A')).toBeInTheDocument();
    expect(await screen.findByText('closed-summary:短债基金a:2025-12-28 · 已清仓汇总')).toBeInTheDocument();
    expect(screen.getByText('当前选中：closed-summary:短债基金a:2025-12-28 · 已清仓汇总')).toBeInTheDocument();
  });

  it('imports a closed-position summary into an existing closed product without editing product metadata', async () => {
    const fetchMock = mockFetch({
      accounts: [
        { id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' },
        { id: 'broker', name: '美股券商', type: 'brokerage', baseCurrency: 'USD' }
      ],
      products: [
        { id: 'closed-us-stock', accountId: 'broker', name: '已清仓美股', kind: 'stock', currency: 'USD', status: 'closed', code: 'AAPL', market: 'NASDAQ', valuationSource: 'auto', feeRule: 'manual_net' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.selectOptions(screen.getByLabelText('已清仓归属账户'), 'broker');
    await user.selectOptions(screen.getByLabelText('已清仓使用产品'), 'closed-us-stock');
    expect(screen.getByLabelText('已有已清仓产品名称')).toHaveValue('已清仓美股');
    expect(screen.getByLabelText('已有已清仓产品代码')).toHaveValue('AAPL');
    expect(screen.getByLabelText('已有已清仓产品归属账户')).toHaveValue('美股券商');
    expect(screen.getByLabelText('已有已清仓产品类型')).toHaveValue('股票');
    expect(screen.getByLabelText('已有已清仓产品币种')).toHaveValue('USD');
    expect(screen.getByLabelText('已有已清仓产品市场/渠道')).toHaveValue('NASDAQ');
    expect(screen.getByLabelText('已有已清仓产品手续费规则')).toHaveValue('手动净额');
    expect(screen.getByLabelText('已有已清仓产品名称')).toHaveAttribute('readonly');
    expect(screen.queryByLabelText('已清仓产品名称')).not.toBeInTheDocument();
    await user.clear(screen.getByLabelText('已清仓到账金额'));
    await user.type(screen.getByLabelText('已清仓到账金额'), '1100');
    await user.clear(screen.getByLabelText('已清仓成本'));
    await user.type(screen.getByLabelText('已清仓成本'), '1000');
    await user.click(screen.getByRole('button', { name: '导入已清仓收益汇总' }));

    const request = fetchMock.mock.calls.find(([url, init]) => url === '/api/onboarding/opening-positions' && init?.method === 'POST');
    expect(request).toBeDefined();
    const body = JSON.parse(String((request![1] as RequestInit).body)) as { products?: unknown[]; events: Array<{ accountId: string; productId: string; currency: string; amount: number; costBasis: number }> };
    expect(body.products ?? []).toHaveLength(0);
    expect(body.events[0]).toEqual(expect.objectContaining({ accountId: 'broker', productId: 'closed-us-stock', currency: 'USD', amount: 1100, costBasis: 1000 }));
  });

  it('blocks closed-position summary import when product currency does not match the selected account', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.selectOptions(screen.getByLabelText('已清仓归属账户'), 'fund-account');
    await user.selectOptions(screen.getByLabelText('已清仓币种'), 'USD');
    await user.click(screen.getByRole('button', { name: '导入已清仓收益汇总' }));

    expect(await screen.findByText('已清仓币种必须和归属账户币种一致')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ method: 'POST' }));
  });

  it('requires an account before importing closed-position summaries', async () => {
    const fetchMock = mockFetch({ accounts: [] });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.click(screen.getByRole('button', { name: '导入已清仓收益汇总' }));

    expect(await screen.findByText('请先创建账户，再导入已清仓收益')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/onboarding/opening-positions', expect.objectContaining({ method: 'POST' }));
  });

  it('shows onboarding import error states and CSV validation errors', async () => {
    mockFetch({ failWrites: true });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await fillOpeningPositionRequiredInputs(user);
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));
    expect(await screen.findByText('期初持仓导入失败')).toBeInTheDocument();

    const csvInput = screen.getByLabelText('批量粘贴 CSV');
    fireEvent.change(csvInput, {
      target: {
        value: [
          'accountId,productId,productName,date,currency,quantity,marketValue,costBasis',
          'fund-account,fund-003,沪深300指数基金,2026-06-18,CNY,,3000,2600'
        ].join('\n')
      }
    });
    await user.click(screen.getByRole('button', { name: '预览批量导入' }));
    expect(await screen.findByText('2:quantity 必须是数字')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '提交批量导入' })).toBeDisabled();
    fireEvent.change(csvInput, {
      target: {
        value: [
          'accountId,productId,productName,date,currency,quantity,marketValue,costBasis',
          'fund-account,fund-003,沪深300指数基金,2026-06-18,CNY,100,3000,2600'
        ].join('\n')
      }
    });
    await user.click(screen.getByRole('button', { name: '预览批量导入' }));
    await user.click(await screen.findByRole('button', { name: '提交批量导入' }));
    expect(await screen.findByText('批量期初持仓导入失败')).toBeInTheDocument();
  });

  it('surfaces server validation details for opening-position imports', async () => {
    mockFetch({ openingImportError: { error: 'invalid_product', field: 'accountId' } });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await fillOpeningPositionRequiredInputs(user);
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    expect(await screen.findByText('期初持仓导入失败：账户无效')).toBeInTheDocument();
  });

  it('explains transactional rollback when opening-position batch import fails at runtime', async () => {
    mockFetch({ openingImportError: { error: 'opening_import_failed' } });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await user.click(screen.getByRole('button', { name: '我要批量导入' }));
    fireEvent.change(screen.getByLabelText('批量粘贴 CSV'), {
      target: {
        value: [
          'accountId,productId,productName,date,currency,quantity,marketValue,costBasis',
          'fund-account,fund-003,沪深300指数基金,2026-06-18,CNY,100,3000,2600'
        ].join('\n')
      }
    });
    await user.click(screen.getByRole('button', { name: '预览批量导入' }));
    await user.click(await screen.findByRole('button', { name: '提交批量导入' }));

    expect(await screen.findByText('批量期初持仓导入失败：导入过程中失败，账本未写入任何行，请保留备份并重试')).toBeInTheDocument();
  });

  it.each([
    ['marketValue', '市值无效'],
    ['costBasis', '成本无效'],
    ['date', '日期无效']
  ])('surfaces server validation details for opening-position %s errors', async (field, message) => {
    mockFetch({ openingImportError: { error: 'invalid_ledger_event', field } });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '初始化导入' }));
    await fillOpeningPositionRequiredInputs(user);
    await user.click(screen.getByRole('button', { name: '导入期初持仓' }));

    expect(await screen.findByText(`期初持仓导入失败：${message}`)).toBeInTheDocument();
  });

  it('keeps pending entries visible when confirmation fails and formats negative baselines', async () => {
    mockFetch({
      failWrites: true,
      pendingEntries: [{ id: 'pending-fail', planId: 'sip', status: 'pending', generatedAt: 'now', event: { id: 'x', amount: 100 } }],
      ranking: [{ productId: 'loss-product', status: 'open', profit: -1 }],
      baselines: [{ kind: 'CSI300', label: '沪深300 基准', returnRate: -0.0123 }]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '确认入账' }));
    expect(await screen.findByText('定投确认失败')).toBeInTheDocument();
    expect(screen.getByText('待确认定投 · 未指定产品 · now · ¥100.00')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: '拒绝入账' }));
    expect(await screen.findByText('定投拒绝失败')).toBeInTheDocument();
    expect(screen.getByText('待确认定投 · 未指定产品 · now · ¥100.00')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '收益分析' }));
    expect((await screen.findAllByText('-1.23%')).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/¥-1\.00/).length).toBeGreaterThan(0);
  });

  it('shows accepted data-quality risk on the analysis page after initial load', async () => {
    mockFetch({ acceptedRiskCount: 2 });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '收益分析' }));

    expect(await screen.findByText('已接受风险 2 项')).toHaveAttribute('title', '已接受风险仍会出现在本页分析、PDF 和 Codex API 导出中');
  });

  it('recovers accepted risk count from API state across dashboard, analysis, and jobs after load', async () => {
    mockFetch({ acceptedRiskCount: 2 });
    const user = userEvent.setup();

    render(<App />);

    expect(await screen.findByText('已接受风险 2 项')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '收益分析' }));
    expect(await screen.findByText('已接受风险 2 项')).toHaveAttribute('title', '已接受风险仍会出现在本页分析、PDF 和 Codex API 导出中');
    await user.click(screen.getByRole('button', { name: '任务中心' }));
    expect(await screen.findByTitle('数据风险摘要：fallback 汇率 0 项 · Provider 超时 0 项 · 未确认定投 1 笔 · 已接受风险 2 项')).toBeInTheDocument();
    expect(screen.getByText('已接受风险仍会在分析快照和导出中出现：2 项')).toBeInTheDocument();
  });

  it('surfaces stale pending confirmation reasons without removing the entry', async () => {
    mockFetch({ pendingConfirmError: { error: 'invalid_ledger_event', field: 'productId' } });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '确认入账' }));

    expect(await screen.findByText('定投确认失败：产品无效、已关闭、与账户不匹配，或估值前还有待处理现金流')).toBeInTheDocument();
    expect(screen.getByText('待确认定投 · 易方达沪深300ETF联接 · 2026-06-18 · ¥1,000.00')).toBeInTheDocument();
  });

  it('surfaces duplicate pending confirmation ids without removing the entry', async () => {
    mockFetch({ pendingConfirmError: { error: 'invalid_ledger_event', field: 'id' } });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '确认入账' }));

    expect(await screen.findByText('定投确认失败：记录编号已存在，请刷新待确认记录或检查是否已经入账')).toBeInTheDocument();
    expect(screen.getByText('待确认定投 · 易方达沪深300ETF联接 · 2026-06-18 · ¥1,000.00')).toBeInTheDocument();
  });

  it('falls back to placeholder values for incomplete SP500 baseline details', async () => {
    mockFetch({
      baselines: [{ kind: 'SP500', label: '标普500 基准', returnRate: 0 }]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '收益分析' }));

    await screen.findByRole('heading', { name: '基准对比' });
    expect(screen.getAllByTitle('标普500 K线详情：起点 -（-），终点 -（-），USD/CNY 起点 -（-），终点 -（-），折算为 CNY 基准收益').length).toBeGreaterThan(0);
  });

  it('updates provider configuration from the data-source page', async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '数据源' }));
    expect(await screen.findByText('汇率数据 · 已启用 · 无需密钥 · 无需 API Key，可直接刷新 USD/CNY 汇率')).toBeInTheDocument();
    expect(screen.getByText('行情/指数数据 · 未启用 · MARKET_DATA_API_KEY · 密钥只读取本机环境变量，不会写入数据库或导出快照')).toBeInTheDocument();
    expect(screen.queryByText('fx · 已启用')).not.toBeInTheDocument();
    expect(screen.queryByText('market · 未启用')).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: '启用 Market Provider' }));
    await user.click(await screen.findByRole('button', { name: '刷新真实 Provider' }));

    expect(await screen.findByText('Provider 配置已保存')).toBeInTheDocument();
    expect(await screen.findByText('Provider 已刷新：新增 3，跳过 0')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/providers/market-provider',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('MARKET_DATA_API_KEY')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/providers/refresh',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('SSE50_CLOSE')
      })
    );
    expect(fetchMock).toHaveBeenCalledWith('/api/providers/refresh', expect.objectContaining({ body: expect.stringContaining('NASDAQ100_CLOSE') }));
    expect(fetchMock).toHaveBeenCalledWith('/api/providers/refresh', expect.objectContaining({ body: expect.stringContaining('CSI300_CLOSE') }));
    expect(fetchMock).toHaveBeenCalledWith('/api/providers/refresh', expect.objectContaining({ body: expect.stringContaining('SP500_CLOSE') }));
  });

  it('reloads baseline cache trends after provider refresh succeeds', async () => {
    mockFetch({
      baselineDataPoints: [
        { id: 'CSI300_CLOSE:2026-06-18', kind: 'CSI300_CLOSE', value: 3977.55, date: '2026-06-18', source: 'fixture', currency: 'CNY' }
      ],
      refreshedBaselineDataPoints: [
        { id: 'CSI300_CLOSE:2026-06-18', kind: 'CSI300_CLOSE', value: 3977.55, date: '2026-06-18', source: 'fixture', currency: 'CNY' },
        { id: 'CSI300_CLOSE:2026-06-19', kind: 'CSI300_CLOSE', value: 4000, date: '2026-06-19', source: 'provider', currency: 'CNY' }
      ]
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '数据源' }));
    expect(await screen.findByText('沪深300收盘点位 · 1 个缓存点 · 2026-06-18 -> 2026-06-18')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: '刷新真实 Provider' }));

    expect(await screen.findByText('Provider 已刷新：新增 3，跳过 0')).toBeInTheDocument();
    expect(await screen.findByText('沪深300收盘点位 · 2 个缓存点 · 2026-06-18 -> 2026-06-19')).toBeInTheDocument();
    expect(screen.getAllByText('2026-06-19 4000 CNY').length).toBeGreaterThan(0);
  });

  it('shows provider configuration failure state', async () => {
    mockFetch({ failWrites: true });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '数据源' }));
    await user.click(await screen.findByRole('button', { name: '启用 Market Provider' }));

    expect(await screen.findByText('Provider 配置保存失败')).toBeInTheDocument();
    expect(screen.getByText('检查环境变量 MARKET_DATA_API_KEY 是否已在本机配置；未配置时可继续手动录入净值/价格。')).toBeInTheDocument();
  });

  it('shows provider refresh failure state', async () => {
    mockFetch({ failWrites: true });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '数据源' }));
    await user.click(await screen.findByRole('button', { name: '刷新真实 Provider' }));

    expect(await screen.findByText('Provider 刷新失败')).toBeInTheDocument();
    expect(screen.getByText('下一步：检查 Provider 配置或网络后重试；也可以保留缓存并去快速记录手动登记估值。')).toBeInTheDocument();
  });

  it('shows partial Provider refresh progress when refresh fails after some cached inputs changed', async () => {
    mockFetch({
      providerRefreshError: {
        error: 'provider_refresh_failed',
        message: 'SP500 provider timeout',
        inserted: 1,
        skipped: 1
      }
    });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '数据源' }));
    await user.click(await screen.findByRole('button', { name: '刷新真实 Provider' }));

    expect(await screen.findByText('Provider 刷新失败：已新增 1，跳过 1；SP500 provider timeout')).toBeInTheDocument();
  });

  it('shows Provider refresh failure messages even without progress counts', async () => {
    mockFetch({ providerRefreshError: { error: 'provider_refresh_failed', message: 'provider unavailable' } });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '数据源' }));
    await user.click(await screen.findByRole('button', { name: '刷新真实 Provider' }));

    expect(await screen.findByText('Provider 刷新失败：provider unavailable')).toBeInTheDocument();
  });

  it('falls back to a generic Provider refresh failure when the error body is unreadable', async () => {
    mockFetch({ providerRefreshRawFailure: true });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByRole('button', { name: '数据源' }));
    await user.click(await screen.findByRole('button', { name: '刷新真实 Provider' }));

    expect(await screen.findByText('Provider 刷新失败')).toBeInTheDocument();
  });
});

async function fillOpeningPositionRequiredInputs(
  user: ReturnType<typeof userEvent.setup>,
  values: { quantity?: string; marketValue?: string } = {}
) {
  const quantityInput = screen.queryByLabelText('期初份额/数量');
  if (quantityInput) {
    await user.clear(quantityInput);
    await user.type(quantityInput, values.quantity ?? '100');
  }
  await user.clear(screen.getByLabelText('当前市值'));
  await user.type(screen.getByLabelText('当前市值'), values.marketValue ?? '3000');
}

function mockFetch(options: {
  backups?: Array<{ id: string; createdAt: string; status: string }>;
  failWrites?: boolean;
  productEventsResponse?: Promise<Response>;
  productEventsByProduct?: Record<string, Array<{
    id: string;
    date: string;
    type: string;
    accountId: string;
    productId: string;
    currency: string;
    amount?: number;
    quantity?: number;
    marketValue?: number;
    costBasis?: number;
    dataQuality?: string;
    reason?: string;
  }>>;
  revisionHistoryResponse?: Promise<Response>;
  accountCashFlowsResponse?: Promise<Response>;
  valuationReadinessResponse?: Promise<Response>;
  valuationReadiness?: { ready: boolean; reasons: string[]; blockingPendingEntryIds: string[] };
  analysisRankingResponse?: Promise<Response>;
  omitInitialTimeSeries?: boolean;
  summary?: Partial<{
    totalMarketValue: number;
    totalProfit: number;
    currentMonthProfit: number;
    currentMonthReturnRate: number;
    xirr: number;
    twr: number;
    onboardingProgress: { confirmedProducts: number; totalProducts: number; percent: number };
    nextActions: Array<{ id: string; label: string }>;
    dataQualityIssues: Array<{ id: string; message: string }>;
  }>;
  summaryAfterLedgerEvent?: Partial<{
    totalMarketValue: number;
    totalProfit: number;
    currentMonthProfit: number;
    currentMonthReturnRate: number;
    xirr: number;
    twr: number;
    onboardingProgress: { confirmedProducts: number; totalProducts: number; percent: number };
    nextActions: Array<{ id: string; label: string }>;
    dataQualityIssues: Array<{ id: string; message: string }>;
  }>;
  summaryAfterRecurringGeneration?: Partial<{
    totalMarketValue: number;
    totalProfit: number;
    currentMonthProfit: number;
    currentMonthReturnRate: number;
    xirr: number;
    twr: number;
    onboardingProgress: { confirmedProducts: number; totalProducts: number; percent: number };
    nextActions: Array<{ id: string; label: string }>;
    dataQualityIssues: Array<{ id: string; message: string }>;
  }>;
  pendingEntries?: Array<{ id: string; planId: string; status: string; generatedAt: string; event: { id: string; date?: string; amount?: number; quantity?: number; currency?: string; productId?: string } }>;
  pendingEntriesAfterLedgerEvent?: Array<{ id: string; planId: string; status: string; generatedAt: string; event: { id: string; date?: string; amount?: number; quantity?: number; currency?: string; productId?: string } }>;
  pendingEntriesAfterRecurringGeneration?: Array<{ id: string; planId: string; status: string; generatedAt: string; event: { id: string; date?: string; amount?: number; quantity?: number; currency?: string; productId?: string } }>;
  recurringPlans?: Array<{ id: string; accountId: string; productId: string; amount: number; currency: string; frequency: string; nextRunDate: string; status: string }>;
  omitRecurringPlansResponse?: boolean;
  ranking?: Array<{ productId: string; productName?: string; status: string; currency?: string; kind?: string; profit: number; returnRate?: number; xirr?: number; twr?: number; annualizedReturn?: number; maxDrawdown?: number; marketValue?: number; sampleDays?: number }>;
  rankingByQuery?: Array<{
    match: string;
    ranking: Array<{ productId: string; productName?: string; status: string; currency?: string; kind?: string; profit: number; returnRate?: number; xirr?: number; twr?: number; annualizedReturn?: number; marketValue?: number; sampleDays?: number }>;
    timeSeries?: Array<{ label: string; profit: number; returnRate?: number; xirr?: number; twr?: number; netInflow?: number; sampleDays?: number; marketValue: number }>;
    chartSeries?: Array<{ id: string; label: string; kind: string; points: Array<{ label: string; value: number }> }>;
  }>;
  baselines?: Array<{ kind: string; label: string; returnRate: number; annualRate?: number }>;
  jobs?: Array<{ id: string; type: string; status: string; finishedAt?: string; generatedRecords?: number; skippedRecords?: number; error?: string }>;
  qualityIssues?: Array<{ id: string; type?: string; severity?: string; message: string; suggestedAction?: string; productId?: string; createdAt?: string }>;
  qualityIssuesAfterLedgerEvent?: Array<{ id: string; type?: string; severity?: string; message: string; suggestedAction?: string; productId?: string; createdAt?: string }>;
  qualityIssuesAfterProviderRefresh?: Array<{ id: string; type?: string; severity?: string; message: string; suggestedAction?: string; productId?: string; createdAt?: string }>;
  acceptedRiskCount?: number;
  omitAcceptedRiskCount?: boolean;
  products?: Array<{ id: string; accountId: string; name: string; kind?: string; currency: string; status: string; archived?: boolean; code?: string; market?: string; valuationSource?: string; providerSymbol?: string; feeRule?: string; feeRate?: number }>;
  accounts?: Array<{ id: string; name: string; type: string; baseCurrency: string; defaultFeeRule?: string; defaultFundFeeRule?: string; defaultFundFeeRate?: number; defaultStockFeeRule?: string; defaultStockFeeRate?: number }>;
  baselineDataPoints?: Array<{ id: string; kind: string; value: number; date: string; source: string; currency: string; fallback?: boolean }>;
  productValuationPoints?: Array<{ id: string; productId: string; date: string; unitValue: number; marketValue: number; currency: string; source: string; fallback?: boolean }>;
  refreshedBaselineDataPoints?: Array<{ id: string; kind: string; value: number; date: string; source: string; currency: string; fallback?: boolean }>;
  providers?: Array<{ id: string; kind: string; name: string; enabled: boolean; envKeyName: string; notes: string }>;
  productMetadataByCode?: Record<string, { code: string; name: string; kind: string; market: string; valuationSource?: string }>;
  productMetadataError?: { error: string };
  productMetadataEmptySuccess?: boolean;
  productArchiveOmitsProduct?: boolean;
  productArchiveError?: { error: string; field?: string };
  productDeleteError?: { error: string; field?: string };
  ledgerEventError?: { error: string; field?: string };
  revisionError?: { error: string; field?: string };
  calibrationError?: { error: string; field?: string };
  openingImportError?: { error: string; field?: string };
  accountError?: { error: string; field?: string };
  productError?: { error: string; field?: string };
  providerRefreshError?: { error: string; message?: string; inserted?: number; skipped?: number };
  providerRefreshRawFailure?: boolean;
  pendingConfirmError?: { error: string; field?: string };
  pendingRejectError?: { error: string; field?: string };
  recurringPlanError?: { error: string; field?: string };
  recurringPlanStatusError?: { error: string; field?: string };
  recurringGenerationResult?: { generated: number; skipped: number; skipReasons?: Array<{ reason: string; count: number }> };
} = {}) {
  let providersRefreshed = false;
  let ledgerEventSaved = false;
  let pendingEntriesChanged = false;
  let recurringEntriesGenerated = false;
  const products = [
    ...(options.products ?? [
      { id: 'fund-001', accountId: 'fund-account', name: '易方达沪深300ETF联接', kind: 'off_exchange_fund', currency: 'CNY', status: 'open' },
      { id: 'closed-fund', accountId: 'fund-account', name: '已赎回短债基金', kind: 'off_exchange_fund', currency: 'CNY', status: 'closed' }
    ])
  ];
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes('/api/portfolio/summary')) {
      return response({
        totalMarketValue: 97511.36,
        totalProfit: 9511.36,
        currentMonthProfit: 320,
        currentMonthReturnRate: 0.032,
        xirr: 0.0935,
        twr: 0.1081,
        onboardingProgress: { confirmedProducts: 1, totalProducts: 2, percent: 50 },
        nextActions: [{ id: 'confirm-sip', label: '确认 1 笔定投' }],
        dataQualityIssues: [{ id: 'missing-cost', message: '缺失成本' }],
        ...(recurringEntriesGenerated && options.summaryAfterRecurringGeneration
          ? options.summaryAfterRecurringGeneration
          : ledgerEventSaved && options.summaryAfterLedgerEvent
            ? options.summaryAfterLedgerEvent
            : options.summary)
      });
    }
    if (url.endsWith('/api/products') && init?.method !== 'POST') {
      return response({ products });
    }
    if (url.endsWith('/api/accounts') && init?.method !== 'POST') {
      return response({
        accounts: options.accounts ?? [
          { id: 'fund-account', name: '天天基金', type: 'fund_platform', baseCurrency: 'CNY' },
          { id: 'broker', name: '华泰证券', type: 'brokerage', baseCurrency: 'CNY' }
        ]
      });
    }
    if (url.startsWith('/api/product-metadata')) {
      if (options.productMetadataError) {
        return response(options.productMetadataError, 500);
      }
      if (options.productMetadataEmptySuccess) {
        return response({});
      }
      const code = new URL(url, 'http://127.0.0.1').searchParams.get('code') ?? '';
      const metadata = options.productMetadataByCode?.[code];
      if (metadata === undefined) {
        return response({ error: 'product_metadata_not_found', code }, 404);
      }
      return response({ metadata });
    }
    const valuationReadinessMatch = url.match(/\/api\/products\/(.+)\/valuation-readiness/);
    if (valuationReadinessMatch) {
      if (options.valuationReadinessResponse) {
        return options.valuationReadinessResponse;
      }
      const productId = decodeURIComponent(valuationReadinessMatch[1]!);
      return response({
        productId,
        date: '2026-06-18',
        lastRecordedEvent: { id: productId === 'fund-001' ? 'open-fund' : `open-${productId}`, date: '2026-06-18', type: 'opening_position' },
        ready: options.valuationReadiness?.ready ?? true,
        reasons: options.valuationReadiness?.reasons ?? [],
        blockingPendingEntryIds: options.valuationReadiness?.blockingPendingEntryIds ?? []
      });
    }
    if (url.endsWith('/api/products/fund-001/ledger-events')) {
      if (options.productEventsResponse) {
        return options.productEventsResponse;
      }
      if (options.productEventsByProduct?.['fund-001']) {
        return response({ events: options.productEventsByProduct['fund-001'] });
      }
      return response({
        events: [
          {
            id: 'open-fund',
            date: '2026-06-18',
            type: 'opening_position',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            quantity: 82410.55,
            marketValue: 97511.36,
            costBasis: 88000,
            dataQuality: 'opening_cost_known'
          },
          {
            id: 'buy-more',
            date: '2026-06-19',
            type: 'buy',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY',
            amount: 1000,
            quantity: 900,
            dataQuality: 'manual_estimate',
            reason: '定投确认'
          },
          {
            id: 'manual-note',
            date: '2026-06-20',
            type: 'manual_note',
            accountId: 'fund-account',
            productId: 'fund-001',
            currency: 'CNY'
          }
        ]
      });
    }
    if (url.endsWith('/api/products/closed-fund/ledger-events')) {
      return response({ events: [] });
    }
    const productEventsMatch = url.match(/\/api\/products\/(.+)\/ledger-events$/);
    if (productEventsMatch) {
      const productId = decodeURIComponent(productEventsMatch[1]!);
      return response({ events: options.productEventsByProduct?.[productId] ?? [] });
    }
    if (url.endsWith('/api/ledger-events?scope=account-cash-flows')) {
      if (options.accountCashFlowsResponse) {
        return options.accountCashFlowsResponse;
      }
      return response({
        events: [
          { id: 'deposit-fund', date: '2026-06-18', type: 'deposit', accountId: 'fund-account', currency: 'CNY', amount: 5000 },
          { id: 'withdraw-fund', date: '2026-06-19', type: 'withdrawal', accountId: 'fund-account', currency: 'CNY', amount: 1200 }
        ]
      });
    }
    if (url.endsWith('/api/ledger-events/open-fund/revisions')) {
      if (options.revisionHistoryResponse) {
        return options.revisionHistoryResponse;
      }
      return response({
        revisions: [{ id: 'revision-seed', targetEventId: 'open-fund', reason: '期初成本录错', revisedAt: '2026-06-18T10:00:00.000Z', replacement: { costBasis: 89000 } }]
      });
    }
    if (url.endsWith('/api/data-sources/baseline-points')) {
      return response({
        baselineDataPoints: providersRefreshed && options.refreshedBaselineDataPoints
          ? options.refreshedBaselineDataPoints
          : options.baselineDataPoints ?? [
          {
            id: 'CSI300_CLOSE:2026-06-18',
            kind: 'CSI300_CLOSE',
            value: 3977.55,
            date: '2026-06-18',
            source: 'fixture',
            currency: 'CNY'
          }
        ]
      });
    }
    if (url.endsWith('/api/data-sources/product-valuations')) {
      return response({ productValuationPoints: options.productValuationPoints ?? [] });
    }
    if (url.endsWith('/api/providers')) {
      return response({
        providers: options.providers ?? [
          { id: 'fx-frankfurter', kind: 'fx', name: 'Frankfurter', enabled: true, envKeyName: '', notes: 'No API key required' },
          { id: 'market-provider', kind: 'market', name: 'Market Provider', enabled: false, envKeyName: 'MARKET_DATA_API_KEY', notes: 'Token stays in environment' }
        ]
      });
    }
    if (url.endsWith('/api/providers/market-provider')) {
      if (options.failWrites) {
        return response({ error: 'failed' }, 500);
      }
      return response({ ok: true });
    }
    if (url.endsWith('/api/providers/refresh')) {
      if (options.providerRefreshRawFailure) {
        return new Response('', { status: 502 });
      }
      if (options.providerRefreshError) {
        return response(options.providerRefreshError, 502);
      }
      if (options.failWrites) {
        return response({ error: 'failed' }, 500);
      }
      providersRefreshed = true;
      return response({ inserted: 3, skipped: 0 });
    }
    if (url.endsWith('/api/accounts') || /\/api\/accounts\/[^/]+$/.test(url) || url.endsWith('/api/products')) {
      if ((url.endsWith('/api/accounts') || /\/api\/accounts\/[^/]+$/.test(url)) && options.accountError) {
        return response(options.accountError, 400);
      }
      if (url.endsWith('/api/products') && options.productError) {
        return response(options.productError, 400);
      }
      if (options.failWrites) {
        return response({ error: 'failed' }, 500);
      }
      return response({ ok: true }, 201);
    }
    const productArchiveMatch = url.match(/\/api\/products\/([^/]+)\/archive$/);
    if (productArchiveMatch && init?.method === 'PATCH') {
      if (options.productArchiveError) {
        return response(options.productArchiveError, 500);
      }
      const productId = decodeURIComponent(productArchiveMatch[1]!);
      const index = products.findIndex((product) => product.id === productId);
      if (index === -1) {
        return response({ error: 'not_found' }, 404);
      }
      const body = JSON.parse(String(init.body ?? '{}')) as { archived?: boolean };
      products[index] = { ...products[index]!, archived: body.archived === true };
      return response(options.productArchiveOmitsProduct ? { ok: true } : { ok: true, product: products[index] });
    }
    const productDeleteMatch = url.match(/\/api\/products\/([^/]+)$/);
    if (productDeleteMatch && init?.method === 'DELETE') {
      if (options.productDeleteError) {
        return response(options.productDeleteError, 409);
      }
      const productId = decodeURIComponent(productDeleteMatch[1]!);
      const index = products.findIndex((product) => product.id === productId);
      if (index === -1) {
        return response({ error: 'not_found' }, 404);
      }
      products.splice(index, 1);
      return response({ ok: true, productId });
    }
    if (url.endsWith('/api/jobs')) {
      return response({
        jobs: options.jobs ?? [{ id: 'job-1', type: 'baseline_data_refresh', status: 'success' }]
      });
    }
    if (url.includes('/api/data-quality/issues') && !url.endsWith('/resolve')) {
      return response({
        issues: (providersRefreshed && options.qualityIssuesAfterProviderRefresh
          ? options.qualityIssuesAfterProviderRefresh
          : ledgerEventSaved && options.qualityIssuesAfterLedgerEvent
            ? options.qualityIssuesAfterLedgerEvent
            : options.qualityIssues) ?? [{ id: 'missing-cost', message: '缺失成本', suggestedAction: '补充期初成本' }],
        ...(options.omitAcceptedRiskCount ? {} : { acceptedRiskCount: options.acceptedRiskCount ?? 0 })
      });
    }
    if (url.includes('/api/data-quality/issues/') && url.endsWith('/resolve')) {
      if (options.failWrites) {
        return response({ error: 'failed' }, 500);
      }
      return response({ ok: true });
    }
    if (url.endsWith('/api/backups')) {
      if (options.failWrites && init?.method === 'POST') {
        return response({ error: 'failed' }, 500);
      }
      if (init?.method === 'POST') {
        return response({ backup: { id: 'backup-new', createdAt: '2026-06-18T10:00:00.000Z', status: 'available' } }, 201);
      }
      return response({
        backups: options.backups ?? [{ id: 'backup-1', createdAt: '2026-06-18T09:00:00.000Z', status: 'available' }]
      });
    }
    if (url.includes('/api/backups/') && url.endsWith('/restore')) {
      if (options.failWrites) {
        return response({ error: 'failed' }, 500);
      }
      return response({ restored: { id: 'backup-1', status: 'restored' } });
    }
    if (url.endsWith('/api/export/pdf')) {
      if (options.failWrites) {
        return response({ error: 'failed' }, 500);
      }
      return new Response('%PDF-test', { status: 200, headers: { 'content-type': 'application/pdf' } });
    }
    if (url.endsWith('/api/export/analysis-snapshot')) {
      if (options.failWrites) {
        return response({ error: 'failed' }, 500);
      }
      return response({
        accounts: [
          { id: 'fund-account', name: '天天基金' },
          { id: 'broker', name: '华泰证券' }
        ],
        products: [
          { id: 'fund-001', name: '易方达沪深300ETF联接' },
          { id: 'closed-fund', name: '已赎回短债基金' }
        ],
        ledgerEvents: [{ id: 'open-fund', type: 'opening_position' }],
        dataQualityIssues: [
          { id: 'missing-cost', message: '缺失成本', status: 'open' },
          { id: 'accepted-fx', message: 'fallback 汇率', status: 'accepted' }
        ]
      });
    }
    if (url.endsWith('/api/ledger-events/open-fund')) {
      if (options.revisionError) {
        return response(options.revisionError, 400);
      }
      if (options.failWrites) {
        return response({ error: 'failed' }, 500);
      }
      return response({ ok: true });
    }
    if (url.includes('/api/ledger-events/') && init?.method === 'PATCH') {
      if (options.failWrites) {
        return response({ error: 'failed' }, 500);
      }
      return response({ ok: true });
    }
    if (/\/api\/products\/[^/]+\/reconcile-position$/.test(url)) {
      if (options.calibrationError) {
        return response(options.calibrationError, 400);
      }
      if (options.failWrites) {
        return response({ error: 'failed' }, 500);
      }
      ledgerEventSaved = true;
      return response({ ok: true }, 201);
    }
    if (url.endsWith('/api/pending-entries')) {
      return response({
        pendingEntries: (recurringEntriesGenerated && options.pendingEntriesAfterRecurringGeneration
          ? options.pendingEntriesAfterRecurringGeneration
          : pendingEntriesChanged
            ? (options.pendingEntriesAfterLedgerEvent ?? [])
            : options.pendingEntries) ?? [
          {
            id: 'pending-confirm',
            planId: 'sip-001',
            status: 'pending',
            generatedAt: '2026-06-18T09:00:00.000Z',
            event: {
              id: 'sip-buy-001',
              productId: 'fund-001',
              amount: 1000,
              currency: 'CNY'
            }
          }
        ]
      });
    }
    if (url.endsWith('/api/recurring-plans') && init?.method !== 'POST') {
      return response(options.omitRecurringPlansResponse ? {} : { recurringPlans: options.recurringPlans ?? [] });
    }
    if (url.endsWith('/api/recurring-plans') && init?.method === 'POST') {
      if (options.recurringPlanError) {
        return response(options.recurringPlanError, 400);
      }
      if (options.failWrites) {
        return response({ error: 'failed' }, 500);
      }
      return response({ ok: true }, 201);
    }
    if (url.includes('/api/recurring-plans/') && init?.method === 'PATCH') {
      if (options.recurringPlanStatusError) {
        return response(options.recurringPlanStatusError, 400);
      }
      if (options.failWrites) {
        return response({ error: 'failed' }, 500);
      }
      return response({ ok: true });
    }
    if (url.endsWith('/api/jobs/recurring-investments/generate')) {
      if (options.failWrites) {
        return response({ error: 'failed' }, 500);
      }
      recurringEntriesGenerated = true;
      return response(options.recurringGenerationResult ?? { generated: 1, skipped: 0 });
    }
    if (url.includes('/api/pending-entries/') && url.endsWith('/confirm')) {
      if (options.pendingConfirmError) {
        return response(options.pendingConfirmError, 400);
      }
      if (options.failWrites) {
        return response({ error: 'failed' }, 500);
      }
      ledgerEventSaved = true;
      pendingEntriesChanged = true;
      return response({ ok: true });
    }
    if (url.includes('/api/pending-entries/') && url.endsWith('/reject')) {
      if (options.pendingRejectError) {
        return response(options.pendingRejectError, 400);
      }
      if (options.failWrites) {
        return response({ error: 'failed' }, 500);
      }
      pendingEntriesChanged = true;
      return response({ ok: true });
    }
    if (url.endsWith('/api/ledger-events')) {
      if (options.ledgerEventError) {
        return response(options.ledgerEventError, 400);
      }
      if (options.failWrites) {
        return response({ error: 'failed' }, 500);
      }
      ledgerEventSaved = true;
      return response({ ok: true }, 201);
    }
    if (url.endsWith('/api/onboarding/opening-positions')) {
      if (options.openingImportError) {
        return response(options.openingImportError, 400);
      }
      if (options.failWrites) {
        return response({ error: 'failed' }, 500);
      }
      return response({ ok: true, inserted: 1 }, 201);
    }
    if (url.includes('/api/analytics/ranking')) {
      if (options.analysisRankingResponse) {
        return options.analysisRankingResponse.then((delayedResponse) => delayedResponse.clone());
      }
      const matchedRanking = options.rankingByQuery?.find((candidate) => url.includes(candidate.match));
      const timeSeries = matchedRanking?.timeSeries ?? (options.omitInitialTimeSeries ? undefined : [{ label: '2026-06', profit: 200, marketValue: 1200 }]);
      const chartSeries = options.omitInitialTimeSeries
        ? undefined
        : matchedRanking?.chartSeries ?? [
            { id: 'portfolio-profit', label: '组合收益', kind: 'portfolio', points: [{ label: '2026-06', value: 200 }] },
            { id: 'product-active-fund', label: '主动基金', kind: 'product', points: [{ label: '2026-06', value: 200 }] },
            { id: 'baseline-CSI300', label: '沪深300 基准', kind: 'baseline', points: [{ label: '2026-01', value: 0 }, { label: '2026-06', value: 0.0412 }] },
            { id: 'baseline-SP500', label: '标普500 基准', kind: 'baseline', points: [{ label: '2026-01', value: 0 }, { label: '2026-06', value: 0.0955 }] }
          ];
      return response({
        ranking: matchedRanking?.ranking ??
          options.ranking ?? [
            { productId: 'active-fund', productName: '主动基金', status: 'open', currency: 'CNY', kind: 'off_exchange_fund', profit: 200, returnRate: 0.2, xirr: 0.2, twr: 0.2, annualizedReturn: 0.2, maxDrawdown: 0, marketValue: 1200 }
          ],
        ...(chartSeries === undefined ? {} : { chartSeries }),
        ...(timeSeries === undefined ? {} : { timeSeries })
      });
    }
    if (url.includes('/api/analytics/baselines')) {
      return response({
        baselines: options.baselines ?? [
          { kind: 'CSI300', label: '沪深300 基准', returnRate: 0.0412, source: 'fixture', startDate: '2026-01-01', endDate: '2026-06-18', startFallback: false, endFallback: false, startValue: 3820.16, endValue: 3977.55 },
          { kind: 'SP500', label: '标普500 基准', returnRate: 0.0955, source: 'fixture', startDate: '2026-01-01', endDate: '2026-06-18', startFallback: false, endFallback: false, startValue: 4800, endValue: 5200, startFxDate: '2026-01-01', endFxDate: '2026-06-18', startFxFallback: false, endFxFallback: false, startFxRate: 7.1, endFxRate: 7.18 },
          { kind: 'CN_SAVINGS_BOND_5Y', label: '储蓄国债基准', source: 'fixture', annualRate: 0.017, returnRate: 0.0078, days: 168, rateDate: '2026-06-10', rateFallback: true }
        ]
      });
    }
    return response({}, 404);
  });
}

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' }
  });
}

function testTodayIsoDate(): string {
  const today = new Date();
  return [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, '0'),
    String(today.getDate()).padStart(2, '0')
  ].join('-');
}
