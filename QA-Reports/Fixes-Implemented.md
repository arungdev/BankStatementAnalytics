# Fixes Implemented

**Date:** 2027-01-02

## 1. IOB Charge Reversal Credit Parser Bug (`BUG-001` — HIGH)
- **File:** `BankStatementAnalytics/Services/Parser/IobOpTransactionParser.cs`
- **Root Cause:** Remarks containing `"CHRGS"` or `"SMS ALERT"` unconditionally forced `tx.TransactionType = "DR"` and `counterPartyName = "IOB CHARGES"`, flipping reversal credits (e.g., `EXCS REV CHRGS- SMS ALERT APR TO JUN 202`, `₹19.77` on `2026-08-09`) into debits (`+₹39.54` ledger drift on `IOB •••• 7720`).
- **Fix:** Detects `\b(REV|REVERSAL|REFUND)\b` (case-insensitive) to set `CR` / `IOB REFUND`, and preserves explicit column-derived `CR` even without those keywords; normal charges remain `DR` / `IOB CHARGES`.
- **Regression Tests Added:** 3 checks in `Tests/ImportReliability/Program.cs` (reversal stays `CR` -> `IOB REFUND`; normal SMS charge stays `DR`; explicit credit column for `SMS ALERT` is preserved as `CR`).
- **Live Data Note:** Existing stored row `GENE52595138734` (`2026-08-09`, `IOB •••• 7720`) requires re-importing the affected statement (or updating the row) against a restarted backend with this fix.

## 2. Latent Split-Group Offset Consistency (`BUG-003` — MEDIUM)
- **Files:**
  - `BankStatementAnalytics/Services/ReportService.cs`
  - `BankStatementAnalytics/Controllers/Api/TrendsApiController.cs`
  - `BankStatementAnalytics/Controllers/Api/DashboardApiController.cs`
  - `BankStatementAnalytics/Services/InsightTransactionPaging.cs`
- **Root Cause:** `Overview`, `Trends`, and `Reports` summary tiles deducted `SplitGroupHelper` offsets for bank-linked splits/repayments, whereas `ReportService.ByCategory`, `ReportService.TopMerchants`, `ReportService.GetTransactionsAsync`, `TrendsApiController.GetTrendTransactions`, `DashboardApiController.GetInsights`, and `InsightTransactionPaging.ReadAsync` summed raw `Debit`/`Credit`.
- **Fix:** Applied `SplitGroupHelper.GetNetSpend` / `GetNetIncome` consistently across all 4 files (retaining raw amounts on `TrendsApiController.GetTrendTransactions` only when `includeTransfers=true` for per-bar raw ledger drill-down, and making `parentOffsets` optional in `InsightTransactionPaging.ReadAsync` for backward compatibility).

## 3. Native `window.prompt()` Replacement (`BUG-006` — LOW)
- **File:** `Client/src/pages/Merchants.jsx`
- **Root Cause:** `handleAddCategory` and `handleAddSubCategory` used browser `window.prompt()` instead of the app's modal system.
- **Fix:** Replaced both calls with an accessible `@common/client` `<Modal>` form containing an explicit `<label>`, `autoFocus` text input, `role="alert"` inline validation/error message, and `Cancel` / `Add` buttons.
