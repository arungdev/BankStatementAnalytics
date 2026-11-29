# Cloud and on-premises feature availability

Cloud means public hosting with `Deployment__PublicHosting=true`. On-premises means an installation operated by the customer with that setting disabled. Docker and PostgreSQL alone do not determine the deployment mode. Support below is based on the React routes and components, API actions, service dependencies, and deployment configuration. It does not certify a live installation.

| Feature | Cloud | On-Premises | UI Visibility | Remarks |
|---|---|---|---|---|
| Google sign-in and cloud workspace signup | Conditional | Conditional | Show when configured | Google OAuth credentials and HTTPS. Cloud provisions Google identities. On-premises requires initial admin setup and optional account linking or registration. |
| Local sign-in, setup, registration, password and user management | Conditional | Conditional | Hide on public HTTPS; show permitted actions on-premises | Private HTTP setup remains available through the operator tunnel. Registration is configurable and user management requires admin. |
| Account and card management, supported-format lookup | Supported | Supported | Show both | Workspace ownership and existing edit permissions. |
| Manual statement upload, parsing, deduplication, encrypted PDF passwords, history and rollback | Supported | Supported | Show both | Registered bank/format parsers, writable application data for encryption keys, ownership and upload limits. |
| Original statement retention and download | Not Supported | Conditional | Retention disclosure only | On-premises retains originals. Download delivery is **Needs Verification**. The production backend has no authenticated original-download route and the React UI has no download action. |
| Statement watch folders, folder picker, sweep and retry | Not Supported | Conditional | Show eligible on-premises admins | Service-readable host paths and supported parsers. |
| Statement watch history and failure alerts | Not Supported | Conditional | Show on-premises | Owner-scoped history; desktop alerts require browser permission. |
| GPay Takeout file upload, preview, profile management, account linking, activity and sync history | Supported | Supported | Show both | User-provided exports and owned linked accounts. |
| Google Drive staging and import queue | Needs Verification | Needs Verification | Conditional on Drive configuration | This integration appeared during the audit. The capability requires the GoogleDriveUpload flag, HTTPS OAuth consent, PostgreSQL, and user-scoped Drive access. Its full browser and provider workflow has not been verified. |
| GPay evidence matching, review, repair and allocations | Supported | Supported | Show both | Workspace records and existing edit permissions. |
| GPay server-path preview/import and automatic folder sweeps | Not Supported | Conditional | Show eligible on-premises admins | Requires a readable host archive or watch folder. |
| Dashboard, trends, insights, forecasts and anomaly detection | Supported | Supported | Show both | Requires sufficient imported transactions for derived results. |
| Transaction filters, notes, categories, tags, bulk edits, duplicates and CSV export | Supported | Supported | Show both | Workspace data, ownership and edit permissions. |
| AI transaction categorization with Gemini | Conditional | Conditional | Show to workspace editors in Settings and Transactions | Each user connects their own Google AI Studio API key. The server needs outbound HTTPS to `generativelanguage.googleapis.com`. Suggestions are reviewed before applying. |
| Merchant detail, category suggestions, bulk categorization, merge and undo | Supported | Supported | Show both | Workspace data and edit permissions. |
| Categories, subcategories, tags and categorization rules | Supported | Supported | Show both | Rules can be tested and applied to workspace transactions. |
| Internal transfers and suggestions | Supported | Supported | Show both | Imported transactions and edit permissions for confirmation or reversal. |
| Bill splits, groups, members, settlement and linked transactions | Supported | Supported | Show both | Workspace data and edit permissions. |
| Budgets, monthly summaries and suggestions | Supported | Supported | Show both | Workspace data and edit permissions. |
| Savings goals and contributions | Supported | Supported | Show both | Workspace data and edit permissions. |
| Recurring bills, subscriptions, upcoming payments and reminders | Conditional | Conditional | Show both | Desktop notifications require browser support/permission; in-app alerts use workspace data. |
| Credit-card cycles, statement dates and settings | Supported | Supported | Show both | Requires a supported card account and statement data. |
| Investments and deposits | Supported | Supported | Show both | Transaction-backed deposit records and edit permissions. |
| Reports, annual summaries, transaction drill-down and PDF export | Conditional | Conditional | Show both | PDF rendering requires usable platform fonts; report data comes from the workspace. |
| Search, onboarding, help, appearance and privacy | Supported | Supported | Show both | Browser preferences use workspace-scoped storage where available. |
| LAN access settings | Not Supported | Conditional | Show status on-premises; only admins can change it | Local host configuration and writable server settings. |
| Whole-instance backup and restore | Not Supported | Conditional | Show eligible on-premises admins outside schema tenancy | PostgreSQL tools and writable storage; provider support is checked by backup status. |
| Workspace database snapshot and restore | Conditional | Conditional | API only | Requires PostgreSQL schema tenancy and a valid workspace session. |
| In-app release checks and release notes | Not Supported | Conditional | Show status and release notes on-premises | Requires access to the configured release feed. Manual checks are admin-only. |
| Windows installer download | Not Supported | Conditional | Show eligible on-premises Windows admins | Requires a release with a Windows setup asset. Linux installations use container deployment. |
| Launch installer from the app | Not Supported | Conditional | Show eligible on-premises admins | Windows installer and supported execution context; Windows service installs use manual setup. |
| Development notification fixture | Not Supported | Conditional | API only | Restricted to on-premises Development. |

Verification status for live Google OAuth, customer LAN configuration, production backup recovery and real installer execution is **Needs Verification** on the target hosts.

## Configuration and enforcement

- Set `Deployment__PublicHosting=true` for a public deployment. Existing installations default to on-premises. Restart the application when changing deployment configuration so middleware and hosted services are registered for the chosen mode.
- `DeploymentCapabilities` defines the environment and dependency rules. `GET /api/auth/options` publishes capability booleans and the set requiring an administrator. React combines this with the current session role. Missing feature entries fail closed.
- Settings uses the same feature metadata for the rail, search results, keyboard navigation, previous/next links and direct URLs. A disabled tab redirects to Accounts. Import history, polling and host-only Takeout discovery omit requests when disabled.
- To reuse the approach, keep the capability response contract and adapt the feature names and dependency rules to the project. Mark restricted controllers or actions with `RequiresDeploymentFeature`. The MVC resource filter rejects unsupported actions before model binding, including inherited actions. Endpoints accepting either a browser upload or a server path validate that choice in the action. Ownership, authorization, rate limits and installer platform checks still apply.
- Cloud starts neither the watch-folder worker nor the release update worker. Account and profile responses mask host settings when callers lack host-file access. Legacy GPay profile settings reads remain available for older clients and return only the permitted fields.
- Backups require PostgreSQL outside schema tenancy. Settings checks the backup service when an eligible admin opens Settings and exposes the tab after the server confirms backup support. Workspace snapshots remain API-only. Cloud operators use the deployment scripts or schema snapshots for recovery.
- The Express server under `Client/server` is a legacy file-upload prototype. The production React application and supported deployment entry points use ASP.NET Core. Offline browser operation and device-to-cloud sync have no implementation.

## Verification

- Disposable Cloud and On-Premises app instances passed direct HTTP checks for host-only endpoints, administrator permissions, shared GPay preferences, and statement history. The instances used SQLite and synthetic users.
- The security suite passed 102 checks, including MVC feature guards against actual controller metadata, inherited routes, and synthetic OAuth. Import reliability passed 105 checks each on SQLite and PostgreSQL. PostgreSQL schema-tenancy tests also passed real application HTTP isolation and workspace snapshot checks.
- All seven Chromium deployment tests passed, covering Settings links, search, role-specific actions, release controls, and backup prerequisites with synthetic API responses. Frontend lint, configured type checks, 34 unit tests, and the production build passed.

## Implementation files

| Area | Files | Changes |
| --- | --- | --- |
| Backend policy and startup | `Services/DeploymentCapabilities.cs`, `SecurityBoundaryFilter.cs`, `SecurityRuntime.cs`, `GoogleCloudMode.cs`, `Program.cs` | Defines and enforces capabilities, preserves private recovery, and controls host workers and LAN middleware. |
| Backend controllers | `AccountApiController.cs`, `BackupApiController.cs`, `DriveImportApiController.cs`, `GPayEvidenceApiController.cs`, `GoogleAuthApiController.cs`, `NetworkAccessApiController.cs`, `SplitGroupsApiController.cs`, `StatementApiController.cs`, `TestNotificationApiController.cs`, `UpdateApiController.cs`, `WorkspaceBackupApiController.cs` | Declares required capabilities, publishes feature options, and protects host-only data and mixed-purpose endpoints. |
| Backend import services | `AppDriveImportService.cs`, `GPayProfiles.cs`, `GPayTakeoutService.cs`, `StatementImportService.cs`, `WatchFolderImportService.cs` | Applies host-file and original-retention rules to service execution and preserves shared profile edits. |
| React capability integration | `App.jsx`, `hooks/useDeploymentFeature.js`, `utils/deploymentFeatures.js`, `pages/Settings.jsx`, `components/settings/UpdateSettings.jsx`, `components/NetworkSettings.jsx`, `components/ProfileSettings.jsx`, `components/OnboardingGuide.jsx` | Uses capability decisions for navigation, search, deep links, installer controls, and onboarding. |
| React import and notification flows | `api/backup.js`, `api/splits.js`, `hooks/useDriveConnection.js`, `pages/Splits.jsx`, `pages/Transactions.jsx`, `components/GPayProfileSettings.jsx`, `components/GoogleDriveUpload.jsx`, `components/settings/AccountStatementActions.jsx`, `components/NotificationBell.jsx`, `hooks/useBillReminders.js` | Keeps shared uploads and GPay workflows available while suppressing disabled host operations and history requests. |
| Tests | `Tests/ImportReliability/Program.cs`, `Tests/SecurityAudit/Program.cs`, `Tests/SecurityAudit/cloud-http.ps1`, `Tests/UI/playwright.config.mjs`, `Tests/UI/specs/deployment-features.spec.mjs` | Verifies role and deployment decisions, inherited API endpoints, shared workflows, and browser rendering. |
