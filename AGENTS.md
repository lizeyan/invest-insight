# AGENTS.md

## Project Goal

Build a local, single-user TypeScript investment bookkeeping web application. The app focuses only on investment accounts and assets, not daily cash consumption. It should minimize manual entry while accurately reflecting current holdings, realized returns, historical returns, and benchmark comparisons.

## Product Scope

- Current iteration priority: focus first on core bookkeeping, holding state, return calculations, recurring jobs, data quality, and user operation comfort. PDF export and richer API export remain broader V1 capabilities, but do not treat additional export work as a current focus unless the user explicitly re-prioritizes it or a core change breaks existing export behavior.
- Support investment account types including bank wealth products, off-exchange funds, exchange-traded funds, stock accounts, and stock-like exchange-traded assets.
- Track deposits, withdrawals, purchases, redemptions/sales, fees, valuation snapshots, corrections, and recurring investment plans.
- Support onboarding existing holdings with opening-position import so users can start from assets they already own without reconstructing every historical transaction.
- Support direct holding-state adjustment when historical entries are messy and the user needs to reconcile one product/account to a known real-world quantity, cost, or market value.
- Treat bank wealth products as lower-frequency valuation products: users may periodically register total value or accumulated return when automatic data is unavailable.
- For funds, ETFs, and stocks, prefer automatic market data when available, with manual price/net-value fallback.
- Support USD-denominated products and assets. Store original-currency amounts and convert to CNY for portfolio-level return calculations using cached exchange rates.
- Include redeemed, sold, or closed products in monthly, yearly, and all-time return analysis.
- Keep redeemed, sold, or closed products visible in product-level record/detail views, sorted after currently held products.
- Provide analysis by account, product, asset type, month, and year, including return amount, return rate, annualized return, ranking, time-series curves, and benchmark comparison.
- Provide a frontend one-click PDF export for current portfolio summary.
- Provide a richer backend API export so Codex or other local tools can perform further investment analysis.
- Provide detailed tooltip explanations for navigation items and major actions so users understand financial operation semantics before clicking.
- Provide a data-source page for cached benchmark inputs such as index levels, FX rates, and savings treasury-bond yields.
- Surface onboarding progress, next recommended actions, data-quality issues, and operational exceptions prominently on the dashboard.
- Provide local SQLite backup and restore controls before users perform risky imports, reconciliations, or large revisions.

## Core Accounting Rules

- Use CNY as the portfolio base currency.
- Preserve original currency for every cash flow, valuation, fee, and holding amount.
- Convert foreign-currency cash flows and valuations to CNY using the exchange rate for the relevant cash-flow or valuation date.
- If an exact-date exchange rate is unavailable, use the latest prior cached rate and mark the result as using a fallback rate.
- Users must record all prior cash flows before entering a pure valuation/net-value update for the same product or account.
- A valuation update must represent value change with no simultaneous deposit, withdrawal, purchase, sale, redemption, or fee.
- When entering stock, ETF, or fund trades, prompt users that amounts should be net of real fees when appropriate; support fee rules that automatically calculate net invested amount.
- For existing products, allow simplified recurring or additional purchase entry based on saved channel/account/product fee rules.
- Opening-position import must create explicit `opening_position` records, not fake historical buy events.
- Midstream holding-state adjustment must create explicit `position_reconciliation` records with reason, effective date, before/after state, and data-quality markers; it must not silently rewrite prior cash-flow events.
- Support both user-entered actual quantity and system-estimated quantity for exchange-traded assets; estimated values must be visibly marked.
- Corrections must preserve revision history instead of silently overwriting records.
- Revisions must be launched from an existing operation in a product's record detail view; do not expose revision as a standalone quick-record action.
- Any correction, opening-position change, or holding-state reconciliation must trigger deterministic recalculation of subsequent derived state.

## Background Jobs

- The local Node server may run background jobs while the app is running.
- Background jobs must be deterministic, idempotent, and recover safely after the app restarts.
- Required jobs:
  - Refresh recent daily FX rates for currencies used by the portfolio, especially USD/CNY.
  - Refresh market prices/net values for assets whose providers are configured.
  - Generate due recurring investment entries on trading days.
- Generated recurring investment entries should default to pending confirmation before affecting committed accounting state.
- Job runs, failures, skipped runs, generated records, and data-source timestamps must be persisted in SQLite.
- Do not require the app to run as a system daemon in V1; catch up missed jobs when the local server starts.

## Return Methodology

- Show both money-weighted return (XIRR) and time-weighted return (TWR).
- Use XIRR for the user's personal total investment return because it reflects deposits, withdrawals, redemptions, and timing.
- Use TWR for comparing product/strategy performance independent of user cash-flow timing.
- Monthly and yearly portfolio returns must include realized gains/losses from assets that were sold, redeemed, or closed during the period.
- Benchmark comparisons should include at least China-oriented and global equity/fixed-income baselines requested by the user, including SSE A50-like China equity exposure, Nasdaq/S&P 500-style global equity exposure, and China savings treasury-bond style fixed-income baseline when data is available.
- Baseline result cards must combine the numeric return, source, date range, and calculation explanation. For equity indices, show a tooltip with a compact K-line or time-series chart for the selected period. For savings treasury bonds, show the source yield, annual rate, day-count period, and daily-proration calculation.
- Baseline inputs must be cached in SQLite and refreshed incrementally by background jobs; do not query the full history on every analysis page render.
- Data-quality issues such as missing cost basis, fallback FX rates, provider timeouts, estimated quantities, and unconfirmed recurring entries must be visible and actionable.

## Technical Stack

- TypeScript end to end.
- Single-page frontend application.
- Local Node.js backend API.
- Local SQLite database persisted on disk.
- Use provider interfaces for market data, FX rates, benchmark data, and exports so unavailable external sources can fail gracefully.
- Store benchmark source data in a durable table such as `baseline_data_points`, including source, kind, date, value, currency, provider timestamp, and fallback status.
- Store backup metadata and data-quality issue state so the UI can show recent backup status and actionable warnings.
- Keep the accounting ledger and derived calculations independent from UI components and external data providers.

## Testing Requirements

- Add automated tests before bug fixes and behavior-sensitive changes whenever feasible.
- Unit tests must cover accounting calculations, FX conversion, opening-position import, holding-state reconciliation, correction replay, recurring investment generation, scheduler idempotency, return calculations, export payloads, and API behavior.
- Maintain 100% line coverage and 100% branch coverage for project-owned TypeScript source.
- Every product feature must have Playwright end-to-end coverage.
- E2E tests must cover at least onboarding, opening-position import, holding-state adjustment, account/product setup, cash flows, valuation updates, trades, recurring investment confirmation, correction history, FX conversion, analysis screens, PDF export, and API export.
- External data providers must be tested through deterministic fixtures or local mock providers; do not make tests depend on live network data.

## Documentation Requirements

- Keep README clear and current.
- README must explain installation, local development, database location, test commands, coverage commands, E2E commands, export/API usage, and known data-provider limitations.
- Document non-obvious accounting formulas and background-job behavior in concise comments or docs.
- Document user-facing action semantics in tooltips for navigation, quick record actions, imports, record details, refresh valuation, PDF export, API export, and analysis controls.
- Do not add speculative abstractions or unsupported features.

## Development Workflow

- Keep changes goal-driven and surgical.
- Preserve `.codex/session-state.md` as the task continuity anchor.
- Update `.codex/session-state.md` after meaningful goal, plan, implementation, validation, or blocker changes.
- Prefer Chrome for browser/page validation when real browser behavior or login state matters.
- Do not ask users for raw cookies, tokens, passwords, or secrets.
- If an external provider requires credentials, document the environment variable or configuration path without storing secrets in the repository.
