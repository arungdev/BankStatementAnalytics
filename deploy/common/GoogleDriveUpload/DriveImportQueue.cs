using Npgsql;

namespace Common.Framework.GoogleDriveUpload;

public sealed record DriveImportJob(long Id, string Owner, string FileId, string Kind, string Reference,
    bool AppCreated, bool KeepOriginal, DateTime ExpiresAt, string Status, int Attempts, string? Error);

public sealed record DriveImportFailure(int Attempt, DateTime FailedAt, string Error);

public sealed class DriveImportQueue(NpgsqlDataSource database)
{
    private const string Columns = """
        id, owner_key, file_id, kind, job_reference, app_created, keep_original,
        expires_at, status, attempts, error
        """;

    public async Task InitializeAsync(CancellationToken cancellationToken = default)
    {
        await using var command = database.CreateCommand("""
            CREATE SCHEMA IF NOT EXISTS cf_drive_upload;
            CREATE TABLE IF NOT EXISTS cf_drive_upload.jobs (
                id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                owner_key text NOT NULL,
                file_id text NOT NULL,
                kind text NOT NULL,
                job_reference text NOT NULL,
                app_created boolean NOT NULL,
                keep_original boolean NOT NULL,
                expires_at timestamptz NOT NULL,
                status text NOT NULL,
                attempts integer NOT NULL DEFAULT 0,
                error text,
                cleanup_done boolean NOT NULL DEFAULT false,
                cleanup_after timestamptz NOT NULL DEFAULT '-infinity'
            );
            CREATE UNIQUE INDEX IF NOT EXISTS drive_upload_staged_file_idx
                ON cf_drive_upload.jobs (owner_key, file_id) WHERE app_created;
            CREATE INDEX IF NOT EXISTS drive_upload_owner_idx
                ON cf_drive_upload.jobs (owner_key, id DESC);
            CREATE TABLE IF NOT EXISTS cf_drive_upload.failures (
                job_id bigint NOT NULL REFERENCES cf_drive_upload.jobs(id) ON DELETE CASCADE,
                attempt integer NOT NULL,
                failed_at timestamptz NOT NULL DEFAULT now(),
                error text NOT NULL,
                PRIMARY KEY (job_id, attempt)
            );
            """);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    // Reserve a Drive ID and persist the staging job before uploading content.
    public async Task<long> AddAsync(string owner, string fileId, string kind, string reference,
        bool appCreated, bool keepOriginal, DateTimeOffset expiresAt, CancellationToken cancellationToken = default)
    {
        await using var command = database.CreateCommand("""
            INSERT INTO cf_drive_upload.jobs
                (owner_key, file_id, kind, job_reference, app_created, keep_original, expires_at, status)
            VALUES (@owner, @file, @kind, @reference, @created, @keep, @expiry, @status)
            RETURNING id
            """);
        command.Parameters.AddWithValue("owner", owner);
        command.Parameters.AddWithValue("file", fileId);
        command.Parameters.AddWithValue("kind", kind);
        command.Parameters.AddWithValue("reference", reference);
        command.Parameters.AddWithValue("created", appCreated);
        command.Parameters.AddWithValue("keep", keepOriginal);
        command.Parameters.AddWithValue("expiry", expiresAt.ToUniversalTime());
        command.Parameters.AddWithValue("status", appCreated ? "Staging" : "Queued");
        return (long)(await command.ExecuteScalarAsync(cancellationToken))!;
    }

    public Task<bool> MarkUploadedAsync(string owner, long id, CancellationToken cancellationToken = default) =>
        RequeueAsync(owner, id, "Staging", cancellationToken);

    public Task<bool> RetryAsync(string owner, long id, CancellationToken cancellationToken = default) =>
        RequeueAsync(owner, id, "Failed", cancellationToken);

    public Task<bool> RetryWithReferenceAsync(string owner, long id, string reference, CancellationToken cancellationToken = default) =>
        RequeueAsync(owner, id, "Failed", cancellationToken, reference);

    public async Task<DriveImportJob?> GetAsync(string owner, long id, CancellationToken cancellationToken = default)
    {
        await using var command = database.CreateCommand($"""
            SELECT {Columns} FROM cf_drive_upload.jobs WHERE owner_key = @owner AND id = @id
            """);
        command.Parameters.AddWithValue("owner", owner);
        command.Parameters.AddWithValue("id", id);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        return await reader.ReadAsync(cancellationToken) ? ReadJob(reader) : null;
    }

    private async Task<bool> RequeueAsync(string owner, long id, string previous, CancellationToken cancellationToken,
        string? reference = null)
    {
        await using var command = database.CreateCommand("""
            UPDATE cf_drive_upload.jobs SET status = 'Queued', error = NULL,
                job_reference = COALESCE(@reference, job_reference)
            WHERE owner_key = @owner AND id = @id AND status = @previous AND expires_at > now()
            """);
        command.Parameters.AddWithValue("owner", owner);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("previous", previous);
        command.Parameters.AddWithValue("reference", NpgsqlTypes.NpgsqlDbType.Text, (object?)reference ?? DBNull.Value);
        return await command.ExecuteNonQueryAsync(cancellationToken) == 1;
    }

    public async Task<IReadOnlyList<DriveImportJob>> ListAsync(string owner, long? beforeId = null,
        int limit = 50, CancellationToken cancellationToken = default, string? kind = null)
    {
        await using var command = database.CreateCommand($"""
            SELECT {Columns} FROM cf_drive_upload.jobs
            WHERE owner_key = @owner AND id < @before AND (@kind = '' OR kind = @kind)
            ORDER BY id DESC LIMIT @limit
            """);
        command.Parameters.AddWithValue("owner", owner);
        command.Parameters.AddWithValue("before", beforeId ?? long.MaxValue);
        command.Parameters.AddWithValue("limit", Math.Clamp(limit, 1, 100));
        command.Parameters.AddWithValue("kind", kind ?? "");
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        var jobs = new List<DriveImportJob>();
        while (await reader.ReadAsync(cancellationToken))
            jobs.Add(ReadJob(reader));
        return jobs;
    }

    public async Task<IReadOnlyList<DriveImportFailure>> ListFailuresAsync(string owner, long id,
        CancellationToken cancellationToken = default)
    {
        await using var command = database.CreateCommand("""
            SELECT f.attempt, f.failed_at, f.error
            FROM cf_drive_upload.failures f JOIN cf_drive_upload.jobs j ON j.id = f.job_id
            WHERE j.owner_key = @owner AND j.id = @id
            ORDER BY f.attempt DESC LIMIT 100
            """);
        command.Parameters.AddWithValue("owner", owner);
        command.Parameters.AddWithValue("id", id);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        var failures = new List<DriveImportFailure>();
        while (await reader.ReadAsync(cancellationToken))
            failures.Add(new(reader.GetInt32(0), reader.GetDateTime(1), reader.GetString(2)));
        return failures;
    }

    // A handler returns a customer-safe failure message or null on success.
    // The handler must be idempotent because a process can exit after importing but before recording success.
    public async Task<bool> ProcessNextAsync(Func<DriveImportJob, CancellationToken, Task<string?>> import,
        CancellationToken cancellationToken = default)
    {
        await using var connection = await database.OpenConnectionAsync(cancellationToken);
        var job = await FindAsync(connection, """
            status IN ('Queued', 'Processing') AND expires_at > now()
            """, cancellationToken);
        if (job is null) return false;

        try
        {
            await using var start = new NpgsqlCommand("""
                UPDATE cf_drive_upload.jobs SET status = 'Processing', attempts = attempts + 1
                WHERE id = @id AND status IN ('Queued', 'Processing') AND expires_at > now()
                RETURNING attempts
                """, connection);
            start.Parameters.AddWithValue("id", job.Id);
            if (await start.ExecuteScalarAsync(cancellationToken) is not int attempt) return false;

            string? error;
            try
            {
                error = await import(job with { Status = "Processing", Attempts = attempt }, cancellationToken);
            }
            catch (Exception) when (!cancellationToken.IsCancellationRequested)
            {
                error = "Import failed. Check the Drive connection and file, then retry.";
            }

            if (error is { Length: > 500 }) error = error[..500];
            await using var finish = new NpgsqlCommand("""
                WITH completed AS (
                    UPDATE cf_drive_upload.jobs SET status = @status, error = NULLIF(@error, '')
                    WHERE id = @id RETURNING id, attempts, error
                )
                INSERT INTO cf_drive_upload.failures (job_id, attempt, error)
                SELECT id, attempts, error FROM completed WHERE error IS NOT NULL
                """, connection);
            finish.Parameters.AddWithValue("id", job.Id);
            finish.Parameters.AddWithValue("status", string.IsNullOrEmpty(error) ? "Completed" : "Failed");
            finish.Parameters.AddWithValue("error", error ?? "");
            await finish.ExecuteNonQueryAsync(cancellationToken);
            return true;
        }
        finally
        {
            await UnlockAsync(connection, job.Id);
        }
    }

    // Run separately from processing so provider failures can be retried independently.
    public async Task<bool> CleanNextAsync(Func<DriveImportJob, CancellationToken, Task> deleteStaged,
        CancellationToken cancellationToken = default)
    {
        await using var connection = await database.OpenConnectionAsync(cancellationToken);
        var job = await FindAsync(connection, """
            ((status <> 'Completed' AND status <> 'Expired' AND expires_at <= now())
            OR (status IN ('Completed', 'Expired') AND app_created AND NOT keep_original))
            AND NOT cleanup_done
            """, cancellationToken);
        if (job is null) return false;

        try
        {
            // Expiry is committed before attempting deletion so an expired job cannot resume.
            await using var expire = new NpgsqlCommand("""
                UPDATE cf_drive_upload.jobs SET status = 'Expired'
                WHERE id = @id AND status <> 'Completed'
                """, connection);
            expire.Parameters.AddWithValue("id", job.Id);
            await expire.ExecuteNonQueryAsync(cancellationToken);

            if (job.AppCreated && !job.KeepOriginal)
                await deleteStaged(job, cancellationToken);

            await using var done = new NpgsqlCommand("""
                UPDATE cf_drive_upload.jobs SET cleanup_done = true WHERE id = @id
                """, connection);
            done.Parameters.AddWithValue("id", job.Id);
            await done.ExecuteNonQueryAsync(cancellationToken);
            return true;
        }
        catch (Exception) when (!cancellationToken.IsCancellationRequested)
        {
            await using var delay = new NpgsqlCommand("""
                UPDATE cf_drive_upload.jobs SET cleanup_after = now() + interval '5 minutes' WHERE id = @id
                """, connection);
            delay.Parameters.AddWithValue("id", job.Id);
            await delay.ExecuteNonQueryAsync(cancellationToken);
            throw;
        }
        finally
        {
            await UnlockAsync(connection, job.Id);
        }
    }

    // Acquire one session lock per job, then read its current state under that lock.
    private static async Task<DriveImportJob?> FindAsync(NpgsqlConnection connection, string condition,
        CancellationToken cancellationToken)
    {
        var ids = new List<long>();
        await using (var candidates = new NpgsqlCommand($"""
            SELECT id FROM cf_drive_upload.jobs
            WHERE ({condition}) AND cleanup_after <= now() ORDER BY id LIMIT 64
            """, connection))
        {
            await using var reader = await candidates.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken)) ids.Add(reader.GetInt64(0));
        }

        foreach (var id in ids)
        {
            await using var claim = new NpgsqlCommand("SELECT pg_try_advisory_lock(~CAST(@id AS bigint))", connection);
            claim.Parameters.AddWithValue("id", id);
            if (await claim.ExecuteScalarAsync(cancellationToken) is not true) continue;

            DriveImportJob? job = null;
            try
            {
                await using var current = new NpgsqlCommand($"""
                    SELECT {Columns} FROM cf_drive_upload.jobs
                    WHERE id = @id AND ({condition}) AND cleanup_after <= now()
                    """, connection);
                current.Parameters.AddWithValue("id", id);
                await using var reader = await current.ExecuteReaderAsync(cancellationToken);
                if (await reader.ReadAsync(cancellationToken)) job = ReadJob(reader);
            }
            finally
            {
                if (job is null) await UnlockAsync(connection, id);
            }

            if (job is not null) return job;
        }
        return null;
    }

    private static async Task UnlockAsync(NpgsqlConnection connection, long id)
    {
        if (connection.State != System.Data.ConnectionState.Open) return;
        await using var command = new NpgsqlCommand("SELECT pg_advisory_unlock(~CAST(@id AS bigint))", connection);
        command.Parameters.AddWithValue("id", id);
        await command.ExecuteNonQueryAsync(CancellationToken.None);
    }

    private static DriveImportJob ReadJob(NpgsqlDataReader reader) =>
        new(reader.GetInt64(0), reader.GetString(1), reader.GetString(2), reader.GetString(3),
            reader.GetString(4), reader.GetBoolean(5), reader.GetBoolean(6), reader.GetDateTime(7),
            reader.GetString(8), reader.GetInt32(9), reader.IsDBNull(10) ? null : reader.GetString(10));
}
