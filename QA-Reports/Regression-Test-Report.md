# Regression Test Report

**Date:** 2027-01-02  
**Post-Fix Verification:** `verify-all.ps1` + targeted Playwright `full-coverage.spec.mjs`

| Suite | Result | Details |
|---|---|---|
| Native `alert()`/`confirm()`/`prompt()` check | **PASS** | `0` `alert`/`confirm`, `0` `window.prompt` remaining in `Client/src` |
| `Client` `npm run lint` | **PASS** | `eslint .` exited `0` |
| `Client` `npm run typecheck` | **PASS** | `tsc -p tsconfig.check.json` exited `0` |
| `Client` `npm test` | **PASS** | `47 / 47` passed (`574 ms`) |
| `Client` `npm run build` | **PASS** | `vite build` succeeded (`817` modules) |
| `Tests/GPayMatching` | **PASS** | `124 / 124` checks passed |
| `Tests/ImportReliability` | **PASS** | `156 / 156` checks passed (includes 3 new IOB reversal-credit tests) |
| `Tests/SecurityAudit` | **PASS** | `112 / 112` checks passed |
| `Tests/SharedBills` | **PASS** | `20 / 20` checks passed |
| `Tests/SbiStatements` | **PASS** | `8 / 8` checks passed |
| `Tests/UpdateInstallation` | **PASS** | `12 / 12` checks passed |
| `Tests/LinuxDeployment` | **PASS** | `10 / 10` checks passed (PDF `58,962` B) |
| `Tests/ReusableTestFramework` (`npm test`) | **PASS** | `10 / 10` passed (`pre-fix`; unchanged) |
| `Tests/SharedBills/report-range.mjs` | **PASS** | `10 / 10` passed (`pre-fix`; unchanged) |
| `Tests/UI/check-bundle.mjs` | **PASS** | `50` JS chunks, `1,696,434` B (`pre-fix`) |
| `Tests/UI` Playwright (full pre-fix 5-project matrix) | **PASS** | `200 / 200` passed (`5.5m`) |
| `Tests/UI` Playwright (`full-coverage.spec.mjs`, post-fix) | **PASS** | `11 / 11` passed (`16.2s`, `chromium-laptop-light`) |
