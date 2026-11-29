# Browser validation

Build the frontend with `npm ci && npm run build` in `Client`, then run in this directory:

```powershell
npm ci
npx playwright install chromium firefox webkit
npm test
```

The suite starts its own production-asset server at **127.0.0.1:5188**; it refuses
to reuse another server. It snapshots the built assets in memory and records their
hashes, so another build cannot invalidate chunks during a run.
API responses are intercepted with synthetic fixtures and service workers are
blocked to keep interception deterministic.
No normal database, account, Google identity or financial records are accessed.
These are browser integration checks, not full frontend/backend E2E coverage.

Chromium runs at 375×812, 768×1024, 1366×768 and 1920×1080 in both light and dark.
Firefox and WebKit run at the default desktop viewport. WebKit engine testing
does not establish compatibility with a particular Safari/macOS release.
Set `BSA_BRANDED_BROWSERS=1` to include installed Chrome and Edge channels.
`BSA_CHROMIUM_PATH` can select an existing Chromium executable for local testing.

For the real PostgreSQL browser tests, first start only the disposable stack in
`Tests/SecurityAudit/compose.yml` and run `cloud-http.ps1 -DisposableTest` to create
its synthetic users. Then set `BSA_DISPOSABLE_E2E=1`, `BSA_BACKEND_ONLY=1` and run
`npm test -- --project=disposable-backend`. That project is fixed to
**127.0.0.1:18089**. It performs real login, all-route navigation, goal CRUD,
completion and cross-user checks, statement import/duplicate rejection/revert,
budget and bill CRUD, and service-worker cache isolation. Cases wait one minute
between runs to respect the production per-IP request limit. Never point the
fixture at a normal installation.
Set `BSA_REPORT_SUFFIX=-backend` to keep a separate report for a separate run.

HTML/JSON reports, axe results, screenshots and failure traces are written under
`.build/ui-report` and `.build/ui-results`. CI uploads both directories even on
failure. Windows Chromium compares committed login and account-dialog baselines
at all eight viewport/theme combinations. Other browser screenshots are evidence
captures. Automated axe checks cover sign-in and the account dialog; they do not
certify WCAG compliance. The default single worker avoids local resource contention.

`node check-bundle.mjs` validates provisional bundle-size smoke budgets and saves
raw/gzip measurements. It does not measure real-device rendering or loading speed.
