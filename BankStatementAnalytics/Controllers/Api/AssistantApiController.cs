using System.ComponentModel.DataAnnotations;
using System.Globalization;
using System.Text.Json;
using System.Security.Cryptography;
using BankStatementAnalytics.Models;
using BankStatementAnalytics.Services;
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
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[Route("api/assistant")]
public sealed class AssistantApiController(AssistantHistory history, TransactionAiSettings settings,
    IEnumerable<IFinancialChatProvider> providers) : TenantControllerBase
{
    private static readonly JsonSerializerOptions AttachmentJson = new()
    {
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull,
        WriteIndented = true
    };
    private string Scope => (AppTenantRuntime.Enabled ? AppTenantRuntime.Context.TenantId.ToString("N") : "local")
        + "-" + CurrentUserId.ToString(CultureInfo.InvariantCulture);

    [HttpGet("threads")]
    public Task<IActionResult> List(CancellationToken token) => history.ExecuteAsync<IActionResult>(Scope, threads =>
        Task.FromResult<(IActionResult, bool)>((Ok(threads.OrderByDescending(t => t.UpdatedAt)
            .Select(t => new { t.Id, t.Title, t.UpdatedAt }).ToArray()), false)), token);

    [HttpGet("threads/{id:guid}")]
    public Task<IActionResult> Open(Guid id, CancellationToken token) => history.ExecuteAsync<IActionResult>(Scope, threads =>
        Task.FromResult<(IActionResult, bool)>((threads.Find(t => t.Id == id) is { } thread ? Ok(thread) : NotFound(), false)), token);

    [HttpDelete("threads/{id:guid}")]
    public Task<IActionResult> Delete(Guid id, CancellationToken token) => history.ExecuteAsync<IActionResult>(Scope, threads =>
        Task.FromResult<(IActionResult, bool)>((NoContent(), threads.RemoveAll(t => t.Id == id) > 0)), token);

    [HttpPost("messages")]
    [EnableRateLimiting("transaction-ai")]
    public async Task<IActionResult> Send(ChatRequest request, CancellationToken token)
    {
        var scope = Scope;
        var connection = await settings.ReadAsync(scope, token);
        var provider = providers.SingleOrDefault(p => p.Id == connection?.Provider);
        if (provider == null || connection == null)
            return Conflict(new { message = "Connect Gemini in Settings → AI Assistant before starting a chat." });

        var text = request.Message.Trim();
        if (text.Length == 0 && !request.PreviewAttachment) return BadRequest(new { message = "Enter a message." });
        string Redact(string value) => AiPrivacy.Redact(value, connection.ApiKey);
        text = Redact(text);
        if (request.SpendingGroup is not (null or "category" or "merchant"))
            return BadRequest(new { message = "Choose category or merchant spending." });
        if (request.ComparePeakSpending && (!request.IncludeCashFlow || request.SpendingGroup != "category"))
            return BadRequest(new { message = "Spending drivers require cash flow and category totals." });
        if (!AssistantSummaries.Supports(request.SummaryKind))
            return BadRequest(new { message = "Choose an available workspace summary." });
        if (request.PreviewAttachment && (request.Merchant != null || (!request.IncludeCashFlow
            && request.SpendingGroup == null && request.SummaryKind == null)))
            return BadRequest(new { message = "Choose a financial attachment to preview." });
        if (request.Merchant != null && (request.Merchant.Trim().Length < 3 || request.IncludeCashFlow
            || request.SpendingGroup != null || request.SummaryKind != null))
            return BadRequest(new { message = "Enter a merchant name and use the merchant payment attachment on its own." });
        return await history.ExecuteAsync<IActionResult>(scope, async threads =>
        {
            var thread = threads.Find(t => t.Id == request.ThreadId);
            if (request.ThreadId.HasValue && thread == null) return (NotFound(), false);
            if (!request.PreviewAttachment && thread == null && threads.Count >= AssistantHistory.MaxThreads)
                return (Conflict(new { message = "Delete an older chat before starting a new one. You can save up to 30 chats." }), false);
            if (!request.PreviewAttachment && thread?.Messages.Count >= AssistantHistory.MaxMessages)
                return (Conflict(new { message = "This chat has reached 30 exchanges. Start a new chat to continue." }), false);

            AssistantMonth[]? cashFlow = null;
            AssistantSpending? spending = null;
            if (request.IncludeCashFlow || request.SpendingGroup != null)
            {
                using var session = AppDatabase.GetSession();
                var owned = AccountAccess.OwnedIds(session, CurrentUserId);
                if (request.AccountId is { } accountId && !owned.Contains(accountId))
                    return (NotFound(new { message = "The selected account is unavailable." }), false);
                var accountIds = request.AccountId is { } selected ? new List<long> { selected } : owned;
                var today = DateTime.Today;
                var month = new DateTime(today.Year, today.Month, 1);
                var start = month.AddMonths(-5);
                var end = today.AddDays(1);
                var transactions = session.Query<BankTransaction>()
                    .Where(t => accountIds.Contains(t.AccountId) && t.TransactionDate >= start && t.TransactionDate < end
                        && t.TransferGroupId == null && (t.Mode == null || t.Mode != "TRANSFER"));
                if (request.IncludeCashFlow)
                {
                    var rows = accountIds.Count == 0 ? [] : await transactions
                    .GroupBy(t => new { t.TransactionDate.Year, t.TransactionDate.Month })
                    .Select(g => new AssistantMonthData(g.Key.Year, g.Key.Month, g.Sum(t => t.Debit), g.Sum(t => t.Credit)))
                    .ToListAsync(token);
                    cashFlow = Enumerable.Range(0, 6).Select(i =>
                    {
                        var date = start.AddMonths(i);
                        var row = rows.SingleOrDefault(r => r.Year == date.Year && r.Month == date.Month);
                        return new AssistantMonth(date.ToString("yyyy-MM", CultureInfo.InvariantCulture), row?.Debit ?? 0, row?.Credit ?? 0);
                    }).ToArray();
                }
                if (request.SpendingGroup is { } group)
                {
                    var peak = request.ComparePeakSpending
                        ? cashFlow?.Where(row => row.Debit > 0).OrderByDescending(row => row.Debit)
                            .ThenByDescending(row => row.Month).FirstOrDefault()
                        : null;
                    var periodStart = peak == null ? month
                        : DateTime.ParseExact(peak.Month + "-01", "yyyy-MM-dd", CultureInfo.InvariantCulture);
                    var periodEnd = periodStart == month ? end : periodStart.AddMonths(1);
                    var debits = transactions.Where(t => t.TransactionDate >= periodStart && t.TransactionDate < periodEnd && t.Debit > 0);
                    var buckets = group == "category"
                        ? debits.GroupBy(t => t.CategoryOverride
                            ?? (t.CounterParty != null ? t.CounterParty.Category : null) ?? "Uncategorized")
                        : debits.GroupBy(t => (t.CounterParty != null ? t.CounterParty.Name : null) ?? "Unknown merchant");
                    var totals = accountIds.Count == 0 ? [] : await buckets
                        .Select(g => new { Label = g.Key, Debit = g.Sum(t => t.Debit) })
                        .OrderByDescending(r => r.Debit).ThenBy(r => r.Label).Take(10).ToListAsync(token);
                    spending = new(group, periodStart.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                        periodEnd.AddDays(-1).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                        totals.Select(r => new AssistantSpendingRow(r.Label, r.Debit)).ToArray());
                }
            }

            var safeSpending = spending == null ? null : spending with
            {
                Rows = spending.Rows.Select((row, index) => row with
                {
                    Label = spending.Group == "merchant" ? $"Merchant {index + 1}" : Redact(row.Label)
                }).ToArray()
            };
            var context = cashFlow == null && spending == null ? ""
                : "INR totals excluding transfers. Scope: "
                    + (request.AccountId.HasValue ? "one selected account. " : "all owned accounts. ")
                    + "CashFlow includes the current partial month. Spending shows the top ten gross debit groups for its stated date range, "
                    + "without split allocations. Merchant numbers match the chart's row order. ";
            if (request.ComparePeakSpending)
                context += "The category breakdown is for the highest-debit month with activity in the six-month cash-flow window, when one exists. "
                    + "Explain which categories drove spending in that month. A category breakdown does not identify individual merchants.";
            context += " Answer the user's actual question first. For spending-driver questions, name the top available categories or merchants "
                + "and amounts before discussing trends. If only monthly totals are attached, identify the largest month briefly and ask the user "
                + "to attach Spending drivers for category detail. Avoid repeating all rows, internal field names, boilerplate, and Markdown markers.";
            AssistantWorkspaceSummary? summary = null;
            if (request.SummaryKind is { } kind)
            {
                summary = await AssistantSummaries.ReadAsync(kind, CurrentUserId, request.AccountId, token);
                if (summary == null) return (NotFound(new { message = "The selected account is unavailable." }), false);
                context += " Workspace summary. Metrics marked Currency are in INR.";
                if (kind == "investments")
                    context += " Use this read-only Investments snapshot to explain deposit progress and recorded maturities. Do not claim to start monitoring or ask for a bank statement.";
            }
            MerchantPaymentData? merchantPayments = null;
            if (request.Merchant is { } merchant)
            {
                merchantPayments = await AssistantMerchantPayments.ReadAsync(CurrentUserId, request.AccountId, merchant, connection.ApiKey, token);
                if (merchantPayments == null) return (NotFound(new { message = "The selected account is unavailable." }), false);
                if (request.MerchantFingerprint != AssistantMerchantPayments.Fingerprint(merchantPayments, request.AccountId, merchant, connection))
                    return (Conflict(new { message = "Preview the current merchant payments before sharing." }), false);
                context += " Merchant payments in INR. TotalPaid and PaymentCount cover all matching debits in the stated period. RecentPayments contains up to ten dated examples. Answer with the total first.";
            }
            string? attachedDataJson = null;
            if (cashFlow == null && spending == null && summary == null && merchantPayments == null)
                context = "No financial summary was attached. If you need financial data, ask the user to choose a relevant summary from Attach data. Do not ask for a bank statement.";
            else
            {
                attachedDataJson = SerializeAttachment(cashFlow, safeSpending, summary, merchantPayments);
                if (merchantPayments == null)
                {
                    var fingerprint = Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new
                    {
                        attachedDataJson, request.AccountId, connection.Provider, connection.Model
                    })));
                    if (request.PreviewAttachment)
                        return (Ok(new { attachedDataJson, fingerprint, cashFlow, spending = safeSpending, summary }), false);
                    if (request.AttachmentFingerprint != fingerprint)
                        return (Conflict(new { message = "Preview the current attachment before sharing." }), false);
                }
                context += " Attached database results: " + attachedDataJson;
            }
            if (merchantPayments == null)
                context += " If the user names a merchant or asks how much they paid a merchant, direct them to Attach data → Merchant payments and Preview. "
                    + "Cash-flow, category totals, and top-merchant summaries cannot establish an individual merchant's exact paid amount. "
                    + "Do not substitute account-wide figures or suggest Spending drivers for this lookup.";
            var messages = (thread?.Messages ?? []).TakeLast(12)
                .Select(m => new FinancialChatMessage(m.IsAssistant, Redact(m.Text)))
                .Append(new(false, text)).ToArray();
            string reply;
            try { reply = await provider.ReplyAsync(connection.ApiKey, connection.Model, messages, context, token); }
            catch (CategorizationProviderException error) { return (StatusCode(502, new { message = error.Message }), false); }

            if (thread == null)
            {
                thread = new(Guid.NewGuid(), text[..Math.Min(text.Length, 70)], DateTimeOffset.UtcNow, []);
                threads.Add(thread);
            }
            thread.Messages.Add(new(false, text));
            thread.Messages.Add(new(true, Redact(reply), cashFlow, spending, summary, attachedDataJson, merchantPayments));
            var updated = thread with { UpdatedAt = DateTimeOffset.UtcNow };
            threads[threads.IndexOf(thread)] = updated;
            return (Ok(updated), true);
        }, token);
    }

    [HttpPost("merchant-payments/preview")]
    [EnableRateLimiting("transaction-ai")]
    public async Task<IActionResult> PreviewMerchantPayments(MerchantPreviewRequest request, CancellationToken token)
    {
        var merchant = request.Merchant.Trim();
        if (merchant.Length < 3) return BadRequest(new { message = "Enter at least three characters of a merchant name." });
        var connection = await settings.ReadAsync(Scope, token);
        if (connection == null) return Conflict(new { message = "Connect Gemini in Settings → AI Assistant first." });
        var data = await AssistantMerchantPayments.ReadAsync(CurrentUserId, request.AccountId, merchant, connection.ApiKey, token);
        if (data == null) return NotFound(new { message = "The selected account is unavailable." });
        return Ok(new { data, attachedDataJson = SerializeAttachment(null, null, null, data),
            fingerprint = AssistantMerchantPayments.Fingerprint(data, request.AccountId, merchant, connection) });
    }

    private static string SerializeAttachment(AssistantMonth[]? cashFlow, AssistantSpending? spending,
        AssistantWorkspaceSummary? summary, MerchantPaymentData? merchantPayments) =>
        JsonSerializer.Serialize(new { CashFlow = cashFlow, Spending = spending, Summary = summary, MerchantPayments = merchantPayments }, AttachmentJson);

    [HttpPatch("threads/{id:guid}")]
    public Task<IActionResult> Rename(Guid id, RenameRequest request, CancellationToken token) =>
        history.ExecuteAsync<IActionResult>(Scope, threads =>
        {
            var title = request.Title.Trim();
            var index = threads.FindIndex(t => t.Id == id);
            if (title.Length == 0) return Task.FromResult<(IActionResult, bool)>((BadRequest(), false));
            if (index < 0) return Task.FromResult<(IActionResult, bool)>((NotFound(), false));
            threads[index] = threads[index] with { Title = title };
            return Task.FromResult<(IActionResult, bool)>((Ok(threads[index]), true));
        }, token);

    private sealed record AssistantMonthData(int Year, int Month, decimal Debit, decimal Credit);
    public sealed record RenameRequest([Required, StringLength(70)] string Title);
    public sealed record ChatRequest(Guid? ThreadId, [Required(AllowEmptyStrings = true), StringLength(4000)] string Message, bool IncludeCashFlow,
        long? AccountId, string? SpendingGroup = null, string? SummaryKind = null, bool ComparePeakSpending = false,
        [StringLength(120)] string? Merchant = null, [StringLength(64)] string? MerchantFingerprint = null,
        bool PreviewAttachment = false, [StringLength(64)] string? AttachmentFingerprint = null);
    public sealed record MerchantPreviewRequest([Required, StringLength(120)] string Merchant, long? AccountId);
}
