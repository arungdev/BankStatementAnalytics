# Vendored dependencies

The backend uses `Common.Framework.dll` and `Common.Framework.TransactionAi.dll`
from `BankStatementAnalytics/lib/`. The frontend uses the generated
`Client/vendor/common-client` bundle. The private source repositories build
these artifacts, and a public clone uses the checked-in copies.

`vendor-manifest.json` records the SHA-256 of the backend DLLs and frontend
runtime assets. CI verifies these hashes with `node scripts/verify-vendor.mjs`.
The provenance entries record the source revisions and build commands where available.

Build the Transaction AI module from the repository root with
`dotnet build Common.Framework/TransactionAi/Common.Framework.TransactionAi.csproj -c Release`.
Copy the resulting `net8.0/Common.Framework.TransactionAi.dll` from the module's
Release output into `BankStatementAnalytics/lib/`.

When updating either library:

1. Build in its source repository using its documented release command.
2. Record the source commit and build command in the manifest's provenance entry.
3. Copy the released DLL/bundle into its existing location. Do not hand-edit the
   generated frontend bundle.
4. Update the corresponding artifact hashes with `Get-FileHash -Algorithm SHA256`
   or another SHA-256 tool, and run the checksum verifier.
5. Run frontend lint/tests/build and all backend regression suites before releasing.

Application releases use `npm ci` and the committed lockfile. Keep the source
commit, build logs, and manifest with release artifacts so future dependency
updates can be traced.

## Deployment source module

`Common.Framework/Deployment` is the canonical private source for reusable Docker,
SSH, backup/restore and optional hosting/PDF/installer modules. Its generated public
copy is `deploy/common`, with per-file SHA-256 hashes in `deploy/common/manifest.json`.
Refresh with `./scripts/update-common-deployment.ps1` and verify with
`./scripts/verify-common-deployment.ps1`. The application's small wrappers and
`deploy/project.env` supply only its identity and deployment settings.

The legacy local framework source lacks APIs present in the current vendored DLL.
This extraction deliberately preserves that DLL, distributing the new optional
modules as linked source instead of rebuilding an incompatible binary. Consumer
clones do not require access to Common.Framework. Follow the module README to reuse
it in the next project; keep private source changes in the framework repository
and refresh consumers through the exporter rather than hand-editing generated files.
