using Common.Framework.Deployment;
using System.Collections.Generic;
using BankStatementAnalytics.EnumClass;
using BankStatementAnalytics.Models;
using BankStatementAnalytics.Services;
using BankStatementAnalytics.Services.Parser;
using BankStatementAnalytics.Services.Pdf;
using Common.Framework.Data;
using Common.Framework.Web;
using Microsoft.AspNetCore.Mvc;
using NHibernate.Linq;
using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;

namespace BankStatementAnalytics.Controllers.Api
{
    [ApiController]
    [Route("api/statements")]
    public class StatementApiController : TenantControllerBase
    {
        private readonly StatementImportService _importer;
        private readonly StatementPasswordProtector _passwords;

        public StatementApiController(StatementImportService importer, StatementPasswordProtector passwords)
        {
            _importer = importer;
            _passwords = passwords;
        }

        // GET: api/statements/accounts
        [HttpGet("accounts")]
        public async Task<IActionResult> GetAccounts([FromServices] DeploymentCapabilities capabilities)
        {
            var accounts = await BankStatementAnalytics.Tenancy.AppDatabase.QueryAsync<Account>(a => a.OwnerUserId == CurrentUserId);

            using var session = BankStatementAnalytics.Tenancy.AppDatabase.GetSession();

            // Latest statement per credit card, fetched once for every card rather than
            // re-reading the summaries table inside the per-account loop. Ordered in SQL
            // (null StatementDate sorts oldest) so the first row per account is the latest.
            var cardAccountIds = accounts
                .Where(a => a.BankName == Bank.HDFCCreditCard)
                .Select(a => a.Id)
                .ToList();

            var latestSummaryByAccount = cardAccountIds.Count == 0
                ? new Dictionary<long, CardStatementSummary>()
                : session.Query<CardStatementSummary>()
                    .Where(s => cardAccountIds.Contains(s.AccountId))
                    .OrderByDescending(s => s.StatementDate ?? DateTime.MinValue)
                    .ThenByDescending(s => s.CreatedAt)
                    .ToList()
                    .GroupBy(s => s.AccountId)
                    .ToDictionary(g => g.Key, g => g.First());

            var canManageHostFiles = capabilities.Allows(DeploymentFeature.HostFiles, User);
            var latestTransactions = AccountSummaryQueries.Latest(session, accounts.Select(a => a.Id).ToList());
            var cardBalances = AccountSummaryQueries.CardBalances(session, cardAccountIds, latestSummaryByAccount);
            var result = new List<object>();
            foreach (var a in accounts)
            {
                latestTransactions.TryGetValue(a.Id, out var lastTxn);
                decimal? balance = a.BankName == Bank.HDFCCreditCard
                    ? cardBalances.GetValueOrDefault(a.Id) : lastTxn?.Balance;

                result.Add(new
                {
                    a.Id,
                    a.OwnerUserId,
                    a.AccountNumber,
                    a.AccountHolderName,
                    a.BankName,
                    a.BranchCode,
                    a.MaskedAccountNumber,
                    a.CreditLimit,
                    a.StatementDay,
                    a.SharedLimitAccountId,
                    WatchFolderPath = canManageHostFiles ? a.WatchFolderPath : null,
                    WatchEnabled = canManageHostFiles && a.WatchEnabled != false,
                    HasStatementPassword = !string.IsNullOrEmpty(a.StatementPassword),
                    Balance = balance,
                    BalanceLabel = a.BankName == Bank.HDFCCreditCard ? "Outstanding" : "Balance",
                    LastTransaction = lastTxn == null ? null : new
                    {
                        Date = lastTxn.TransactionDate,
                        Description = !string.IsNullOrEmpty(lastTxn.Merchant) ? lastTxn.Merchant : lastTxn.Description,
                        Amount = lastTxn.Credit - lastTxn.Debit
                    }
                });
            }
            return Ok(result);
        }

        // GET: api/statements/{accountId}
        // accountId 0 + accountIds=1,2,3 is the combined "All accounts" form (same
        // CSV contract as trends/merchants); each row then carries its own account.
        [HttpGet("{accountId}")]
        public async Task<IActionResult> GetTransactions(
     long accountId,
     [FromQuery] string? accountIds = null,
     [FromQuery] int page = 1,
     [FromQuery] int pageSize = 0,
     [FromQuery] int? year = null,
     [FromQuery] int? month = null,
     [FromQuery] DateTime? startDate = null,
     [FromQuery] DateTime? endDate = null,
     [FromQuery] bool uncategorizedOnly = false,
     [FromQuery] string? search = null,
     [FromQuery] Guid? uploadId = null,
     [FromQuery] string? sortBy = null,
     [FromQuery] string? sortDir = null,
     [FromQuery] decimal? minAmount = null,
     [FromQuery] decimal? maxAmount = null,
     [FromQuery] string? category = null)
        {
            using var session = BankStatementAnalytics.Tenancy.AppDatabase.GetSession();

            Account? account = null;
            IQueryable<BankTransaction> query;

            if (!string.IsNullOrWhiteSpace(accountIds))
            {
                var ownedIds = AccountAccess.OwnedIdSet(session, CurrentUserId);
                var scopeIds = AccountAccess.FilterOwned(accountIds, ownedIds);
                if (scopeIds.Count == 0)
                    return Ok(new { accountId, totalCount = 0, transactions = Array.Empty<object>() });

                query = session.Query<BankTransaction>()
                    .Where(t => scopeIds.Contains(t.AccountId));
            }
            else
            {
                account = BankStatementAnalytics.Tenancy.AppDatabase.GetById<Account>((long)accountId);
                if (account is null || !Owns(account))
                    return NotFound();

                var bankType = BankTypeCode.For(account.BankName);
                query = session.Query<BankTransaction>()
                    .Where(t => t.AccountId == accountId && t.BankType == bankType);
            }

            // Rows a specific upload added (duplicates keep their first upload's id,
            // so this is exactly that upload's "new" transactions).
            if (uploadId.HasValue)
                query = query.Where(t => t.UploadId == uploadId.Value);

            // Month attribution uses COALESCE(EffectiveDate, TransactionDate) so merchants
            // flagged ShiftToNextMonth (e.g. month-end salary) appear under the next month.
            if (year.HasValue && month.HasValue)
            {
                var monthStart = new DateTime(year.Value, month.Value, 1);
                var monthEnd = monthStart.AddMonths(1);
                query = query.Where(t => (t.EffectiveDate ?? t.TransactionDate) >= monthStart
                                      && (t.EffectiveDate ?? t.TransactionDate) < monthEnd);
            }
            else
            {
                if (startDate.HasValue)
                    query = query.Where(t => (t.EffectiveDate ?? t.TransactionDate) >= startDate.Value.Date);
                if (endDate.HasValue)
                {
                    var endOfDay = endDate.Value.Date.AddDays(1).AddTicks(-1);
                    query = query.Where(t => (t.EffectiveDate ?? t.TransactionDate) <= endOfDay);
                }
            }

            if (uncategorizedOnly)
            {
                // Filter before paging/counting, including categories displayed from splits.
                var categorizedSplits = session.Query<TransactionSplit>()
                    .Where(s => s.Category != null && s.Category != "");
                query = query.Where(t =>
                    (t.CategoryOverride == null || t.CategoryOverride == "") &&
                    (t.CounterParty == null || t.CounterParty.Category == null || t.CounterParty.Category == "") &&
                    !categorizedSplits.Any(s =>
                        s.ParentAccountId == t.AccountId &&
                        s.ParentBankReference == t.BankReference &&
                        (s.ParentBankType ?? "") == (t.BankType ?? "")));
            }

            if (!string.IsNullOrWhiteSpace(search))
            {
                var term = search.Trim().ToLower();
                query = query.Where(t =>
                    (t.CounterParty != null && t.CounterParty.Name.ToLower().Contains(term)) ||
                    t.Description.ToLower().Contains(term) ||
                    t.UpiReference.ToLower().Contains(term));
            }

            if (minAmount.HasValue)
                query = query.Where(t => (t.Debit + t.Credit) >= minAmount.Value);
            if (maxAmount.HasValue)
                query = query.Where(t => (t.Debit + t.Credit) <= maxAmount.Value);

            if (!string.IsNullOrWhiteSpace(category))
            {
                var cat = category.Trim();
                var splitRefs = await session.Query<TransactionSplit>()
                    .Where(s => s.Category == cat)
                    .Select(s => s.ParentBankReference)
                    .ToListAsync();

                if (splitRefs.Count > 0)
                {
                    query = query.Where(t =>
                        (t.CategoryOverride != null && t.CategoryOverride != "" && t.CategoryOverride == cat) ||
                        ((t.CategoryOverride == null || t.CategoryOverride == "") && t.CounterParty != null && t.CounterParty.Category == cat) ||
                        splitRefs.Contains(t.BankReference));
                }
                else
                {
                    query = query.Where(t =>
                        (t.CategoryOverride != null && t.CategoryOverride != "" && t.CategoryOverride == cat) ||
                        ((t.CategoryOverride == null || t.CategoryOverride == "") && t.CounterParty != null && t.CounterParty.Category == cat));
                }
            }

            // Column sorting — whitelisted fields only; anything else falls back to
            // the default date-descending order. Category/merchant sort on the same
            // effective values the projection returns (override beats merchant default).
            var descending = !string.Equals(sortDir, "asc", StringComparison.OrdinalIgnoreCase);
            IOrderedQueryable<BankTransaction> ordered = (sortBy ?? "").ToLowerInvariant() switch
            {
                "merchant" => descending
                    ? query.OrderByDescending(t => t.CounterParty != null ? t.CounterParty.Name : null)
                    : query.OrderBy(t => t.CounterParty != null ? t.CounterParty.Name : null),
                "category" => descending
                    ? query.OrderByDescending(t => t.CategoryOverride ?? (t.CounterParty != null ? t.CounterParty.Category : null))
                    : query.OrderBy(t => t.CategoryOverride ?? (t.CounterParty != null ? t.CounterParty.Category : null)),
                // One of Debit/Credit is always zero, so their sum is the amount.
                "amount" => descending
                    ? query.OrderByDescending(t => t.Debit + t.Credit)
                    : query.OrderBy(t => t.Debit + t.Credit),
                _ => descending
                    ? query.OrderByDescending(t => t.TransactionDate)
                    : query.OrderBy(t => t.TransactionDate),
            };

            var projectedQuery = ordered
                .ThenByDescending(t => t.TransactionDate)
                .ThenBy(t => t.AccountId).ThenBy(t => t.BankType).ThenBy(t => t.BankReference)
                .Select(t => new
                {
                    Id = t.BankReference,
                    AccountId = t.AccountId,
                    TransactionType = t.TransactionType,
                    TransactionDate = t.TransactionDate,
                    Description = t.Description,
                    UpiReference = t.UpiReference,
                    t.CustomerReference,
                    Merchant = t.CounterParty != null ? t.CounterParty.Name : "-",
                    Mode = t.Mode,
                    Debit = t.Debit,
                    Credit = t.Credit,
                    Balance = t.Balance,
                    BankType = t.BankType,
                    Category = t.CategoryOverride ?? (t.CounterParty != null ? t.CounterParty.Category : null),
                    SubCategory = t.SubCategoryOverride ?? (t.CounterParty != null ? t.CounterParty.SubCategory : null),
                    Tags = t.Tags != null ? t.Tags.Split(',').ToList() : new List<string>(),
                    Note = t.Note,
                    // Own-money move: parser-marked (CC bill payment) or a detected
                    // inter-account transfer pair — excluded from analytics.
                    IsTransfer = t.TransferGroupId != null || (t.Mode != null && t.Mode == "TRANSFER")
                });

            var paged = await projectedQuery.ToPagedResultAsync(page, pageSize);

            var splitsLookup = await TransactionSplitHelper.GetPageSplitsAsync(session,
                paged.Items.Select(t => new TransactionSplitHelper.SplitParentKey(t.AccountId, t.Id, t.BankType ?? "")));

            var transactions = paged.Items.Select(t =>
            {
                // Older IOB imports retain the narration but lack the parsed details.
                var remarks = t.BankType == "IOB" && t.Mode == "OTHER" && t.Description != null
                    ? BankStatementAnalytics.Services.Parser.OpTransactionParser.ParseAdditionalRemarks(t.Description)
                    : default;
                var splits = splitsLookup[new TransactionSplitHelper.SplitParentKey(t.AccountId, t.Id, t.BankType ?? string.Empty)].ToList();
                return new
                {
                    t.Id,
                    BankReference = t.Id,
                    t.AccountId,
                    t.TransactionType,
                    t.TransactionDate,
                    t.Description,
                    t.UpiReference,
                    TransferReference = string.IsNullOrEmpty(t.CustomerReference) ? remarks.Reference : t.CustomerReference,
                    Merchant = t.Merchant == "-" ? remarks.Name ?? t.Merchant : t.Merchant,
                    Mode = remarks.Name != null ? remarks.Mode : t.Mode,
                    t.Debit,
                    t.Credit,
                    t.Balance,
                    t.BankType,
                    Category = splits.Count > 0
                        ? string.Join(", ", splits.Select(s => s.Category).Where(c => !string.IsNullOrEmpty(c)).Distinct())
                        : t.Category,
                    t.SubCategory,
                    t.Tags,
                    t.Note,
                    t.IsTransfer,
                    HasSplits = splits.Count > 0,
                    SplitsCount = splits.Count,
                    SplitCategories = splits.Select(s => s.Category).Where(c => !string.IsNullOrEmpty(c)).Distinct().ToList(),
                    Splits = splits.Select(s => new
                    {
                        Amount = s.Amount,
                        Category = s.Category,
                        SubCategory = s.SubCategory,
                        Note = s.Note
                    }).ToList()
                };
            }).ToList();

            return Ok(new
            {
                accountId,
                AccountNumber = account?.AccountNumber,
                BankName = account?.BankName,
                totalCount = paged.TotalCount,
                transactions
            });
        }

        // GET: api/statements/uploads
        [HttpGet("uploads")]
        public IActionResult GetUploads([FromQuery] int? accountId, [FromServices] DeploymentCapabilities capabilities)
        {
            using var session = BankStatementAnalytics.Tenancy.AppDatabase.GetSession();

            var ownedAccountIds = AccountAccess.OwnedIdSet(session, CurrentUserId);

            if (accountId.HasValue && !ownedAccountIds.Contains(accountId.Value))
                return NotFound();

            // Never return uploads across accounts the caller doesn't own, even when
            // accountId is omitted (the "all uploads" path). Both filters run in SQL —
            // reading every user's uploads just to discard most of them in memory got
            // more wasteful with each account added.
            // Upload.AccountId is an int, so the id list is narrowed to match — an
            // int/long comparison inside the expression tree needs a Convert node
            // NHibernate would have to translate.
            var ownedIdList = ownedAccountIds.Select(id => (int)id).ToList();
            var uploadsQuery = session.Query<Models.Upload>()
                .Where(u => u.AccountId != null && ownedIdList.Contains(u.AccountId.Value));

            if (accountId.HasValue)
            {
                uploadsQuery = uploadsQuery.Where(u => u.AccountId == accountId.Value);
            }

            var uploads = uploadsQuery.ToList();

            // Only count transactions tied to the uploads we're actually returning.
            var uploadIds = uploads.Select(u => u.Id).ToHashSet();
            var txCounts = session.Query<BankTransaction>()
                .Where(t => t.UploadId != null && uploadIds.Contains(t.UploadId.Value))
                .GroupBy(t => t.UploadId)
                .Select(g => new { UploadId = g.Key, Count = g.Count() })
                .ToList();

            var retainOriginals = capabilities.IsEnabled(DeploymentFeature.OriginalUploads);
            var result = uploads.OrderByDescending(u => u.UploadedAt).Select(u =>
            {
                // Legacy uploads (created before total/new tracking) have 0 stored - fall back
                // to the count of transactions tied to this UploadId for the total.
                var tiedCount = txCounts.FirstOrDefault(c => c.UploadId.HasValue && c.UploadId.Value == u.Id)?.Count ?? 0;
                var total = u.TotalCount > 0 ? u.TotalCount : tiedCount;
                return new
                {
                    u.Id,
                    u.FileName,
                    StoredName = retainOriginals ? u.StoredName : "",
                    u.AccountId,
                    Path = retainOriginals ? u.Path : "",
                    u.UploadedAt,
                    u.TransactionId,
                    u.AutoImported,
                    TotalCount = total,
                    NewCount = u.NewCount,
                    ImportStatus = u.ImportStatus ?? "Complete",
                    Warnings = System.Text.Json.JsonSerializer.Deserialize<List<string>>(u.ImportWarnings ?? "[]") ?? new(),
                    TransactionCount = total   // back-compat alias
                };
            });

            return Ok(result);
        }

        // POST: api/statements/auto-imports/sweep — run the watch-folder sweep now
        // instead of waiting out the interval ("Import now" in Settings). Responds
        // after the sweep finishes so the client can refetch and see the results,
        // capped so an unreachable folder can't hang the request indefinitely.
        [HttpPost("auto-imports/sweep"), RequiresDeploymentFeature(DeploymentFeature.HostFiles)]
        public async Task<IActionResult> TriggerSweep([FromServices] WatchFolderImportService watcher)
        {
            try
            {
                await watcher.TriggerSweepAsync(HttpContext.RequestAborted)
                    .WaitAsync(TimeSpan.FromSeconds(90), HttpContext.RequestAborted);
                return Ok(new { completed = true });
            }
            catch (TimeoutException) { return Ok(new { completed = false }); }
        }

        // POST: api/statements/auto-imports/{historyId}/retry — re-attempt one
        // failed auto-import after supplying the PDF password ("Try again" in the
        // history). Re-imports that specific file directly and, on success, marks
        // its history row as Success so the attempt stays in auto-import history.
        [HttpPost("auto-imports/{historyId:guid}/retry"), RequiresDeploymentFeature(DeploymentFeature.HostFiles)]
        public async Task<IActionResult> RetryAutoImport(Guid historyId,
            [FromBody] RetryAutoImportRequest request)
        {
            var history = BankStatementAnalytics.Tenancy.AppDatabase.GetById<ImportHistory>(historyId);
            if (history == null)
                return NotFound();

            var account = BankStatementAnalytics.Tenancy.AppDatabase.GetById<Account>((long)history.AccountId);
            if (account is null || !Owns(account))
                return NotFound();

            if (string.IsNullOrEmpty(history.SourcePath) || !System.IO.File.Exists(history.SourcePath))
                return BadRequest(new { message = "The file is no longer in the watch folder." });

            // One-time password to open THIS file only — never persisted to the
            // account. Falls back to the account's saved password when none is given.
            var password = string.IsNullOrEmpty(request?.Password) ? _passwords.Unprotect(account.StatementPassword) : request!.Password;
            if (new FileInfo(history.SourcePath).Length > StatementImportService.MaxFileBytes)
                return BadRequest(new { message = "Statement exceeds the 25 MB limit." });

            byte[] bytes;
            try { bytes = await System.IO.File.ReadAllBytesAsync(history.SourcePath); }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                return BadRequest(new { message = "Could not read the file. It may be open or still downloading." });
            }

            var result = await _importer.ImportAsync(
                account, bytes, history.FileName, password, autoImported: true);

            switch (result.Outcome)
            {
                case ImportOutcome.Success:
                case ImportOutcome.Duplicate:
                    // Converted in place, not deleted — the attempt should stay
                    // visible in auto-import history as a success after a retry.
                    // (Duplicate means the file is already in via another upload,
                    // so there's no new Upload row to link.)
                    history.Status = "Success";
                    history.Error = null;
                    history.CreatedAt = DateTime.UtcNow;
                    history.UploadId = result.Upload?.Id;
                    await BankStatementAnalytics.Tenancy.AppDatabase.UpdateAsync(history);

                    // Earlier attempts on the same file (recorded before failures were
                    // updated in place) are now resolved too — drop them, or the card
                    // this retry just cleared would come straight back.
                    foreach (var stale in await BankStatementAnalytics.Tenancy.AppDatabase.QueryAsync<ImportHistory>(
                                 h => h.AccountId == history.AccountId
                                      && h.SourcePath == history.SourcePath
                                      && h.Status == "Failed"))
                        await BankStatementAnalytics.Tenancy.AppDatabase.DeleteAsync(stale);

                    return Ok(new { result.Total, result.NewCount, duplicate = result.Outcome == ImportOutcome.Duplicate });
                default:
                    // Still failing (e.g. wrong password) — refresh the message/time in place.
                    history.Error = result.Error;
                    history.CreatedAt = DateTime.UtcNow;
                    await BankStatementAnalytics.Tenancy.AppDatabase.UpdateAsync(history);
                    return BadRequest(new { message = result.Error ?? "Import failed." });
            }
        }

        // GET: api/statements/auto-imports — watch-folder import attempts, including
        // failures (which leave no Upload row behind).
        [HttpGet("auto-imports"), RequiresDeploymentFeature(DeploymentFeature.ImportHistory)]
        public IActionResult GetAutoImports([FromQuery] int? accountId)
        {
            using var session = BankStatementAnalytics.Tenancy.AppDatabase.GetSession();

            var ownedAccountIds = AccountAccess.OwnedIdSet(session, CurrentUserId);

            if (accountId.HasValue && !ownedAccountIds.Contains(accountId.Value))
                return NotFound();

            // Ownership filtered in SQL rather than after loading every user's history.
            // ImportHistory.AccountId is an int — see the note in GetUploads.
            var ownedIdList = ownedAccountIds.Select(id => (int)id).ToList();
            var query = session.Query<ImportHistory>()
                .Where(h => ownedIdList.Contains(h.AccountId));
            if (accountId.HasValue)
                query = query.Where(h => h.AccountId == accountId.Value);

            var rows = query.ToList();

            // Collapse repeat failures of the same file into one entry (newest wins,
            // with the attempt count) — older duplicates from before failures were
            // recorded in place would otherwise show as a stack of identical cards.
            var failures = rows
                .Where(h => h.Status == "Failed")
                .GroupBy(h => (h.AccountId, Key: h.SourcePath ?? h.FileName))
                .Select(g =>
                {
                    var latest = g.OrderByDescending(h => h.CreatedAt).First();
                    return new { Row = latest, Attempts = g.Count() };
                });

            var items = rows
                .Where(h => h.Status != "Failed")
                .Select(h => new { Row = h, Attempts = 1 })
                .Concat(failures)
                .OrderByDescending(x => x.Row.CreatedAt)
                .Take(100)
                .Select(x => new
                {
                    x.Row.Id,
                    x.Row.AccountId,
                    x.Row.FileName,
                    x.Row.Status,
                    x.Row.Error,
                    x.Row.CreatedAt,
                    x.Row.UploadId,
                    x.Attempts
                });

            return Ok(items);
        }

        // POST: api/statements/upload
        [HttpPost("upload")]
        [RequestSizeLimit(26_000_000)]
        [RequestFormLimits(MultipartBodyLengthLimit = 26_000_000)]
        public async Task<IActionResult> Upload(IFormFile file, [FromForm] long accountId, [FromForm] string? password = null)
        {
            var account = BankStatementAnalytics.Tenancy.AppDatabase.GetById<Account>(accountId);
            if (account is null || !Owns(account))
                return NotFound();

            if (file == null || file.Length == 0)
                return BadRequest("File is empty");
            if (file.Length > StatementImportService.MaxFileBytes)
                return BadRequest("Statement exceeds the 25 MB limit.");

            await using var stream = file.OpenReadStream();
            var bytes = await BoundedUpload.ReadAsync(stream, StatementImportService.MaxFileBytes, HttpContext.RequestAborted);

            var effectivePassword = string.IsNullOrEmpty(password) ? _passwords.Unprotect(account.StatementPassword) : password;
            var result = await _importer.ImportAsync(account, bytes, file.FileName, effectivePassword, autoImported: false);

            // Friendly parse errors become explicit 400s (the global middleware
            // would flatten them into generic 500s); unexpected failures rethrow
            // inside ImportAsync for the middleware to log as a 500.
            if (result.Outcome == ImportOutcome.Duplicate)
                return Conflict(result.Error);
            if (result.Outcome == ImportOutcome.InvalidFile)
                return BadRequest(result.Error);

            var upload = result.Upload!;
            return Ok(new
            {
                upload.Id,
                upload.FileName,
                upload.StoredName,
                upload.AccountId,
                upload.Path,
                upload.UploadedAt,
                upload.TransactionId,
                TotalCount = result.Total,
                NewCount = result.NewCount,
                DuplicateCount = result.Total - result.NewCount,
                Warnings = result.Warnings,
                TransactionCount = result.Total   // back-compat alias
            });
        }

        // DELETE: api/statements/upload/{id}
        [HttpDelete("upload/{id:guid}")]
        public async Task<IActionResult> DeleteUpload(Guid id, [FromServices] WatchFolderImportService watcher)
        {
            var upload = BankStatementAnalytics.Tenancy.AppDatabase.GetById<Models.Upload>(id);
            if (upload == null)
                return NotFound();

            var uploadAccount = upload.AccountId.HasValue ? BankStatementAnalytics.Tenancy.AppDatabase.GetById<Account>((long)upload.AccountId.Value) : null;
            if (!Owns(uploadAccount))
                return NotFound();
            if (upload.ImportStatus == "Pending")
                return Conflict(new { message = "This statement is still importing. Wait for it to finish before reverting." });

            using var accountGate = await ImportAccountGate.AcquireAsync(uploadAccount!.Id);
            using var session = BankStatementAnalytics.Tenancy.AppDatabase.GetSession();
            var currentUpload = await session.GetAsync<Models.Upload>(id);
            if (currentUpload == null) return NotFound();
            upload = currentUpload;
            using var sessionTx = session.BeginTransaction();
            if (upload.TransactionId.HasValue)
            {
                var record = await session.GetAsync<Models.UploadTransaction>(upload.TransactionId.Value);
                if (record != null) await session.DeleteAsync(record);
            }

            var transactions = session.Query<BankTransaction>().Where(t => t.UploadId == id).ToList();
            var deletedKeys = transactions
                .Select(t => (t.AccountId, t.BankReference, BankType: t.BankType ?? string.Empty))
                .ToHashSet();
            if (deletedKeys.Count > 0)
            {
                var deletedRefs = deletedKeys.Select(k => k.BankReference).Distinct().ToList();
                foreach (var refChunk in deletedRefs.Chunk(250))
                {
                    var batch = refChunk.ToList();
                    var splits = session.Query<TransactionSplit>()
                        .Where(s => s.ParentAccountId == uploadAccount!.Id && batch.Contains(s.ParentBankReference))
                        .ToList();
                    foreach (var sp in splits)
                        if (deletedKeys.Contains((sp.ParentAccountId, sp.ParentBankReference, sp.ParentBankType ?? string.Empty)))
                            await session.DeleteAsync(sp);

                    var splitGroups = session.Query<SplitGroup>()
                        .Where(g => g.ParentAccountId == uploadAccount!.Id && g.ParentBankReference != null && batch.Contains(g.ParentBankReference))
                        .ToList();
                    foreach (var g in splitGroups)
                    {
                        if (deletedKeys.Contains((g.ParentAccountId!.Value, g.ParentBankReference!, g.ParentBankType ?? string.Empty)))
                        {
                            g.ParentAccountId = null;
                            g.ParentBankReference = null;
                            g.ParentBankType = null;
                            g.ParentTransactionType = null;
                            await session.UpdateAsync(g);
                        }
                    }

                    var splitMembers = session.Query<SplitGroupMember>()
                        .Where(m => m.LinkedAccountId == uploadAccount!.Id && m.LinkedBankReference != null && batch.Contains(m.LinkedBankReference))
                        .ToList();
                    foreach (var m in splitMembers)
                    {
                        if (deletedKeys.Contains((m.LinkedAccountId!.Value, m.LinkedBankReference!, m.LinkedBankType ?? string.Empty)))
                        {
                            m.LinkedAccountId = null;
                            m.LinkedBankReference = null;
                            m.LinkedBankType = null;
                            m.LinkedTransactionType = null;
                            await session.UpdateAsync(m);
                        }
                    }
                }
            }
            foreach (var t in transactions) { await session.DeleteAsync(t); }

            // A CC statement upload also produced a statement summary — revert it too.
            var summaries = session.Query<CardStatementSummary>().Where(s => s.UploadId == id).ToList();
            foreach (var s in summaries) { await session.DeleteAsync(s); }

            // Keep a durable file-cleanup record if deletion fails or the process
            // stops after the financial records have been reverted.
            upload.ImportStatus = "Deleting";
            await sessionTx.CommitAsync();

            UploadStorage.DeleteFile(upload.StoredName);

            await BankStatementAnalytics.Tenancy.AppDatabase.DeleteAsync(upload);

            // The watcher remembers files it already processed; forget them so a
            // reverted statement still sitting in the watch folder imports again
            // on the next sweep (instead of only after a service restart).
            if (upload.AccountId.HasValue)
                watcher.ForgetAccount(upload.AccountId.Value);

            return Ok(new { message = "Reverted" });
        }

        public class RetryAutoImportRequest
        {
            public string? Password { get; set; }
        }
    }
}
