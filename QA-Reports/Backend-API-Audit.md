# Backend & API Audit Report

**Audit Date:** 2027-01-02  
**Host:** `http://localhost:5080/` (ASP.NET Core 10, Kestrel)

## 1. Security & Routing Checks
| Endpoint | Unauthenticated | Authenticated | Notes |
|---|---|---|---|
| `/api/auth/status` | `200 JSON` | `200 JSON` | Reports auth state cleanly |
| `/api/auth/options` | `200 JSON` | `200 JSON` | `allowRegistration: true`, `google: false`, `googleDriveUpload: false` |
| `/api/accounts` | `401` | `200` | Auth enforced |
| `/api/dashboard` | `401` | `200` (empty body w/o params) | Returns `Ok(null)` when no accounts resolved |
| `/api/dashboard/insights` | `401` | `400` w/o `accountIds` | Validation enforced |
| `/api/reports` & `/api/reports/pdf` | `401` | `400` w/o `accountIds` | Validation enforced; PDF returns `application/pdf` (`%PDF-`) |
| `/api/export/transactions` | `401` | `200 text/csv; charset=utf-8` | UTF-8 BOM, formula-injection escaping (`=+-@`), non-increasing dates |
| `/api/duplicates` | `401` | `200 []` | Intentionally disabled |
| `/api/does-not-exist` | `401` | `404 JSON` | `{"message":"API endpoint not found."}` — prevents unauth probing |

## 2. Backend Defects Found & Fixed
1. **Parser Bug (`IobOpTransactionParser.cs:338-343`) — HIGH:** Blindly forced `TransactionType = "DR"` on remarks containing `"CHRGS"` or `"SMS ALERT"`, misclassifying reversal credits (`EXCS REV CHRGS- SMS ALERT`) as debits (`2 × 19.77 = ₹39.54` ledger drift on `IOB 7720`). **Fixed** with reversal detection and preservation of explicit column direction; regression tests added in `Tests/ImportReliability/Program.cs`.
2. **Latent `SplitGroupHelper` Offset Divergence — MEDIUM:** `ReportService.BuildAsync` (`ByCategory`, `TopMerchants`), `ReportService.GetTransactionsAsync`, `TrendsApiController.GetTrendTransactions`, `DashboardApiController.GetInsights`, and `InsightTransactionPaging.ReadAsync` summed raw `Debit`/`Credit` instead of subtracting `SplitGroupHelper` offsets like `Overview`, `Trends`, and `Reports` summary tiles do. (Currently `₹0.00` impact because `bankVerified = 0`, but would diverge once bank transactions are linked to splits.) **Fixed** across all 4 files.

## 3. Code Quality Checks
- `SingleOrDefault` calls reviewed across controllers/services: none operate unsafely on `BankTransaction` composite keys without `TransactionType`.
- `TestNotificationApiController` is properly gated with `[RequiresDeploymentFeature(DeploymentFeature.NotificationFixture)]`.
- `FormOptions.MemoryBufferThreshold = 51_000_000` intentionally preserved per repo contract (keeps plaintext statements off OS temp disk).
- `GET /api/statements/accounts` returns `balanceLabel: "Outstanding"` vs `"Balance"` instead of an `isCreditCard` boolean (informational; frontend uses `bankName === 'HDFCCreditCard'`).
