using System.Text.Json;
using System.Globalization;
using BankStatementAnalytics.Models;
using Common.Framework.Data;
using NHibernate.Linq;

namespace BankStatementAnalytics.Services;

public sealed partial class GPayEvidenceService
{
    public sealed record ActivityPageRow(int Id, DateTime CreatedUtc, EvidencePayload Source, string? ProfileName, ActivityBankMatch? BankMatch);
    public sealed record ActivityPageResult(List<ActivityPageRow> Records, int TotalCount, int Page, int PageSize);
    public sealed class ActivityFilters
    {
        public DateOnly? DateFrom { get; set; }
        public DateOnly? DateTo { get; set; }
        public decimal? MinAmount { get; set; }
        public decimal? MaxAmount { get; set; }
        public string? PaymentFlow { get; set; }
        public string? AccountEnding { get; set; }
        public string? SourceStatus { get; set; }
    }

    public async Task<ActivityPageResult> ActivityPage(long userId, string section, int page, int pageSize,
        string profileId, string search, string sort, string direction, ActivityFilters? filters = null)
    {
        var kind = section switch {
            "activities" => "Activity", "orders" => "Order", "rewards" => "Cashback", "vouchers" => "Voucher",
            _ => throw new ArgumentException("Unknown activity section.")
        };
        if (page < 0 || pageSize < 1 || pageSize > 100 || sort is not ("date" or "name" or "amount") || direction is not ("asc" or "desc"))
            throw new ArgumentException("Invalid pagination or sorting options.");

        using var session = BankStatementAnalytics.Tenancy.AppDatabase.GetSession();
        var result = await ReadActivityPageAsync(session, userId, kind, page, pageSize, profileId, search, sort, direction, filters);
        var pageRecords = result.Records;
        var totalCount = result.TotalCount;
        page = result.Page;
        // Matching must see all activities, including those outside the requested page,
        // so competing payments cannot be mistaken for unique bank matches.
        var records = await session.Query<GPayEvidenceRecord>()
            .Where(r => r.OwnerUserId == userId && (r.Kind == "Profile" || (kind == "Activity" && (r.Kind == "PrimaryConfig" || r.Kind == "Decision" || r.Kind == "Activity"))))
            .ToListAsync();
        var profiles = records.Where(r => r.Kind == "Profile")
            .Select(r => JsonSerializer.Deserialize<GPayAutoImportConfigDto>(r.Payload, Json)!)
            .ToDictionary(p => p.ProfileId!, p => p.ProfileName);
        var matches = new Dictionary<int, ActivityBankMatch>();
        if (kind == "Activity" && pageRecords.Count > 0) {
            var accounts = await session.Query<Account>().Where(a => a.OwnerUserId == userId).ToListAsync();
            var accountIds = accounts.Select(a => a.Id).ToList();
            var banks = await session.Query<BankTransaction>().Where(b => accountIds.Contains(b.AccountId)).Fetch(b => b.CounterParty).ToListAsync();
            matches = PlanAutomaticActivityMatches(records, accounts, banks);
            var confirmed = records.Where(r => r.Kind == "Decision")
                .Select(r => JsonSerializer.Deserialize<ReviewSourceRequest>(r.Payload, Json)!)
                .Where(d => d.Accept).GroupBy(d => d.RecordId);
            foreach (var group in confirmed.Where(g => !matches.ContainsKey(g.Key) && g.Count() == 1)) {
                var decision = group.Single();
                var bank = banks.SingleOrDefault(b => BankKey(b) == BankKey(decision));
                if (bank != null) matches[group.Key] = new ActivityBankMatch("Linked", "Previously confirmed bank transaction.", BankLink(bank));
            }
        }
        var rows = pageRecords.Select(r => {
            var source = JsonSerializer.Deserialize<EvidencePayload>(r.Payload, Json)!;
            return new ActivityPageRow(r.Id, r.CreatedUtc, source,
                source.ProfileId == null ? "Primary GPay" : profiles.GetValueOrDefault(source.ProfileId, "GPay profile"), matches.GetValueOrDefault(r.Id));
        });
        return new ActivityPageResult(rows.ToList(), totalCount, page, pageSize);
    }

    public static async Task<(IList<GPayEvidenceRecord> Records, int TotalCount, int Page)> ReadActivityPageAsync(
        NHibernate.ISession session, long userId, string kind, int page, int pageSize,
        string profileId, string search, string sort, string direction, ActivityFilters? filters = null)
    {
        if (page < 0 || pageSize < 1 || pageSize > 100 || sort is not ("date" or "name" or "amount") || direction is not ("asc" or "desc"))
            throw new ArgumentException("Invalid pagination or sorting options.");
        var dialect = session.GetSessionImplementation().Factory.Dialect;
        var postgres = dialect is NHibernate.Dialect.PostgreSQLDialect;
        var sqlite = dialect is NHibernate.Dialect.SQLiteDialect;
        if (!postgres && !sqlite) throw new ArgumentException("Activity pagination requires PostgreSQL or SQLite.");
        string PayloadFieldFor(string alias, string field) => postgres ? $"cast({alias}.Payload as json)->>'{field}'" : $"json_extract({alias}.Payload, '$.{field}')";
        string PayloadField(string field) => PayloadFieldFor("r", field);
        string DataJson(string alias) => postgres ? $"cast({PayloadFieldFor(alias, "Data")} as json)" : PayloadFieldFor(alias, "Data");
        string SourceFieldFor(string alias, string field) => postgres
            ? $"({DataJson(alias)})->>'{field}'"
            : $"json_extract({DataJson(alias)}, '$.{field}')";
        string SourceField(string field) => SourceFieldFor("r", field);
        var where = "r.OwnerUserId = :owner and r.Kind = :kind";
        if (kind == "Activity")
        {
            // Reimports across parser versions may serialize optional null fields
            // differently. Collapse only semantically identical source copies;
            // changed activity details with the same source ID remain reviewable.
            var fields = new[] { "Type", "Amount", "CounterPartyName", "AccountSuffix", "Timestamp", "RefId", "UpiTransactionId", "Status" };
            var sameIdentity = $"{PayloadFieldFor("d", "IdentityKey")} = {PayloadFieldFor("r", "IdentityKey")}";
            var sameProfile = $"coalesce({PayloadFieldFor("d", "ProfileId")}, 'default') = coalesce({PayloadFieldFor("r", "ProfileId")}, 'default')";
            var duplicateData = PayloadFieldFor("d", "Data");
            var currentData = PayloadFieldFor("r", "Data");
            var sameData = postgres
                ? $"((cast(({duplicateData}) as jsonb) - 'UpiTransactionId') = (cast(({currentData}) as jsonb) - 'UpiTransactionId') and coalesce({SourceFieldFor("d", "UpiTransactionId")}, '') = coalesce({SourceFieldFor("r", "UpiTransactionId")}, ''))"
                : string.Join(" and ", fields.Select(field => $"{SourceFieldFor("d", field)} is {SourceFieldFor("r", field)}"));
            where += $" and not exists (select 1 from gpay_evidence_records d where d.OwnerUserId = r.OwnerUserId and d.Kind = r.Kind and d.Id < r.Id and {sameIdentity} and {sameProfile} and {sameData})";
        }
        if (profileId != "all") where += $" and coalesce({PayloadField("ProfileId")}, 'default') = :profile";
        if (!string.IsNullOrEmpty(search)) {
            var decoded = postgres ? $"(select string_agg(value, ' ') from json_each_text({DataJson("r")}))" : $"(select group_concat(value, ' ') from json_each({DataJson("r")}))";
            where += $" and (lower(r.Payload) like :search escape '!' or lower({decoded}) like :search escape '!')";
        }
        var nameSql = "coalesce(" + string.Join(",", new[] { "CounterPartyName", "Description", "Summary", "Type" }.Select(f => $"nullif({SourceField(f)}, '')")) + ", 'Unnamed payment')";
        var dateSql = "coalesce(" + string.Join(",", new[] { "Timestamp", "Time", "Date", "ExpiryTimestamp" }.Select(f => $"nullif({SourceField(f)}, '')")) + ", null)";
        var hasOffset = postgres ? $"{dateSql} ~ '(Z|[+-][0-9][0-9]:[0-9][0-9])$'"
            : $"({dateSql} like '%Z' or substr({dateSql}, -6, 1) in ('+', '-'))";
        var timestampSql = postgres
            ? $"case when {hasOffset} then extract(epoch from cast({dateSql} as timestamptz)) else extract(epoch from cast({dateSql} as timestamp)) - 19800 end"
            : $"cast(strftime('%s', {dateSql}) as integer) - case when {hasOffset} then 0 else 19800 end";
        var amountSql = $"abs(cast({SourceField("Amount")} as decimal))";
        filters ??= new ActivityFilters();
        if (filters.DateFrom > filters.DateTo || filters.MinAmount > filters.MaxAmount || filters.MinAmount < 0 || filters.MaxAmount < 0)
            throw new ArgumentException("Enter a valid date and amount range.");
        if (filters.PaymentFlow is not (null or "outgoing" or "incoming"))
            throw new ArgumentException("Unknown payment direction.");

        // Use the same calendar day as the activity table (India Standard Time).
        static long DayStart(DateOnly day) => new DateTimeOffset(day.ToDateTime(TimeOnly.MinValue), TimeSpan.FromMinutes(330)).ToUnixTimeSeconds();
        if (filters.DateFrom.HasValue) where += $" and {timestampSql} >= :dateFrom";
        if (filters.DateTo.HasValue) where += $" and {timestampSql} < :dateEnd";
        if (filters.MinAmount.HasValue) where += $" and {amountSql} >= cast(:minAmount as decimal)";
        if (filters.MaxAmount.HasValue) where += $" and {amountSql} <= cast(:maxAmount as decimal)";
        if (filters.PaymentFlow == "incoming") where += $" and {SourceField("Type")} = 'Received'";
        if (filters.PaymentFlow == "outgoing") where += $" and {SourceField("Type")} in ('Paid', 'Sent')";
        if (!string.IsNullOrWhiteSpace(filters.AccountEnding)) where += $" and {SourceField("AccountSuffix")} = :accountEnding";
        if (!string.IsNullOrWhiteSpace(filters.SourceStatus)) where += $" and lower({SourceField("Status")}) = :sourceStatus";
        var sortSql = sort switch {
            "name" => $"lower({nameSql})",
            "amount" => $"cast(coalesce({SourceField("Amount")}, '0') as decimal)",
            _ => $"coalesce({timestampSql}, 0)"
        };
        NHibernate.ISQLQuery Bind(NHibernate.ISQLQuery query) {
            query.SetParameter("owner", userId).SetParameter("kind", kind);
            if (profileId != "all") query.SetParameter("profile", profileId);
            if (!string.IsNullOrEmpty(search)) query.SetParameter("search", "%" + search.ToLowerInvariant().Replace("!", "!!").Replace("%", "!%").Replace("_", "!_") + "%");
            if (filters.DateFrom is { } from) query.SetParameter("dateFrom", DayStart(from));
            if (filters.DateTo is { } to) query.SetParameter("dateEnd", DayStart(to) + 86400);
            if (filters.MinAmount is { } min) query.SetParameter("minAmount", min);
            if (filters.MaxAmount is { } max) query.SetParameter("maxAmount", max);
            if (!string.IsNullOrWhiteSpace(filters.AccountEnding)) query.SetParameter("accountEnding", filters.AccountEnding.Trim());
            if (!string.IsNullOrWhiteSpace(filters.SourceStatus)) query.SetParameter("sourceStatus", filters.SourceStatus.Trim().ToLowerInvariant());
            return query;
        }
        var totalCount = Convert.ToInt32(await Bind(session.CreateSQLQuery($"select count(*) from gpay_evidence_records r where {where}")).UniqueResultAsync());
        page = Math.Min(page, Math.Max(0, (totalCount - 1) / pageSize));
        var pageRecords = await Bind(session.CreateSQLQuery($"select {{r.*}} from gpay_evidence_records r where {where} order by {sortSql} {direction}, r.Id asc")
            .AddEntity("r", typeof(GPayEvidenceRecord))).SetFirstResult(page * pageSize).SetMaxResults(pageSize).ListAsync<GPayEvidenceRecord>();
        return (pageRecords, totalCount, page);
    }

    public static ActivityPageResult PageActivities(IEnumerable<ActivityPageRow> rows, int page, int pageSize,
        string profileId, string search, string sort, string direction)
    {
        string Text(JsonElement data, params string[] fields) => fields.Select(f => data.TryGetProperty(f, out var value) ? value.ToString() : "")
            .FirstOrDefault(value => !string.IsNullOrEmpty(value)) ?? "";
        var filtered = rows.Where(r => profileId == "all" || (r.Source.ProfileId ?? "default") == profileId)
            .Select(r => {
                using var document = JsonDocument.Parse(r.Source.Data);
                var data = document.RootElement;
                var date = Text(data, "Timestamp", "Time", "Date", "ExpiryTimestamp");
                return new { Row = r, Name = Text(data, "CounterPartyName", "Description", "Summary", "Type"),
                    Date = DateTimeOffset.TryParse(date, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var parsed) ? parsed.ToUnixTimeMilliseconds() : 0,
                    Amount = data.TryGetProperty("Amount", out var amount) && amount.TryGetDecimal(out var number) ? number : 0,
                    Search = string.IsNullOrEmpty(search) ? "" : JsonSerializer.Serialize(r, Json) + " "
                        + string.Join(" ", data.EnumerateObject().Select(property => property.Value.ToString())) };
            }).Where(r => string.IsNullOrEmpty(search) || r.Search.Contains(search, StringComparison.OrdinalIgnoreCase)).ToList();
        IEnumerable<ActivityPageRow> ordered = sort switch {
            "name" => direction == "asc" ? filtered.OrderBy(r => r.Name, StringComparer.OrdinalIgnoreCase).ThenBy(r => r.Row.Id).Select(r => r.Row) : filtered.OrderByDescending(r => r.Name, StringComparer.OrdinalIgnoreCase).ThenBy(r => r.Row.Id).Select(r => r.Row),
            "amount" => direction == "asc" ? filtered.OrderBy(r => r.Amount).ThenBy(r => r.Row.Id).Select(r => r.Row) : filtered.OrderByDescending(r => r.Amount).ThenBy(r => r.Row.Id).Select(r => r.Row),
            _ => direction == "asc" ? filtered.OrderBy(r => r.Date).ThenBy(r => r.Row.Id).Select(r => r.Row) : filtered.OrderByDescending(r => r.Date).ThenBy(r => r.Row.Id).Select(r => r.Row)
        };
        page = Math.Min(page, Math.Max(0, (filtered.Count - 1) / pageSize));
        return new ActivityPageResult(ordered.Skip(page * pageSize).Take(pageSize).ToList(), filtered.Count, page, pageSize);
    }
}
