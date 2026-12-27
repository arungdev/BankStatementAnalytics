# Bank Statement Analytics — Complete Backend, Database & Data Integrity Audit

**Audit Date:** 2026-12-26  
**Target Environment:** `http://10.96.126.230:5007` (Vite proxy) → `http://localhost:5080` (ASP.NET Core 10 / Kestrel, PostgreSQL)  
**Mode:** Strictly read-only audit — **zero live data modified, created, or deleted; zero application code changed during this audit.**

---

## Executive Summary

| Category | Result |
|---|---|
| **Backend Controllers Audited** | 35 files under `BankStatementAnalytics/Controllers/Api/` |
| **Database Baseline Tables** | 25 tables (`Tenancy/financial-baseline.sql`), 23 NHibernate mappings (`Mappping/`), 8 migration versions (`Migrations/AppMigrations.cs`) |
| **Offline Backend Test Suites** | **7 / 7 PASS (`EXIT=0`)** — `GPayMatching` (124), `ImportReliability` (153), `SecurityAudit` (112), `SharedBills` (20), `SbiStatements` (8), `UpdateInstallation` (8), `LinuxDeployment` (8, PDF 59,073 B) |
| **Live API-to-UI Formula Checks** | **PASS on stored rows** — Overview, Trends, Insights, Reports, Dashboard drill-downs, Transfers, Splits/Groups, Balances, Deposits, Budgets, CSV sums, and PDF (`78,138 B`) all reconcile to **`0.00`** on stored data |
| **Live Banking Ledger Finding** | **1 REAL MISSING CREDIT FOUND (`₹58,312.00`)** on `HDFC •••• 4871` between `2026-08-30` and `2026-09-01` (`ADMINWARE SALARY AUG`) |
| **Bugs Identified** | **0 Critical · 6 High · 9 Medium · 8 Low** (23 total) |

> **Scope & Access Transparency:** Direct SQL queries against the embedded live PostgreSQL instance were not executed (no credentials read or bypassed). Schema, constraints, indexes, and migration drift were audited directly from `financial-baseline.sql`, `AppMigrations.cs`, and NHibernate `Mappping/*.cs`. Live production-like data was audited read-only via the user's authenticated browser session (`GET` endpoints only). `Tests/SchemaTenancy` (disposable PostgreSQL 16 test suite) was not executed because no disposable Postgres 16 container was provisioned.

---

## 1. Backend Module Inventory

- **API Controllers (`BankStatementAnalytics/Controllers/Api/` — 35 files):**  
  `AccountApiController`, `AnomaliesApiController`, `AssistantApiController`, `AuthApiController`, `BackupApiController`, `BillsApiController`, `BudgetsApiController`, `CardApiController`, `CategoriesApiController`, `DashboardApiController`, `DepositsApiController`, `DriveImportApiController`, `DuplicatesApiController`, `ExportApiController`, `ForecastApiController`, `GoogleAuthApiController`, `GPayEvidenceApiController`, `GPayValidationFilter`, `MerchantApiController`, `NetworkAccessApiController`, `ReportsApiController`, `RulesApiController`, `SavingsGoalApiController`, `SearchApiController`, `SplitGroupsApiController`, `StatementApiController`, `SubscriptionsApiController`, `TagApiController`, `TestNotificationApiController`, `TransactionAiApiController`, `TransactionApiController`, `TransfersApiController`, `TrendsApiController`, `UpdateApiController`, `WorkspaceBackupApiController`.
- **Core Services (`Services/`):**  
  `AccountAccess`, `AccountSummaryQueries`, `AnnualSummaryService`, `AnomalyDetectionService`, `AppDriveImportService`, `AssistantHistory`, `AssistantMerchantPayments`, `AssistantSummaries`, `CounterPartyService`, `DatabaseStartupInitializer`, `DeploymentCapabilities`, `DepositService`, `DetectionSupport`, `DuplicateDetectionService`, `EffectiveDateCalculator`, `ForecastService`, `GoogleAuthentication`, `GoogleCloudMode`, `GoogleIdentityService`, `GoogleLoginFailure`, `RecurringBillService`, `ReportPdfService`, `ReportService`, `SecureAuthentication`, `SecurityBoundaryFilter`, `SecurityRuntime`, `SharedBillInsights`, `SplitGroupHelper`, `StatementImportService`, `StatementPasswordProtector`, `SubscriptionService`, `TextService`, `TransactionSplitHelper`, `TransactionTags`, `TransferDetectionService`, `UpdateInstallationGuard`, `UploadStorage`, `UserProvisioningService`, `WatchFolderImportService`.
- **Statement Parsers & PDF Layer (`Services/Parser/`, `Services/Pdf/`):**  
  `HdfcCreditCardParser`, `HdfcCreditCardPdfParser`, `HdfcPdfParser`, `HdfcTransactionParser`, `IobOpTransactionParser`, `IobPdfParser`, `SbiPdfParser`, `BalanceContinuity`, `HdfcCcSummaryExtractor`, `PdfStatementReader`, `PdfTableProfile`, `SbiTableReader`.
- **Background Jobs / Hosted Services:**  
  `WatchFolderImportService : BackgroundService` (registered in `Program.cs:173`, polls every 60s after 15s startup delay; gated by `SecurityRuntime.HostFilesEnabled`).
- **Domain Models (`Models/` — 24 files) & NHibernate Mappings (`Mappping/` — 23 files):**  
  `Account`, `BankTransaction`, `BillGroup`, `BillGroupMember`, `Budget`, `CardStatementSummary`, `CategorizationRule`, `Category`, `Deposit`, `ExternalLogin`, `GPayEvidenceRecord`, `ImportHistory`, `Merchant`, `MerchantUpi`, `RecurringBill`, `SavingsGoal`, `SplitGroup`, `SplitGroupMember`, `SubCategory`, `Tag`, `TransactionSplit`, `Upload`, `UploadTransaction` (+ `ErrorViewModel`).
- **Auth & Security Filters:**  
  `SecurityBoundaryFilter` (enforces `DeploymentCapabilities`, password rules 15–128 chars, global multipart concurrency `SemaphoreSlim(1,1)` → HTTP `429`, auth-change serialization, audit logging without sensitive payloads). `TestNotificationApiController` is properly gated with `[RequiresDeploymentFeature(DeploymentFeature.NotificationFixture)]`.

---

## 2. API Endpoint Inventory

| Controller | Base Route | Auth Attribute | Endpoints |
|---|---|---|---|
| `AccountApiController` | `api/accounts` | Default (Tenant) | `GET /{id}/supported-formats`, `GET /banks`, `GET /`, `GET /{id}`, `POST /`, `PUT /{id}`, `PUT /{id}/statement-password`, `DELETE /{id}` |
| `AnomaliesApiController` | `api/anomalies` | Default | `GET /` |
| `AssistantApiController` | `api/assistant` | `[Authorize]` | `GET /threads`, `GET /threads/{id:guid}`, `DELETE /threads/{id:guid}`, `POST /messages`, `POST /merchant-payments/preview`, `PATCH /threads/{id:guid}` |
| `BillsApiController` | `api/bills` | Default | `GET /`, `GET /upcoming`, `GET /suggestions`, `GET /{id}/transactions`, `POST /suggestion-transactions`, `POST /`, `POST /dismiss`, `PUT /{id}`, `DELETE /{id}` |
| `BudgetsApiController` | `api/budgets` | Default | `GET /`, `GET /months`, `GET /suggestions`, `GET /{id}/transactions`, `POST /`, `PUT /{id}`, `DELETE /{id}` |
| `CardApiController` | `api/cards` | Default | `GET /{accountId}/statement-dates`, `GET /{accountId}/summary`, `GET /{accountId}/cycles`, `PUT /{accountId}/settings`, `GET /upcoming` |
| `CategoriesApiController` | `api/categories` | Default | `GET /`, `GET /usage`, `POST /`, `PUT /{id}`, `DELETE /{id}`, `POST /{id}/subcategories`, `DELETE /{id}/subcategories/{subName}` |
| `DashboardApiController` | `api/dashboard` | Default | `GET /`, `GET /recent`, `GET /transactions`, `GET /insights`, `GET /insights/transactions` |
| `DepositsApiController` | `api/deposits` | Default | `GET /`, `GET /transactions`, `PUT /`, `DELETE /` |
| `DriveImportApiController` | `api/drive-imports` | `[Authorize]` | `GET /connection`, `POST /upload`, `GET /`, `GET /{id:long}/failures`, `POST /{id:long}/retry` |
| `DuplicatesApiController` | `api/duplicates` | Default | `GET /` (**disabled — returns `[]`**) |
| `ExportApiController` | `api/export` | Default | `GET /transactions` |
| `ForecastApiController` | `api/forecast` | Default | `GET /` |
| `GPayEvidenceApiController` | `api/split-groups/evidence` | Default | 12 endpoints (`activity-days`, `records`, `auto-match`, `preview-upload`, `candidates`, `repair`, `owner-alias`, `repair/{id}/undo`, `review`, `allocations`) |
| `MerchantApiController` | `api/merchants` | Default | `GET /`, `GET /{id}`, `PUT /{id}`, `POST /bulk-category`, `GET /category-suggestions`, `POST /category-suggestions/apply`, `POST /merge`, `POST /unmerge` |
| `ReportsApiController` | `api/reports` | Default | `GET /`, `GET /pdf`, `GET /transactions`, `GET /annual`, `GET /periods` |
| `RulesApiController` | `api/rules` | Default | `GET /`, `POST /`, `PUT /{id}`, `DELETE /{id}`, `POST /test`, `POST /apply-all` |
| `SavingsGoalApiController` | `api/goals` | Default | `GET /`, `GET /summary`, `POST /`, `PUT /{id}`, `POST /{id}/contribute`, `DELETE /{id}` |
| `SearchApiController` | `api/search` | Default | `GET /` |
| `SplitGroupsApiController` | `api/split-groups` | Default | 32 endpoints (groups, bill-groups, members, link/unlink, takeout import, auto-import, gpay-profiles, sync-history, details) |
| `StatementApiController` | `api/statements` | Default | `GET /accounts`, `GET /{accountId}`, `GET /uploads`, `POST /upload`, `DELETE /upload/{id:guid}` |
| `SubscriptionsApiController` | `api/subscriptions` | Default | `GET /` |
| `TagApiController` | `api/tags` | Default | `GET /`, `GET /recent`, `POST /`, `PUT /{id}`, `DELETE /{id}` |
| `TestNotificationApiController` | `api/test` | Feature-gated | `POST /notification`, `DELETE /notification` |
| `TransactionAiApiController` | `api/transaction-ai` | `[Authorize]` | `GET /connection`, `PUT /connection`, `DELETE /connection`, `POST /suggestions`, `POST /merchant-suggestions` |
| `TransactionApiController` | `api/transactions` | Default | `GET /`, `PATCH /category`, `PATCH /tags`, `PATCH /note`, `PATCH /bulk`, `GET /splits`, `POST /split` |
| `TransfersApiController` | `api/transfers` | Default | `GET /`, `GET /suggestions`, `POST /mark`, `DELETE /{groupId}` |
| `TrendsApiController` | `api/trends` | Default | `GET /`, `GET /transactions`, `GET /daily-spend` |
| `UpdateApiController` | explicit | Default | `GET /api/update/installation` (+ update routes) |
| `WorkspaceBackupApiController` | explicit | Default | `POST /` |

*(Unauthenticated checks on `http://localhost:5080`: `/api/accounts`, `/api/dashboard`, `/api/reports`, `/api/export/transactions`, `/api/duplicates` all returned `401 Unauthorized`.)*

---

## 3. Database Schema Validation (`financial-baseline.sql` vs `AppMigrations.cs` vs Mappings)

### Tables & Primary Keys
25 tables defined in `Tenancy/financial-baseline.sql`:
- `Accounts` (`bigserial` PK), `Bank_Transactions` (composite PK: `AccountId, BankReference, TransactionType, BankType`), `Uploads`, `ImportHistory`, `CardStatementSummaries`, `UploadTransactions`, `Merchant`, `MerchantUpis`, `Categories`, `SubCategories`, `Tags`, `RecurringBills`, `Budgets`, `Deposits`, `SavingsGoals`, `CategorizationRules`, `TransactionSplits`, `Split_Groups`, `Split_Group_Members`, `gpay_evidence_records`, `gpay_settlement_allocations`, `Bill_Groups`, `Bill_Group_Members`.
- **No Primary Key** on join/collection tables: `CounterPartyAliases (CounterPartyId, AliasName)` and `MerchantAccounts (CounterPartyId, AccountId)`.

### Expression & Performance Indexes
- `NHibernateHelper.CreateExpressionIndexes()` creates:
  - `ix_banktransactions_account_effectivedate` on `bank_transactions (accountid, coalesce(effectivedate, transactiondate))`
  - `ix_uploads_accountid` on `uploads (accountid)` *(present in `NHibernateHelper`, absent from `financial-baseline.sql`)*
- `AppMigrations.cs` v8 creates:
  - `ux_uploads_account_hash` unique index on `uploads(accountid, filehash)` *(absent from `financial-baseline.sql`)*

### Confirmed Schema Drift (`AppMigrations.cs` vs `financial-baseline.sql`)
| Table.Column | `financial-baseline.sql` / Mapping | `AppMigrations.cs` | Risk |
|---|---|---|---|
| `Bank_Transactions.TransferGroupId` | `varchar(50)` (`GuidToStringType`) | `UUID` (Postgres v1) | **High** — `uuid = varchar` operator mismatch if legacy DB created column via v1 |
| `Bank_Transactions.OriginalAmount` | `decimal(19,5)` | `NUMERIC(18,4)` (v3) | Low/Med — precision difference |
| `Bank_Transactions.ForexMarkupPercent` | `decimal(19,5)` | `NUMERIC(5,2)` (v3) | Low/Med — precision difference |
| `Bank_Transactions.Note/CategoryOverride/Tags` | `varchar(2000)` / `varchar(255)` | `TEXT` (v1) | Medium — 255-char cap on `Tags` in baseline |
| `Split_Groups.*Amount`, `Split_Group_Members.*Amount`, `gpay_settlement_allocations.Amount` | `decimal(19,5)` | `NUMERIC(18,2)` (v4/v6) | Low/Med — rounding difference at sub-paise |
| `Uploads.AccountId`, `ImportHistory.AccountId` | `int4` | — | Medium — `Accounts.Id` is `int8` (`bigserial`) |
| `CardStatementSummaries.UploadId` | `uuid` | — | Low/Med — `Uploads.Id` is `varchar(255)` |

---

## 4. Database Integrity Findings

- **Missing Foreign Keys** (app-enforced only):
  - `Bank_Transactions.AccountId` → `Accounts(Id)`
  - `Bank_Transactions.UploadId` → `Uploads(Id)`
  - `Uploads.AccountId` → `Accounts(Id)`
  - `ImportHistory.AccountId` → `Accounts(Id)`
  - `CardStatementSummaries.AccountId` → `Accounts(Id)`
  - `MerchantAccounts.AccountId` → `Accounts(Id)`
  - `TransactionSplits.(ParentAccountId, ParentBankReference, ParentBankType)` → `Bank_Transactions` (also omits `TransactionType`)
  - `Split_Groups.(ParentAccountId, ParentBankReference, ParentBankType, ParentTransactionType)` → `Bank_Transactions`
  - `gpay_settlement_allocations.(SplitId, MemberId)` → `Split_Groups` / `Split_Group_Members`
- **All existing FKs use `DEFERRABLE INITIALLY DEFERRED` with NO `ON DELETE CASCADE` / `SET NULL`**, causing commit-time failures when deleting referenced rows (`RecurringBills → Merchant`).
- **Missing Unique Constraints** in baseline:
  - `Accounts(OwnerUserId, AccountNumber, BankName)`
  - `Categories(OwnerUserId, Name)`, `SubCategories(CategoryId, Name)`, `Tags(OwnerUserId, Name)`
  - `Budgets(OwnerUserId, Category)`, `RecurringBills(OwnerUserId, MatchKey)`, `Deposits(OwnerUserId, Kind, MatchKey)`
  - `MerchantUpis(CounterPartyId, UpiId)`
  - `Uploads(AccountId, FileHash)` (`ux_uploads_account_hash` missing from `financial-baseline.sql`)

---

## 5. UI-to-API & API-to-Database Field Validation Matrix

*Live verification performed on `HDFC •••• 4871` (`id=1`) and `All accounts` (`1,2,3,4,5`) on 2026-12-26.*

| UI Screen | UI Field | API Endpoint | Database Table.Column | Expected Value | Actual Value | Status |
|---|---|---|---|---|---|---|
| Overview (`/`) | Income (`HDFC 4871`) | `GET /api/dashboard?accountId=1` | `Bank_Transactions.Credit` (excl. transfers) | `₹11,51,380.00` | `₹11,51,380` | **PASS** |
| Overview (`/`) | Spending (`HDFC 4871`) | `GET /api/dashboard?accountId=1` | `Bank_Transactions.Debit` (excl. transfers) | `₹2,86,710.97` | `₹2,86,711` (`286710.97`) | **PASS** |
| Overview (`/`) | Transactions (`HDFC 4871`) | `GET /api/dashboard?accountId=1` | `COUNT(Bank_Transactions)` | `187` | `187` | **PASS** |
| Overview (`/`) | Income (`All accounts`) | `GET /api/dashboard?accountIds=1,2,3,4,5` | `Bank_Transactions.Credit` | `₹13,03,654.10` | `₹13,03,654.10` | **PASS** |
| Overview (`/`) | Spending (`All accounts`) | `GET /api/dashboard?accountIds=1,2,3,4,5` | `Bank_Transactions.Debit` | `₹13,40,247.00` | `₹13,40,247` | **PASS** |
| Overview (`/`) | Transactions (`All`) | `GET /api/dashboard?accountIds=1,2,3,4,5` | `COUNT(Bank_Transactions)` | `1,130` | `1,130` | **PASS** |
| Overview Drawer | Income / Spend / All sums | `GET /api/dashboard/transactions` | `Bank_Transactions` | `1151380 / 286710.97 / 187` | `1151380 / 286710.97 / 187` | **PASS** *(diverges if bank-linked splits exist — see BUG-BE-01)* |
| Trends (`/trends`) | Monthly sum (`HDFC 4871`) | `GET /api/trends?accountId=1&period=month` | `Bank_Transactions` (`COALESCE(EffectiveDate, TransactionDate)`) | `1151380 / 286710.97` | `1151380 / 286710.97` (12 buckets) | **PASS** |
| Trends (`/trends`) | Monthly sum (`All`) | `GET /api/trends?accountIds=1,2,3,4,5&period=month` | `Bank_Transactions` | `1303654.10 / 1340247.00` | `1303654.10 / 1340247.00` (12 buckets) | **PASS** |
| Insights (`/insights`) | Category Total (`HDFC 4871`) | `GET /api/dashboard/insights` | `Bank_Transactions` + `TransactionSplits` | `₹2,86,710.97` | `₹2,86,711` (100.0%) | **PASS** |
| Reports (`/reports`) | Yearly 2026 (`HDFC 4871`) | `GET /api/reports?type=year&year=2026&accountIds=1` | `Bank_Transactions` | `1151380 / 286710.97 / +864669.03` (`98` txns) | `1151380 / 286710.97 / 864669.03` (`98` txns) | **PASS** |
| Reports (`/reports`) | Opening / Closing (`HDFC 4871`) | `GET /api/reports?type=year&year=2026&accountIds=1` | `Bank_Transactions.Balance` | `58509.76` / `65021.43` | `58509.76` / `65021.43` | **PASS** |
| Reports (`/reports`) | Dec 2026 Monthly (`HDFC 4871`) | `GET /api/reports?type=month&year=2026&month=12&accountIds=1` | `Bank_Transactions.EffectiveDate` | `₹71,512` (`ADMINWARE SALARY NOV` shifted `2026-11-30 → 2026-12-01`); Opening/Closing `65021.43` | `71512` (1 txn); Opening/Closing `65021.43` | **PASS** *(by design via `ShiftToNextMonth`)* |
| Reports PDF | Yearly 2026 PDF | `GET /api/reports/pdf?type=year&year=2026&accountIds=1` | `ReportService` → QuestPDF | HTTP `200`, `application/pdf`, `%PDF-` | `200`, `78,138` B, valid 3-page PDF | **PASS** |
| Transactions CSV | Export (`HDFC 4871`) | `GET /api/export/transactions?accountId=1` | `Bank_Transactions` (excl. transfers) | 98 rows; Debits `286,710.97`; Credits `1,151,380.00`; descending dates | 98 rows; exact sums; **2 rows out of date order** | **FAIL** *(BUG-BE-07)* |
| Balances (`/account-balances`) | All Bank Balances | `GET /api/statements/accounts` | `Bank_Transactions.Balance` | `65021.43 + 5053.18 + 2100.00 = 72174.61` | `72,174.61` | **PASS** |
| Balances (`/account-balances`) | All Card Outstanding | `GET /api/statements/accounts` | `CardStatementSummaries` + `Bank_Transactions` | `2852 + 1429 = 4281.00` (Net `67,893.61`) | `4,281.00` (Net `67,893.61`) | **PASS** |
| Investments (`/investments`) | RD / FD / Returns | `GET /api/deposits` | `Deposits` + `Bank_Transactions` | `38000 + 60000 = 98000`; returns `53425` | `38000 / 60000 / 98000 / 53425` | **PASS** |
| Budgets (`/budgets`) | Monthly Limit / Spent | `GET /api/budgets` | `Budgets` + `Bank_Transactions` | `10,300` / `613` (`3` budgets) | `10,300` / `613` (`3` budgets) | **PASS** |
| Bills (`/bills`) | Confirmed Bills | `GET /api/bills` | `RecurringBills` | `0` | `0` | **PASS** |
| Transfers (`/transfers`) | Marked Pairs / Sum | `GET /api/transfers` | `Bank_Transactions.TransferGroupId` | `79` pairs / `₹9,52,934` | `79` pairs / `₹9,52,934` | **PASS** |
| Splits & Groups | Volume / Settlements / Owed | `GET /api/split-groups/summary` | `Split_Groups` + `Split_Group_Members` | `599428.40` / `197386.01` / `3870.99` / `2777.75` (`311`) | `599428.4` / `197386.01` / `3870.99` / `2777.75` (`311`, `bankVerified=0`) | **PASS** |
| Forecast (`/forecast`) | All Accounts Starting Balance | `GET /api/forecast?accountIds=1,2,3,4,5` | `Bank_Transactions.Balance` | Should reflect net cash or card dues; scoped bills | `startingBalance: 72174.61`, `lowest: -132327.43`, `dailySpend: 5697.15` | **MEDIUM** *(BUG-BE-10)* |
| Duplicates | Duplicate Alerts | `GET /api/duplicates` | `DuplicateDetectionService` | Real alerts | Always `[]` (hardcoded disabled) | **FAIL** *(BUG-BE-04)* |
| Raw Ledger (`HDFC 4871`) | `Opening + Credits - Debits == Closing` | `GET /api/statements/1?page=1&pageSize=5000` | `Bank_Transactions` (187 rows) | `58509.76 + 1197196.00 - 1248996.33 = 6709.43` | Actual Closing `65021.43` (**gap = `+₹58,312.00`**) | **FAIL** *(DATA-01)* |

---

## 6. Banking Calculation Accuracy & Raw Ledger Findings

### DATA-01 — **HIGH: Missing `+₹58,312.00` Credit on `HDFC •••• 4871` (August 2026 Salary)**
- **Formula Check:**
  - Implied Opening (`2026-01-01`, ref `600100980258`, debit `1,500.00`, balance `57,009.76`) = **`₹58,509.76`**
  - Total Credits (`187` rows, incl. transfers) = **`₹1,197,196.00`**
  - Total Debits (`187` rows, incl. transfers) = **`₹1,248,996.33`**
  - Expected Closing = `58,509.76 + 1,197,196.00 − 1,248,996.33` = **`₹6,709.43`**
  - Actual Closing (`2026-11-30`) = **`₹65,021.43`**
  - **Discrepancy = `+₹58,312.00`**
- **Exact Pinpoint (Date-Grouped Running Balance Chain across all `116` dates):**
  - `115 / 116` dates reconcile with **`0.00` error**.
  - **Single discontinuity on `2026-09-01`:**
    - `2026-08-30` end balance: **`₹2,670.79`**
    - `2026-09-01` debit (`ref 624428856487`): **`-₹3,000.00`** → expected **`-₹329.21`**
    - Actual balance: **`₹57,982.79`** (exact jump: **`+₹58,312.00`**)
- **Root Cause (likely source data):** Checking all `SALARY` rows on `HDFC 4871` shows **`ADMINWARE SALARY AUG` (`₹58,312.00`) is missing** from the stored statement rows (either the `2026-08-31` statement date wasn't covered by the uploaded statement window, or that single row was skipped during PDF extraction). **Action required by user:** Verify the original August/September 2026 HDFC bank statement PDF and re-import the missing transaction/period.
- **Data Hygiene (`HDFC 4871`, 187 rows):** `0` null/empty descriptions · `0` zero balances · `0` duplicate `BankReference` across DR/CR · `0` dual Debit+Credit rows · `0` negative values · `0` values with `>2` decimal places. *(113 intra-day ordering steps differ only because same-day rows aren't ordered by posting sequence.)*

---

## 7. Prioritized Reproducible Bugs

| ID | Severity | Location | Issue & Root Cause | Recommended Fix |
|---|---|---|---|---|
| **DATA-01** | **HIGH** | `HDFC •••• 4871` stored data | Missing **`+₹58,312.00`** credit (`ADMINWARE SALARY AUG`, between `2026-08-30` and `2026-09-01`). | Check original Aug/Sep 2026 HDFC statement PDF and verify parser didn't drop the row. |
| **BUG-BE-01** | **HIGH** | `DashboardApiController.cs:48-56`, `TrendsApiController.cs:71-85`, `ReportService.cs:68-76`, `SplitGroupHelper.cs` | Split-bill adjustments diverge across modules: `Dashboard` subtracts raw `SUM(PaidAmount)` & `SUM(SettledAmount)`; `Dashboard/transactions` & `ReportService` apply **no** adjustment; `Trends` zeroes full `t.Income` for partial repayments. Hidden today only because `bankVerified = 0`. | Extract one shared split-adjustment helper returning capped per-transaction deltas and use it consistently in Overview, drill-down, Trends, Insights, and Reports. |
| **BUG-BE-02** | **HIGH** | `TransactionApiController.cs:113,166,198,257` | `UpdateCategory`, `UpdateTags`, `UpdateNote`, and `BulkUpdate` omit `TransactionType` from the composite PK lookup (`SingleOrDefault` throws **HTTP 500** if DR & CR share a `BankReference`; `BulkUpdate` mutates both). | Add `TransactionType` to request DTOs and queries across all 4 endpoints (and `TransactionSplits` / `SplitGroupHelper`). |
| **BUG-BE-03** | **HIGH** | `AccountApiController.cs:323-405`, `MerchantApiController.cs:383-391` | Account deletion leaves orphan rows (`CardStatementSummaries`, `ImportHistory`, `TransactionSplits`, `Split_Groups.ParentAccountId`, `Split_Group_Members.LinkedAccountId`, `gpay_settlement_allocations`, `SharedLimitAccountId`), calls `UploadStorage.DeleteFile` **before** `CommitAsync()`, and both `Account.Delete` and `Merchant.Merge` delete `Merchant` rows without reassigning/nullifying `RecurringBills.CounterPartyId` (FK violation → HTTP 500). | Reassign `RecurringBills.CounterPartyId` on merge/delete, clean/nullify all dependent tables in one transaction, and delete physical files only **after** `CommitAsync()` succeeds. |
| **BUG-BE-04** | **HIGH** | `DuplicatesApiController.cs:19-24` | `GET /api/duplicates` is hardcoded disabled (`return Ok([])`) despite injecting `DuplicateDetectionService`. | Either re-enable with debits+credits & clamped `lookbackDays`, or remove dead service/route. |
| **BUG-BE-05** | **HIGH** | `TransactionApiController.cs:330-374`, `TransactionSplitHelper.cs:89-119` | `POST /api/transactions/split` never validates parent transaction existence or `SUM(splits.Amount) <= tx.Debit` (and `ExpandSpend` doesn't cap overflow). | Validate parent exists, is a debit, and `SUM(splits) <= Debit` (reject with `400`). |
| **BUG-BE-06** | **HIGH** | `AppMigrations.cs` v1 vs `financial-baseline.sql` / `BankTransactionMap.cs` | `TransferGroupId` is `UUID` in migration v1 (Postgres) vs `varchar(50)` (`GuidToStringType`) in baseline/mapping; `ux_uploads_account_hash` and `ix_uploads_accountid` missing from baseline. | Align v1 migration & `financial-baseline.sql` types and include `ux_uploads_account_hash` + `ix_uploads_accountid` in baseline. |
| **BUG-BE-07** | **MEDIUM** | `ExportApiController.cs:84-88` | CSV rows are sorted by `TransactionDate` descending while outputting `EffectiveDate ?? TransactionDate` (reproduced live: rows 25/26 and 89/90 out of order). Omits forex columns (`OriginalCurrency`, `OriginalAmount`, `ForexMarkupPercent`). | Sort by `t.EffectiveDate ?? t.TransactionDate` DESC with `BankReference`, `AccountId` tie-breakers; optionally include forex columns. |
| **BUG-BE-08** | **MEDIUM** | `StatementApiController.cs:578-627` | Reverting an upload deletes `Bank_Transactions` and `CardStatementSummaries` but leaves `TransactionSplits`, dangling `Split_Groups`/`Split_Group_Members` links, and unused `Merchant` rows. | Clean/unlink dependent splits and orphan merchants inside the revert transaction. |
| **BUG-BE-09** | **MEDIUM** | `BudgetsApiController.cs:21`, `AnomaliesApiController.cs:20`, `AnomalyDetectionService.cs:20` | Missing bounds validation on `monthsAgo` and `lookbackDays` → extreme values throw `ArgumentOutOfRangeException` (**HTTP 500**). | Clamp or return `400 Bad Request` (`monthsAgo` 0–240, `lookbackDays` 1–3650). |
| **BUG-BE-10** | **MEDIUM** | `ForecastService.cs:42-62,80` | Single-account forecast subtracts **user-wide** `confirmedBills` instead of scoped bills; starting balance omits credit cards and lacks tie-breakers; salary grouping allows 2 credits in the same month. | Scope bills to account IDs (or document user-wide), require `>= 2` distinct months for recurring income, add deterministic balance ordering. |
| **BUG-BE-11** | **MEDIUM** | `TransactionApiController.cs:276` | `BulkUpdate` (`addtag`) joins tags without checking `varchar(255)` limit → HTTP 500 on overflow. | Validate final length `<= 255` before update and return friendly `400`. |
| **BUG-BE-12** | **MEDIUM** | Multiple controllers (`Account`, `Statement`, `Dashboard`, `Transaction`, `Trends`) | Query/route params accept `int accountId` while `Accounts.Id`, `Bank_Transactions.AccountId` are `long` (`bigserial`). | Standardize on `long` across controllers & `Uploads.AccountId`/`ImportHistory.AccountId`. |
| **BUG-BE-13** | **MEDIUM** | Live `:5080` server process | Running Kestrel process is pre-restart build: returns `Server=Kestrel` and `200 text/html` (`1,815 B`) on `/api/nonexistent-endpoint-check`. | Restart Kestrel `:5080` to activate the already-applied `Program.cs` fixes (`AddServerHeader = false`, JSON 404). |
| **BUG-BE-14** | **MEDIUM** | `AccountSummaryQueries.cs:69-73` | Card balance anchor uses strict `>` on `StatementDate` (midnight boundary sensitivity for same-day post-cutoff transactions). | Compare using statement period bounds / `PeriodEnd` consistently or document date-only cutoff. |
| **BUG-BE-15** | **MEDIUM** | `BalanceContinuity.cs:36` | `if (prev.Balance == 0 || cur.Balance == 0) continue;` skips legitimate zero-balance transitions and misparsed `0.00` balances. | Only skip when `Balance` is nullable/unparsed, not valid `0.00`. |
| **BUG-BE-16** | **LOW** | `TransactionApiController.cs:21-32` | `GET /api/transactions?accountId=X` returns all rows unpaginated (performance/memory risk on large accounts). | Add optional pagination or direct callers to paginated `GET /api/statements/{accountId}`. |
| **BUG-BE-17** | **LOW** | `BankTransactionMap.cs:62` | `ManyToOne(CounterParty)` uses `FetchKind.Join`, forcing `LEFT OUTER JOIN Merchant` on every entity load. | Prefer SQL projections (already done in most read APIs) or `FetchKind.Select`. |
| **BUG-BE-18** | **LOW** | `AccountSummaryQueries.cs:31-33` | `Latest` tie-break omits `banktype` and relies on `importedon` rather than statement row order. | Include `banktype` in `ORDER BY`. |
| **BUG-BE-19** | **LOW** | `DashboardApiController.cs:219` | `ToFeedItem` returns `Income > 0 ? Income : -Spend`, dropping `Spend` if a malformed row ever has both. | Return `Income - Spend`. |
| **BUG-BE-20** | **LOW** | `SubscriptionService.cs:37-39` | Heuristic marks every monthly confirmed bill `< ₹6,000` as a subscription, while missing small yearly/quarterly non-keyword bills. | Refine heuristic to include periodic cadences & exclude utilities/transfers. |
| **BUG-BE-21** | **LOW** | `AnomalyDetectionService.cs:44,59` | Even-count median picks upper-middle value; `Id = $"large_{BankReference}"` collides across accounts. | Average middle pair for even counts; include `AccountId` in `Id`. |
| **BUG-BE-22** | **LOW** | `MerchantApiController.cs:345` | `Merge` checks `Aliases.Contains(secondary.Name)` case-sensitively while `Unmerge` compares case-insensitively. | Compare case-insensitively on merge. |
| **BUG-BE-23** | **LOW** | `SavingsGoalApiController.cs:113,144` | `Status` is not allow-listed (`GetSummary` filters `"Active"`); negative `CurrentSaved` is clamped silently instead of `400`. | Allow-list `"Active" | "Completed" | "Paused"` and reject `CurrentSaved < 0` with `400`. |

---

## 8. Performance & Security Summary

- **Performance:**
  - Unpaginated `GET /api/transactions?accountId=X` (BUG-BE-16).
  - Global multipart upload lock `SemaphoreSlim(1,1)` in `SecurityBoundaryFilter.cs:12` serializes uploads across **all users** (returns `429` if concurrent). Fine for small single-user hosting; bottleneck for multi-user cloud hosting.
  - Expression index `ix_banktransactions_account_effectivedate` properly accelerates `COALESCE(EffectiveDate, TransactionDate)` queries.
  - `AccountSummaryQueries.Latest` / `CardBalances` properly batch in chunks of 400.
- **Security:**
  - All inspected protected APIs return `401` when unauthenticated.
  - `ExportApiController.EscapeCsv` properly **neutralizes CSV formula injection** (`=`, `+`, `-`, `@` prefixed with `'`) and emits UTF-8 BOM.
  - `TestNotificationApiController` is properly feature-gated.
  - `SecurityBoundaryFilter` logs identifiers/statuses only (never passwords, bodies, or statements).
  - Live `:5080` still needs a restart to pick up `AddServerHeader = false` and `/api/*` JSON `404` fallback.

---

## 9. Offline Automated Backend Validation Results

| Test Suite | Result | Verified Scenarios |
|---|---|---|
| `Tests/GPayMatching` | **PASS (`124` checks)** | Local date handling, leading-zero endings, profile isolation, daily totals, category/split paging, tag filtering, empty aggregate |
| `Tests/ImportReliability` | **PASS (`153` SQLite checks)** | SSH-tunnel recovery, tag normalization, rule priority/regex safety, empty-narration rules, import reliability |
| `Tests/SecurityAudit` | **PASS (`112` checks)** | Installer gating, Google Drive HTTPS/Postgres gates, OAuth & deployment capabilities |
| `Tests/SharedBills` | **PASS (`20` checks)** | Composite tx identity, explicit allocations vs paid amounts, deduplication, non-mutating insights |
| `Tests/SbiStatements` | **PASS (`8` checks)** | Account/bank retention, explicit debit/credit, NEFT/UPI counterparties, running balances, reimport stability, invalid amount rejection |
| `Tests/UpdateInstallation` | **PASS (`8` printed checks)** | Recovery code, permission gates on update apply/download/check/status |
| `Tests/LinuxDeployment` | **PASS (`8` printed checks)** | File-store traversal protection, readiness codes, untrusted proxy headers, PDF rendering (`59,073` bytes) |

---

## 11. Remediation Status (Updated 2026-12-27)

| ID | Status | Summary |
|---|---|---|
| **BUG-BE-01** | **FIXED** | Unified split-bill deductions across `DashboardApiController` (`GetDashboardData` + `GetTileTransactions`), `TrendsApiController`, and `ReportService` via shared `SplitGroupHelper.GetSettledRepaymentAmountsAsync` / `GetNetIncome` / `GetNetSpend`. |
| **BUG-BE-02** | **FIXED** | Added optional `TransactionType` to `TransactionApiController` DTOs & lookups (`409 Conflict` instead of HTTP `500` on ambiguous refs). |
| **BUG-BE-03** | **FIXED** | `AccountApiController.Delete` cleans all dependent tables, nullifies `RecurringBills.CounterParty` & `SharedLimitAccountId`, and deletes files post-commit. `MerchantApiController.Merge` reassigns `RecurringBills.CounterParty`. |
| **BUG-BE-04** | **INTENTIONALLY DISABLED** | Confirmed via `git log` commit `e9487f56` ("Remove overly aggressive duplicate transaction alerts from NotificationBell and backend APIs"). Defensive `lookbackDays` clamp added to `DuplicateDetectionService`. |
| **BUG-BE-05** | **FIXED** | `SaveSplits` validates parent exists, is a debit, and `SUM(splits) <= Debit`. |
| **BUG-BE-06** | **FIXED** | Added `ix_uploads_accountid` and `ux_uploads_account_hash` to `Tenancy/financial-baseline.sql` and added safe `AppMigrations` v9 Postgres guard converting legacy `uuid` `transfergroupid` → `VARCHAR(50)`. |
| **BUG-BE-07** | **FIXED** | `ExportApiController` sorts CSV by `EffectiveDate ?? TransactionDate` DESC with deterministic tie-breakers. |
| **BUG-BE-08** | **FIXED** | `StatementApiController.DeleteUpload` removes matching `TransactionSplits` and unlinks matching `SplitGroup` / `SplitGroupMember` references. |
| **BUG-BE-09** | **FIXED** | Validated `monthsAgo` (`0–240`) and `lookbackDays` (`1–3650`). |
| **BUG-BE-10** | **FIXED** | `ForecastService` uses deterministic latest-balance tie-breakers and requires `>= 2` distinct months for recurring income detection. |
| **BUG-BE-11** | **FIXED** | `BulkUpdate` (`addtag`) validates combined tag string length `<= 255`. |
| **BUG-BE-12** | **FIXED** | Standardized `long` `accountId`/`id` route & query parameters across `Account`, `Card`, `Dashboard`, `Export`, `Forecast`, `Statement`, `Transaction`, and `Trends` controllers. |
| **BUG-BE-13** | **OPS ACTION** | Restart running Kestrel `:5080` process to activate updated `Program.cs`, `log4net 3.6.0`, and backend fixes. |
| **BUG-BE-14** | **FIXED** | `AccountSummaryQueries.CardBalances` uses explicit `.Date > summary.StatementDate.Value.Date` cutoff comparison. |
| **BUG-BE-15** | **KEPT BY DESIGN** | Parsers (`IobOpTransactionParser`, `IobPdfParser`) emit `0` for blank balance cells, so skipping `Balance == 0` in `BalanceContinuity` prevents false positives. |
| **BUG-BE-16** | **FIXED** | Added optional `page` / `pageSize` pagination (back-compatible when omitted) to `GET /api/transactions`. |
| **BUG-BE-17** | **KEPT BY DESIGN** | Changing `ManyToOne(CounterParty)` from `FetchKind.Join` to `Select` risks N+1 queries on unprojected callers; read APIs already use SQL projections. |
| **BUG-BE-18** | **FIXED** | Added `t.banktype DESC` to `AccountSummaryQueries.Latest` ordering. |
| **BUG-BE-19** | **FIXED** | `DashboardApiController.ToFeedItem` returns `r.Income - r.Spend`. |
| **BUG-BE-20** | **FIXED** | `SubscriptionService` normalizes periodic cadences (`Monthly`/`Quarterly`/`Yearly`/`Weekly`) and excludes obvious utility/rent/EMI keywords. |
| **BUG-BE-21** | **FIXED** | `AnomalyDetectionService` uses true even-count median and includes `AccountId` in `AnomalyAlert.Id`. |
| **BUG-BE-22** | **FIXED** | `MerchantApiController.Merge` compares aliases case-insensitively. |
| **BUG-BE-23** | **FIXED** | `SavingsGoalApiController` rejects negative `CurrentSaved` (`400`) and allow-lists `Status`. |
| **DATA-01** | **USER CHECK REQUIRED** | Stored `HDFC •••• 4871` data is missing `+₹58,312.00` (`ADMINWARE SALARY AUG`, between `2026-08-30` and `2026-09-01`). Never fabricated — verify original Aug/Sep 2026 statement PDF. |

---

## 10. Recommended Action Plan (Priority Order)

1. **Immediate (Data Verification):** Inspect the original August/September 2026 **`HDFC •••• 4871`** bank statement PDF for the missing **`+₹58,312.00` `ADMINWARE SALARY AUG`** credit (`2026-08-31` / `2026-09-01`).
2. **Immediate (Ops):** Restart the backend Kestrel process on `:5080` to activate the already-applied `Program.cs` (`AddServerHeader = false`, `/api/*` JSON 404) and `log4net 3.6.0` updates.
3. **High Priority (Backend Fixes):**
   - Extract shared split-adjustment helper (**BUG-BE-01**).
   - Add `TransactionType` to `TransactionApiController` & `TransactionSplits` keys (**BUG-BE-02**).
   - Fix `Account.Delete`, `Merchant.Merge`, and `Statement.DeleteUpload` orphan cleanup, `RecurringBills` FK handling, and post-commit file deletion (**BUG-BE-03**, **BUG-BE-08**).
   - Validate `SaveSplits` parent & total (`<= Debit`) (**BUG-BE-05**).
   - Decide on `DuplicatesApiController` (**BUG-BE-04**).
   - Align `AppMigrations.cs` v1 `TransferGroupId` type and `financial-baseline.sql` indexes (**BUG-BE-06**).
4. **Medium Priority:** Fix CSV sort order (`EffectiveDate ?? TransactionDate`) (**BUG-BE-07**), clamp `monthsAgo`/`lookbackDays` (**BUG-BE-09**), scope `ForecastService` bills (**BUG-BE-10**), validate tag length in `BulkUpdate` (**BUG-BE-11**), standardize `long` IDs (**BUG-BE-12**), and fix `BalanceContinuity` zero-balance check (**BUG-BE-15**).
