using Microsoft.AspNetCore.Mvc;
using NHibernate.Criterion;
using NHibernate.Linq;
using BankStatementAnalytics.Models;
using Common.Framework.Data;
using Common.Framework.Web;
using System;
using System.Linq;
using System.Threading.Tasks;
using BankStatementAnalytics.Services;

namespace BankStatementAnalytics.Controllers.Api
{
    [ApiController]
    [Route("api/transactions")]
    public class TransactionApiController : TenantControllerBase
    {
        // GET: api/transactions?accountId=1
        [HttpGet]
        public async Task<IActionResult> GetByAccount(long accountId, [FromQuery] int? page = null, [FromQuery] int? pageSize = null)
        {
            var account = await BankStatementAnalytics.Tenancy.AppDatabase.GetByIdAsync<Account>(accountId);
            if (!Owns(account))
                return NotFound();

            using var session = BankStatementAnalytics.Tenancy.AppDatabase.GetSession();

            // Project only the needed columns server-side (async, ordered in SQL) rather than
            // hydrating whole entities and their CounterParty via lazy loads.
            IQueryable<BankTransaction> txQuery = session.Query<BankTransaction>()
                .Where(t => t.AccountId == accountId)
                .OrderByDescending(t => t.TransactionDate)
                .ThenByDescending(t => t.BankReference)
                .ThenByDescending(t => t.TransactionType);
            if (page.HasValue && pageSize.HasValue)
            {
                var safeSize = Math.Clamp(pageSize.Value, 1, 500);
                var safePage = Math.Max(1, page.Value);
                txQuery = txQuery.Skip((safePage - 1) * safeSize).Take(safeSize);
            }
            var rows = await txQuery
                .Select(t => new
                {
                    t.AccountId,
                    t.BankReference,
                    t.BankType,
                    t.TransactionDate,
                    t.Description,
                    t.Debit,
                    t.Credit,
                    t.Balance,
                    t.Mode,
                    t.UpiReference,
                    MerchantName = t.CounterParty != null ? t.CounterParty.Name : null,
                    MerchantCategory = t.CounterParty != null ? t.CounterParty.Category : null,
                    MerchantSubCategory = t.CounterParty != null ? t.CounterParty.SubCategory : null,
                    t.CategoryOverride,
                    t.SubCategoryOverride,
                    t.Note,
                    t.OriginalCurrency,
                    t.OriginalAmount,
                    t.ForexMarkupPercent
                })
                .ToListAsync();

            var splitsLookup = await TransactionSplitHelper.GetSplitsLookupAsync(session, accountId);

            var result = rows.Select(t =>
            {
                var splits = splitsLookup[new TransactionSplitHelper.SplitParentKey(t.AccountId, t.BankReference, t.BankType ?? string.Empty)].ToList();
                return new
                {
                    t.AccountId,
                    t.BankReference,
                    t.BankType,
                    t.TransactionDate,
                    t.Description,
                    t.Debit,
                    t.Credit,
                    t.Balance,
                    t.Mode,
                    t.UpiReference,
                    Merchant = t.MerchantName,
                    Category = t.CategoryOverride ?? t.MerchantCategory,
                    SubCategory = t.SubCategoryOverride ?? t.MerchantSubCategory,
                    HasCategoryOverride = !string.IsNullOrEmpty(t.CategoryOverride),
                    HasSplits = splits.Count > 0,
                    SplitsCount = splits.Count,
                    SplitCategories = splits.Select(s => s.Category).Where(c => !string.IsNullOrEmpty(c)).Distinct().ToList(),
                    Splits = splits.Select(s => new
                    {
                        s.Amount,
                        s.Category,
                        s.SubCategory,
                        s.Note
                    }).ToList(),
                    t.Note,
                    t.OriginalCurrency,
                    t.OriginalAmount,
                    t.ForexMarkupPercent
                };
            });

            return Ok(result);
        }

        // PATCH: api/transactions/category
        [HttpPatch("category")]
        public async Task<IActionResult> UpdateCategory([FromBody] UpdateTransactionCategoryRequest request)
        {
            if (request == null || string.IsNullOrWhiteSpace(request.BankReference))
                return BadRequest("Invalid request.");

            var account = BankStatementAnalytics.Tenancy.AppDatabase.GetById<Account>(request.AccountId);
            if (!Owns(account))
                return NotFound();

            using var session = BankStatementAnalytics.Tenancy.AppDatabase.GetSession();
            using var tx = session.BeginTransaction();

            var txQuery = session.Query<BankTransaction>()
                .Where(t => t.AccountId == request.AccountId
                         && t.BankReference == request.BankReference
                         && t.BankType == request.BankType);
            if (!string.IsNullOrWhiteSpace(request.TransactionType))
                txQuery = txQuery.Where(t => t.TransactionType == request.TransactionType);
            var matches = txQuery.Take(2).ToList();
            if (matches.Count == 0)
                return NotFound();
            if (matches.Count > 1)
                return Conflict(new { message = "Multiple transactions share this bank reference; specify transactionType." });
            var transaction = matches[0];

            if (request.OnlyIfUncategorized)
            {
                if (!string.IsNullOrWhiteSpace(transaction.CategoryOverride)
                    || !string.IsNullOrWhiteSpace(transaction.SubCategoryOverride)
                    || !string.IsNullOrWhiteSpace(transaction.CounterParty?.Category)
                    || !string.IsNullOrWhiteSpace(transaction.CounterParty?.SubCategory)
                    || transaction.TransferGroupId != null || transaction.Mode == "TRANSFER"
                    || await session.Query<TransactionSplit>().AnyAsync(s => s.ParentAccountId == request.AccountId
                        && s.ParentBankType == request.BankType && s.ParentBankReference == request.BankReference))
                    return Conflict(new { message = "This transaction changed. Refresh before applying a suggestion." });

                var category = await session.Query<Category>()
                    .FirstOrDefaultAsync(c => c.OwnerUserId == CurrentUserId && c.Name == request.Category);
                if (category == null || (!string.IsNullOrEmpty(request.SubCategory)
                    && !category.SubCategories.Any(s => s.Name == request.SubCategory)))
                    return Conflict(new { message = "This category changed. Request a new suggestion." });
            }

            transaction.CategoryOverride = string.IsNullOrWhiteSpace(request.Category) ? null : request.Category;
            transaction.SubCategoryOverride = string.IsNullOrWhiteSpace(request.SubCategory) ? null : request.SubCategory;

            await session.UpdateAsync(transaction);
            await tx.CommitAsync();

            return Ok(new
            {
                Category = transaction.CategoryOverride ?? transaction.CounterParty?.Category,
                SubCategory = transaction.SubCategoryOverride ?? transaction.CounterParty?.SubCategory,
                HasCategoryOverride = !string.IsNullOrEmpty(transaction.CategoryOverride)
            });
        }
        // PATCH: api/transactions/tags
        [HttpPatch("tags")]
        public async Task<IActionResult> UpdateTags([FromBody] UpdateTransactionTagsRequest request)
        {
            if (request == null || string.IsNullOrWhiteSpace(request.BankReference))
                return BadRequest("Invalid request.");

            var account = BankStatementAnalytics.Tenancy.AppDatabase.GetById<Account>(request.AccountId);
            if (!Owns(account))
                return NotFound();

            using var session = BankStatementAnalytics.Tenancy.AppDatabase.GetSession();
            using var tx = session.BeginTransaction();

            var txQuery = session.Query<BankTransaction>()
                .Where(t => t.AccountId == request.AccountId
                         && t.BankReference == request.BankReference
                         && t.BankType == request.BankType);
            if (!string.IsNullOrWhiteSpace(request.TransactionType))
                txQuery = txQuery.Where(t => t.TransactionType == request.TransactionType);
            var matches = txQuery.Take(2).ToList();
            if (matches.Count == 0)
                return NotFound();
            if (matches.Count > 1)
                return Conflict(new { message = "Multiple transactions share this bank reference; specify transactionType." });
            var transaction = matches[0];

            transaction.Tags = TransactionTags.Normalize(request.Tags, lowercase: true);

            await session.UpdateAsync(transaction);
            await tx.CommitAsync();

            return Ok(new
            {
                Tags = transaction.Tags
            });
        }

        // PATCH: api/transactions/note
        [HttpPatch("note")]
        public async Task<IActionResult> UpdateNote([FromBody] UpdateTransactionNoteRequest request)
        {
            if (request == null || string.IsNullOrWhiteSpace(request.BankReference))
                return BadRequest("Invalid request.");

            var account = BankStatementAnalytics.Tenancy.AppDatabase.GetById<Account>(request.AccountId);
            if (!Owns(account))
                return NotFound();

            using var session = BankStatementAnalytics.Tenancy.AppDatabase.GetSession();
            using var tx = session.BeginTransaction();

            var txQuery = session.Query<BankTransaction>()
                .Where(t => t.AccountId == request.AccountId
                         && t.BankReference == request.BankReference
                         && t.BankType == request.BankType);
            if (!string.IsNullOrWhiteSpace(request.TransactionType))
                txQuery = txQuery.Where(t => t.TransactionType == request.TransactionType);
            var matches = txQuery.Take(2).ToList();
            if (matches.Count == 0)
                return NotFound();
            if (matches.Count > 1)
                return Conflict(new { message = "Multiple transactions share this bank reference; specify transactionType." });
            var transaction = matches[0];

            transaction.Note = string.IsNullOrWhiteSpace(request.Note) ? null : request.Note.Trim();

            await session.UpdateAsync(transaction);
            await tx.CommitAsync();

            return Ok(new
            {
                Note = transaction.Note
            });
        }

        // PATCH: api/transactions/bulk
        // Applies one action to many transactions of a single account in one round trip —
        // the single-row endpoints above stay the path for inline edits.
        [HttpPatch("bulk")]
        public async Task<IActionResult> BulkUpdate([FromBody] BulkUpdateTransactionsRequest request)
        {
            if (request == null || request.BankReferences == null || request.BankReferences.Count == 0)
                return BadRequest("No transactions selected.");

            var action = (request.Action ?? string.Empty).Trim().ToLowerInvariant();
            if (action != "category" && action != "addtag" && action != "removetag")
                return BadRequest("Unknown bulk action.");

            var tagValue = (request.Tag ?? string.Empty).Trim().ToLowerInvariant();
            if (action != "category" && string.IsNullOrEmpty(tagValue))
                return BadRequest("Tag is required for this action.");

            var account = BankStatementAnalytics.Tenancy.AppDatabase.GetById<Account>(request.AccountId);
            if (!Owns(account))
                return NotFound();

            var refs = request.BankReferences
                .Where(r => !string.IsNullOrWhiteSpace(r))
                .Distinct()
                .ToList();

            using var session = BankStatementAnalytics.Tenancy.AppDatabase.GetSession();
            using var tx = session.BeginTransaction();

            // The selection can span more rows than SQLite's parameter limit allows in a
            // single IN (...), so fetch in chunks and update within the one transaction.
            const int chunkSize = 250;
            var updated = 0;

            foreach (var chunk in refs.Chunk(chunkSize))
            {
                var batch = chunk.ToList();
                var batchQuery = session.Query<BankTransaction>()
                    .Where(t => t.AccountId == request.AccountId
                             && t.BankType == request.BankType
                             && batch.Contains(t.BankReference));
                if (!string.IsNullOrWhiteSpace(request.TransactionType))
                    batchQuery = batchQuery.Where(t => t.TransactionType == request.TransactionType);
                var transactions = await batchQuery.ToListAsync();

                foreach (var transaction in transactions)
                {
                    switch (action)
                    {
                        case "category":
                            transaction.CategoryOverride = string.IsNullOrWhiteSpace(request.Category) ? null : request.Category;
                            transaction.SubCategoryOverride = string.IsNullOrWhiteSpace(request.SubCategory) ? null : request.SubCategory;
                            break;

                        case "addtag":
                        {
                            var tags = SplitTags(transaction.Tags);
                            if (tags.Contains(tagValue)) continue; // already tagged — leave it untouched
                            tags.Add(tagValue);
                            var joined = string.Join(",", tags);
                            if (joined.Length > 255)
                                return BadRequest(new { message = "Adding this tag exceeds the 255-character limit on one or more selected transactions." });
                            transaction.Tags = joined;
                            break;
                        }

                        case "removetag":
                        {
                            var tags = SplitTags(transaction.Tags);
                            if (!tags.Remove(tagValue)) continue; // wasn't tagged — nothing to do
                            transaction.Tags = tags.Count > 0 ? string.Join(",", tags) : null;
                            break;
                        }
                    }

                    await session.UpdateAsync(transaction);
                    updated++;
                }
            }

            await tx.CommitAsync();

            return Ok(new { Updated = updated, Requested = refs.Count });
        }

        /// <summary>Comma-separated Tags column → a normalised, de-duplicated list.</summary>
        private static List<string> SplitTags(string? tags) =>
            string.IsNullOrWhiteSpace(tags)
                ? new List<string>()
                : tags.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                      .Select(t => t.ToLowerInvariant())
                      .Distinct()
                      .ToList();

        // GET: api/transactions/splits?bankRef=...&bankType=...&accountId=...
        [HttpGet("splits")]
        public async Task<IActionResult> GetSplits(
            [FromQuery] string bankRef,
            [FromQuery] string bankType,
            [FromQuery] long accountId)
        {
            var account = await BankStatementAnalytics.Tenancy.AppDatabase.GetByIdAsync<Account>(accountId);
            if (!Owns(account)) return NotFound();

            using var session = BankStatementAnalytics.Tenancy.AppDatabase.GetSession();

            var splits = await session.Query<TransactionSplit>()
                .Where(s => s.ParentAccountId == accountId &&
                            s.ParentBankReference == bankRef &&
                            s.ParentBankType == bankType)
                .OrderBy(s => s.Id)
                .ToListAsync();

            return Ok(splits);
        }

        // POST: api/transactions/split
        [HttpPost("split")]
        public async Task<IActionResult> SaveSplits([FromBody] SaveSplitsRequest req)
        {
            if (req == null || string.IsNullOrWhiteSpace(req.BankReference))
                return BadRequest("BankReference is required.");

            var account = await BankStatementAnalytics.Tenancy.AppDatabase.GetByIdAsync<Account>(req.AccountId);
            if (!Owns(account)) return NotFound();

            using var session = BankStatementAnalytics.Tenancy.AppDatabase.GetSession();
            var positiveSplits = req.Splits?.Where(item => item.Amount > 0).ToList() ?? new List<SplitItemDto>();
            if (positiveSplits.Count > 0)
            {
                var parentQuery = session.Query<BankTransaction>()
                    .Where(t => t.AccountId == req.AccountId
                             && t.BankReference == req.BankReference
                             && t.BankType == req.BankType);
                if (!string.IsNullOrWhiteSpace(req.TransactionType))
                    parentQuery = parentQuery.Where(t => t.TransactionType == req.TransactionType);
                var parents = await parentQuery.Take(2).ToListAsync();
                if (parents.Count == 0)
                    return NotFound(new { message = "Parent transaction not found." });
                if (parents.Count > 1)
                    return Conflict(new { message = "Multiple transactions share this bank reference; specify transactionType." });
                if (parents[0].Debit <= 0)
                    return BadRequest(new { message = "Only debit transactions can be split across categories." });
                var splitTotal = positiveSplits.Sum(item => item.Amount);
                if (splitTotal > parents[0].Debit + 0.01m)
                    return BadRequest(new { message = $"Split amounts ({splitTotal:0.00}) cannot exceed transaction debit ({parents[0].Debit:0.00})." });
            }

            using var tx = session.BeginTransaction();

            // Remove existing splits
            var existing = await session.Query<TransactionSplit>()
                .Where(s => s.ParentAccountId == req.AccountId &&
                            s.ParentBankReference == req.BankReference &&
                            s.ParentBankType == req.BankType)
                .ToListAsync();

            foreach (var e in existing)
                await session.DeleteAsync(e);

            if (req.Splits != null && req.Splits.Count > 0)
            {
                foreach (var item in req.Splits)
                {
                    if (item.Amount <= 0) continue;
                    var split = new TransactionSplit
                    {
                        OwnerUserId = CurrentUserId,
                        ParentAccountId = req.AccountId,
                        ParentBankReference = req.BankReference,
                        ParentBankType = req.BankType,
                        Amount = item.Amount,
                        Category = item.Category?.Trim(),
                        SubCategory = item.SubCategory?.Trim(),
                        Note = item.Note?.Trim(),
                        CreatedOn = DateTime.Now
                    };
                    await session.SaveAsync(split);
                }
            }

            await tx.CommitAsync();
            return Ok(new { success = true });
        }
    }

    public class SaveSplitsRequest
    {
        public long AccountId { get; set; }
        public string BankReference { get; set; } = string.Empty;
        public string BankType { get; set; } = string.Empty;
        public string? TransactionType { get; set; }
        public List<SplitItemDto> Splits { get; set; } = new();
    }

    public class SplitItemDto
    {
        public decimal Amount { get; set; }
        public string? Category { get; set; }
        public string? SubCategory { get; set; }
        public string? Note { get; set; }
    }

    public class BulkUpdateTransactionsRequest
    {
        public long AccountId { get; set; }
        public string BankType { get; set; } = string.Empty;
        public string? TransactionType { get; set; }
        public List<string> BankReferences { get; set; } = new();
        /// <summary>"category", "addTag" or "removeTag".</summary>
        public string Action { get; set; } = string.Empty;
        public string? Category { get; set; }
        public string? SubCategory { get; set; }
        public string? Tag { get; set; }
    }

    public class UpdateTransactionNoteRequest
    {
        public long AccountId { get; set; }
        public string BankReference { get; set; } = string.Empty;
        public string BankType { get; set; } = string.Empty;
        public string? TransactionType { get; set; }
        public string? Note { get; set; }
    }

    public class UpdateTransactionTagsRequest
    {
        public long AccountId { get; set; }
        public string BankReference { get; set; } = string.Empty;
        public string BankType { get; set; } = string.Empty;
        public string? TransactionType { get; set; }
        public List<string> Tags { get; set; } = new();
    }

    public class UpdateTransactionCategoryRequest
    {
        public long AccountId { get; set; }
        public string BankReference { get; set; } = string.Empty;
        public string BankType { get; set; } = string.Empty;
        public string? TransactionType { get; set; }
        public string? Category { get; set; }
        public string? SubCategory { get; set; }
        public bool OnlyIfUncategorized { get; set; }
    }
}
