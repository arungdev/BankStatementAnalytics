# Application Feature Inventory

**Audit Date:** 2027-01-02  
**Application URL:** `http://localhost:5080/`  
**Stack:** ASP.NET Core (`net10.0`) + NHibernate + PostgreSQL (embedded/external; SQLite fallback) + React 19 / Vite SPA (`Client/`) + `@common/client`

## 1. Routes & Pages (17 Routes)

| # | Route | Page Component | Business Purpose |
|---|---|---|---|
| 1 | `/login` | `Login.jsx` | Local credential / Google OAuth sign-in |
| 2 | `/setup` | `Setup.jsx` | First-run admin setup and registration (when enabled) |
| 3 | `/` | `Overview.jsx` | Account overview KPIs, cash flow chart, recent feed, credit cards, shared bills, forecast |
| 4 | `/trends` | `Trends.jsx` | Day/Week/Month/Billing-cycle income vs spend trends and 365-day spending heatmap |
| 5 | `/insights` | `Insights.jsx` | Spending breakdown by Category, Merchant, Tag, and Forex/Intl |
| 6 | `/reports` | `Reports.jsx` | Monthly, Yearly, and Year-in-Review summaries, opening/closing balance, PDF export |
| 7 | `/group-expenses` | `Splits.jsx` (`dashboardOnly`) | Shared spending and repayment balances dashboard |
| 8 | `/account-balances` | `AccountBalances.jsx` | Bank balances, card outstanding, comparison chart, statement freshness |
| 9 | `/gpay-activity` | `GPayActivityDashboard.jsx` | Google Pay attempt outcomes, sent/received/net KPIs, daily table |
| 10 | `/transactions` | `Transactions.jsx` | Full transaction ledger, filters, sort, pagination, inline edit, bulk actions, splits, CSV export |
| 11 | `/merchants` | `Merchants.jsx` | Merchant directory, inline categorization, suggestions, merge/alias/unmerge, detail drawer |
| 12 | `/transfers` | `Transfers.jsx` | Internal transfer detection (`Suggested`/`Marked`), single/bulk mark/dismiss/unmark |
| 13 | `/splits` | `Splits.jsx` | Bill splits, GPay Takeout import/review, custom groups, repayments, bank linking |
| 14 | `/budgets` | `Budgets.jsx` | Recurring monthly category limits, suggestions, burn-down meters, drill-down |
| 15 | `/goals` | `Goals.jsx` | Savings goals CRUD, target dates, contributions, completion status |
| 16 | `/bills` | `Bills.jsx` | Recurring bills (`Due soon`, `Your bills`, `Suggested`, `Subscriptions`), CRUD |
| 17 | `/investments` | `Investments.jsx` | Auto-detected RDs and FDs, maturity projection, metadata editing |
| 18 | `/settings` | `Settings.jsx` | 13 tabs: Accounts/Upload, Categories, Tags, Rules, AI Assistant, Reminders, Privacy, Appearance, Network, Profile, Backup, Updates, Help |
| — | `/upload` | Redirect | Redirects to `/settings?tab=accounts` |

## 2. Backend API Controllers (35 Files)
`AccountApiController`, `AnomaliesApiController`, `AssistantApiController`, `AuthApiController`, `BackupApiController`, `BillsApiController`, `BudgetsApiController`, `CardApiController`, `CategoriesApiController`, `DashboardApiController`, `DepositsApiController`, `DriveImportApiController`, `DuplicatesApiController`, `ExportApiController`, `ForecastApiController`, `GoogleAuthApiController`, `GPayEvidenceApiController`, `GPayValidationFilter`, `MerchantApiController`, `NetworkAccessApiController`, `ReportsApiController`, `RulesApiController`, `SavingsGoalApiController`, `SearchApiController`, `SplitGroupsApiController`, `StatementApiController`, `SubscriptionsApiController`, `TagApiController`, `TestNotificationApiController`, `TransactionAiApiController`, `TransactionApiController`, `TransfersApiController`, `TrendsApiController`, `UpdateApiController`, `WorkspaceBackupApiController`.

## 3. Statement Parsers (`BankParserRegistry`)
- `HDFC` (`.txt`, `.pdf`)
- `IOB` (`.txt`, `.pdf`)
- `SBI` (`.pdf`)
- `HDFCCreditCard` (`.csv`, `.pdf`)
- Note: Excel (`.xlsx`/`.xls`) is not supported.

## 4. Shared Shell Features
- Collapsible sidebar navigation + mobile drawer
- Global account selector (`AccountFilter`)
- Global Smart Search (`Ctrl+K` / `SearchModal`)
- Privacy amount/name masking toggle (`PrivacyToggle`)
- Theme switcher (`System` / `Light` / `Dark`)
- Bill & failed-import notification bell/drawer (`NotificationBell`)
- Onboarding guide (`OnboardingGuide`, non-dismissible on `Escape` by design)
- AI Assistant drawer (`AssistantDrawer`, requires user API key for live Gemini calls)

## 5. User Roles
- `Admin`: Full workspace + host files, instance backup/restore, desktop installer, user management
- `User`: Full access to own financial workspace
- `Viewer` / unknown: Read-only
