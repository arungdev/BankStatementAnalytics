using BankStatementAnalytics.Data;
using BankStatementAnalytics.EnumClass;
using BankStatementAnalytics.Models;
using BankStatementAnalytics.Services;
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
    [Route("api/accounts")]
    public class AccountApiController : TenantControllerBase
    {
        private readonly StatementPasswordProtector _passwords;
        public AccountApiController(StatementPasswordProtector passwords) => _passwords = passwords;

        // GET: api/accounts/{id}/supported-formats
        [HttpGet("{id}/supported-formats")]
        public IActionResult GetSupportedFormats(long id)
        {
            var account = BankStatementAnalytics.Tenancy.AppDatabase.GetById<Account>(id);
            if (account is null || !Owns(account)) return NotFound();

            // Registry-driven so new parser registrations (e.g. PDF) flow to the
            // client's file-picker accept attribute automatically.
            var (formats, label) = TextService.GetSupportedFormats(account.BankName);
            if (formats.Length == 0)
            {
                formats = new[] { ".txt" };
                label = "TXT";
            }

            return Ok(new
            {
                bankName = account.BankName.ToString(),
                formats,
                label,
                downloadGuide = DownloadGuide(account.BankName)
            });
        }

        // Per-bank guidance on where to export the supported statement file.
        private static object? DownloadGuide(Bank bank) => bank switch
        {
            Bank.SBI => new
            {
                label = "State Bank of India (.pdf)",
                steps = new[] { "Upload your SBI account statement PDF.", "Enter the PDF password if the statement is protected." }
            },
            Bank.HDFC => new
            {
                label = "HDFC Bank (.txt / .pdf)",
                steps = new[]
                {
                    "Log in to HDFC NetBanking.",
                    "Go to Accounts → Enquire → Statement of Account (or \"Download Historical Transactions\").",
                    "Pick the account and the date range you want.",
                    "Choose the \"Delimited (.txt)\" file type and download.",
                    "Or upload the monthly e-statement PDF emailed by the bank — enter its PDF password if it's protected."
                }
            },
            Bank.HDFCCreditCard => new
            {
                label = "HDFC Credit Card (.csv / .pdf)",
                steps = new[]
                {
                    "Log in to HDFC NetBanking.",
                    "Go to Cards → Credit Cards → View / Download Statement.",
                    "Select the card and billing period.",
                    "Download the statement in CSV format.",
                    "Or upload the monthly e-statement PDF emailed by the bank — enter its PDF password if it's protected."
                }
            },
            Bank.IOB => new
            {
                label = "Indian Overseas Bank (.txt / .pdf)",
                steps = new[]
                {
                    "Log in to IOB NetBanking.",
                    "Go to Account Statement / Statement of Account.",
                    "Select the account and the period you want.",
                    "Download / export the statement as a text (.txt) file.",
                    "Or upload the e-statement PDF — enter its PDF password if it's protected."
                }
            },
            _ => null
        };

        // GET: api/accounts/banks
        [HttpGet("banks")]
        public IActionResult GetBanks()
        {
            var banks = Enum.GetValues<Bank>()
                .Select(b => new { value = b.ToString(), label = BankLabel(b) });
            return Ok(banks);
        }

        private static string BankLabel(Bank bank) => bank switch
        {
            Bank.HDFC => "HDFC",
            Bank.HDFCCreditCard => "HDFC Credit Card",
            Bank.IOB => "IOB",
            Bank.SBI => "State Bank of India (SBI)",
            _ => bank.ToString()
        };

        // GET: api/accounts
        [HttpGet]
        public async Task<IActionResult> GetAll()
        {
            var accounts = (await BankStatementAnalytics.Tenancy.AppDatabase.QueryAsync<Account>(a => a.OwnerUserId == CurrentUserId))
                .Select(a => new { a.Id, a.AccountHolderName, a.BankName, a.StatementDay, MaskedAccountNumber = a.MaskedAccountNumber });
            return Ok(accounts);
        }

        // GET: api/accounts/{id}
        [HttpGet("{id}")]
        public IActionResult GetById(long id)
        {
            var account = BankStatementAnalytics.Tenancy.AppDatabase.GetById<Account>(id);
            if (account is null || !Owns(account))
                return NotFound();

            var dto = new { account.Id, account.AccountHolderName, account.BankName, account.StatementDay, MaskedAccountNumber = account.MaskedAccountNumber };
            return Ok(dto);
        }

        // POST: api/accounts
        [HttpPost]
        public async Task<IActionResult> Create([FromBody] CreateAccountRequest request)
        {
            if (request == null || string.IsNullOrWhiteSpace(request.AccountHolderName)
                || request.AccountHolderName.Length > 100 || request.AccountNumber == null || request.AccountNumber.Length > 50
                || request.BranchCode?.Length > 100 || request.CreditLimit is < 0
                || !System.Enum.IsDefined(request.BankName) || request.StatementDay is < 1 or > 31)
                return BadRequest();
            if (request.SharedLimitAccountId.HasValue)
            {
                var primary = BankStatementAnalytics.Tenancy.AppDatabase.GetById<Account>(request.SharedLimitAccountId.Value);
                if (!Owns(primary) || primary!.BankName != Bank.HDFCCreditCard || request.BankName != Bank.HDFCCreditCard) return NotFound();
            }
            var account = new Account
            {
                AccountHolderName = request.AccountHolderName.Trim(), AccountNumber = Account.Mask(request.AccountNumber),
                BankName = request.BankName, BranchCode = request.BranchCode?.Trim() ?? "",
                CreditLimit = request.CreditLimit, StatementDay = request.StatementDay,
                SharedLimitAccountId = request.SharedLimitAccountId, OwnerUserId = CurrentUserId
            };

            await BankStatementAnalytics.Tenancy.AppDatabase.SaveAsync(account);

            var dto = new { account.Id, account.AccountHolderName, account.BankName, account.StatementDay, MaskedAccountNumber = account.MaskedAccountNumber };
            return CreatedAtAction(nameof(GetById), new { id = account.Id }, dto);
        }

        // PUT: api/accounts/{id}  — rename the account holder
        [HttpPut("{id}")]
        public async Task<IActionResult> Update(long id, [FromBody] UpdateAccountRequest request)
        {
            var account = BankStatementAnalytics.Tenancy.AppDatabase.GetById<Account>(id);
            if (account is null || !Owns(account))
                return NotFound();

            var name = request?.AccountHolderName?.Trim();
            if (string.IsNullOrEmpty(name))
                return BadRequest(new { message = "Account name is required." });

            account.AccountHolderName = name;
            await BankStatementAnalytics.Tenancy.AppDatabase.UpdateAsync(account);

            var dto = new { account.Id, account.AccountHolderName, account.BankName, account.StatementDay, MaskedAccountNumber = account.MaskedAccountNumber };
            return Ok(dto);
        }

        // GET: api/accounts/browse-folders  — server-side folder browser backing the
        // auto-import folder picker (a browser cannot read real filesystem paths).
        // No path → list drives; otherwise list that folder's subfolders.
        [HttpGet("browse-folders"), RequiresDeploymentFeature(DeploymentFeature.HostFiles)]
        public IActionResult BrowseFolders([FromQuery] string? path)
        {
            if (string.IsNullOrWhiteSpace(path))
            {
                var roots = Common.Framework.Deployment.ServerFolderBrowser.GetRoots(
                    Common.Framework.AppPaths.ResolveWritableAppDataDirectory());

                return Ok(new
                {
                    path = (string?)null,
                    parent = (string?)null,
                    folders = roots.Select(r => new { name = r.Name, path = r.Path })
                });
            }

            string full;
            try { full = Path.GetFullPath(path.Trim().Trim('"').Trim()); }
            catch { return BadRequest(new { message = "Invalid path." }); }

            if (!Directory.Exists(full))
                return BadRequest(new { message = "Folder not found or not accessible." });

            var folders = new List<(string Name, string Path)>();
            try
            {
                foreach (var dir in Directory.EnumerateDirectories(full))
                {
                    try
                    {
                        var info = new DirectoryInfo(dir);
                        if ((info.Attributes & (FileAttributes.Hidden | FileAttributes.System)) != 0)
                            continue;
                        folders.Add((info.Name, info.FullName));
                    }
                    catch { /* skip unreadable entries */ }
                }
            }
            catch (UnauthorizedAccessException)
            {
                return BadRequest(new { message = "Folder not found or not accessible." });
            }

            return Ok(new
            {
                path = full,
                parent = Directory.GetParent(full)?.FullName,
                folders = folders
                    .OrderBy(f => f.Name, StringComparer.OrdinalIgnoreCase)
                    .Select(f => new { name = f.Name, path = f.Path })
            });
        }

        // Account passwords are available independently of host-folder access.
        [HttpPut("{id}/statement-password")]
        public async Task<IActionResult> UpdateStatementPassword(long id, [FromBody] StatementPasswordRequest request,
            [FromServices] WatchFolderImportService watcher)
        {
            var account = Tenancy.AppDatabase.GetById<Account>(id);
            if (account is null || !Owns(account)) return NotFound();
            if (request?.Password == null || request.Password.Length > 200)
                return BadRequest(new { message = "Supply a password of at most 200 characters, or an empty string to clear it." });
            account.StatementPassword = _passwords.Protect(request.Password.Length == 0 ? null : request.Password);
            await Tenancy.AppDatabase.UpdateAsync(account);
            watcher.ForgetAccount(account.Id);
            return Ok(new { HasStatementPassword = !string.IsNullOrEmpty(account.StatementPassword) });
        }

        public sealed class StatementPasswordRequest
        {
            public string? Password { get; set; }
        }

        // PUT: api/accounts/{id}/auto-import  — configure the watch folder the
        // background importer sweeps for this account, plus the optional PDF password.
        [HttpPut("{id}/auto-import"), RequiresDeploymentFeature(DeploymentFeature.HostFiles)]
        public async Task<IActionResult> UpdateAutoImport(long id, [FromBody] UpdateAutoImportRequest request,
            [FromServices] WatchFolderImportService watcher)
        {
            var account = BankStatementAnalytics.Tenancy.AppDatabase.GetById<Account>(id);
            if (account is null || !Owns(account))
                return NotFound();

            // Trim quotes so Explorer's "Copy as path" (which wraps in ") pastes cleanly.
            var path = request?.WatchFolderPath?.Trim().Trim('"').Trim();
            if (string.IsNullOrEmpty(path))
            {
                account.WatchFolderPath = null;
            }
            else
            {
                // Checked in the service process on purpose: also surfaces
                // service-account permission problems at save time instead of
                // silently in the background watcher.
                if (!Directory.Exists(path))
                    return BadRequest(new { message = "Folder not found or not accessible." });
                account.WatchFolderPath = path;
            }

            // null = unchanged, empty string = clear, otherwise set.
            var passwordChanged = false;
            if (request?.StatementPassword != null)
            {
                if (request.StatementPassword.Length > 200)
                    return BadRequest(new { message = "Statement password must be 200 characters or fewer." });
                var newPassword = request.StatementPassword.Length == 0 ? null : request.StatementPassword;
                // A key-ring failure can be repaired by replacing the saved password.
                passwordChanged = true;
                account.StatementPassword = _passwords.Protect(newPassword);
            }

            // null = unchanged; the pause switch keeps the folder configured.
            if (request?.Enabled != null)
                account.WatchEnabled = request.Enabled;

            await BankStatementAnalytics.Tenancy.AppDatabase.UpdateAsync(account);

            // A new password is exactly what a "password-protected"/"incorrect
            // password" failure was waiting for — clear the watcher's suppression so
            // those files are retried automatically instead of one "Try again" click
            // per failed card.
            if (passwordChanged)
                watcher.ForgetAccount(account.Id);

            // Sweep right away so the first import doesn't wait out the interval;
            // no need to hold this response until it finishes.
            if (!string.IsNullOrEmpty(account.WatchFolderPath) && account.WatchEnabled != false)
                _ = watcher.TriggerSweepAsync();

            return Ok(new
            {
                account.WatchFolderPath,
                WatchEnabled = account.WatchEnabled != false,
                HasStatementPassword = !string.IsNullOrEmpty(account.StatementPassword)
            });
        }

        // DELETE: api/accounts/{id}  — removes the account and all of its parsed
        // transactions, uploads (DB rows + files), mirroring the upload-revert cleanup.
        [HttpDelete("{id}")]
        public async Task<IActionResult> Delete(long id)
        {
            var account = BankStatementAnalytics.Tenancy.AppDatabase.GetById<Account>(id);
            if (account is null || !Owns(account))
                return NotFound();

            using var session = BankStatementAnalytics.Tenancy.AppDatabase.GetSession();
            using var sessionTx = session.BeginTransaction();

            var transactions = session.Query<BankTransaction>()
                .Where(t => t.AccountId == id)
                .ToList();

            // Merchants referenced by this account's transactions — candidates for
            // cleanup once the account is gone.
            var merchantIds = transactions
                .Where(t => t.CounterParty != null)
                .Select(t => t.CounterParty!.Id)
                .Distinct()
                .ToList();

            foreach (var t in transactions)
                await session.DeleteAsync(t);

            // Which of those merchants still have transactions after this account's rows are
            // gone, answered in one query rather than an EXISTS per merchant (which was a
            // round trip for every merchant the account ever touched). The pending deletes
            // above are auto-flushed before this query runs, so they're already excluded.
            long accountId = id;
            var stillUsed = merchantIds.Count == 0
                ? new HashSet<int>()
                : session.Query<BankTransaction>()
                    .Where(t => t.CounterParty != null && merchantIds.Contains(t.CounterParty.Id))
                    .Select(t => t.CounterParty!.Id)
                    .Distinct()
                    .ToList()
                    .ToHashSet();

            // Delete merchants that only belonged to this account; for merchants still
            // used by another account, just drop this account from their list.
            foreach (var merchantId in merchantIds)
            {
                bool usedElsewhere = stillUsed.Contains(merchantId);

                var merchant = session.Get<Merchant>(merchantId);
                if (merchant == null) continue;

                if (usedElsewhere)
                {
                    merchant.AccountIds.Remove(accountId);
                    await session.UpdateAsync(merchant);
                }
                else
                {
                    // Prevent FK_805D9587 failure if a recurring bill points to this merchant.
                    await session.CreateQuery(
                            "update RecurringBill set CounterParty = null where CounterParty.Id = :mid")
                        .SetParameter("mid", merchantId)
                        .ExecuteUpdateAsync();
                    await session.DeleteAsync(merchant);
                }
            }

            // Clean up dependent account-scoped rows so no orphans remain.
            await session.CreateQuery("delete from CardStatementSummary where AccountId = :aid")
                .SetParameter("aid", accountId).ExecuteUpdateAsync();
            await session.CreateQuery("delete from ImportHistory where AccountId = :aid")
                .SetParameter("aid", accountId).ExecuteUpdateAsync();
            await session.CreateQuery("delete from TransactionSplit where ParentAccountId = :aid")
                .SetParameter("aid", accountId).ExecuteUpdateAsync();
            await session.CreateQuery(
                    "update SplitGroup set ParentAccountId = null, ParentBankReference = null, ParentBankType = null, ParentTransactionType = null where ParentAccountId = :aid")
                .SetParameter("aid", accountId).ExecuteUpdateAsync();
            await session.CreateQuery(
                    "update SplitGroupMember set LinkedAccountId = null, LinkedBankReference = null, LinkedBankType = null, LinkedTransactionType = null where LinkedAccountId = :aid")
                .SetParameter("aid", accountId).ExecuteUpdateAsync();
            await session.CreateQuery("update Account set SharedLimitAccountId = null where SharedLimitAccountId = :aid")
                .SetParameter("aid", accountId).ExecuteUpdateAsync();
            await session.CreateSQLQuery("delete from gpay_settlement_allocations where accountid = :aid")
                .SetParameter("aid", accountId).ExecuteUpdateAsync();

            var uploads = session.Query<Models.Upload>()
                .Where(u => u.AccountId == id)
                .ToList();

            var filesToDelete = new List<string>();
            foreach (var upload in uploads)
            {
                if (upload.TransactionId.HasValue)
                {
                    var uploadTx = session.Get<Models.UploadTransaction>(upload.TransactionId.Value);
                    if (uploadTx != null)
                        await session.DeleteAsync(uploadTx);
                }

                if (!string.IsNullOrEmpty(upload.StoredName))
                    filesToDelete.Add(upload.StoredName);

                await session.DeleteAsync(upload);
            }

            await session.DeleteAsync(account);

            await sessionTx.CommitAsync();

            // Delete physical files only after the DB transaction commits successfully.
            foreach (var storedName in filesToDelete)
                UploadStorage.DeleteFile(storedName);

            return Ok(new { message = "Account deleted." });
        }

        public class UpdateAccountRequest
        {
            public string? AccountHolderName { get; set; }
        }

        public class CreateAccountRequest
        {
            public string AccountHolderName { get; set; } = "";
            public string AccountNumber { get; set; } = "";
            public Bank BankName { get; set; }
            public string? BranchCode { get; set; }
            public decimal? CreditLimit { get; set; }
            public int? StatementDay { get; set; }
            public long? SharedLimitAccountId { get; set; }
        }

        public class UpdateAutoImportRequest
        {
            public string? WatchFolderPath { get; set; }
            public string? StatementPassword { get; set; }
            public bool? Enabled { get; set; }
        }
    }
}
