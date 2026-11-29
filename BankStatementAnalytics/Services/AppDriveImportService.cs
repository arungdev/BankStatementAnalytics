using System.Globalization;
using System.Text.Json;
using BankStatementAnalytics.Models;
using BankStatementAnalytics.Tenancy;
using Common.Framework.Auth;
using Common.Framework.Deployment;
using Common.Framework.GoogleDriveUpload;
using Microsoft.AspNetCore.DataProtection;
using Npgsql;

namespace BankStatementAnalytics.Services;

internal sealed record DriveConnection(string DriveUser, string FolderId, string ProtectedToken);
internal sealed record DriveImportTarget(string DriveUser, string FileName, long? AccountId, string? ProfileId, string? Password);

internal sealed class DriveConnections(NpgsqlDataSource database)
{
    public async Task InitializeAsync(CancellationToken cancellationToken)
    {
        await using var command = database.CreateCommand("""
            CREATE TABLE IF NOT EXISTS cf_drive_upload.connections (
                owner_key text NOT NULL,
                drive_user text NOT NULL,
                folder_id text NOT NULL,
                protected_token text NOT NULL,
                connected_at timestamptz NOT NULL DEFAULT now(),
                PRIMARY KEY (owner_key, drive_user)
            )
            """);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    public async Task<DriveConnection?> FindAsync(string owner, string? driveUser, CancellationToken cancellationToken)
    {
        await using var command = database.CreateCommand("""
            SELECT drive_user, folder_id, protected_token FROM cf_drive_upload.connections
            WHERE owner_key = @owner AND (@drive_user = '' OR drive_user = @drive_user)
            ORDER BY connected_at DESC LIMIT 1
            """);
        command.Parameters.AddWithValue("owner", owner);
        command.Parameters.AddWithValue("drive_user", driveUser ?? "");
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        return await reader.ReadAsync(cancellationToken)
            ? new(reader.GetString(0), reader.GetString(1), reader.GetString(2)) : null;
    }

    public async Task SaveAsync(string owner, DriveConnection connection, CancellationToken cancellationToken)
    {
        await using var command = database.CreateCommand("""
            INSERT INTO cf_drive_upload.connections (owner_key, drive_user, folder_id, protected_token)
            VALUES (@owner, @drive_user, @folder, @token)
            ON CONFLICT (owner_key, drive_user) DO UPDATE
            SET folder_id = excluded.folder_id, protected_token = excluded.protected_token, connected_at = now()
            """);
        command.Parameters.AddWithValue("owner", owner);
        command.Parameters.AddWithValue("drive_user", connection.DriveUser);
        command.Parameters.AddWithValue("folder", connection.FolderId);
        command.Parameters.AddWithValue("token", connection.ProtectedToken);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }
}

internal sealed class DriveImportReferences(IDataProtectionProvider dataProtection)
{
    public string Write(string owner, DriveImportTarget target, string? password, DateTimeOffset expiresAt) =>
        JsonSerializer.Serialize(target with
        {
            Password = string.IsNullOrEmpty(password) ? null : Protector(owner).Protect(password, expiresAt)
        });

    public static DriveImportTarget Read(DriveImportJob job) => JsonSerializer.Deserialize<DriveImportTarget>(job.Reference)
        ?? throw new InvalidDataException("Import target is unavailable.");

    public string? ReadPassword(string owner, DriveImportTarget target) =>
        target.Password is null ? null : Protector(owner).Unprotect(target.Password);

    private ITimeLimitedDataProtector Protector(string owner) =>
        dataProtection.CreateProtector("BankStatementAnalytics.DriveImportPassword.v1", owner).ToTimeLimitedDataProtector();
}

internal sealed class AppDriveImportHandler(DriveConnections connections, DriveImportReferences references,
    StatementImportService statements, StatementPasswordProtector passwords, GPayTakeoutService takeout,
    ILogger<AppDriveImportHandler> logger) : IDriveImportHandler
{
    public async Task<string> GetProtectedRefreshTokenAsync(DriveImportJob job, CancellationToken cancellationToken)
    {
        var target = DriveImportReferences.Read(job);
        var connection = await connections.FindAsync(job.Owner, target.DriveUser, cancellationToken);
        return connection?.ProtectedToken ?? throw new InvalidOperationException("Drive connection is unavailable.");
    }

    public async Task<string?> ImportAsync(DriveImportJob job, Stream content, CancellationToken cancellationToken)
    {
        var userId = long.Parse(job.Owner, CultureInfo.InvariantCulture);
        var user = AuthService.GetUser(userId);
        if (user is not { IsActive: true, Role: AppRole.Admin or AppRole.User })
            return "This workspace can no longer import files.";

        var target = DriveImportReferences.Read(job);
        using var tenant = AppTenantRuntime.EnterUser(userId);
        try
        {
            switch (job.Kind)
            {
                case "statement":
                    var account = await AppDatabase.GetByIdAsync<Account>(target.AccountId!.Value);
                    if (account?.OwnerUserId != userId)
                        return "The statement account no longer exists.";
                    if (content.Length > StatementImportService.MaxFileBytes)
                        return "The statement exceeds the 25 MB limit.";
                    var bytes = await BoundedUpload.ReadAsync(content, StatementImportService.MaxFileBytes, cancellationToken);
                    var password = references.ReadPassword(job.Owner, target) ?? passwords.Unprotect(account.StatementPassword);
                    var result = await statements.ImportAsync(account, bytes, target.FileName, password, autoImported: false, storeOriginal: false);
                    return result.Outcome == ImportOutcome.InvalidFile ? result.Error ?? "The statement could not be parsed." : null;
                case "gpay":
                    var takeoutResult = await takeout.ImportFromStreamAsync(userId, content, target.FileName, profileId: target.ProfileId);
                    return takeoutResult.Success ? null : takeoutResult.Message;
                default:
                    return "The import type is unavailable.";
            }
        }
        catch (Exception ex) when (ex is ArgumentException or InvalidDataException or FormatException)
        {
            logger.LogWarning("Drive import {JobId} rejected with {ErrorType}", job.Id, ex.GetType().Name);
            return "The import file or account settings are invalid.";
        }
    }
}

internal sealed class AppDriveImportService(IServiceScopeFactory scopes, DriveImportQueue queue,
    DriveConnections connections, ILogger<AppDriveImportService> logger) : BackgroundService
{
    public override async Task StartAsync(CancellationToken cancellationToken)
    {
        await queue.InitializeAsync(cancellationToken);
        await connections.InitializeAsync(cancellationToken);
        await base.StartAsync(cancellationToken);
    }

    protected override Task ExecuteAsync(CancellationToken stoppingToken) =>
        Task.WhenAll(RunAsync(false, stoppingToken), RunAsync(true, stoppingToken));

    private async Task RunAsync(bool cleanup, CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var worker = scope.ServiceProvider.GetRequiredService<GoogleDriveImportWorker>();
                var worked = cleanup
                    ? await worker.CleanNextAsync(stoppingToken)
                    : await worker.ProcessNextAsync(GPayEvidenceService.MaxArchiveBytes, stoppingToken);
                if (worked) continue;
            }
            catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogWarning("Drive background service operation failed with {ErrorType}", ex.GetType().Name);
            }

            await Task.Delay(TimeSpan.FromSeconds(5), stoppingToken);
        }
    }

    public static bool IsEnabled(IConfiguration config) => config.GetValue<bool>("GoogleDriveUpload:Enabled");

    public static void Register(IServiceCollection services, IConfiguration config)
    {
        if (!IsEnabled(config)) return;
        if (!string.Equals(config["Database:Provider"], "Postgres", StringComparison.OrdinalIgnoreCase) ||
            config.GetValue<bool>("Database:Embedded"))
            throw new InvalidOperationException("Google Drive Upload requires external PostgreSQL.");

        var options = new GoogleDriveOptions(
            config["Authentication:Google:ClientId"] ?? "",
            config["Authentication:Google:ClientSecret"] ?? "",
            new Uri(config["GoogleDriveUpload:RedirectUri"] ?? throw new InvalidOperationException("Set the Google Drive Upload redirect URI.")));
        if (options.RedirectUri.AbsolutePath != "/api/drive-imports/callback" || options.RedirectUri.Query.Length > 0 ||
            options.RedirectUri.Fragment.Length > 0)
            throw new InvalidOperationException("The Google Drive Upload redirect URI must use /api/drive-imports/callback.");

        services.AddGoogleDriveUpload(options);
        services.AddSingleton(_ => NpgsqlDataSource.Create(new NpgsqlConnectionStringBuilder(
            AppTenantRuntime.Enabled ? AppTenantRuntime.OperatorConnectionString : NHibernateHelper.Describe().ConnectionString)
        {
            Multiplexing = false, NoResetOnClose = false, MaxPoolSize = 8
        }.ConnectionString));
        services.AddSingleton<DriveConnections>();
        services.AddSingleton<DriveImportReferences>();
        services.AddScoped<IDriveImportHandler, AppDriveImportHandler>();
        services.AddHostedService<AppDriveImportService>();
    }
}
