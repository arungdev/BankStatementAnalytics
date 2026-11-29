# Application validation — 15 November 2026

Follow-up repairs and expanded verification are recorded in
[the 22 November fixes report](FIXES-2026-11-22.md). This document preserves the
original validation results and acceptance gaps; consult the follow-up for their
current status.

## Assessment

**Production readiness is not established.** Automated checks and defect repairs
provide evidence for the workflows listed below. The remaining acceptance gaps
are listed explicitly; a passing smoke test does not imply that every control,
financial calculation or supported browser release has been validated.

Validation used synthetic data and disposable storage. No normal application
database or real financial statements were used. Other work changed and committed
files during this session; the final browser server therefore takes an immutable
in-memory snapshot of the production assets and records each file's SHA-256 in
`.build/validation-evidence/ui-assets.json`. Results apply to those assets and
the tested container, rather than to an assumed unchanged Git commit.

## Results and evidence

| Area | Actual coverage | Result / remaining acceptance gap |
|---|---|---|
| Functional features | Frontend utilities, import reliability, GPay matching, shared bills, SBI parsing, update guards | Passing checks detailed below; complete CRUD and every control remain unverified |
| UI components | Login/setup fields, password toggle, form validation, account creation/retry, account loading/recovery, routed page mounting | Browser matrix recorded in generated report; all 56 application JSX components have not received independent interaction tests |
| Responsive design | 375×812, 768×1024, 1366×768, 1920×1080; light/dark | Automated login overflow checks and screenshot captures; no comprehensive overlap or touch audit |
| Browser compatibility | Bundled Chromium, Firefox, WebKit; installed Chrome and Edge | Exact executed results in Playwright JSON; WebKit on Windows does not validate native Safari/macOS/iOS |
| Accessibility | axe WCAG 2 A/AA, 2.1 AA, 2.2 AA tags on password login; label-based input access and keyboard flow | Auth defects fixed; manual screen reader and application-wide WCAG 2.2 AA assessment remain blocked by missing coverage |
| API integration | Disposable Linux app + PostgreSQL, two users, authentication, ownership and logout | HTTP security fixture passes; real browser journey and goal CRUD recorded separately |
| Reusable framework | Two independently installed/configured sample projects plus shared unit checks | Root/core exports, injected HTTP adapter, scoped preferences, SSR UI, auth/theme exports pass; not every shared component is exercised |
| Regression | Existing executable suites, frontend unit checks, lint, build, new browser tests | Screenshot evidence captured; no historical approved visual baselines exist |
| Performance | Production build sizes and explicit bundle smoke budgets | 42 JS chunks; 1,570,339 total raw bytes; largest 315,168 raw / 93,955 gzip bytes at measurement. Real device/network performance, leaks and render profiling are unverified |
| Security | Live npm audit, session/OAuth tests, ownership, upload bounds and path confinement, cross-origin rejection | npm audit after compatible updates reports zero findings; NuGet audit emitted no vulnerable packages. This is not a penetration test |
| Continuous validation | CI frontend/backend jobs extended with browser engines, axe, bundle budgets, independent consumers, real HTTP/browser job and artifacts | Workflow edited and local commands exercised; hosted GitHub Actions execution has not been observed |
| Production readiness | Full requested acceptance checklist | **Not approved** until the gaps below are closed |

Local machine versions: Node **24.11.1**, .NET SDK **10.0.402**, Playwright
**1.65.1**, Docker Engine **29.9.2**, Compose **5.6.1**.

Browser binaries used in the final matrix: bundled Chromium **159.0.8154.6**,
Firefox **159.0**, WebKit **27.2**, installed Chrome **157.0.8103.39** and Edge
**157.0.4341.46**. Native Safari was not available in this Windows environment.

### Executable results

| Check | Observed result |
|---|---|
| Client `npm test` | 34 passed |
| Client ESLint, zero-warning mode | Passed |
| Client production build | Passed |
| Backend isolated Debug build | Passed; 0 warnings, 0 errors on final captured build |
| GPayMatching | 120 checks passed in initial complete run; final captured log retained |
| SharedBills | 20 checks passed in initial complete run; final captured log retained |
| ImportReliability / SQLite | 105 checks passed in final captured run |
| SbiStatements | 8 checks passed in initial complete run; final captured log retained |
| UpdateInstallation | 12 assertions passed in initial complete run; final captured log retained |
| SecurityAudit | 25 session/security, synthetic OAuth and audit-status checks passed |
| Report date boundaries | 10 checks passed |
| Shared client framework | 5 tests and lint passed |
| Framework consumers alpha/beta | Both independent installation/configuration smoke checks passed |
| Vendored checksums | 6 artifacts verified after rebuild/manifest refresh |
| Common deployment checksums | 40 artifacts verified |
| Deployment regression scripts | SSH auth, backup key, release version, SSH launcher and Google SSH passed; release-version fixture requires Windows PowerShell, not PowerShell Core |
| Container production image | `bankstatementanalytics:validation-final-20261115` built successfully |
| Strict NuGet restore gate | Passed with transitive audit and high/critical advisories treated as errors |
| Disposable PostgreSQL HTTP security | 14 checks passed |
| Full Playwright matrix | 134 scenarios: 126 passed initially; 8 readiness/timeouts failed under concurrent local load |
| Serial confirmation | All 8 failed scenarios passed with 15-second assertion waits; original failures retained |

## Feature inventory and coverage limits

All 14 authenticated routes below are included in anonymous-route protection,
simulated service-failure mounting and screenshot checks. The real PostgreSQL
browser journey also visits all 14 routes. These checks validate the specified
states; they do not click every control on a page.

| Route / feature | Additional evidence | Still unverified / blocked |
|---|---|---|
| `/login`, `/setup` | Required fields, short/mismatched passwords, keyboard focus, password visibility, 401/429 feedback, cloud redirect, unavailable options, axe | Live Google consent/callback and full registration lifecycle |
| `/` overview | Account scope utility tests; authenticated mounting | Populated chart values, forecasts, privacy behavior and dashboard drilldowns |
| `/transactions` | Filter/export contract, date precedence, request cancellation/order, controller ownership in import suite | Complete editing/splitting/revert/export browser journey with a seeded ledger |
| `/trends` | Date and card-cycle unit tests; routed mounting | Populated chart and billing-month comparisons |
| `/merchants` | Merchant rollback in import suite | Merchant/category CRUD, bulk actions and every detail drawer |
| `/transfers` | Own-money exclusion in matching suite | Detection, manual linking/unlinking and transfer CRUD in browser |
| `/splits` | 120 matching/profile/pagination checks; 20 shared-bill checks; import/profile/history checks | Every allocation, repayment, grouping and evidence drawer interaction |
| `/upload` | 96 import checks including deduplication, overlap, rollback, passwords and isolation; SBI parser | End-to-end file chooser/progress/history/revert for every supported bank/format |
| `/insights` | Shared-bill scope and aggregation fixtures | Populated category/tag/forex groups and drilldown totals |
| `/bills` | Shared-bill report boundaries and scope | Recurrence CRUD, notification permissions, delivery and reminder windows |
| `/budgets` | Real empty-data endpoint/page navigation | Complete budget CRUD, suggestion/drilldown and overspend UI |
| `/goals` | Real API create/read/update/contribute/delete and two-user isolation test added | Full form-based CRUD, date edge cases and every goal state |
| `/investments` | Real empty-data page navigation | Deposit CRUD, maturity/interest calculations and date edge cases |
| `/reports` | 10 report-boundary checks | Populated monthly/yearly/annual totals, PDF/CSV correctness and printing |
| `/settings` | Account creation recovery, account load retry, real account creation via HTTP; regular-user password/profile permissions in import suite | Every category, tag, rule, appearance, backup/restore, update, network and host-folder setting |

See the [component-by-component inventory](COMPONENT-COVERAGE.md) for all 56 application component files and the limits of their evidence.

The source inventory contains **31 API controller files**, including accounts,
anomalies, auth, backup, bills, budgets, cards, categories, dashboard, deposits,
duplicates, export, forecast, Google auth, GPay evidence, merchants, network
access, reports, rules, goals, search, split groups, statements, subscriptions,
tags, test notifications, transactions, transfers, trends, updates and workspace
backup. Existing tests cover subsets of these endpoints. Untested endpoint methods
and permission combinations are **coverage gaps**, not assumed passes.

## Issues found and resolution

| ID | Severity | Reproduction / evidence | Root cause and resolution | Verification |
|---|---|---|---|---|
| V-01 | Medium | Initial `npm test`: two suites failed with `ERR_PACKAGE_PATH_NOT_EXPORTED` for `@common/client/core` | Installed package lagged the shared package working tree. Shared artifacts were rebuilt and a clean dependency installation restored exports | 34 frontend checks pass |
| V-02 | High accessibility | `getByLabel('Username')` could not find the visible login input; accessibility tree showed a separate text label | Shared AuthField/AuthPasswordField lacked `htmlFor`/`id`. Added unique generated IDs while preserving caller IDs | Label selectors and both independent SSR consumers pass |
| V-03 | Medium accessibility | Password visibility control was skipped by Tab | Shared control used `tabIndex=-1`; removed exclusion | Browser keyboard/password checks |
| V-04 | High accessibility | Dark login axe finding: white text on `#6366f1`, contrast **4.46:1** instead of **4.5:1** | Accent tokens were also used for solid button fills. Added customizable dark button-fill/hover tokens and used them in shared primary buttons | Light/dark axe rerun and screenshots |
| V-05 | High dependency | Live npm audit: one high `follow-redirects` finding and three moderate findings involving `minimatch`/ESLint | Compatible `npm audit fix`; no forced major upgrades | Final live audit: 0 vulnerabilities; lint/build rerun |
| V-06 | Medium | Rejected account creation closed the dialog before the API completed and used an alert | Fire-and-forget submission. Await creation, retain values, display inline alert, re-enable retry; associate account input labels | New cross-browser account failure regression |
| V-07 | Medium | Failed account-list API showed Settings “No accounts yet”; captured failure screenshot | App swallowed initial account load errors and substituted an empty list. Reused shared guarded resource hook, added loading/error/retry states, suppress false empty content | New account-list failure/recovery regression |
| V-08 | Medium build integrity | Vendor verification failed after shared artifacts changed | Manifest no longer matched rebuilt package. Refreshed checksums, included new core chunks, documented unpinned local source provenance | 6 checksums pass |
| V-09 | Test infrastructure | Dynamic chunk load failure during concurrent production rebuild; mock requests bypassed by service-worker handling | Browser server now snapshots assets in memory. Mock browser tests block service workers so request interception is deterministic | Final suite uses immutable snapshot; PWA lifecycle remains unverified |
| V-10 | Medium audit accuracy | Real goal isolation returned HTTP 404, but the audit log recorded 200; status-only successful responses were similarly affected | Action filter read only ObjectResult status before MVC wrote the response. Read IStatusCodeActionResult so status-only results log their intended status | Focused regressions for 404, 204 and 429 in the security suite |

The shared `Common.Client` source is a separate gitignored checkout. Its source
fixes must be retained there as well as the rebuilt, tracked vendored artifacts.
Source provenance is a local working tree rather than a pinned clean revision.

## Remaining release gates

1. Seed representative synthetic ledgers, bills, budgets, goals, deposits and GPay
   evidence, and finish successful/failed browser CRUD journeys for every page and
   permission role. Current failure-state and empty-state navigation cannot
   validate populated financial calculations or every button.
2. Run native Safari on supported macOS/iOS releases, define the supported browser
   version policy, and test real touch gestures, browser zoom and assistive tools.
   Engine-level WebKit checks on Windows are insufficient for Safari sign-off.
3. Complete application-wide axe/manual keyboard/focus/dialog audits and screen
   reader checks; zero automated login findings is not WCAG 2.2 AA certification.
4. Review screenshots, establish approved visual baselines and run comparisons.
   Current screenshots are reproducible evidence captures, not a historical
   visual-regression pass.
5. Define production loading/rendering/memory targets and measure representative
   devices, networks and datasets. Current smoke budgets are 350 KiB raw / 125 KiB
   gzip per JS chunk and 2 MiB total raw JS; they do not establish speed or leak
   targets. Profile duplicate API calls and render behavior under those datasets.
6. Validate genuine Google identity-provider behavior, encrypted backup recovery,
   PostgreSQL schema-tenancy isolation suite, Linux/HTTPS deployment smoke suite,
   PWA/notification lifecycle and package-version compatibility combinations.
7. Observe the amended hosted CI jobs passing from the final reviewed commit.
   Repeat validation if production source, vendored artifacts or container inputs
   change after this snapshot.
   The complete local matrix had eight readiness failures under concurrent load;
   serial confirmation passed, but a clean full-matrix run with the final wait
   configuration has not been observed. Keep this stability gate open.
8. Configure and execute an agreed JavaScript type-checking scope. The frontend
   currently has no configured TypeScript/check-JS gate; linting and Vite's build
   do not establish static type correctness.

No unresolved critical/high application defect is intentionally accepted here.
However, the coverage gaps mean their absence across the full application cannot
be established. This report therefore does **not** declare the app production-ready.

## Reproduction and artifacts

See [browser instructions](../../Tests/UI/README.md) and
[independent consumers](../../Tests/FrameworkReuse/README.md).
Build and test outputs stay under `.build/` and are intentionally gitignored.

- `.build/ui-full-report/index.html`: complete 134-scenario HTML report.
- `.build/ui-full-results/results.json`: complete matrix, including original failures.
- `.build/ui-full-results/**`: 160 screenshots, axe attachments and eight failure traces.
- `.build/ui-report/index.html`: eight-case serial confirmation HTML report.
- `.build/ui-results/results.json`: serial confirmation outcomes.
- `.build/validation-evidence/`: frontend, backend, dependency, deployment, HTTP,
  bundle-size and build-snapshot evidence.
- `.github/workflows/ci.yml`: continuous checks and report uploads.

### Selected screenshot evidence

Selected captures from the final immutable-build run are retained below. Refer
to the HTML report for every viewport/page screenshot.

| Mobile light | Mobile dark |
|---|---|
| ![Mobile login in light mode](evidence/login-mobile-light.png) | ![Mobile login in dark mode](evidence/login-mobile-dark.png) |

[Tablet login screenshot](evidence/login-tablet-light.png) ·
[Desktop login screenshot](evidence/login-desktop-light.png).

Real disposable PostgreSQL overview (synthetic account only):

![Real PostgreSQL-backed overview](evidence/overview-postgres.png)

### Final browser result

The full matrix exercised 12 browser/viewport/theme projects plus two real
PostgreSQL tests: **134 unique scenarios**. It finished with **126 passes and
eight readiness/timeouts** while four workers ran under local load. The failures
involved Chromium tablet/dark, Firefox, WebKit and Edge; the preserved error
contexts show login/page readiness waits rather than newly reproduced financial
or authorization defects.

All **eight** failed scenarios then **passed serially**, using a 15-second
assertion wait instead of five seconds. This supplies a passing observation for
each scenario, but does not turn the original matrix into a clean pass or remove
the need to establish stable full-suite execution. Current CI uses two workers.

Both real-backend tests passed against the final UI container: actual login and
navigation across all 14 pages; and goal creation/display/update/contribution to
completion/deletion, invalid input, and cross-user read/delete isolation. The
later audit-log-only fix was verified by the security executable rather than a
new container browser run. The disposable Compose project was removed after the
real-backend tests; normal application data and services were not used.
