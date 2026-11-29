using System.ComponentModel.DataAnnotations;
using System.Globalization;
using System.Security.Cryptography;
using BankStatementAnalytics.Models;
using BankStatementAnalytics.Tenancy;
using Common.Framework.TransactionAi;
using Common.Framework.Web;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using NHibernate.Linq;

namespace BankStatementAnalytics.Controllers.Api;

[ApiController]
[Authorize(Roles = "Admin,User")]
[Route("api/transaction-ai")]
public sealed class TransactionAiApiController(
    IEnumerable<ITransactionCategorizationProvider> providers, TransactionAiSettings settings) : TenantControllerBase
{
    public const int RequestsPerMinute = 10;
    private string Scope => (AppTenantRuntime.Enabled ? AppTenantRuntime.Context.TenantId.ToString("N") : "local")
        + "-" + CurrentUserId.ToString(CultureInfo.InvariantCulture);

    [HttpGet("connection")]
    public async Task<IActionResult> Connection(CancellationToken token)
    {
        var connection = await ReadConnectionAsync(token);
        return Ok(new
        {
            configured = connection != null,
            connection?.Provider,
            connection?.Model,
            requestsPerMinute = RequestsPerMinute,
            providers = providers.Select(p => new { p.Id, p.DefaultModel })
        });
    }

    [HttpPut("connection")]
    [EnableRateLimiting("transaction-ai")]
    public async Task<IActionResult> Connect(ConnectionRequest request, CancellationToken token)
    {
        var provider = providers.SingleOrDefault(p => p.Id == request.Provider);
        if (provider == null)
            return BadRequest(new { message = "Choose an available AI provider." });

        var model = string.IsNullOrWhiteSpace(request.Model) ? provider.DefaultModel : request.Model.Trim();
        if (model.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not ('.' or '-' or '_')))
            return BadRequest(new { message = "Enter a model ID using letters, numbers, dots, dashes or underscores." });

        var key = request.ApiKey?.Trim();
        if (string.IsNullOrEmpty(key))
        {
            var existing = await ReadConnectionAsync(token);
            if (existing?.Provider == provider.Id)
                key = existing.ApiKey;
        }
        if (string.IsNullOrEmpty(key) || key.Any(c => c < 33 || c > 126))
            return BadRequest(new { message = "Enter a valid API key." });

        try
        {
            var test = await provider.SuggestAsync(key, model,
                [new(1, "Example Grocery Store", "debit")], [new(1, "Groceries")], token);
            if (test.Count != 1 || test[0] is not { Id: 1, OptionId: 1 })
                return UnprocessableEntity(new { message = "The model did not pass the categorization test." });

            await settings.SaveAsync(Scope, new(provider.Id, model, key), token);
            return NoContent();
        }
        catch (CategorizationProviderException error)
        {
            return UnprocessableEntity(new { message = error.Message });
        }
    }

    [HttpDelete("connection")]
    public IActionResult Disconnect()
    {
        settings.Remove(Scope);
        return NoContent();
    }

    [HttpPost("suggestions")]
    [EnableRateLimiting("transaction-ai")]
    public async Task<IActionResult> Suggest(SuggestionsRequest request, CancellationToken token)
    {
        if (request.Transactions.Any(t => t == null || t.AccountId <= 0))
            return BadRequest(new { message = "Select valid transactions." });

        var connection = await ReadConnectionAsync(token);
        var provider = providers.SingleOrDefault(p => p.Id == connection?.Provider);
        if (provider == null || connection == null)
            return Conflict(new { message = "Connect an AI provider in Settings → AI Assistant first." });

        var selections = request.Transactions.Distinct().ToArray();
        // List.Contains keeps the query translatable by NHibernate. C# 14 can bind
        // array Contains calls to the span overload inside these expression trees.
        var accounts = selections.Select(t => t.AccountId).Distinct().ToList();
        var inputs = new Dictionary<int, (TransactionSelection Selection, CategorizationInput Input, DateOnly Date, decimal Amount)>();
        List<CategoryOption> options = [];
        using (var session = AppDatabase.GetSession())
        {
            var owned = await session.Query<Account>()
                .CountAsync(a => accounts.Contains(a.Id) && a.OwnerUserId == CurrentUserId, token);
            if (owned != accounts.Count)
                return NotFound(new { message = "One or more selected accounts are unavailable. Refresh the transactions and try again." });

            foreach (var group in selections.GroupBy(t => (t.AccountId, t.BankType)))
            {
                var (accountId, bankType) = group.Key;
                var refs = group.Select(t => t.BankReference).ToList();
                var rows = await session.Query<BankTransaction>()
                    .Where(t => t.AccountId == accountId && t.BankType == bankType && refs.Contains(t.BankReference)
                        && (t.CategoryOverride == null || t.CategoryOverride == "")
                        && (t.SubCategoryOverride == null || t.SubCategoryOverride == "")
                        && t.TransferGroupId == null && (t.Mode == null || t.Mode != "TRANSFER")
                        && t.CounterParty != null
                        && (t.CounterParty.Category == null || t.CounterParty.Category == "")
                        && (t.CounterParty.SubCategory == null || t.CounterParty.SubCategory == ""))
                    .OrderBy(t => t.BankReference)
                    .Select(t => new { t.BankReference, Merchant = t.CounterParty!.FriendlyName ?? t.CounterParty.Name,
                        t.TransactionDate, t.Amount, t.Debit })
                    .ToListAsync(token);

                var splits = await session.Query<TransactionSplit>()
                    .Where(s => s.ParentAccountId == accountId && s.ParentBankType == bankType && refs.Contains(s.ParentBankReference))
                    .Select(s => s.ParentBankReference).ToListAsync(token);

                foreach (var row in rows.Where(r => !splits.Contains(r.BankReference) && !string.IsNullOrWhiteSpace(r.Merchant)))
                {
                    var id = inputs.Count + 1;
                    var merchant = row.Merchant.Trim();
                    inputs.Add(id, (new(accountId, bankType, row.BankReference),
                        new(id, merchant[..Math.Min(merchant.Length, 120)], row.Debit > 0 ? "debit" : "credit"),
                        DateOnly.FromDateTime(row.TransactionDate), row.Amount));
                }
            }

            if (inputs.Count == 0) return Ok(new { suggestions = Array.Empty<object>() });

            options = await LoadOptionsAsync(session, CurrentUserId, token);
        }
        if (options.Count == 0)
            return BadRequest(new { message = "Create a category in Settings before requesting suggestions." });
        if (options.Count > 1000)
            return BadRequest(new { message = "AI categorization supports up to 1,000 category and subcategory options." });

        var prepared = CategorySharing.Prepare(connection, inputs.Values.Select(item => item.Input), options);
        if (request.Preview) return Ok(prepared);
        if (!prepared.IsApproved(request.PreviewFingerprint))
            return Conflict(new { message = "Review the current data and provider before sharing." });
        try
        {
            var predictions = await provider.SuggestAsync(connection.ApiKey, connection.Model,
                prepared.Transactions, prepared.Options, token);
            var suggestions = prepared.FilterPredictions(predictions)
                .Select(p =>
                {
                    var (selection, input, date, amount) = inputs[p.Id];
                    var option = options[p.OptionId - 1];
                    return new { transaction = selection, input.Merchant, input.Direction, date, amount, option.Category, option.SubCategory };
                });
            return Ok(new { suggestions });
        }
        catch (CategorizationProviderException error)
        {
            return StatusCode(502, new { message = error.Message });
        }
    }

    private async Task<TransactionAiConnection?> ReadConnectionAsync(CancellationToken token)
    {
        try { return await settings.ReadAsync(Scope, token); }
        catch (CryptographicException) { return null; }
    }

    [HttpPost("merchant-suggestions")]
    [EnableRateLimiting("transaction-ai")]
    public async Task<IActionResult> SuggestMerchants(MerchantSuggestionsRequest request, CancellationToken token)
    {
        var connection = await ReadConnectionAsync(token);
        var provider = providers.SingleOrDefault(p => p.Id == connection?.Provider);
        if (provider == null || connection == null)
            return Conflict(new { message = "Connect an AI provider in Settings → AI Assistant first." });
        var ids = request.MerchantIds.Distinct().ToList();
        Dictionary<int, string> merchants;
        List<CategoryOption> options;
        using (var session = AppDatabase.GetSession())
        {
            var rows = await session.Query<Merchant>()
                .Where(m => ids.Contains(m.Id) && m.OwnerUserId == CurrentUserId
                    && (m.Category == null || m.Category == "") && (m.SubCategory == null || m.SubCategory == ""))
                .OrderBy(m => m.Id)
                .Select(m => new { m.Id, Name = m.FriendlyName ?? m.Name }).ToListAsync(token);
            merchants = rows.Where(m => !string.IsNullOrWhiteSpace(m.Name)).ToDictionary(m => m.Id, m => m.Name);
            if (merchants.Count == 0) return Ok(new { suggestions = Array.Empty<object>() });
            options = await LoadOptionsAsync(session, CurrentUserId, token);
        }
        if (options.Count is 0 or > 1000)
            return BadRequest(new { message = "Set up between 1 and 1,000 category and subcategory options in Settings." });

        var localIds = merchants.Keys.ToArray();
        var inputs = localIds.Select((id, index) =>
        {
            var name = merchants[id].Trim();
            return new CategorizationInput(index + 1, name[..Math.Min(name.Length, 120)], "unknown");
        }).ToArray();
        var prepared = CategorySharing.Prepare(connection, inputs, options);
        if (request.Preview) return Ok(prepared);
        if (!prepared.IsApproved(request.PreviewFingerprint))
            return Conflict(new { message = "Review the current data and provider before sharing." });
        try
        {
            var predictions = await provider.SuggestAsync(connection.ApiKey, connection.Model, prepared.Transactions, prepared.Options, token);
            var suggestions = prepared.FilterPredictions(predictions)
                .Select(p =>
                {
                    var id = localIds[p.Id - 1];
                    var option = options[p.OptionId - 1];
                    return new { merchantId = id, merchant = merchants[id], option.Category, option.SubCategory };
                }).ToArray();
            return Ok(new { suggestions });
        }
        catch (CategorizationProviderException error)
        {
            return StatusCode(502, new { message = error.Message });
        }
    }

    private static async Task<List<CategoryOption>> LoadOptionsAsync(NHibernate.ISession session, long userId, CancellationToken token)
    {
        var categories = await session.Query<Category>().Where(c => c.OwnerUserId == userId)
            .OrderBy(c => c.Name).FetchMany(c => c.SubCategories).ToListAsync(token);
        var options = new List<CategoryOption>();
        foreach (var category in categories.DistinctBy(c => c.Id))
        {
            options.Add(new(options.Count + 1, category.Name));
            foreach (var subcategory in category.SubCategories.OrderBy(s => s.Name))
                options.Add(new(options.Count + 1, category.Name, subcategory.Name));
        }
        return options;
    }

    public sealed record ConnectionRequest([Required, StringLength(50)] string Provider,
        [StringLength(100)] string? Model, [StringLength(512)] string? ApiKey);

    public sealed record TransactionSelection(long AccountId, [Required, StringLength(50)] string BankType,
        [Required, StringLength(500)] string BankReference);

    public sealed record SuggestionsRequest([Required, MinLength(1), MaxLength(25)] List<TransactionSelection> Transactions,
        bool Preview = false, [StringLength(64)] string? PreviewFingerprint = null);
    public sealed record MerchantSuggestionsRequest([Required, MinLength(1), MaxLength(25)] List<int> MerchantIds,
        bool Preview = false, [StringLength(64)] string? PreviewFingerprint = null);
}
