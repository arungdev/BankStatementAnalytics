# Automation Test Report

**Audit Date:** 2027-01-02

## 1. Existing Reusable Automation Framework
The repository already includes a complete, reusable test infrastructure:
- **`Tests/ReusableTestFramework/`:** Shared unit & E2E helpers (`apiMock.js`, `assertions.js`, `createConfig.js`, `helpers.js`, `staticServer.js`).
- **`Tests/UI/`:** Playwright (`@playwright/test 1.65.1`) + `@axe-core/playwright 4.14.0` covering Chromium (mobile, tablet, laptop, desktop × light/dark), Firefox, and WebKit across:
  - `auth.spec.mjs`
  - `deployment-features.spec.mjs`
  - `full-coverage.spec.mjs`
  - `reusable-flows.spec.mjs`
  - `backend.spec.mjs` (disposable PostgreSQL E2E)

No duplicate framework was created per repo architecture rules.

## 2. Automated Test Execution Results
| Suite | Executed | Passed | Failed | Notes |
|---|---:|---:|---:|---|
| `Tests/ReusableTestFramework` (`npm test`) | 10 | 10 | 0 | `239 ms` |
| `Client` unit tests (`node --test tests/*.test.js`) | 47 | 47 | 0 | `eslint` + `tsc` + `vite build` also PASS |
| `Tests/SharedBills/report-range.mjs` | 10 | 10 | 0 | Boundary & leap-year checks |
| `Tests/UI/check-bundle.mjs` | 1 | 1 | 0 | `50` JS chunks, `1,696,434` B |
| `Tests/UI` Playwright (5 browser/viewport projects) | 200 | 200 | 0 | `5.5m` — `chromium-mobile-light`, `chromium-laptop-light`, `chromium-desktop-dark`, `firefox`, `webkit` |
| `Tests/GPayMatching` | 124 | 124 | 0 | Automatic matching, isolation, paging |
| `Tests/ImportReliability` | (incl. 3 new IOB checks) | PASS | 0 | See `Regression-Test-Report.md` for post-fix run |
| `Tests/SecurityAudit` | 112 | 112 | 0 | Auth, OAuth, capability gates |
| `Tests/SharedBills` | 20 | 20 | 0 | Split/repayment math |
| `Tests/SbiStatements` | 8 | 8 | 0 | SBI PDF parsing & continuity |
| `Tests/UpdateInstallation` | 12 | 12 | 0 | Installer guard checks |
| `Tests/LinuxDeployment` | 10 | 10 | 0 | Readiness, proxy, PDF (`58,962` B) |

## 3. Not Executed
- `Tests/SchemaTenancy` (requires disposable PostgreSQL 16 container)
- `Tests/UI` `disposable-backend` (`backend.spec.mjs`, requires `Tests/SecurityAudit/compose.yml` stack)
- `chromium-tablet-*` and `chrome`/`edge` branded channels
