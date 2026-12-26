using BankStatementAnalytics.Models;
using BankStatementAnalytics.Tenancy;
using NHibernate.Linq;

namespace BankStatementAnalytics.Services;

public sealed record AssistantMetric(string Label, decimal Value, bool Currency = false);
public sealed record AssistantWorkspaceSummary(string Title, string Scope, AssistantMetric[] Metrics);

internal static class AssistantSummaries
{
    public static bool Supports(string? kind) => kind is null or "budgets" or "goals" or "bills" or "investments" or "splits" or "transfers" or "dailySpending";

    public static async Task<AssistantWorkspaceSummary?> ReadAsync(string kind, long userId, long? accountId, CancellationToken token)
    {
        using var session = AppDatabase.GetSession();
        const string workspace = "All workspace records";
        var today = DateTime.Today;
        switch (kind)
        {
            case "budgets":
                var budgets = session.Query<Budget>().Where(b => b.OwnerUserId == userId);
                return new("Budget limits", workspace, [
                    new("Configured category budgets", await budgets.CountAsync(token)),
                    new("Combined monthly limits", await budgets.SumAsync(b => (decimal?)b.MonthlyLimit, token) ?? 0, true)
                ]);
            case "goals":
                var goals = session.Query<SavingsGoal>().Where(g => g.OwnerUserId == userId && g.Status == "Active");
                return new("Savings goals", "Active goals across the workspace", [
                    new("Active goals", await goals.CountAsync(token)),
                    new("Total saved", await goals.SumAsync(g => (decimal?)g.CurrentSaved, token) ?? 0, true),
                    new("Combined targets", await goals.SumAsync(g => (decimal?)g.TargetAmount, token) ?? 0, true)
                ]);
            case "bills":
                var bills = session.Query<RecurringBill>().Where(b => b.OwnerUserId == userId && b.Status == "Confirmed");
                var monthly = bills.Where(b => b.Cadence == "Monthly" || b.Cadence == null);
                return new("Confirmed recurring bills", workspace, [
                    new("Confirmed bills", await bills.CountAsync(token)),
                    new("Monthly bills", await monthly.CountAsync(token)),
                    new("Expected monthly bills total", await monthly.SumAsync(b => (decimal?)b.ExpectedAmount, token) ?? 0, true)
                ]);
            case "investments":
                if (accountId is { } investmentAccount && !AccountAccess.OwnedIds(session, userId).Contains(investmentAccount))
                    return null;
                var deposits = new DepositService().GetSummary(userId, accountId is { } selectedAccount ? [selectedAccount] : null);
                var cutoff = today.AddDays(30);
                var upcoming = deposits.RecurringDeposits.Count(d => !d.IsClosed && d.MaturityDate >= today && d.MaturityDate < cutoff)
                    + deposits.FixedDeposits.Count(d => !d.IsMatured && d.MaturityDate >= today && d.MaturityDate < cutoff);
                return new("Investments", accountId.HasValue ? "Selected account" : "All owned accounts", [
                    new("Total invested", deposits.TotalInvested, true),
                    new("Recurring deposits", deposits.RdPlanCount),
                    new("Monthly RD commitment", deposits.MonthlyRdCommitment, true),
                    new("Active fixed deposits", deposits.ActiveFdCount),
                    new("Fixed deposit principal", deposits.TotalFdPrincipal, true),
                    new("Fixed deposit returns received", deposits.TotalFdReturns, true),
                    new("Recorded maturities in the next 30 days", upcoming)
                ]);
            case "splits":
                var splits = session.Query<SplitGroup>().Where(g => g.OwnerUserId == userId);
                return new("Bill splits", workspace, [
                    new("Recorded splits", await splits.CountAsync(token)),
                    new("Settled splits", await splits.CountAsync(g => g.Status == "Settled", token)),
                    new("Active splits", await splits.CountAsync(g => g.Status == "Active", token))
                ]);
            case "dailySpending":
                var ownedAccounts = AccountAccess.OwnedIds(session, userId);
                if (accountId is { } dailyAccount && !ownedAccounts.Contains(dailyAccount)) return null;
                var dailyAccounts = accountId is { } selected ? new List<long> { selected } : ownedAccounts;
                var start = today.AddDays(-89);
                var end = today.AddDays(1);
                var days = dailyAccounts.Count == 0 ? [] : await session.Query<BankTransaction>()
                    .Where(t => dailyAccounts.Contains(t.AccountId) && t.TransactionDate >= start && t.TransactionDate < end
                        && t.Debit > 0 && t.TransferGroupId == null && (t.Mode == null || t.Mode != "TRANSFER"))
                    .GroupBy(t => new { t.TransactionDate.Year, t.TransactionDate.Month, t.TransactionDate.Day })
                    .Select(g => new { g.Key.Year, g.Key.Month, g.Key.Day, Total = g.Sum(t => t.Debit) })
                    .OrderByDescending(g => g.Total).ThenByDescending(g => g.Year).ThenByDescending(g => g.Month)
                    .ThenByDescending(g => g.Day).Take(5).ToListAsync(token);
                return new("Highest-spending days",
                    (accountId.HasValue ? "Selected account" : "All owned accounts") + ", last 90 days, excluding transfers",
                    days.Select(day => new AssistantMetric(FormattableString.Invariant($"{day.Year:D4}-{day.Month:D2}-{day.Day:D2}"),
                        day.Total, true)).ToArray());
            case "transfers":
                var owned = AccountAccess.OwnedIds(session, userId);
                if (accountId.HasValue && !owned.Contains(accountId.Value)) return null;
                var accounts = accountId is { } id ? new List<long> { id } : owned;
                var month = new DateTime(today.Year, today.Month, 1);
                var tomorrow = today.AddDays(1);
                var transfers = session.Query<BankTransaction>().Where(t => accounts.Contains(t.AccountId)
                    && t.TransactionDate >= month && t.TransactionDate < tomorrow && t.Debit > 0
                    && (t.TransferGroupId != null || t.Mode == "TRANSFER"));
                return new("Outgoing transfers", accountId.HasValue ? "Selected account, this month" : "All owned accounts, this month", [
                    new("Outgoing transfer rows", accounts.Count == 0 ? 0 : await transfers.CountAsync(token)),
                    new("Outgoing transfer total", accounts.Count == 0 ? 0 : await transfers.SumAsync(t => (decimal?)t.Debit, token) ?? 0, true)
                ]);
            default:
                throw new ArgumentOutOfRangeException(nameof(kind));
        }
    }
}
