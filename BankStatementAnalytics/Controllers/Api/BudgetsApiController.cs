using Microsoft.AspNetCore.Mvc;
using NHibernate.Linq;
using Common.Framework.Data;
using Common.Framework.Web;
using BankStatementAnalytics.Models;
using BankStatementAnalytics.Services;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;

namespace BankStatementAnalytics.Controllers.Api
{
    [ApiController]
    [Route("api/budgets")]
    public class BudgetsApiController : TenantControllerBase
    {
        // GET: api/budgets?monthsAgo=0 — each budget with the requested month's spend, remaining,
        // and % used. monthsAgo=0 is the current calendar month, 1 the previous month, etc.
        [HttpGet]
        public async Task<IActionResult> GetBudgets([FromQuery] int monthsAgo = 0)
        {
            if (monthsAgo < 0 || monthsAgo > 240)
                return BadRequest("monthsAgo must be between 0 and 240.");

            using var session = BankStatementAnalytics.Tenancy.AppDatabase.GetSession();

            var ownedIds = AccountAccess.OwnedIds(session, CurrentUserId);

            var budgets = session.Query<Budget>()
                .Where(b => b.OwnerUserId == CurrentUserId)
                .ToList()
                .OrderBy(b => b.Category, StringComparer.OrdinalIgnoreCase)
                .ToList();

            var (monthStart, monthEnd) = MonthRange(monthsAgo);
            var spentByCategory = await SpendForMonthAsync(session, ownedIds, monthStart, monthEnd);

            var views = budgets.Select(b =>
            {
                spentByCategory.TryGetValue(b.Category, out var spent);
                var remaining = b.MonthlyLimit - spent;
                var percent = b.MonthlyLimit > 0 ? (double)(spent / b.MonthlyLimit) * 100 : 0;
                return new
                {
                    id = b.Id,
                    category = b.Category,
                    monthlyLimit = b.MonthlyLimit,
                    spent,
                    remaining,
                    percent = Math.Round(percent, 1),
                    overBudget = spent > b.MonthlyLimit
                };
            }).ToList();

            return Ok(new
            {
                month = monthStart.ToString("MMMM yyyy"),
                monthsAgo,
                isCurrentMonth = monthsAgo == 0,
                budgets = views
            });
        }

        // GET: api/budgets/months — every calendar month from the user's earliest transaction to now,
        // newest first, as { monthsAgo, label } so the client can offer a month picker.
        [HttpGet("months")]
        public async Task<IActionResult> GetMonths()
        {
            using var session = BankStatementAnalytics.Tenancy.AppDatabase.GetSession();

            var ownedIds = AccountAccess.OwnedIdSet(session, CurrentUserId);

            var (currentStart, _) = MonthRange(0);

            DateTime? earliest = null;
            if (ownedIds.Count > 0)
            {
                earliest = await session.Query<BankTransaction>()
                    .Where(t => ownedIds.Contains(t.AccountId))
                    .Select(t => (DateTime?)t.TransactionDate)
                    .MinAsync();
            }

            // Always include the current month; extend back to the earliest transaction if there is one.
            var earliestStart = earliest.HasValue
                ? new DateTime(earliest.Value.Year, earliest.Value.Month, 1)
                : currentStart;

            var months = new System.Collections.Generic.List<object>();
            for (var m = currentStart; m >= earliestStart; m = m.AddMonths(-1))
            {
                var monthsAgo = ((currentStart.Year - m.Year) * 12) + (currentStart.Month - m.Month);
                months.Add(new { monthsAgo, label = m.ToString("MMMM yyyy") });
            }

            return Ok(months);
        }

        // GET: api/budgets/suggestions — a suggested monthly limit per category, derived from the
        // user's average spend over the last six complete months (falls back to the current
        // partial month when that's all the history there is).
        [HttpGet("suggestions")]
        public async Task<IActionResult> GetSuggestions()
        {
            using var session = BankStatementAnalytics.Tenancy.AppDatabase.GetSession();

            var ownedIds = AccountAccess.OwnedIds(session, CurrentUserId);
            if (ownedIds.Count == 0)
                return Ok(Array.Empty<object>());

            var (currentStart, currentEnd) = MonthRange(0);

            // A partial month would skew the average low, so prefer complete months.
            var rows = await SpendRowsAsync(session, ownedIds, currentStart.AddMonths(-6), currentStart);
            if (rows.Count == 0)
                rows = await SpendRowsAsync(session, ownedIds, currentStart, currentEnd);
            if (rows.Count == 0)
                return Ok(Array.Empty<object>());

            var monthCount = rows.Select(r => new { r.Date.Year, r.Date.Month }).Distinct().Count();

            var suggestions = rows
                .GroupBy(r => r.CategoryOverride ?? r.MerchantCategory ?? "Uncategorized")
                .Select(g =>
                {
                    var avg = g.Sum(r => r.Debit) / monthCount;
                    return new
                    {
                        category = g.Key,
                        months = monthCount,
                        avgMonthly = Math.Round(avg),
                        suggested = RoundUpToNice(avg)
                    };
                })
                .Where(s => s.suggested > 0)
                .OrderBy(s => s.category, StringComparer.OrdinalIgnoreCase)
                .ToList();

            return Ok(suggestions);
        }

        // GET: api/budgets/{id}/transactions?monthsAgo=0 — the debit rows that add up to this
        // budget's spend for the requested month, newest first, for the card's drill-down drawer.
        // Uses exactly the filters and the category coalesce SpendForMonthAsync uses, so the
        // drawer's total reconciles with the amount shown on the card.
        [HttpGet("{id}/transactions")]
        public async Task<IActionResult> GetBudgetTransactions(int id, [FromQuery] int monthsAgo = 0)
        {
            using var session = BankStatementAnalytics.Tenancy.AppDatabase.GetSession();

            var budget = session.Get<Budget>(id);
            if (!Owns(budget)) return NotFound();

            var (monthStart, monthEnd) = MonthRange(monthsAgo);

            var ownedIds = AccountAccess.OwnedIds(session, CurrentUserId);
            var rows = ownedIds.Count == 0
                ? new List<CategoryRow>()
                : await session.Query<BankTransaction>()
                    .ExcludeOwnMoneyMoves()
                    .Where(t => ownedIds.Contains(t.AccountId)
                             && t.Debit > 0
                             && (t.EffectiveDate ?? t.TransactionDate) >= monthStart
                             && (t.EffectiveDate ?? t.TransactionDate) < monthEnd)
                    .Select(t => new CategoryRow
                    {
                        Id = t.BankReference,
                        BankType = t.BankType,
                        Date = t.EffectiveDate ?? t.TransactionDate,
                        AccountId = t.AccountId,
                        Description = t.Description,
                        Merchant = t.CounterParty != null ? t.CounterParty.Name : null,
                        CategoryOverride = t.CategoryOverride,
                        SubCategoryOverride = t.SubCategoryOverride,
                        MerchantCategory = t.CounterParty != null ? t.CounterParty.Category : null,
                        Debit = t.Debit
                    })
                    .ToListAsync();

            var splitsLookup = await TransactionSplitHelper.GetSplitsLookupAsync(session, ownedIds);

            var transactions = rows
                .SelectMany(r =>
                {
                    var expanded = TransactionSplitHelper.ExpandSpend(
                        r.AccountId,
                        r.Id,
                        r.BankType,
                        r.Debit,
                        r.CategoryOverride ?? r.MerchantCategory ?? "Uncategorized",
                        r.SubCategoryOverride,
                        splitsLookup);

                    return expanded
                        .Where(e => string.Equals(e.Category, budget.Category, StringComparison.OrdinalIgnoreCase))
                        .Select(e => new
                        {
                            id = r.Id,
                            date = r.Date,
                            accountId = r.AccountId,
                            description = e.IsSplit
                                ? $"{r.Description} (Split: {e.Category}{(string.IsNullOrWhiteSpace(e.Note) ? "" : $" - {e.Note}")})"
                                : r.Description,
                            merchant = r.Merchant,
                            debit = e.Amount,
                            isSplit = e.IsSplit,
                            originalDebit = r.Debit
                        });
                })
                .OrderByDescending(r => r.date)
                .ToList();

            return Ok(new
            {
                category = budget.Category,
                month = monthStart.ToString("MMMM yyyy"),
                monthlyLimit = budget.MonthlyLimit,
                total = transactions.Sum(t => t.debit),
                transactions
            });
        }

        // POST: api/budgets — create a budget for a category (one per category per user).
        [HttpPost]
        public async Task<IActionResult> Create([FromBody] BudgetDto req)
        {
            if (req == null || string.IsNullOrWhiteSpace(req.Category))
                return BadRequest("Category is required.");
            if (req.MonthlyLimit <= 0)
                return BadRequest("MonthlyLimit must be greater than zero.");

            var category = req.Category.Trim();

            using var session = BankStatementAnalytics.Tenancy.AppDatabase.GetSession();
            using var tx = session.BeginTransaction();

            var exists = session.Query<Budget>()
                .Any(b => b.OwnerUserId == CurrentUserId && b.Category == category);
            if (exists)
                return Conflict($"A budget for \"{category}\" already exists.");

            var budget = new Budget
            {
                OwnerUserId = CurrentUserId,
                Category = category,
                MonthlyLimit = req.MonthlyLimit,
                CreatedOn = DateTime.Now,
                UpdatedOn = DateTime.Now
            };

            await session.SaveAsync(budget);
            await tx.CommitAsync();

            return Ok(new { budget.Id });
        }

        // PUT: api/budgets/{id} — change the monthly limit.
        [HttpPut("{id}")]
        public async Task<IActionResult> Update(int id, [FromBody] BudgetDto req)
        {
            if (req == null || req.MonthlyLimit <= 0)
                return BadRequest("MonthlyLimit must be greater than zero.");

            using var session = BankStatementAnalytics.Tenancy.AppDatabase.GetSession();
            using var tx = session.BeginTransaction();

            var budget = session.Get<Budget>(id);
            if (!Owns(budget)) return NotFound();

            budget.MonthlyLimit = req.MonthlyLimit;
            budget.UpdatedOn = DateTime.Now;

            await session.UpdateAsync(budget);
            await tx.CommitAsync();

            return NoContent();
        }

        // DELETE: api/budgets/{id}
        [HttpDelete("{id}")]
        public async Task<IActionResult> Delete(int id)
        {
            using var session = BankStatementAnalytics.Tenancy.AppDatabase.GetSession();
            using var tx = session.BeginTransaction();

            var budget = session.Get<Budget>(id);
            if (!Owns(budget)) return NotFound();

            await session.DeleteAsync(budget);
            await tx.CommitAsync();

            return NoContent();
        }

        // ── Helpers ──────────────────────────────────────────────────────────

        // Calendar-month window for a month offset back from today (0 = current, 1 = previous, …).
        // Returns [start, end) with an exclusive upper bound.
        private static (DateTime start, DateTime end) MonthRange(int monthsAgo)
        {
            var offset = monthsAgo < 0 ? 0 : monthsAgo;
            var now = DateTime.Now;
            var thisMonth = new DateTime(now.Year, now.Month, 1);
            var start = thisMonth.AddMonths(-offset);
            var end = start.AddMonths(1);
            return (start, end);
        }

        // Round a raw average up to a figure that reads like a limit someone would set.
        private static decimal RoundUpToNice(decimal value)
        {
            if (value <= 0) return 0;
            if (value < 100) return Math.Ceiling(value / 10) * 10;
            if (value < 1000) return Math.Ceiling(value / 50) * 50;
            return Math.Ceiling(value / 100) * 100;
        }

        // A month's debit row carrying both category sources, so the coalesce can run in memory.
        private sealed class CategoryRow
        {
            public string Id { get; set; } = string.Empty;
            public string BankType { get; set; } = string.Empty;
            public DateTime Date { get; set; }
            public long AccountId { get; set; }
            public string? Description { get; set; }
            public string? Merchant { get; set; }
            public string? CategoryOverride { get; set; }
            public string? SubCategoryOverride { get; set; }
            public string? MerchantCategory { get; set; }
            public decimal Debit { get; set; }
        }

        private sealed class SpendRow
        {
            public decimal Debit { get; set; }
            public DateTime Date { get; set; }
            public string? CategoryOverride { get; set; }
            public string? MerchantCategory { get; set; }
        }

        // Budget-relevant debit rows (same filters as SpendForMonthAsync) within [from, to).
        private static async Task<List<SpendRow>> SpendRowsAsync(
            NHibernate.ISession session, IReadOnlyCollection<long> ownedIds, DateTime from, DateTime to)
        {
            var raw = await session.Query<BankTransaction>()
                .ExcludeOwnMoneyMoves()
                .Where(t => ownedIds.Contains(t.AccountId)
                         && t.Debit > 0
                         && (t.EffectiveDate ?? t.TransactionDate) >= from
                         && (t.EffectiveDate ?? t.TransactionDate) < to)
                .Select(t => new
                {
                    t.AccountId,
                    t.BankReference,
                    t.BankType,
                    t.Debit,
                    Date = t.EffectiveDate ?? t.TransactionDate,
                    t.CategoryOverride,
                    t.SubCategoryOverride,
                    MerchantCategory = t.CounterParty != null ? t.CounterParty.Category : null
                })
                .ToListAsync();

            var splitsLookup = await TransactionSplitHelper.GetSplitsLookupAsync(session, ownedIds);

            return raw
                .SelectMany(t => TransactionSplitHelper.ExpandSpend(
                    t.AccountId,
                    t.BankReference,
                    t.BankType,
                    t.Debit,
                    t.CategoryOverride ?? t.MerchantCategory ?? "Uncategorized",
                    t.SubCategoryOverride,
                    splitsLookup)
                    .Select(e => new SpendRow
                    {
                        Debit = e.Amount,
                        Date = t.Date,
                        CategoryOverride = e.Category,
                        MerchantCategory = null
                    }))
                .ToList();
        }

        // Spend per resolved category across all of the user's accounts within [monthStart, monthEnd).
        private async Task<Dictionary<string, decimal>> SpendForMonthAsync(
            NHibernate.ISession session, IReadOnlyCollection<long> ownedIds, DateTime monthStart, DateTime monthEnd)
        {
            if (ownedIds.Count == 0)
                return new Dictionary<string, decimal>();

            // Narrow projection: only the fields the category coalesce needs.
            var rows = await session.Query<BankTransaction>()
                // Own-money moves (CC bill payments, inter-account transfers) don't consume a budget.
                .ExcludeOwnMoneyMoves()
                .Where(t => ownedIds.Contains(t.AccountId)
                         && t.Debit > 0
                         && (t.EffectiveDate ?? t.TransactionDate) >= monthStart
                         && (t.EffectiveDate ?? t.TransactionDate) < monthEnd)
                .Select(t => new
                {
                    t.AccountId,
                    t.BankReference,
                    t.BankType,
                    t.Debit,
                    t.CategoryOverride,
                    t.SubCategoryOverride,
                    MerchantCategory = t.CounterParty != null ? t.CounterParty.Category : null
                })
                .ToListAsync();

            var splitsLookup = await TransactionSplitHelper.GetSplitsLookupAsync(session, ownedIds);

            return rows
                .SelectMany(t => TransactionSplitHelper.ExpandSpend(
                    t.AccountId,
                    t.BankReference,
                    t.BankType,
                    t.Debit,
                    t.CategoryOverride ?? t.MerchantCategory ?? "Uncategorized",
                    t.SubCategoryOverride,
                    splitsLookup))
                .GroupBy(t => t.Category)
                .ToDictionary(g => g.Key, g => g.Sum(t => t.Amount));
        }
    }

    public class BudgetDto
    {
        public string Category { get; set; } = string.Empty;
        public decimal MonthlyLimit { get; set; }
    }
}
