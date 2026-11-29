using System.Globalization;
using System.Security.Claims;
using System.Security.Cryptography;
using BankStatementAnalytics.Models;
using BankStatementAnalytics.Services;
using BankStatementAnalytics.Tenancy;
using Common.Framework.Auth;
using Common.Framework.GoogleDriveUpload;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.WebUtilities;

namespace BankStatementAnalytics.Controllers.Api;

[ApiController]
[Authorize(Roles = nameof(AppRole.Admin) + "," + nameof(AppRole.User))]
[Route("api/drive-imports")]
public sealed class DriveImportApiController(IServiceProvider services, ILogger<DriveImportApiController> logger, DeploymentCapabilities capabilities) : ControllerBase
{
    private const string ConnectionCookie = "__Host-BankStatementAnalytics.DriveConsent";
    private string Owner => User.FindFirstValue(ClaimTypes.NameIdentifier)!;
    private CancellationToken Aborted => HttpContext.RequestAborted;
    private bool Enabled => capabilities.IsEnabled(DeploymentFeature.GoogleDriveUpload, Request.IsHttps) &&
        services.GetService<GoogleDriveOptions>() is not null;
    private DriveConnections Connections => services.GetRequiredService<DriveConnections>();
    private DriveImportQueue Queue => services.GetRequiredService<DriveImportQueue>();

    [HttpGet("connection")]
    public async Task<IActionResult> Connection() => Ok(new
    {
        enabled = Enabled,
        connected = Enabled && await Connections.FindAsync(Owner, null, Aborted) is not null
    });

    [HttpPost("connect"), EnableRateLimiting("auth")]
    public IActionResult Connect([FromBody] DriveConsentRequest consent)
    {
        if (!Enabled) return NotFound();
        if (!Request.IsHttps || !consent.Connect) return BadRequest(new { message = "Google Drive requires HTTPS and explicit consent." });
        var binding = WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
        Response.Cookies.Append(ConnectionCookie, binding, new CookieOptions
        {
            Path = "/", HttpOnly = true, Secure = true, SameSite = SameSiteMode.Lax,
            MaxAge = TimeSpan.FromMinutes(10)
        });
        return Ok(new { url = services.GetRequiredService<GoogleDriveClient>().BeginConnection(Owner, binding) });
    }

    [HttpGet("callback"), EnableRateLimiting("auth")]
    public async Task<IActionResult> Callback(string? code, string? state, string? error)
    {
        if (!Enabled) return NotFound();
        var binding = Request.Cookies[ConnectionCookie];
        Response.Cookies.Delete(ConnectionCookie, new CookieOptions { Path = "/", Secure = true });
        const string settings = "/settings?tab=profile&drive=";
        Response.Headers["Referrer-Policy"] = "no-referrer";
        if (!Request.IsHttps || error is not null || string.IsNullOrEmpty(code) ||
            string.IsNullOrEmpty(state) || string.IsNullOrEmpty(binding))
            return LocalRedirect(settings + "failed");

        try
        {
            var client = services.GetRequiredService<GoogleDriveClient>();
            var refreshToken = await client.CompleteConnectionAsync(Owner, binding, state, code, Aborted);
            var accessToken = await client.GetAccessTokenAsync(Owner, refreshToken, Aborted);
            var driveUser = await client.GetDriveUserIdAsync(accessToken, Aborted);
            var existing = await Connections.FindAsync(Owner, driveUser, Aborted);
            var folderId = existing?.FolderId;
            if (folderId is null || !await client.IsFolderAvailableAsync(accessToken, folderId, Aborted))
            {
                folderId = await client.ReserveFileIdAsync(accessToken, Aborted);
                await client.CreateFolderAsync(accessToken, folderId, "BankStatementAnalytics Imports", cancellationToken: Aborted);
            }
            await Connections.SaveAsync(Owner, new(driveUser, folderId, refreshToken), Aborted);
            return LocalRedirect(settings + "connected");
        }
        catch (Exception ex) when (!Aborted.IsCancellationRequested)
        {
            logger.LogWarning("Drive connection failed with {ErrorType}", ex.GetType().Name);
            return LocalRedirect(settings + "failed");
        }
    }

    [HttpPost("upload")]
    [RequestSizeLimit(51_000_000)]
    [RequestFormLimits(MultipartBodyLengthLimit = 51_000_000)]
    public async Task<IActionResult> Upload([FromForm] IFormFile? file, [FromForm] string kind,
        [FromForm] long? accountId, [FromForm] string? profileId, [FromForm] string? password, [FromForm] bool keepOriginal)
    {
        if (!Enabled) return NotFound();
        if (!Request.IsHttps) return BadRequest(new { message = "Google Drive uploads require HTTPS." });
        if (file is not { Length: > 0 }) return BadRequest(new { message = "Select a file to upload." });
        var fileName = Path.GetFileName(file.FileName.Replace('\\', '/'));
        if (fileName.Length is 0 or > 240 || fileName.Any(char.IsControl))
            return BadRequest(new { message = "Choose a file with a valid filename." });

        if (!long.TryParse(Owner, NumberStyles.None, CultureInfo.InvariantCulture, out var userId))
            return Forbid();
        switch (kind)
        {
            case "statement":
                if (accountId is null ||
                    (await AppDatabase.GetByIdAsync<Account>(accountId.Value))?.OwnerUserId != userId)
                    return NotFound();
                if (file.Length > StatementImportService.MaxFileBytes || password?.Length > 256)
                    return BadRequest(new { message = "Statements must be 25 MB or smaller and passwords must be at most 256 characters." });
                if (Path.GetExtension(fileName).ToLowerInvariant() is not (".txt" or ".csv" or ".pdf"))
                    return BadRequest(new { message = "Choose a TXT, CSV, or PDF statement." });
                profileId = null;
                break;
            case "gpay":
                if (!string.Equals(Path.GetExtension(fileName), ".zip", StringComparison.OrdinalIgnoreCase) || file.Length > 50_000_000)
                    return BadRequest(new { message = "Choose a Google Pay Takeout ZIP of 50 MB or smaller." });
                if (profileId == "default") profileId = null;
                if (profileId is not null)
                {
                    var profiles = await services.GetRequiredService<GPayTakeoutService>().ListProfilesAsync(userId);
                    if (!profiles.Any(profile => profile.Id == profileId))
                        return BadRequest(new { message = "Choose a valid Google Pay profile." });
                }
                accountId = null;
                password = null;
                break;
            default:
                return BadRequest(new { message = "Choose a supported import type." });
        }

        var connection = await Connections.FindAsync(Owner, null, Aborted);
        if (connection is null) return Conflict(new { message = "Connect Google Drive in Settings before uploading." });
        var expiry = DateTimeOffset.UtcNow.AddDays(1);
        var reference = services.GetRequiredService<DriveImportReferences>()
            .Write(Owner, new(connection.DriveUser, fileName, accountId, profileId, null), password, expiry);
        try
        {
            await using var stream = file.OpenReadStream();
            var id = await services.GetRequiredService<GoogleDriveUploads>().EnqueueUploadAsync(
                Owner, connection.ProtectedToken, connection.FolderId, fileName, stream, kind, reference, keepOriginal, expiry, Aborted);
            return Accepted(new { id });
        }
        catch (HttpRequestException ex) when (!Aborted.IsCancellationRequested)
        {
            logger.LogWarning("Drive staging failed with provider status {ProviderStatus}", ex.StatusCode);
            return StatusCode(502, new { message = "Google Drive could not save the file. Check available storage or reconnect Drive in Settings." });
        }
    }

    [HttpGet]
    public async Task<IActionResult> History(long? beforeId, string? kind)
    {
        if (!Enabled) return NotFound();
        var jobs = await Queue.ListAsync(Owner, beforeId, cancellationToken: Aborted, kind: kind);
        return Ok(jobs.Select(job =>
        {
            var target = DriveImportReferences.Read(job);
            return new
            {
                job.Id, job.Kind, target.FileName, target.AccountId, job.Status, job.Attempts,
                job.Error, job.ExpiresAt, job.KeepOriginal,
                canRetry = job.Status == "Failed" && job.ExpiresAt > DateTime.UtcNow
            };
        }));
    }

    [HttpGet("{id:long}/failures")]
    public async Task<IActionResult> Failures(long id) =>
        Enabled ? Ok(await Queue.ListFailuresAsync(Owner, id, Aborted)) : NotFound();

    [HttpPost("{id:long}/retry")]
    public async Task<IActionResult> Retry(long id,
        [FromBody(EmptyBodyBehavior = Microsoft.AspNetCore.Mvc.ModelBinding.EmptyBodyBehavior.Allow)] DriveRetryRequest? request)
    {
        if (!Enabled) return NotFound();
        var password = request?.Password;
        bool queued;
        if (string.IsNullOrEmpty(password))
            queued = await Queue.RetryAsync(Owner, id, Aborted);
        else
        {
            if (password.Length > 256) return BadRequest(new { message = "PDF passwords must be at most 256 characters." });
            var job = await Queue.GetAsync(Owner, id, Aborted);
            if (job is null) return NotFound();
            var target = DriveImportReferences.Read(job);
            if (job.Kind != "statement" || !target.FileName.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase))
                return BadRequest(new { message = "Only PDF statement imports accept a password." });
            var reference = services.GetRequiredService<DriveImportReferences>()
                .Write(Owner, target, password, new DateTimeOffset(job.ExpiresAt));
            queued = await Queue.RetryWithReferenceAsync(Owner, id, reference, Aborted);
        }
        return queued
            ? Accepted()
            : Conflict(new { message = "This import can no longer be retried. Upload the file again." });
    }
}

public sealed record DriveConsentRequest(bool Connect);
public sealed record DriveRetryRequest(string? Password);
