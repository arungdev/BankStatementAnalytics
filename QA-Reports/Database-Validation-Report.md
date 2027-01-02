# Database Validation Report

**Audit Date:** 2027-01-02  
**Scope:** Static schema validation across `Tenancy/financial-baseline.sql`, `Migrations/AppMigrations.cs`, and `Mappping/*.cs` + live ledger API inspection.

> **Transparency Note:** Direct SQL access to the live embedded PostgreSQL instance was intentionally not performed (no credentials read or bypassed). `Tests/SchemaTenancy` requires a disposable PostgreSQL 16 container and was not run in this environment.

## 1. Schema Summary
- **Baseline tables (`financial-baseline.sql`):** 25 tables
- **NHibernate mappings (`Mappping/`):** 23 mapping files (note intentional triple-`p` directory name)
- **Migrations (`AppMigrations.cs`):** Versions 1 through 9
- **Composite PK:** `Bank_Transactions (AccountId, BankReference, TransactionType, BankType)` — correctly preserves distinct `DR`/`CR` rows sharing a `BankReference` (verified live on `IOB 7720` `UPI129052879402`).

## 2. Schema & Migration Findings
| Finding | Details | Severity |
|---|---|---|
| `TransferGroupId` legacy drift | Migration v1 created `UUID` on Postgres; v9 aligns legacy Postgres `uuid` columns to `VARCHAR(50)` to match `financial-baseline.sql` and NHibernate `GuidToStringType` | **Resolved by v9** |
| Missing FKs (app-enforced) | `Bank_Transactions.AccountId/UploadId`, `Uploads.AccountId`, `ImportHistory.AccountId`, `CardStatementSummaries.AccountId`, `MerchantAccounts.AccountId`, `TransactionSplits`, `Split_Groups`, `gpay_settlement_allocations` rely on application-level cleanup | **MEDIUM** |
| `int4` vs `int8` AccountId | `Uploads.AccountId` and `ImportHistory.AccountId` use `int4` while `Accounts.Id` is `bigserial` (`int8`) | **LOW/MEDIUM** |
| `CardStatementSummaries.UploadId` | Typed `uuid` while `Uploads.Id` is `varchar(255)` | **LOW/MEDIUM** |
| Precision differences | Baseline uses `decimal(19,5)`; migrations v3/v4/v6 use `NUMERIC(18,4)`, `NUMERIC(5,2)`, or `NUMERIC(18,2)` | **LOW** |
| Join tables without PK | `CounterPartyAliases` and `MerchantAccounts` have indexes/FKs but no primary key | **LOW** |
| `ux_uploads_account_hash` & `ix_uploads_accountid` | Present in `financial-baseline.sql` (lines 139–141) and `AppMigrations.cs` v8 | **PASS** |

## 3. Live Data Reconciliation
See [Functional-Testing-Report.md](./Functional-Testing-Report.md) for the exact per-account ledger checks (`HDFC 4871` `+₹58,312.00`, `IOB 7720` `+₹39.54` / `+₹1,320.95` / `+₹1.00`, `SBI 0201` `₹0.00`).
