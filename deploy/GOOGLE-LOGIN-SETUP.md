# Google-only cloud accounts

Run Setup.bat from the latest cloud ZIP. Enter Google Client ID and the hidden Client Secret when prompted, or reuse saved credentials. No owner email is needed. All prompt samples use generic values, never a user's personal credentials.

Create a Google OAuth Web application with your actual redirect URI. Generic example:
https://billing.example.com/signin-google

While Google is in testing, add the intended accounts as test users.

After setup, choose Sign up with Google or Sign in with Google on the HTTPS site. No application username/password or linking step is needed. Every signup is a regular private workspace, including the first. There is no cloud owner/admin Google account; server management is through SSH.

Existing local data is preserved. A new Google signup does not merge old accounts by email. Existing Google administrators sign in again as regular users and keep the same workspace data. Local installations retain password login.

Use setup-google-login.bat only for credential changes on the compatible updated application. A real Google browser callback still needs verification with the actual configured Google accounts. Do not bypass correlation validation or browser dangerous-site warnings.

## Google Drive background imports

Enable Google Drive API in the same Google Cloud project and add this authorized
redirect URI to the OAuth web client, alongside its existing sign-in redirect:

```text
https://billing.example.com/api/drive-imports/callback
```

Use your deployment's hostname. The Google Compose override enables Drive
uploads by default. Recreate the app service using the updated override to
apply the change. If your deployment already sets
`GOOGLE_DRIVE_UPLOAD_ENABLED=false`, remove that setting to use the default.
For deployments without the Google Compose override, set
`GoogleDriveUpload__Enabled=true` and
`GoogleDriveUpload__RedirectUri=https://<your-host>/api/drive-imports/callback`.
The app creates the queue tables in the external PostgreSQL database. Its queue
connection uses the tenancy operator role when schema tenancy is enabled.
Preserve the app's Data Protection key volume across redeployments so stored
connections and queued PDF passwords remain usable.

Customers connect Drive under Settings → Profile. They can choose background
processing on the statement upload page and in the Google Pay import dialog.
Background statement uploads accept up to 25 MB and Google Pay ZIPs up to 50 MB.
Queued files expire after 24 hours. App-created staging files are removed after
successful processing or expiry unless Keep Original was selected. If users want
to revoke the connection, they can remove the app's Drive access from their
Google Account. Reconnecting the same Drive account restores access for eligible
jobs that have not expired.

Run live consent and a synthetic statement and Takeout import on the deployed
HTTPS host to validate its Google OAuth configuration.
