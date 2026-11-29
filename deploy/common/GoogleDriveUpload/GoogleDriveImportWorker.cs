namespace Common.Framework.GoogleDriveUpload;

/// <summary>Resolves the original, owner-scoped Drive connection and dispatches the consumer's parser.</summary>
public interface IDriveImportHandler
{
    Task<string> GetProtectedRefreshTokenAsync(DriveImportJob job, CancellationToken cancellationToken);
    Task<string?> ImportAsync(DriveImportJob job, Stream content, CancellationToken cancellationToken);
}

public sealed class GoogleDriveImportWorker(GoogleDriveClient drive, DriveImportQueue queue, IDriveImportHandler handler)
{
    public Task<bool> ProcessNextAsync(long maximumBytes, CancellationToken cancellationToken = default)
    {
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(maximumBytes);
        return queue.ProcessNextAsync(async (job, stoppingToken) =>
        {
            var token = await GetTokenAsync(job, stoppingToken);
            var fileOptions = new FileStreamOptions
            {
                Mode = FileMode.CreateNew,
                Access = FileAccess.ReadWrite,
                Share = FileShare.None,
                Options = FileOptions.Asynchronous | FileOptions.DeleteOnClose
            };
            if (!OperatingSystem.IsWindows())
                fileOptions.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;

            var path = Path.Combine(Path.GetTempPath(), Path.GetRandomFileName());
            await using var content = new FileStream(path, fileOptions);
            if (!OperatingSystem.IsWindows())
                File.Delete(path);

            await drive.DownloadAsync(token, job.FileId, content, maximumBytes, stoppingToken);
            content.Position = 0;
            return await handler.ImportAsync(job, content, stoppingToken);
        }, cancellationToken);
    }

    public Task<bool> CleanNextAsync(CancellationToken cancellationToken = default) =>
        queue.CleanNextAsync(async (job, stoppingToken) =>
        {
            var token = await GetTokenAsync(job, stoppingToken);
            await drive.DeleteStagedFileAsync(token, job.FileId, stoppingToken);
        }, cancellationToken);

    private async Task<string> GetTokenAsync(DriveImportJob job, CancellationToken cancellationToken)
    {
        var protectedToken = await handler.GetProtectedRefreshTokenAsync(job, cancellationToken);
        return await drive.GetAccessTokenAsync(job.Owner, protectedToken, cancellationToken);
    }
}
