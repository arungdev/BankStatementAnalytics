# Functional & Data Accuracy Testing Report

**Audit Date:** 2027-01-02  
**Mode:** Strictly read-only on live `http://localhost:5080/` (`GET` requests only; zero user records created/modified/deleted) + automated unit/integration/Playwright tests.

## 1. Live Cross-Page Reconciliation (All Accounts: `1,2,3,4,5`)

| Screen / Endpoint | Income | Spending | Net / Total | Result |
|---|---:|---:|---:|---|
| Overview (`/api/dashboard?accountIds=1,2,3,4,5`) | `₹13,03,654.10` | `₹13,40,247.00` | `1,130` tx (incl. transfers) | **PASS** |
| Overview Drawer (`/api/dashboard/transactions`) | `₹13,03,654.10` (`267` tx) | `₹13,40,247.00` (`682` tx) | `1,130` (`kind=all`) | **PASS** |
| Trends (`/api/trends?period=month`) | `₹13,03,654.10` | `₹13,40,247.00` | `12` months (`2026`) | **PASS** |
| Reports 2026 (`/api/reports?type=year&year=2026`) | `₹13,03,654.10` | `₹13,40,247.00` | `−₹36,592.90` (`949` non-transfer) | **PASS** |
| Reports PDF 2026 (`/api/reports/pdf`) | `₹13,03,654` | `₹13,40,247` | `−₹36,593` (`109,196` B, 6 pp.) | **PASS** |
| Insights (`HDFC 4871`, 9 categories) | — | `₹2,86,710.97` | `68` spend tx | **PASS** |
| Transfers (`/api/transfers`) | — | — | `79` marked pairs (`₹9,52,934.00`), `13` suggested | **PASS** |
| Splits & Groups (`/splits`, `/group-expenses`) | — | — | `311` items, `₹5,99,428.40` total, `₹1,07,200.38` share, `₹1,97,386.01` repaid (`₹0.00` bank-verified), `₹3,870.99` to collect, `₹2,777.75` owed | **PASS** |
| Investments (`/api/deposits`) | — | — | `₹98,000` invested (`4` RDs `₹38,000`, `1` FD `₹60,000`, returns `₹53,425`) | **PASS** |
| Budgets (`/api/budgets`, Jan 2027) | — | `₹0` (no 2027 tx) | `₹10,300` limit across 3 categories | **PASS** |
| Bills / Goals / Duplicates | — | — | Bills: `0` (`6` suggested), Goals: `0`, Duplicates: `[]` (disabled) | **PASS** |

## 2. Per-Account Totals & CSV Exports

| Account | Total Tx | Non-Transfer Tx | CSV Rows | Income | Spending | Closing Balance |
|---|---:|---:|---:|---:|---:|---:|
| `HDFC •••• 4871` | 187 | 98 | 98 (`17,111` B) | `₹11,51,380.00` | `₹2,86,710.97` | `₹65,021.43` |
| `IOB •••• 7720` | 796 | 718 | 718 (`153,858` B) | `₹1,29,567.28` | `₹9,85,742.17` | `₹4,385.36` |
| `HDFC CC •••• 1252` | 58 | 53 | 53 (`8,243` B) | `₹22,706.82` | `₹50,923.65` | — |
| `HDFC CC •••• 5216` | 87 | 80 | 80 (`17,140` B) | `₹0.00` | `₹16,870.21` | — |
| `SBI •••• 0201` | 2 | 0 | 0 (`148` B, BOM+header) | `₹0.00` | `₹0.00` | `₹2,100.00` |

## 3. Raw Bank Ledger Verification (Chronological Date-Grouped Chain)
- **HDFC •••• 4871:** Implied Opening `₹58,509.76` + CR `₹11,97,196.00` − DR `₹12,48,996.33` = `₹6,709.43` vs Closing `₹65,021.43` (**Delta `+₹58,312.00`** on `2026-09-01` — missing August salary credit).
- **IOB •••• 7720:** Opening `₹96.76` + CR `₹10,34,585.28` − DR `₹10,31,658.17` = `₹3,023.87` vs Closing `₹4,385.36` (**Delta `+₹1,361.49`**):
  1. `2026-08-09`: **`+₹39.54`** — parser bug (`GENE52595138734`, `EXCS REV CHRGS- SMS ALERT APR TO JUN 202`, `₹19.77` reversal credit parsed as debit). **Code bug fixed.**
  2. `2026-09-01`: **`+₹1,320.95`** — missing credit/rows between `2026-08-31` and `2026-09-01`.
  3. `2026-10-01`: **`+₹1.00`** — missing `₹1.00` credit between `2026-09-30` and `2026-10-01`.
- **SBI •••• 0201:** Opening `₹0.00` + CR `₹2,100.00` − DR `₹0.00` = Closing `₹2,100.00` (**Delta `₹0.00`**).

## 4. Hygiene Checks
- **HDFC 4871:** `0` empty descriptions, `0` zero balances, `0` negative values, `0` >2-decimal values, `0` duplicate references.
- **IOB 7720:** `0` empty descriptions, `0` zero balances, `0` negative values, `0` >2-decimal values; `1` shared `bankReference` across DR/CR (`UPI129052879402`: debit `₹1,000` IRCTC + credit `₹1,000` refund — valid under composite PK).

## 5. Untested / Blocked Live Workflows
- Live PDF/CSV/TXT upload, live backup restore, live Google OAuth login, live Google Drive import, live Gemini AI chat (require external credentials or would modify live data).
- Programmatic full-file Debit/Credit sum of `IOB 7720` CSV (`153,858` B) was not re-summed after confirming its 718 non-transfer row count.
