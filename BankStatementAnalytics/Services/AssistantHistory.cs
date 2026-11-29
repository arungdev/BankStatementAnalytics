using Common.Framework.TransactionAi;
using Microsoft.AspNetCore.DataProtection;

namespace BankStatementAnalytics.Services;

public sealed record AssistantMonth(string Month, decimal Debit, decimal Credit);
public sealed record AssistantSpending(string Group, string Start, string End, AssistantSpendingRow[] Rows);
public sealed record AssistantSpendingRow(string Label, decimal Debit);
public sealed record AssistantMessage(bool IsAssistant, string Text, AssistantMonth[]? CashFlow = null,
    AssistantSpending? Spending = null, AssistantWorkspaceSummary? Summary = null,
    string? AttachedDataJson = null, MerchantPaymentData? MerchantPayments = null);
public sealed record AssistantThread(Guid Id, string Title, DateTimeOffset UpdatedAt, List<AssistantMessage> Messages);

public sealed class AssistantHistory(string directory, IDataProtectionProvider protection)
{
    public const int MaxThreads = 30;
    public const int MaxMessages = 60;
    private readonly ScopedAiStore<List<AssistantThread>> store =
        new(directory, protection, "BankStatementAnalytics.AssistantHistory.v1");

    public Task<T> ExecuteAsync<T>(string scope, Func<List<AssistantThread>, Task<(T Result, bool Save)>> action, CancellationToken token) =>
        store.ExecuteAsync(scope, static () => [], action, token);
}
