---
name: bsa-full-qa-audit
description: >-
  Runs a complete read-only QA, UI/UX, backend API, database schema, and banking
  data-integrity audit on Bank Statement Analytics. Use when the user asks to
  perform a full QA audit, verify backend/database/data integrity, reconcile
  cross-page financial numbers, run all offline validation suites, or audit a
  live Bank Statement Analytics instance before or after changes.
---

# Bank Statement Analytics — Full QA, Backend, Database & Data Audit

Perform a reproducible, **read-only** end-to-end audit covering UI/UX, backend APIs, database schema/integrity, banking ledger math, exports, security boundaries, and automated suites. Never modify production/live data or application code during the initial audit phase unless the user explicitly approves fixes afterward.

## Repo Constraints & Gotchas

- **Do not edit** `Client/vendor/common-client/` (generated output).
- **Do not modify or delete** live user financial data when inspecting the running app (`http://10.96.126.230:5007` or `http://localhost:5080`).
- **Keep `OnboardingGuide.jsx` non-dismissible on `Escape`** (intentional UX contract).
- **Keep `FormOptions.MemoryBufferThreshold = 51_000_000`** in `BankStatementAnalytics/Program.cs` (intentional: keeps plaintext bank statements off OS temp disk; 25 MB upload cap).
- **Never print secrets, passwords, tokens, or full unmasked account numbers** in commands, logs, or reports.
- Note directory naming quirk: NHibernate mappings live under `BankStatementAnalytics/Mappping/` (triple `p`).

## Workflow Steps

1. **Run automated offline checks first** using [verify-all.ps1](./scripts/verify-all.ps1):
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File .agents/skills/bsa-full-qa-audit/scripts/verify-all.ps1
   ```
   Pass `-SkipClient` or `-SkipBackend` if focusing on only one stack.

2. **Inventory backend & schema (static, read-only):**
   - Inspect `BankStatementAnalytics/Controllers/Api/*.cs`, `Services/*.cs`, `Mappping/*.cs`, `Migrations/AppMigrations.cs`, and `Tenancy/financial-baseline.sql`.
   - Check for schema drift between `AppMigrations.cs` and `financial-baseline.sql`, missing FKs/unique constraints, `int` vs `long` ID mismatches, missing `TransactionType` in composite PK lookups `(AccountId, BankReference, TransactionType, BankType)`, orphan-delete risks, and unvalidated query bounds (`monthsAgo`, `lookbackDays`).
   - Use [checklist.md](./references/checklist.md) for the exact controller, table, and validation checklist.

3. **Run live read-only UI & API-to-UI reconciliation** (if the dev server is running):
   - Use the `browser` subagent on the user's already-authenticated session (`GET` requests only — never `POST`/`PUT`/`PATCH`/`DELETE`).
   - Verify core routes, responsive widths (`1440px`, `768px`, `390px`), light/dark themes, modals/drawers, console errors, and native dialog absence.
   - Cross-check displayed values against API responses using the exact matrix in [checklist.md](./references/checklist.md):
     - `Overview` (`/api/dashboard`) vs `Dashboard drill-down` (`/api/dashboard/transactions`) vs `Trends` (`/api/trends?period=month`) vs `Insights` (`/api/dashboard/insights`) vs `Reports` (`/api/reports?type=year&year=YYYY&accountIds=...`)
     - `Account Balances` (`/api/statements/accounts`), `Investments` (`/api/deposits`), `Budgets` (`/api/budgets`), `Bills` (`/api/bills`), `Transfers` (`/api/transfers`), `Splits/Groups` (`/api/split-groups/summary`), `Forecast` (`/api/forecast?accountIds=...`)
     - **Reports PDF** (`GET /api/reports/pdf?type=year&year=YYYY&accountIds=...`): verify HTTP `200`, `application/pdf`, `%PDF-` header, and non-zero byte size.
     - **CSV Export** (`GET /api/export/transactions?accountId=<id>`): verify row count, `Debit`/`Credit` sums, UTF-8 BOM, formula-injection escaping (`=`, `+`, `-`, `@`), and strictly non-increasing exported `Date` order (especially when `ShiftToNextMonth` shifts month-end transactions).

4. **Reconcile raw bank ledger math (critical):**
   - Fetch `GET /api/statements/<accountId>?page=1&pageSize=5000` (all rows, including transfers).
   - Verify:
     `Opening Balance + Total Credits − Total Debits = Closing Balance`
   - Perform a **date-grouped running-balance chain check** across all distinct `TransactionDate` values to pinpoint any exact discontinuity date and missing/dropped transaction amount.
   - Verify data hygiene counts: null/empty `Description`, zero `Balance`, duplicate `BankReference` across `DR`/`CR`, both `Debit > 0` and `Credit > 0`, negative values, and `> 2` decimal places.
   - Remember **expected `ShiftToNextMonth` behavior** (`EffectiveDateCalculator.cs`, day `>= 25`): monthly report income counts shifted month-end credits in the next month while `OpeningBalance`/`ClosingBalance` follow actual `TransactionDate`. Confirm via `GET /api/reports/transactions` before flagging a mismatch as a bug.

5. **Check unauthenticated security boundaries (read-only):**
   - Confirm `GET /api/accounts`, `/api/dashboard`, `/api/reports`, `/api/export/transactions`, `/api/duplicates` return `401` when unauthenticated.
   - Confirm a nonexistent `/api/...` route returns JSON `404` (not `200 text/html`) and check whether the `Server` header is suppressed. (If `:5080` still returns `Server: Kestrel` or `200 text/html`, note that the running backend needs a restart.)

6. **Produce structured QA / audit reports:**
   - Save findings with reproducible evidence, exact numbers, severity (`CRITICAL` / `HIGH` / `MEDIUM` / `LOW`), root cause, and recommended fixes to:
     - `BANK_STATEMENT_ANALYTICS_COMPLETE_QA_REPORT.md` (full UI/UX/functional/security audit)
     - `BANK_STATEMENT_ANALYTICS_BACKEND_DATABASE_DATA_AUDIT.md` (backend, schema, API-to-UI matrix, and ledger math)
   - Clearly list anything **not tested** (e.g., `Tests/SchemaTenancy` without a disposable PostgreSQL 16 container, browsers not launched, direct SQL queries without credentials). Never mark an untested item as `PASS`.
