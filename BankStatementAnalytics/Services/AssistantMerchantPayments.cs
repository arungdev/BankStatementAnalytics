using BankStatementAnalytics.Models;
using BankStatementAnalytics.Tenancy;
using Common.Framework.TransactionAi;
using NHibernate.Linq;
using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;

namespace BankStatementAnalytics.Services;

public sealed record MerchantPayment(string Date, decimal Debit);
public sealed record MerchantPaymentData(string Merchant, string Scope, string From, string Through,
    int PaymentCount, decimal TotalPaid, MerchantPayment[] RecentPayments);

internal static class AssistantMerchantPayments
{
    public static async Task<MerchantPaymentData?> ReadAsync(long userId, long? accountId, string merchant,
        string apiKey, CancellationToken token)
    {
        using var session = AppDatabase.GetSession();
        var accounts = AccountAccess.OwnedIds(session, userId);
        if (accountId.HasValue && !accounts.Contains(accountId.Value)) return null;
        if (accountId.HasValue) accounts = [accountId.Value];
        var today = DateTime.Today;
        var start = new DateTime(today.Year, today.Month, 1).AddMonths(-5);
        var end = today.AddDays(1);
        var term = merchant.Trim().ToUpperInvariant();
        var query = session.Query<BankTransaction>()
            .Where(row => accounts.Contains(row.AccountId) && row.TransactionDate >= start && row.TransactionDate < end
                && row.Debit > 0 && row.TransferGroupId == null && (row.Mode == null || row.Mode != "TRANSFER")
                && row.CounterParty != null && ((row.CounterParty.Name ?? "").ToUpper().Contains(term)
                    || (row.CounterParty.FriendlyName ?? "").ToUpper().Contains(term)));
        var count = accounts.Count == 0 ? 0 : await query.CountAsync(token);
        var total = count == 0 ? 0 : await query.SumAsync(row => (decimal?)row.Debit, token) ?? 0;
        var rows = count == 0 ? [] : await query.OrderByDescending(row => row.TransactionDate)
            .ThenBy(row => row.AccountId).ThenBy(row => row.BankType).ThenBy(row => row.BankReference)
            .Select(row => new { row.TransactionDate, row.Debit }).Take(10).ToListAsync(token);
        return new(AiPrivacy.Redact(merchant.Trim(), apiKey), accountId.HasValue ? "Selected account" : "All owned accounts",
            Format(start), Format(today), count, total,
            rows.Select(row => new MerchantPayment(Format(row.TransactionDate), row.Debit)).ToArray());
    }

    public static string Fingerprint(MerchantPaymentData data, long? accountId, string merchant, TransactionAiConnection connection) =>
        Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new
        { data, accountId, merchant, connection.Provider, connection.Model })));

    private static string Format(DateTime value) => value.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
}
