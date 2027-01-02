# Performance & Bundle Report

**Audit Date:** 2027-01-02

## 1. Production Bundle Budget (`Tests/UI/check-bundle.mjs`)
- **Result:** **PASS**
- **JS chunks:** `50`
- **Total JS bundle bytes:** `1,696,434` bytes (~1.62 MiB raw)
- **Largest chunk:** `CartesianChart-BnDvUFZD.js` — `310,511` bytes raw / `91,888` bytes gzip

## 2. Live API / Page Observations (`http://localhost:5080/`)
- All 15 authenticated routes loaded smoothly with zero hangs or timeouts.
- `/api/split-groups/evidence/activity-days?profileId=all` returns `1,137` daily aggregate entries and cancels cleanly (`AbortController`) when navigating away rapidly (`status: 0`, no unhandled rejection).
- Production static assets served cleanly; React pages lazy-loaded via `React.lazy()` + `<Suspense>` with skeleton placeholders.

## 3. Not Tested
- Multi-user concurrent load/stress testing (k6/Artillery) and synthetic 100k+ row DB benchmark were not run in this audit.
