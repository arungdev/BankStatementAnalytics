using BankStatementAnalytics.Models;
using Common.Framework.Data;
using Common.Framework.Logging;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

namespace BankStatementAnalytics.Services
{
    /// <summary>
    /// Sweeps each account's configured watch folder (Account.WatchFolderPath)
    /// about once a minute and imports new statement files through the same
    /// pipeline as a manual upload. Poll-based on purpose — a plain sweep
    /// survives service restarts, offline network drives, and files dropped
    /// while the service was stopped, which FileSystemWatcher alone does not.
    /// </summary>
    public class WatchFolderImportService : BackgroundService
    {
        private static readonly TimeSpan StartupDelay = TimeSpan.FromSeconds(15);
        private static readonly TimeSpan SweepInterval = TimeSpan.FromSeconds(60);

        private readonly IServiceScopeFactory _scopeFactory;

        // Released by TriggerSweep to cut the between-sweep wait short ("Import now").
        private readonly SemaphoreSlim _wake = new(0, 1);

        // (accountId, path, lastWriteUtc, length) tuples already handled — imported,
        // recognized as duplicates, or failed. A file edit changes the key, so
        // modified files get retried; everything retries after a service restart.
        // Guarded by _handledLock: request threads call ForgetAccount on revert.
        private readonly HashSet<(Guid, long, string, DateTime, long)> _handled = new();
        private readonly object _handledLock = new();

        // Folders already reported missing, so an offline drive logs once, not every sweep.
        private readonly HashSet<string> _reportedMissing = new(StringComparer.OrdinalIgnoreCase);

        // Per-account "ignore failures recorded before this instant" marks, set by
        // ForgetAccount. Without them the persisted-failure check below would keep
        // suppressing a file even after the user fixed the reason it failed.
        private readonly Dictionary<(Guid,long), DateTime> _retryFailuresFrom = new();
        private static Guid TenantId => Tenancy.AppTenantRuntime.Enabled ? Tenancy.AppTenantRuntime.Context.TenantId : Guid.Empty;

        public WatchFolderImportService(IServiceScopeFactory scopeFactory)
        {
            _scopeFactory = scopeFactory;
        }

        // Completed when the sweep that starts after registration finishes — lets
        // "Import now" hold its HTTP response until results are actually in the DB.
        private TaskCompletionSource? _sweepDone;
        private readonly object _sweepLock = new();
        private bool _stopped;

        /// <summary>
        /// Ask the loop to run its next sweep immediately instead of waiting out the
        /// interval. The returned task completes when that sweep has finished.
        /// </summary>
        public Task TriggerSweepAsync(CancellationToken cancellationToken = default)
        {
            if (cancellationToken.IsCancellationRequested) return Task.FromCanceled(cancellationToken);
            lock (_sweepLock)
            {
                if (_stopped) return Task.FromCanceled(new CancellationToken(true));
                _sweepDone ??= new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                try { _wake.Release(); }
                catch (SemaphoreFullException) { /* a sweep is already queued */ }
                // Cancel only this caller's wait, not the sweep shared by other callers.
                return _sweepDone.Task.WaitAsync(cancellationToken);
            }
        }

        /// <summary>
        /// Drop the account's handled-file memory so a reverted upload's source file
        /// — or a file that failed before the user fixed the cause (a wrong/missing
        /// PDF password) — is picked up again on the next sweep instead of waiting
        /// for a restart. Also clears the persisted-failure suppression, so already
        /// recorded failures stop blocking a fresh attempt.
        /// </summary>
        public void ForgetAccount(long accountId)
        {
            lock (_handledLock)
            {
                _handled.RemoveWhere(k => k.Item1 == TenantId && k.Item2 == accountId);
                _retryFailuresFrom[(TenantId,accountId)] = DateTime.UtcNow;
            }
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            try { await RunSweepsAsync(stoppingToken); }
            finally
            {
                lock (_sweepLock)
                {
                    _stopped = true;
                    _sweepDone?.TrySetCanceled();
                    _sweepDone = null;
                }
            }
        }

        private async Task RunSweepsAsync(CancellationToken stoppingToken)
        {
            // Let NHibernate / embedded Postgres finish initializing.
            try { await Task.Delay(StartupDelay, stoppingToken); }
            catch (OperationCanceledException) { return; }

            Log.Info("Watch-folder auto-import started.");

            while (!stoppingToken.IsCancellationRequested)
            {
                // Claim waiters up front: anyone registering mid-sweep re-releases
                // _wake, so their sweep runs (and completes them) right after this one.
                TaskCompletionSource? waiter;
                lock (_sweepLock)
                {
                    waiter = _sweepDone;
                    _sweepDone = null;
                }
                try
                {
                    await SweepAsync(stoppingToken);
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception ex)
                {
                    // One bad sweep must never kill the loop.
                    Log.Exception(ex);
                }
                finally
                {
                    if (stoppingToken.IsCancellationRequested) waiter?.TrySetCanceled(stoppingToken);
                    else waiter?.TrySetResult();
                }

                // Waits out the interval, but returns early when TriggerSweep releases the semaphore.
                try { await _wake.WaitAsync(SweepInterval, stoppingToken); }
                catch (OperationCanceledException) { break; }
            }
        }

        private async Task SweepAsync(CancellationToken stoppingToken)
        {
            if (!SecurityRuntime.HostFilesEnabled) return;
            if (Tenancy.AppTenantRuntime.Enabled && !Tenancy.AppTenantRuntime.Context.HasScope) {
                foreach(var userId in Tenancy.AppTenantRuntime.ActiveUserIds()) {
                    using var tenant=Tenancy.AppTenantRuntime.EnterUser(userId);
                    await SweepAsync(stoppingToken);
                }
                return;
            }
            var accounts = (await BankStatementAnalytics.Tenancy.AppDatabase.QueryAsync<Account>(
                    a => a.WatchFolderPath != null && a.WatchFolderPath != ""))
                .Where(a => a.WatchEnabled != false)   // null == enabled (pre-flag rows)
                .ToList();

            foreach (var account in accounts)
            {
                if (!account.OwnerUserId.HasValue || Common.Framework.Auth.AuthService.GetUser(account.OwnerUserId.Value) is not { IsActive: true, Role: Common.Framework.Auth.AppRole.Admin }) continue;
                stoppingToken.ThrowIfCancellationRequested();

                var folder = account.WatchFolderPath!;
                if (!Directory.Exists(folder))
                {
                    if (_reportedMissing.Add(folder))
                        Log.Info($"Watch folder not accessible, skipping until it returns: {folder}");
                    continue;
                }
                _reportedMissing.Remove(folder);

                var (formats, _) = TextService.GetSupportedFormats(account.BankName);
                var allowed = new HashSet<string>(
                    formats.Length > 0 ? formats : new[] { ".txt" },
                    StringComparer.OrdinalIgnoreCase);

                List<string> files;
                try
                {
                    files = Directory.EnumerateFiles(folder)
                        .Where(f => allowed.Contains(Path.GetExtension(f)))
                        .OrderBy(f => f, StringComparer.OrdinalIgnoreCase)
                        .ToList();
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
                {
                    Log.Error($"Failed to enumerate watch folder {folder}", ex);
                    continue;
                }

                foreach (var file in files)
                {
                    stoppingToken.ThrowIfCancellationRequested();
                    await ImportFileAsync(account, file);
                }
            }

            // Also sweep Google Pay Takeout watch folder if configured and enabled
            try
            {
                using var scope = _scopeFactory.CreateScope();
                var gpay = scope.ServiceProvider.GetRequiredService<GPayTakeoutService>();
                await gpay.SweepBackgroundAsync(stoppingToken);
            }
            catch (Exception ex)
            {
                Log.Error("Google Pay watch-folder sweep error", ex);
            }
        }

        private async Task ImportFileAsync(Account account, string file)
        {
            (Guid, long, string, DateTime, long) key;
            DateTime lastWriteUtc;
            byte[] bytes;
            try
            {
                var info = new FileInfo(file);
                lastWriteUtc = info.LastWriteTimeUtc;
                key = (TenantId, account.Id, file, lastWriteUtc, info.Length);
                lock (_handledLock)
                {
                    if (_handled.Contains(key))
                        return;
                }

                // A file that already failed and hasn't been touched since would fail
                // the same way again, so don't re-attempt it — otherwise every service
                // restart (which empties _handled) adds another identical failure card
                // to the import history. Editing/replacing the file, or ForgetAccount
                // (e.g. the account's PDF password changed), clears the suppression.
                if (await HasStandingFailureAsync(account.Id, file, lastWriteUtc))
                {
                    lock (_handledLock)
                        _handled.Add(key);
                    return;
                }

                // A file still being written/downloaded is opened exclusively by its
                // writer; leave it for the next sweep instead of importing half a file.
                using (var probe = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.None))
                {
                    if (probe.Length > StatementImportService.MaxFileBytes)
                    {
                        await RecordHistoryAsync(account, file, "Failed", "Statement exceeds the 25 MB limit.", null);
                        lock (_handledLock) _handled.Add(key);
                        return;
                    }
                    bytes = new byte[probe.Length];
                    await probe.ReadExactlyAsync(bytes);
                }
            }
            catch (IOException)
            {
                return; // locked or vanished mid-sweep — retry next time
            }
            catch (UnauthorizedAccessException ex)
            {
                Log.Error($"No read access to {file}", ex);
                return;
            }

            try
            {
                using var scope = _scopeFactory.CreateScope();
                var importer = scope.ServiceProvider.GetRequiredService<StatementImportService>();
                var result = await importer.ImportAsync(
                    account, bytes, Path.GetFileName(file), scope.ServiceProvider.GetRequiredService<StatementPasswordProtector>().Unprotect(account.StatementPassword), autoImported: true);

                switch (result.Outcome)
                {
                    case ImportOutcome.Success:
                        Log.Info($"Auto-imported {file} for account {account.Id}: {result.NewCount} new of {result.Total} transactions.");
                        await RecordHistoryAsync(account, file, "Success", null, result.Upload!.Id);
                        break;
                    case ImportOutcome.Duplicate:
                        // Normal: the file was imported on an earlier sweep or uploaded manually.
                        break;
                    case ImportOutcome.InvalidFile:
                        Log.Error($"Auto-import skipped {file} for account {account.Id}: {result.Error}");
                        await RecordHistoryAsync(account, file, "Failed", result.Error, null);
                        break;
                }
            }
            catch (Exception ex)
            {
                Log.Error($"Auto-import failed for {file} (account {account.Id})", ex);
                await RecordHistoryAsync(account, file, "Failed", ex.Message, null);
            }

            // Handled either way — success, duplicate, or failure. Failures are not
            // retried every sweep, and (via the recorded ImportHistory row) not on
            // restart either; a change to the file or a ForgetAccount — revert, or
            // the account's PDF password being changed — retries.
            lock (_handledLock)
                _handled.Add(key);
        }

        /// <summary>
        /// True when this file has a recorded failure that still applies: the failure
        /// was logged after the file was last written, and after any ForgetAccount
        /// mark for the account. Survives restarts (unlike <see cref="_handled"/>),
        /// which is what stops repeat attempts piling up duplicate history rows.
        /// </summary>
        private async Task<bool> HasStandingFailureAsync(long accountId, string file, DateTime lastWriteUtc)
        {
            DateTime? retryFrom;
            lock (_handledLock)
                retryFrom = _retryFailuresFrom.TryGetValue((TenantId,accountId), out var t) ? t : null;

            try
            {
                var accId = (int)accountId;
                var failures = await BankStatementAnalytics.Tenancy.AppDatabase.QueryAsync<ImportHistory>(
                    h => h.AccountId == accId && h.SourcePath == file && h.Status == "Failed");
                if (failures.Count == 0) return false;

                var lastAttempt = failures.Max(h => h.CreatedAt);
                return lastAttempt >= lastWriteUtc && (retryFrom == null || lastAttempt >= retryFrom.Value);
            }
            catch (Exception ex)
            {
                // Never let a history lookup stop an import; fall through and try.
                Log.Exception(ex);
                return false;
            }
        }

        private static async Task RecordHistoryAsync(Account account, string file, string status, string? error, Guid? uploadId)
        {
            try
            {
                var accountId = (int)account.Id;
                var trimmed = error?.Length > 2000 ? error[..2000] : error;

                // Earlier failures of this same file are what this attempt supersedes:
                // one of them is reused (so a repeat failure refreshes a single card
                // instead of stacking another, and a later success clears the card
                // rather than leaving it beside the success), the rest are dropped.
                var priorFailures = (await BankStatementAnalytics.Tenancy.AppDatabase.QueryAsync<ImportHistory>(
                        h => h.AccountId == accountId && h.SourcePath == file && h.Status == "Failed"))
                    .OrderByDescending(h => h.CreatedAt)
                    .ToList();

                if (priorFailures.Count > 0)
                {
                    var row = priorFailures[0];
                    row.FileName = Path.GetFileName(file);
                    row.Status = status;
                    row.Error = trimmed;
                    row.CreatedAt = DateTime.UtcNow;
                    row.UploadId = uploadId;
                    await BankStatementAnalytics.Tenancy.AppDatabase.UpdateAsync(row);

                    foreach (var stale in priorFailures.Skip(1))
                        await BankStatementAnalytics.Tenancy.AppDatabase.DeleteAsync(stale);
                    return;
                }

                await BankStatementAnalytics.Tenancy.AppDatabase.SaveAsync(new ImportHistory
                {
                    Id = Guid.NewGuid(),
                    AccountId = accountId,
                    FileName = Path.GetFileName(file),
                    SourcePath = file,
                    Status = status,
                    Error = trimmed,
                    CreatedAt = DateTime.UtcNow,
                    UploadId = uploadId
                });
            }
            catch (Exception ex)
            {
                // History is best-effort; never let it break the sweep.
                Log.Exception(ex);
            }
        }
    }
}
