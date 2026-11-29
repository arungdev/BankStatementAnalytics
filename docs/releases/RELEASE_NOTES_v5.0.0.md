# Bank Statement Analytics v5.0.0

This major release is prepared against **v3.1.0**, the last public release.

## Highlights

- **Ask AI** is available throughout the workspace. The resizable drawer supports saved chats, financial summaries, and transaction or merchant category suggestions.
- **Review before sharing.** Preview financial attachments, inspect the redacted JSON, and approve the selected data before sending. Changed data requires another preview.
- **Your Gemini connection.** Configure the provider, model and API key under **Settings → AI Assistant**. Requests use your Google project’s quota and billing.
- **Deployment and imports.** Cloud and on-premises capabilities are shown according to the deployment. Google Drive imports are available where configured. The Windows source launcher groups local Docker, Windows builds, and cloud tools in one menu.

## Upgrade from v3.1.0

Back up the database, application data, and Data Protection keys. Rehearse the upgrade and restore on a disposable copy before updating a live deployment. Keep the original installer or image and the pre-upgrade backup together for recovery.

- **Windows** — Verify existing accounts, transaction history, categories, and protected statement passwords after upgrading.
- **Docker and cloud** — Preserve the existing volumes and deployment configuration. Review [cloud security and upgrade prerequisites](../security/CLOUD_SECURITY.md) before changing PostgreSQL roles, and follow the [schema tenancy migration guide](../security/SCHEMA-TENANCY.md) if adopting schema tenancy.

## Release artifacts

Run `build-release.bat -SkipPush -Version 5.0.0` to build local candidates. Expected artifacts are the Windows installer, portable ZIP, cloud deployment ZIP, SHA-256 checksums, and a release manifest. The cloud ZIP requires a published matching Docker image for online installation.

Before publishing, verify the v3.1.0 upgrade and recovery, and test Gemini with a real project and synthetic data.
