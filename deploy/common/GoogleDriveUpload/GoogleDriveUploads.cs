using Microsoft.Extensions.DependencyInjection;

namespace Common.Framework.GoogleDriveUpload;

public sealed class GoogleDriveUploads(GoogleDriveClient drive, DriveImportQueue queue)
{
    public async Task<long> EnqueueUploadAsync(string owner, string protectedToken, string folderId,
        string fileName, Stream content, string kind, string reference, bool keepOriginal,
        DateTimeOffset expiresAt, CancellationToken cancellationToken = default)
    {
        var stagingTime = expiresAt - DateTimeOffset.UtcNow;
        if (stagingTime <= TimeSpan.Zero)
            throw new ArgumentOutOfRangeException(nameof(expiresAt));

        using var staging = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        staging.CancelAfter(stagingTime > TimeSpan.FromMinutes(10) ? TimeSpan.FromMinutes(10) : stagingTime);
        var token = await drive.GetAccessTokenAsync(owner, protectedToken, staging.Token);
        var fileId = await drive.ReserveFileIdAsync(token, staging.Token);
        var jobId = await queue.AddAsync(owner, fileId, kind, reference, true, keepOriginal, expiresAt, staging.Token);
        await drive.UploadAsync(token, fileId, fileName, folderId, content, staging.Token);
        // The file is durable once Drive confirms it, even if the browser disconnects.
        using var finalize = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        if (!await queue.MarkUploadedAsync(owner, jobId, finalize.Token))
            throw new InvalidOperationException("The upload expired before it could be queued.");
        return jobId;
    }
}

public static class GoogleDriveUploadRegistration
{
    public static IServiceCollection AddGoogleDriveUpload(this IServiceCollection services, GoogleDriveOptions options)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(options.ClientId);
        ArgumentException.ThrowIfNullOrWhiteSpace(options.ClientSecret);
        if (!options.RedirectUri.IsAbsoluteUri || options.RedirectUri.Scheme != Uri.UriSchemeHttps)
            throw new ArgumentException("Google Drive requires an absolute HTTPS callback URL.", nameof(options));

        services.AddDataProtection();
        services.AddSingleton(options);
        services.AddHttpClient<GoogleDriveClient>()
            .RemoveAllLoggers()
            .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false });
        services.AddSingleton<DriveImportQueue>();
        services.AddTransient<GoogleDriveUploads>();
        services.AddTransient<GoogleDriveImportWorker>();
        return services;
    }
}
