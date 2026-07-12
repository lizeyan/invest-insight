# 投资记账

本项目是一个本地运行的单用户投资记账应用，目标是用尽量少的录入动作，准确追踪银行理财、基金、ETF、股票账户和美元资产的持仓、现金流、估值、收益和基准对比。

## 当前状态

项目当前已具备 V1 核心路径：

- TypeScript + Vite + React 前端骨架。
- 本地 Node.js API 服务。
- 本地 SQLite 数据层，使用 Node.js 内置 `node:sqlite`。
- 账本核心纯函数：期初持仓、买入、估值、赎回、持仓校准、修订重放、CNY 汇率折算。
- 基础 API：组合总览、产品列表、产品操作明细、数据质量事项、数据源、后台任务、分析快照。
- 基础 UI：投资总览、初始化导入、记录明细、修订/校准表单、收益分析、数据源、任务中心。
- PDFKit 投资汇总报表导出，包含组合摘要、导出前检查、持仓表、基准输入和数据质量事项，并嵌入 Unicode 字体支持中文。
- 真实 provider 适配器：Frankfurter USD/CNY 汇率、Stooq 指数收盘价、储蓄国债公告解析。
- 单元测试、覆盖率门禁和 Playwright 端到端测试。
- 初始化导入支持单笔期初持仓、建账日期、真实份额/数量、CSV 粘贴/文件上传、已清仓收益汇总、账户/产品创建和页面内状态同步。
- 初始化导入中的期初持仓、账户/产品创建和已清仓收益汇总会随所选账户币种同步产品币种，降低 CNY/USD 错配导致的导入失败和收益折算风险。
- Dashboard 快速记录支持填写真实记录日期，入金、出金、买入、估值和赎回都会按该日期写入账本。
- Dashboard 总览默认展示建账后收益、建账后 XIRR/TWR 和本月收益；期初成本差额不会在缺少真实买入日期时被当作历史投资收益。
- 批量 CSV 期初导入支持缺失历史成本的 `market_value_only` 预览提示；用户只知道当前市值时也能建账，导出和数据质量会保留风险标记。
- 批量 CSV 期初导入支持 `cash` 类型期初行不填写份额/数量，现金起点只需要市值和成本金额。
- `cash` 类型期初导入缺少历史成本时，会默认以当前金额作为成本，不生成缺失成本风险，也不会制造投资收益。
- 批量 CSV 期初导入会在预览阶段阻断同一文件内重复产品、币种不一致，以及和既有产品重复或币种不一致的冲突，避免把问题数据写入账本。
- 批量导入、数据库恢复、修订和持仓校准等高风险操作前会提示备份本地 SQLite 数据库。
- 定投计划必须绑定已有产品；没有可选产品时会提示先创建或导入产品；任务页可设置非交易日和调休交易日，避免节假日或调休日错误生成定投。
- 记录明细支持按产品查看、历史修订、修订回放、持仓状态校准和保存后的即时反馈。
- 导航、导入、记录明细、Provider 刷新、PDF 导出、Codex API 预览和备份/恢复等主要按钮带有 Tooltip，解释动作语义和对账本的影响。
- 数据源页按 kind 展示指数、汇率和国债缓存的时序趋势，帮助判断 baseline 输入是否新鲜。
- 数据源页刷新真实 Provider 成功后会立即重新读取 `baseline_data_points`，趋势视图会反映新增缓存点。
- 收益分析支持按账户、资产状态、币种、产品类型、收益口径和排序指标筛选，账户筛选会传入后端 `accountId` 并同步更新口径说明。

## 环境要求

- Node.js 25 或更新版本。
- npm 11 或更新版本。
- Playwright E2E 使用 Playwright 管理的 Chromium。首次运行前如果本机缓存缺失，请执行 `npx playwright install chromium`。

## 安装

```bash
npm install
```

## 本地开发

同时启动 API 和前端：

```bash
npm run dev
```

服务地址：

- 前端：`http://127.0.0.1:5173`
- API：`http://127.0.0.1:3001`
- 健康检查：`http://127.0.0.1:3001/api/health`

单独启动：

```bash
npm run dev:api
npm run dev:web
```

## 数据库位置

默认 SQLite 数据库路径：

```text
.data/investment-ledger.sqlite
```

可通过环境变量覆盖：

```bash
INVESTMENT_LEDGER_DB=/absolute/path/to/investment-ledger.sqlite npm run dev:api
```

真实本地账本默认不会写入演示投资数据。若需要查看带演示账户、产品和流水的开发样例，可显式开启：

```bash
INVESTMENT_LEDGER_SEED_DEMO=1 npm run dev:api
```

`.data/` 已加入 `.gitignore`，不会提交到仓库。

## Provider 配置

当前已内置两个无需在应用中保存密钥的真实 provider 适配器：

- `FrankfurterFxProvider`：刷新 `USD_CNY` 汇率缓存。
- `StooqBaselineProvider`：刷新 `CSI300_CLOSE` 和 `SP500_CLOSE` 指数收盘价缓存。
- `SavingsBondAnnouncementProvider`：从储蓄国债销售公告文本中解析五年期票面年利率，刷新 `CN_SAVINGS_BOND_5Y`。

真实 provider 刷新入口：

```bash
curl -X POST http://127.0.0.1:3001/api/providers/refresh \
  -H 'content-type: application/json' \
  -d '{"kinds":["USD_CNY","CSI300_CLOSE","CN_SAVINGS_BOND_5Y"],"dates":["2026-06-18"]}'
```

单元测试和 E2E 不访问真实网络；测试中使用 fake provider 或 mock fetch。储蓄国债收益率默认公告 URL 可通过 `CN_SAVINGS_BOND_ANNOUNCEMENT_URL` 覆盖。

## 后台任务行为

本地 Node 服务启动时会补跑遗漏的后台任务，不需要安装系统级 daemon。启动补跑分成独立任务写入 SQLite `job_runs` 表：

- `fx_refresh`：补齐组合使用的日频汇率缓存，V1 重点是 `USD_CNY`。
- `market_refresh`：补齐已配置 provider 的行情类缓存，当前包括 `CSI300_CLOSE` 和 `SP500_CLOSE`。
- `baseline_data_refresh`：补齐非行情基准输入，当前包括 `CN_SAVINGS_BOND_5Y` 储蓄国债收益率。
- `data_quality_scan`：扫描缺失成本、fallback 汇率、缺少汇率、Provider 失败、估算数量和手动估值过期。
- `recurring_investment_generation`：按交易日历生成到期待确认定投，确认前不会进入正式账本。任务页和 API 都可传入 `tradingCalendar.nonTradingDates` 和 `tradingCalendar.tradingDates` 覆盖节假日休市和调休开市。

这些任务都是幂等的。重复执行会跳过已缓存的数据点或已生成的待确认记录，并在 `job_runs.generatedRecords` / `job_runs.skippedRecords` 中记录结果。某个 provider 失败只会让对应任务标记为 `failed`，不会阻塞其他任务继续补齐。
任务中心页会把这些任务显示为中文名称，并展示最近运行时间、生成数量、跳过数量和失败原因，方便判断缓存是否新鲜。

## 测试

运行全部单元测试：

```bash
npm test
```

运行覆盖率：

```bash
npm run test:coverage
```

目标覆盖率：

- line coverage: 100%
- branch coverage: 100%
- function coverage: 100%
- statement coverage: 100%

当前实现通过 100% 覆盖率门禁；继续开发时必须保持该门禁。

运行端到端测试：

```bash
npm run test:e2e
```

Playwright 配置使用 Playwright 管理的 Chromium，避免依赖本机 Chrome 的登录状态、扩展或运行状态。如果缓存中没有浏览器，请先运行：

```bash
npx playwright install chromium
```

运行当前静态 MVP smoke test：

```bash
npm run mvp:test
```

## 构建

```bash
npm run build
```

预览生产构建：

```bash
npm run preview
```

## API 概览

当前已实现的主要 API：

- `GET /api/health`
- `GET /api/portfolio/summary`
- `GET /api/accounts`
- `POST /api/accounts`
- `GET /api/products`
- `POST /api/products`
- `GET /api/products/:id/ledger-events`
- `GET /api/products/:id/valuation-readiness`
- `GET /api/ledger-events?scope=account-cash-flows`
- `GET /api/ledger-events/:id/revisions`
- `POST /api/ledger-events`
- `PATCH /api/ledger-events/:id`
- `POST /api/onboarding/opening-positions`
- `POST /api/products/:id/reconcile-position`
- `GET /api/analytics/ranking`
- `GET /api/analytics/baselines`
- `GET /api/analytics/monthly`
- `GET /api/analytics/yearly`
- `GET /api/data-quality/issues`
- `POST /api/data-quality/issues/:id/resolve`
- `GET /api/data-sources/baseline-points`
- `GET /api/providers`
- `POST /api/providers/:id`
- `POST /api/providers/refresh`
- `GET /api/jobs`
- `GET /api/backups`
- `POST /api/backups`
- `POST /api/backups/:id/restore`
- `GET /api/pending-entries`
- `POST /api/pending-entries/:id/confirm`
- `POST /api/pending-entries/:id/reject`
- `GET /api/recurring-plans`
- `POST /api/recurring-plans`
- `PATCH /api/recurring-plans/:id`
- `POST /api/jobs/recurring-investments/generate`
- `GET /api/export/analysis-snapshot?asOfDate=YYYY-MM-DD`
- `POST /api/export/pdf?asOfDate=YYYY-MM-DD`

Codex 分析 API 会返回结构化 JSON 快照，不包含 provider token、密码或其他 secrets。快照包含当前导出口径、账户、产品、账本事件、基准缓存、数据质量事项、后台任务、待确认记录、导出风险摘要，以及分析排行中的收益金额、收益率、XIRR、TWR、年化收益率和最大回撤。`asOfDate` 可指定导出截止日期；未传时使用服务本地日期。

PDF 导出同样使用本地快照生成，报表会展示导出前检查、持仓表、基准输入和数据质量事项；持仓表包含 XIRR、TWR、年化收益率和最大回撤，便于核对当前报表口径。PDF 文件名会使用快照截止日期，例如 `investment-summary-2026-06-19.pdf`。

## 数据源限制

V1 设计要求所有外部行情、汇率和基准数据都通过 provider 接口接入，并缓存在 SQLite 中。

当前实现包含以下 provider：

- USD/CNY：Frankfurter 历史汇率接口，无需密钥。
- 沪深300/标普500：Stooq 收盘价 CSV 接口，无需密钥；实际生产使用时可替换为更正式的数据源。
- 储蓄国债：公告文本解析 provider，通过 `CN_SAVINGS_BOND_ANNOUNCEMENT_URL` 指定公告 URL；未配置时可继续使用本地缓存或手动录入。

这些 provider 都通过本地缓存表 `baseline_data_points` 供分析使用。测试不得依赖 live network，单元测试和 E2E 均使用 fixture、fake provider 或 mock fetch。

## 关键账本规则

- 期初持仓使用 `opening_position`，不能伪造成历史买入。
- 期初导入缺少历史成本时使用 `market_value_only`，不阻塞建账，但收益只保证建账后精确，并会进入数据质量处理路径。
- Dashboard 默认使用建账后收益口径；如果需要参考已录入期初成本差额，可在收益分析中切换到“含期初成本估算”口径。
- 中途持仓校准使用 `position_reconciliation`，不能静默覆盖旧流水。
- 修订必须从某条既有操作发起，保存旧值、新值和原因。
- 已赎回产品仍然参与收益统计，并在记录明细中保留。
- 外币金额保留原币事实，组合报表按对应日期汇率折算为 CNY。
- 数据质量问题必须可见且可处理，例如缺失成本、fallback 汇率、Provider 超时、估算数量、手动估值过期。

## 参考文档

- 产品开发计划：[docs/product-development-plan.md](./docs/product-development-plan.md)
- 开发约束：[AGENTS.md](./AGENTS.md)
- 人工测试清单：[docs/manual-functional-test-checklist.md](./docs/manual-functional-test-checklist.md)
