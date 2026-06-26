import { expect, test } from '@playwright/test';

test('main pages keep the redesigned layout inside desktop, tablet, and mobile viewports', async ({ page }) => {
  const pages = [
    { label: '投资总览', testId: 'nav-overview' },
    { label: '初始化导入', testId: 'nav-onboarding' },
    { label: '记录明细', testId: 'nav-records' },
    { label: '收益分析', testId: 'nav-analysis' },
    { label: '数据源', testId: 'nav-sources' },
    { label: '任务中心', testId: 'nav-jobs' }
  ];
  const viewports = [
    { name: 'desktop', width: 1280, height: 820 },
    { name: 'tablet', width: 820, height: 900 },
    { name: 'mobile', width: 390, height: 844 }
  ];

  for (const viewport of viewports) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/');

    for (const { label: pageLabel, testId } of pages) {
      await expect(async () => {
        await page.getByTestId(testId).click({ force: true });
        await expect(page.getByRole('heading', { name: pageLabel })).toBeVisible({ timeout: 1000 });
      }).toPass({ timeout: 8_000 });

      const layout = await page.evaluate(() => {
        const scrollWidth = Math.max(document.body.scrollWidth, document.documentElement.scrollWidth);
        const hugePanels = Array.from(document.querySelectorAll<HTMLElement>('.panel, .pageSurface, .sideNav'))
          .map((element) => ({
            className: element.className,
            height: Math.round(element.getBoundingClientRect().height)
          }))
          .filter((element) => element.height > 6000);
        return { overflowX: scrollWidth - window.innerWidth, hugePanels };
      });

      expect(layout.overflowX, `${viewport.name} ${pageLabel} horizontal overflow`).toBeLessThanOrEqual(1);
      expect(layout.hugePanels, `${viewport.name} ${pageLabel} runaway layout height`).toEqual([]);
    }
  }
});

test('task page constrains long operational lists instead of growing into an unusable page', async ({ page }) => {
  await page.route('**/api/jobs', async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        jobs: Array.from({ length: 140 }, (_, index) => ({
          id: `job-${index}`,
          type: index % 2 === 0 ? 'data_quality_scan' : 'baseline_data_refresh',
          status: 'success',
          finishedAt: '2026-06-20T22:30:00.000+08:00',
          generatedRecords: index,
          skippedRecords: index % 3
        }))
      })
    });
  });
  await page.route('**/api/data-quality/issues**', async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        acceptedRiskCount: 0,
        issues: Array.from({ length: 90 }, (_, index) => ({
          id: `quality-${index}`,
          type: index % 2 === 0 ? 'missing_fx_rate' : 'missing_cost_basis',
          severity: index % 2 === 0 ? 'error' : 'warning',
          productId: index % 2 === 0 ? 'fund-001' : undefined,
          message: `数据质量事项 ${index}`,
          suggestedAction: '检查并处理'
        }))
      })
    });
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: '任务中心', exact: true }).click({ force: true });
  await expect(page.getByRole('heading', { name: '任务中心' })).toBeVisible();
  await expect(page.getByText('数据质量事项 0')).toBeVisible();
  await expect(page.getByText('Baseline 数据补齐').first()).toBeVisible();

  const layout = await page.evaluate(() => {
    const panels = Array.from(document.querySelectorAll<HTMLElement>('.panel')).map((panel) => Math.round(panel.getBoundingClientRect().height));
    const scrollableLists = Array.from(document.querySelectorAll<HTMLElement>('.recordList')).filter((list) => list.scrollHeight > list.clientHeight + 10).length;
    return { maxPanelHeight: Math.max(...panels), scrollableLists };
  });

  expect(layout.maxPanelHeight).toBeLessThan(1800);
  expect(layout.scrollableLists).toBeGreaterThanOrEqual(2);
});

test('dashboard and record details are usable from the browser', async ({ page }) => {
  const today = testTodayIsoDate();
  await page.goto('/');

  await expect(page.getByRole('heading', { name: '投资总览' })).toBeVisible();
  await expect(page.getByText('建账进度')).toBeVisible();
  await expect(page.getByText('确认 1 笔定投')).toBeVisible();
  await expect(page.getByText('缺失成本')).toBeVisible();
  await expect(page.getByText('本地 SQLite · 尚无备份')).toBeVisible();
  await expect(page.getByText('待确认定投')).toBeVisible();
  const quickRecord = page.getByRole('heading', { name: '快速记录' }).locator('xpath=..');
  const quickProductSelect = quickRecord.getByTestId('quick-product-select');
  await expect(quickProductSelect).toHaveValue('fund-001');
  await expect(quickRecord.getByLabel('记录日期')).toHaveValue(today);
  await quickRecord.getByLabel('记录日期').fill('2026-06-17');
  await expect(quickRecord.getByLabel('记录日期')).toHaveValue('2026-06-17');
  await quickRecord.getByLabel('记录日期').fill('2026-06-18');
  await expect(quickRecord.getByRole('button', { name: '选择已有产品' })).toHaveAttribute('aria-pressed', 'true');
  await quickRecord.getByRole('button', { name: '新建产品' }).click({ force: true });
  await expect(quickRecord.getByRole('button', { name: '新建产品' })).toHaveAttribute('aria-pressed', 'true');
  await expect(quickRecord.getByLabel('新产品名称')).toBeVisible();
  await quickRecord.getByRole('button', { name: '选择已有产品' }).click({ force: true });
  await expect(quickProductSelect).toHaveValue('fund-001');
  await quickProductSelect.selectOption('__new_product__');
  await expect(quickRecord.getByLabel('新产品名称')).toBeVisible();
  await quickProductSelect.selectOption('fund-001');
  await expect(quickRecord.getByRole('textbox', { name: '账户' })).toHaveValue('fund-account');
  await expect(page.getByRole('option', { name: '已赎回短债基金' })).toHaveCount(0);
  await quickRecord.getByLabel('金额', { exact: true }).fill('2000');
  await quickRecord.getByLabel('手续费规则').selectOption('brokerage_0.03%');
  await expect(page.getByText('净投入 ¥1,999.40')).toBeVisible();
  await quickRecord.getByLabel('数量/份额').fill('');
  await quickRecord.getByLabel('成交价格').fill('2');
  await expect(page.getByText(/估算份额/)).toHaveAttribute(
    'title',
    '数量为空时会按当前价格估算，并在账本中标记为估算数量。后续可到记录明细修订真实成交份额。'
  );
  await expect(quickRecord.getByRole('button', { name: '保存记录' })).toBeVisible();
  await quickRecord.getByRole('button', { name: '入金' }).click({ force: true });
  await expect(quickRecord.getByTestId('quick-product-select')).toHaveCount(0);
  await expect(quickRecord.getByRole('combobox', { name: '账户' })).toHaveValue('fund-account');
  await expect(quickRecord.getByLabel('数量/份额')).toHaveCount(0);
  await expect(quickRecord.getByLabel('成交价格')).toHaveCount(0);
  await expect(quickRecord.getByLabel('手续费规则')).toHaveCount(0);
  await expect(quickRecord.getByRole('button', { name: '入金' })).toHaveAttribute('title', '入金只记录资金进入投资账户，不改变任何产品的份额、成本或估值。');
  await quickRecord.getByRole('button', { name: '出金' }).click({ force: true });
  await expect(quickRecord.getByRole('button', { name: '出金' })).toHaveAttribute('title', '出金只记录资金离开投资账户；产品卖出/赎回应使用“卖出/赎回”，避免重复计算收益。');
  await quickRecord.getByRole('button', { name: '卖出/赎回' }).click({ force: true });
  await expect(quickRecord.getByLabel('实际到账金额')).toBeVisible();
  await expect(quickRecord.getByLabel('赎回/卖出份额')).toBeVisible();
  await expect(quickRecord.getByLabel('成交价格')).toHaveCount(0);
  await expect(quickRecord.getByLabel('手续费规则')).toHaveCount(0);
  await expect(quickRecord.getByRole('button', { name: '卖出/赎回' })).toHaveAttribute('title', '产品层面的卖出或赎回，金额填写扣完手续费后的实际到账金额');
  await quickRecord.getByRole('button', { name: '买入' }).click({ force: true });
  await quickRecord.getByRole('button', { name: '保存记录' }).click({ force: true });
  await expect(page.getByText('记录已保存')).toBeVisible();
  await quickRecord.getByRole('button', { name: '估值' }).click({ force: true });
  await expect(quickRecord.getByLabel('当前市值')).toBeVisible();
  await expect(quickRecord.getByLabel('金额', { exact: true })).toHaveCount(0);
  await expect(quickRecord.getByLabel('数量/份额')).toHaveCount(0);
  await expect(quickRecord.getByLabel('成交价格')).toHaveCount(0);
  await expect(quickRecord.getByLabel('手续费规则')).toHaveCount(0);
  await expect(page.getByText('自动核验未通过：')).toBeVisible();
  await expect(page.getByText('请先确认或拒绝后再登记估值。')).toBeVisible();
  await expect(quickRecord.getByRole('button', { name: '保存记录' })).toBeDisabled();
  await page.getByRole('button', { name: '确认入账' }).click({ force: true });
  await expect(page.getByText('定投已确认')).toBeVisible();
  await expect(page.getByText('该日期已有 2 笔产品交易，请把估值日期调整到无买入/卖出/赎回的日期，或先核对交易后的真实市值。')).toBeVisible();
  await quickRecord.getByLabel('记录日期').fill('2026-06-19');
  await expect(page.getByText('自动核验通过：没有待确认现金流，可登记估值。')).toBeVisible();
  await page.getByLabel('我已确认前序现金流已登记').check();
  await expect(page.getByRole('button', { name: '保存记录' })).toBeEnabled();
  await expect(page.getByRole('heading', { name: '定投计划' })).toBeVisible();
  await page.getByLabel('定投金额').fill('1500');
  await page.getByLabel('定投频率').selectOption('daily');
  await page.getByLabel('下次生成日期').fill('2026-06-19');
  await page.getByRole('button', { name: '保存定投计划' }).click({ force: true });
  await expect(page.getByText('定投计划已保存')).toBeVisible();

  await page.getByRole('button', { name: '记录明细' }).click({ force: true });

  await expect(page.getByRole('heading', { name: '记录明细' })).toBeVisible();
  await expect(page.getByText('修订/校准前建议备份')).toBeVisible();
  await expect(page.getByTitle('修订和校准会触发后续状态重算；如果还会导出 PDF 或 Codex API，导出结果也会使用重算后的账本状态。')).toBeVisible();
  await expect(page.getByText('当前持仓优先')).toBeVisible();
  await expect(page.getByTestId('record-product-name').filter({ hasText: '易方达沪深300ETF联接' })).toBeVisible();
  await expect(page.getByTestId('record-product-name').filter({ hasText: '已赎回短债基金' })).toBeVisible();
  await expect(page.getByText('先在操作明细中选择某一笔既有操作，再在修订工作区保存修订。')).toBeVisible();
  await expect(page.getByRole('button', { name: '选择记录后修订' })).toHaveCount(0);
  await page.getByRole('button', { name: '选择 open-fund' }).click({ force: true });
  await page.getByLabel('修订后成本').fill('89000');
  await page.getByLabel('修订原因').fill('期初成本录错');
  await page.getByLabel('修订证据备注').fill('截图编号 R-001');
  await expect(page.getByText('成本：¥88,000.00 -> ¥89,000.00')).toBeVisible();
  await page.getByRole('button', { name: '保存修订' }).click({ force: true });
  await expect(page.getByText('修订已保存')).toBeVisible();
  await page.getByLabel('校准日期').fill('2026-06-20');
  await page.getByLabel('校准份额').fill('90000');
  await page.getByLabel('校准市值').fill('120000');
  await page.getByLabel('校准成本').fill('100000');
  await page.getByLabel('校准原因').fill('券商对账');
  await page.getByLabel('证据备注', { exact: true }).fill('截图编号 A-001');
  await expect(page.getByText('份额：82410.55 -> 90000')).toBeVisible();
  await expect(page.getByText('市值：¥97,511.36 -> ¥120,000.00')).toBeVisible();
  await expect(page.getByText('成本：¥89,000.00 -> ¥100,000.00')).toBeVisible();
  await page.getByRole('button', { name: '保存校准快照' }).click({ force: true });
  await expect(page.getByText('校准快照已保存')).toBeVisible();

  await page.getByRole('button', { name: '初始化导入' }).click({ force: true });
  await expect(page.getByRole('heading', { name: '初始化导入' })).toBeVisible();
  await page.getByLabel('产品名称', { exact: true }).fill('沪深300指数基金');
  await page.getByLabel('建账日期').fill('2026-06-15');
  await page.getByLabel('期初份额/数量').fill('100');
  await page.getByLabel('当前市值').fill('3000');
  await page.getByLabel('历史成本').fill('2600');
  await page.getByRole('button', { name: '导入期初持仓' }).click({ force: true });
  await expect(page.getByText('期初持仓已导入')).toBeVisible();
  await expect(page.getByText('CSV 模板：accountId,productId,productName,date,currency,quantity,marketValue,costBasis')).toBeVisible();
  await page.getByLabel('批量粘贴 CSV').fill([
    'accountId,productId,productName,date,currency,quantity,marketValue,costBasis',
    'fund-account,fund-003,沪深300指数基金,2026-06-18,CNY,100,3000,2600'
  ].join('\n'));
  await page.getByRole('button', { name: '预览批量导入' }).click({ force: true });
  await expect(page.getByText('将导入 1 条期初持仓')).toBeVisible();
  await page.getByRole('button', { name: '提交批量导入' }).click({ force: true });
  await expect(page.getByText('批量期初持仓已导入')).toBeVisible();
  await page.getByLabel('CSV 文件上传').setInputFiles({
    name: 'positions.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from([
      'accountId,productId,productName,date,currency,quantity,marketValue,costBasis',
      'fund-account,file-fund,文件导入基金,2026-06-18,CNY,100,3000,2600'
    ].join('\n'))
  });
  await expect(page.getByText('文件 positions.csv 已读取，将导入 1 条期初持仓')).toBeVisible();
  await page.getByRole('button', { name: '提交批量导入' }).click({ force: true });
  await expect(page.getByText('批量期初持仓已导入')).toBeVisible();
  await page.getByLabel('已清仓产品名称').fill('短债基金A');
  await page.getByLabel('已清仓到账金额').fill('82180');
  await page.getByLabel('已清仓成本').fill('80000');
  await page.getByLabel('已清仓日期').fill('2025-12-28');
  await page.getByRole('button', { name: '导入已清仓收益汇总' }).click({ force: true });
  await expect(page.getByText('已清仓收益汇总已导入')).toBeVisible();

  await page.getByRole('button', { name: '收益分析' }).click({ force: true });
  await expect(page.getByRole('heading', { name: '收益分析' })).toBeVisible();
  await expect(page.getByText('当前筛选')).toHaveAttribute('title', '当前分析口径：今年年初至今 · 全部资产 · 全部币种 · 全部类型 · 按收益金额排序 · 建账后精确 · 包含已赎回产品');
  await expect(page.getByText('基准对比')).toBeVisible();
  await expect(page.getByText('标普500 基准')).toBeVisible();
  await expect(page.getByTitle(/标普500 K线详情/)).toBeVisible();
  await page.getByRole('combobox', { name: '收益口径' }).selectOption('opening_cost_estimate');
  await expect(page.getByText('当前筛选')).toHaveAttribute('title', '当前分析口径：今年年初至今 · 全部资产 · 全部币种 · 全部类型 · 按收益金额排序 · 含期初成本估算 · 包含已赎回产品');
  await page.getByRole('combobox', { name: '收益口径' }).selectOption('post_onboarding');
  await page.getByLabel('分析时间段').selectOption('specific_year');
  await page.getByRole('textbox', { name: '指定年份' }).fill('20x');
  await expect(page.getByText('请输入有效分析年份')).toBeVisible();
  await expect(page.getByText('当前筛选')).toHaveAttribute('title', '当前分析口径：指定年份待填写 · 全部资产 · 全部币种 · 全部类型 · 按收益金额排序 · 建账后精确 · 包含已赎回产品');
  await page.getByRole('textbox', { name: '指定年份' }).fill('2025');
  await expect(page.getByText('当前筛选')).toHaveAttribute('title', '当前分析口径：2025 年 · 全部资产 · 全部币种 · 全部类型 · 按收益金额排序 · 建账后精确 · 包含已赎回产品');

  await page.getByRole('button', { name: '数据源' }).click({ force: true });
  await expect(page.getByRole('heading', { name: '数据源' })).toBeVisible();
  await expect(page.getByText('基准数据缓存')).toBeVisible();

  await page.getByRole('button', { name: '任务中心', exact: true }).click({ force: true });
  await expect(page.getByRole('heading', { name: '任务中心' })).toBeVisible();
  await expect(page.getByTitle('导出前口径：建账后精确 · 包含已赎回产品 · CNY 基准 · PDF/API 将携带数据质量标记')).toBeVisible();
  await expect(page.getByTitle('未确认定投：0 笔')).toBeVisible();
  await page.getByLabel('定投生成日期').fill('2026-06-22');
  await page.getByLabel('非交易日').fill('2026-06-19');
  await page.getByLabel('调休交易日').fill('2026-06-20');
  await page.getByRole('button', { name: '生成到期定投' }).click({ force: true });
  await expect(page.getByText('到期定投已生成：2，跳过 2')).toBeVisible();
  await expect(page.getByRole('heading', { name: '数据质量事项' })).toBeVisible();
  await expect(page.getByText('数据质量摘要')).toBeVisible();
  await page.getByLabel('问题类型').selectOption('missing_cost_basis');
  await expect(page.getByRole('button', { name: '标记已解决：缺失成本' })).toBeVisible();
  await page.getByRole('button', { name: '标记已解决：缺失成本' }).click({ force: true });
  await expect(page.getByText('已解决：该事项不再出现在打开问题列表。')).toBeVisible();
  await expect(page.getByRole('button', { name: '备份数据库' })).toBeVisible();
  await expect(page.getByRole('button', { name: '导出 PDF' })).toBeVisible();
  await page.getByRole('button', { name: '备份数据库' }).click({ force: true });
  await expect(page.getByText('备份已创建')).toBeVisible();
  await page.getByRole('button', { name: '恢复数据库' }).click({ force: true });
  await expect(page.getByText('数据库已恢复')).toBeVisible();
  await page.getByRole('button', { name: '预览 Codex API' }).click({ force: true });
  await expect(page.getByText('Codex API 快照已读取')).toBeVisible();
  await expect(page.getByText(/API 快照摘要：账户/)).toBeVisible();
  await page.getByRole('button', { name: '导出 PDF' }).click({ force: true });
  await expect(page.getByText('PDF 已生成')).toBeVisible();
});

function testTodayIsoDate(): string {
  const today = new Date();
  return [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, '0'),
    String(today.getDate()).padStart(2, '0')
  ].join('-');
}
