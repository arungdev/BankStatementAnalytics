using BankStatementAnalytics.Models;
using Common.Framework.Logging;

namespace BankStatementAnalytics.Services.Pdf
{
    /// <summary>
    /// Review warnings for statements that carry a running balance:
    /// previous balance ± amount should equal the current row's balance.
    /// Discontinuities usually mean a misparsed row or column drift in the PDF
    /// extraction. Warnings are surfaced in import review rather than rejecting
    /// partial-period statements or page-boundary quirks automatically.
    /// </summary>
    public static class BalanceContinuity
    {
        public static void WarnOnGaps(IReadOnlyList<BankTransaction> transactions, string context)
        {
            var count = FindGaps(transactions).Count;
            if (count > 0) Log.Info($"Balance continuity review required ({count} warnings).");
        }

        public static List<string> FindGaps(IReadOnlyList<BankTransaction> transactions)
        {
            var warnings = new List<string>();
            if (transactions.Count < 2) return warnings;

            // Statements can list rows oldest-first (HDFC) or newest-first (IOB);
            // the check needs chronological order. Reversing (rather than sorting)
            // preserves the statement's intra-day ordering.
            if (transactions[0].TransactionDate > transactions[^1].TransactionDate)
                transactions = transactions.Reverse().ToList();

            for (int i = 1; i < transactions.Count; i++)
            {
                var prev = transactions[i - 1];
                var cur = transactions[i];
                if (prev.Balance == 0 || cur.Balance == 0) continue;

                decimal expected = prev.Balance + cur.Credit - cur.Debit;
                if (Math.Abs(expected - cur.Balance) > 0.01m)
                    warnings.Add($"Balance discrepancy at " +
                             $"{cur.TransactionDate:dd/MM/yyyy} '{cur.Description}' — " +
                             $"expected {expected:0.00}, statement says {cur.Balance:0.00}");
            }
            return warnings;
        }
        public readonly record struct BalanceRow(decimal Debit, decimal Credit, decimal Balance);

        /// <summary>
        /// Resolves the chronological end-of-day row index among same-date transactions
        /// using the running-balance chain: <c>pre = Balance - Credit + Debit</c>,
        /// <c>post = Balance</c>. A row whose <c>post</c> balance is not consumed by any
        /// sibling's <c>pre</c> balance (out-degree &gt; in-degree) is the chain terminus.
        /// Falls back to index <c>0</c> (the caller's preferred tie-break order) when
        /// balances are absent or form a closed loop.
        /// </summary>
        public static int FindDayEndIndex(IReadOnlyList<BalanceRow> sameDayRows)
            => FindChainBoundaryIndex(sameDayRows, findEnd: true);

        /// <summary>
        /// Resolves the chronological start-of-day row index among same-date transactions
        /// (in-degree &gt; out-degree on <c>pre</c> balance). Falls back to index <c>0</c>.
        /// </summary>
        public static int FindDayStartIndex(IReadOnlyList<BalanceRow> sameDayRows)
            => FindChainBoundaryIndex(sameDayRows, findEnd: false);

        private static int FindChainBoundaryIndex(IReadOnlyList<BalanceRow> rows, bool findEnd)
        {
            if (rows.Count <= 1) return 0;

            var preCounts = new Dictionary<decimal, int>();
            var postCounts = new Dictionary<decimal, int>();
            var anchored = new List<(int Index, decimal Pre, decimal Post)>(rows.Count);

            for (int i = 0; i < rows.Count; i++)
            {
                var r = rows[i];
                if (r.Balance == 0) continue;
                var pre = Math.Round(r.Balance - r.Credit + r.Debit, 2);
                var post = Math.Round(r.Balance, 2);
                anchored.Add((i, pre, post));
                preCounts[pre] = preCounts.GetValueOrDefault(pre) + 1;
                postCounts[post] = postCounts.GetValueOrDefault(post) + 1;
            }

            if (anchored.Count <= 1) return anchored.Count == 1 ? anchored[0].Index : 0;

            foreach (var item in anchored)
            {
                if (findEnd)
                {
                    if (postCounts[item.Post] > preCounts.GetValueOrDefault(item.Post))
                        return item.Index;
                }
                else
                {
                    if (preCounts[item.Pre] > postCounts.GetValueOrDefault(item.Pre))
                        return item.Index;
                }
            }

            return anchored[0].Index;
        }
    }
}
