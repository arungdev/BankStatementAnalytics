# Security & Accessibility Audit Report

**Audit Date:** 2027-01-02  
**Target:** `http://localhost:5080/` + repository source code

## 1. Security Headers (`http://localhost:5080/`)
| Header | Value | Status |
|---|---|---|
| `Server` | *(suppressed / empty)* | **PASS** |
| `X-Content-Type-Options` | `nosniff` | **PASS** |
| `X-Frame-Options` | `DENY` | **PASS** |
| `Referrer-Policy` | `same-origin` | **PASS** |
| `Content-Security-Policy` | `default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'` | **PASS** |
| `Strict-Transport-Security` | *(absent on HTTP localhost)* | Expected for HTTP |
| `Permissions-Policy` | *(absent)* | **LOW** (recommended addition) |

## 2. Authentication, Authorization & Boundary Checks
- **Unauthenticated API calls:** All 13 tested endpoints (including `/api/does-not-exist`) returned `401 Unauthorized`.
- **Authenticated unknown API route:** `/api/does-not-exist` returned `404` JSON (`{"message":"API endpoint not found."}`).
- **Automated security suite (`Tests/SecurityAudit`):** **112/112 checks PASS** covering auth, OAuth, deployment capability gates, and tenant/workspace boundaries.
- **CSV injection protection (`ExportApiController.cs:145-153`):** Prefixes leading `=`, `+`, `-`, `@` (after `TrimStart()`) with `'`.
- **Saved statement passwords:** Protected via `StatementPasswordProtector` (Data Protection keys under `Uploads/.statement-keys`), omitted from JSON serialization.
- **Plaintext statement buffering:** `FormOptions.MemoryBufferThreshold = 51_000_000` keeps uploads off OS temp disk (intentional).

## 3. Dependency Vulnerability Scans
- **Frontend (`npm audit --omit=dev` in `Client/`):** **0 vulnerabilities** (`info: 0, low: 0, moderate: 0, high: 0, critical: 0`).
- **Backend (`dotnet list BankStatementAnalytics package --vulnerable --include-transitive`):** **0 vulnerable packages** (`log4net` resolved to `3.6.0`).
- **Stale cache note:** Running `dotnet run --no-restore` on `Tests/SbiStatements` and `Tests/LinuxDeployment` emitted `NU1902` warnings for an older cached `log4net 3.3.1` reference in `obj/`; `dotnet list` confirms current resolved version is `3.6.0`.

## 4. Accessibility (`@axe-core/playwright`, WCAG 2.0/2.1/2.2 A/AA)
- **Login screen:** **0** axe violations across Chromium (mobile, laptop, desktop dark), Firefox, and WebKit.
- **Add Account dialog:** **0** axe violations, proper focus trap, `Tab` / `Shift+Tab` cycling, `Escape` dismissal, focus restoration to trigger.
- **Radio key navigation:** `ArrowRight` / `Home` tested and passing.
- **Merchants add category/sub-category:** Replaced browser `window.prompt()` with accessible `<Modal>` form containing labeled `<input>`, `autoFocus`, and `role="alert"` inline errors.
- **Scope note:** Automated axe checks in `Tests/UI` cover sign-in and the Add Account dialog; they do not certify full WCAG compliance across every screen.
