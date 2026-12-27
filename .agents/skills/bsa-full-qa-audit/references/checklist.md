# Full QA, Backend & Data Audit Checklist

## 1. Cross-Page Reconciliation Matrix

Every row below should be verified read-only via authenticated `GET` requests and matched against the UI:

| Screen | Endpoint(s) | Verify |
|---|---|---|
| Overview (`/`) | `GET /api/dashboard?accountId=<id>` and `?accountIds=<all>` | `totalIncome`, `totalSpends`, `totalTransactions`, `topMerchants` descending |
| Overview Drawer | `GET /api/dashboard/transactions?kind=all\|income\|spend` | Footer `credits`, `debits`, `total` match Overview tiles (watch for bank-linked split offset divergence) |
| Trends (`/trends`) | `GET /api/trends?period=month` | Sum of monthly `income` / `spend` buckets matches Overview |
| Insights (`/insights`) | `GET /api/dashboard/insights` | Category sum matches Spending (`100.0%`); Top-20 merchant sum matches table |
| Reports (`/reports`) | `GET /api/reports?type=year\|month&year=YYYY&month=M&accountIds=...` | Income/spend/net, `openingBalance`, `closingBalance`; verify shifted salary rows via `/api/reports/transactions` |
| Reports PDF | `GET /api/reports/pdf?type=year&year=YYYY&accountIds=...` | HTTP `200`, `application/pdf`, valid `%PDF-` header |
| CSV Export | `GET /api/export/transactions?accountId=<id>` | Row count matches non-transfer count; sums match Reports; UTF-8 BOM; formula escaping; exported `Date` column strictly non-increasing |
| Account Balances | `GET /api/statements/accounts` | `Sum(bank balances) − Sum(card outstanding) = Net` |
| Investments | `GET /api/deposits` | Active/Closed RDs + FDs = `totalInvested`; returns match Yearly Report |
| Budgets | `GET /api/budgets` | `Limit − Spent = Remaining` |
| Bills | `GET /api/bills` | `Due soon` count matches sidebar badge |
| Transfers | `GET /api/transfers`, `/suggestions` | Sum of marked pair cards matches `Amount excluded` |
| Splits & Groups | `GET /api/split-groups/summary` | Volume, item count, settlements, `toCollect`, `owedByMe` match across `/splits`, `/group-expenses`, and Settings GPay summary |
| Forecast | `GET /api/forecast?accountIds=...` | Check `startingBalance` (bank vs credit card), bill scoping, distinct-month income detection |
| Duplicates | `GET /api/duplicates` | Note if intentionally disabled (`[]`) |

## 2. Raw Ledger Verification

For each bank account (not credit cards), query `GET /api/statements/<accountId>?page=1&pageSize=5000`:

1. Implied opening balance from earliest transaction: `first.Balance − first.Credit + first.Debit`.
2. Verify `Implied Opening + Sum(Credits) − Sum(Debits) == Latest Closing Balance`.
3. Group rows by `TransactionDate` (ascending) and check `prevDayEndBalance + dayCredits − dayDebits == curDayEndBalance` (tolerance `₹0.01`). Report every discontinuity date and exact delta.
4. Check hygiene counts:
   - Null/empty `Description`
   - Zero `Balance`
   - Duplicate `BankReference` across `DR` / `CR`
   - Both `Debit > 0` and `Credit > 0`
   - Negative `Debit`, `Credit`, or `Balance`
   - Values with `> 2` decimal places

## 3. Backend & Database Audit Checks

- **Composite PK consistency:** `Bank_Transactions` PK is `(AccountId, BankReference, TransactionType, BankType)`. Confirm mutating endpoints (`UpdateCategory`, `UpdateTags`, `UpdateNote`, `BulkUpdate`, `SaveSplits`) respect `TransactionType` and don't crash on `SingleOrDefault`.
- **Orphan / FK safety:**
  - `Account.Delete`: cleans `CardStatementSummaries`, `ImportHistory`, `TransactionSplits`, `gpay_settlement_allocations`, nullifies `SplitGroup.Parent*`, `SplitGroupMember.Linked*`, `Accounts.SharedLimitAccountId`, `RecurringBills.CounterParty`; deletes files only **after** `CommitAsync()`.
  - `Merchant.Merge`: reassigns `RecurringBills.CounterParty` before deleting `secondary`; compares aliases case-insensitively.
  - `Statement.DeleteUpload`: cleans matching `TransactionSplits` and unlinks `SplitGroup` / `SplitGroupMember` references.
- **Input validation:** `monthsAgo` (`0–240`), `lookbackDays` (`1–3650`), `SaveSplits` parent & `SUM(splits) <= Debit`, `BulkUpdate` `Tags` length `<= 255`, `SavingsGoal` non-negative `CurrentSaved` and allow-listed `Status`.
- **Schema drift:** Compare `Tenancy/financial-baseline.sql`, `Migrations/AppMigrations.cs`, and `Mappping/*.cs` for column types, lengths, precision, missing FKs, missing unique constraints, and missing indexes (`ix_uploads_accountid`, `ux_uploads_account_hash`, `ix_banktransactions_account_effectivedate`).
- **Native dialogs & UI hygiene:** Verify `0` remaining `alert()` / `window.confirm()` calls in `Client/src/` (use `notify()` and `<ConfirmDialog>`).
- **Security:** `npm audit --omit=dev`, `dotnet list BankStatementAnalytics package --vulnerable --include-transitive`, unauthenticated `401` checks, CSV formula-injection neutralization, `TestNotificationApiController` feature gate, `AddServerHeader = false`, `/api/*` JSON `404`.
