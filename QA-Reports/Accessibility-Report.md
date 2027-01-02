# Accessibility Report

See [Security-Audit.md](./Security-Audit.md) Section 4 for the consolidated security and accessibility results.

## Summary
- **Automated WCAG checks (`@axe-core/playwright` — `wcag2a`, `wcag2aa`, `wcag21aa`, `wcag22aa`):** Passed with **0 violations** on `/login` and the `Add Account` modal dialog across Chromium (`375×812` light, `1366×768` light, `1920×1080` dark), Firefox, and WebKit.
- **Keyboard & Focus Management:** Verified tab order on `/login`, password visibility toggle button labeling, focus trap + `Escape` dismissal + trigger restoration on `Add Account` modal, and `ArrowRight` / `Home` radio selection.
- **Onboarding Guide:** Kept non-dismissible on `Escape` intentionally per repo contract (`OnboardingGuide.jsx`).
- **Improvement Implemented:** Replaced 2 remaining native `window.prompt()` calls in [Merchants.jsx](file:///d:/BankStatementAnalytics/Client/src/pages/Merchants.jsx) with an accessible `<Modal>` form with explicit `<label>` and `role="alert"` validation feedback.
- **Not Yet Audited:** Full screen-reader walkthrough (NVDA/VoiceOver) and automated axe scans across all 15 authenticated dashboard views.
