using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.WebUtilities;

namespace Common.Framework.GoogleDriveUpload;

public sealed record GoogleDriveOptions(string ClientId, string ClientSecret, Uri RedirectUri);

public sealed class GoogleDriveClient(HttpClient http, IDataProtectionProvider protection, GoogleDriveOptions options)
{
    public const string FileScope = "https://www.googleapis.com/auth/drive.file";
    private const string Files = "https://www.googleapis.com/drive/v3/files";
    private const string TokenEndpoint = "https://oauth2.googleapis.com/token";

    public string BeginConnection(string owner, string sessionBinding)
    {
        var verifier = WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
        var challenge = WebEncoders.Base64UrlEncode(SHA256.HashData(Encoding.ASCII.GetBytes(verifier)));
        var state = SessionProtector(owner, sessionBinding).Protect(verifier, TimeSpan.FromMinutes(10));
        return QueryHelpers.AddQueryString("https://accounts.google.com/o/oauth2/v2/auth",
            new Dictionary<string, string?>
            {
                ["client_id"] = options.ClientId, ["redirect_uri"] = options.RedirectUri.AbsoluteUri,
                ["response_type"] = "code", ["scope"] = FileScope, ["state"] = state,
                ["code_challenge"] = challenge, ["code_challenge_method"] = "S256",
                ["access_type"] = "offline", ["prompt"] = "consent"
            });
    }

    public async Task<string> CompleteConnectionAsync(string owner, string sessionBinding, string state,
        string code, CancellationToken cancellationToken = default)
    {
        var verifier = SessionProtector(owner, sessionBinding).Unprotect(state);
        using var token = await RequestTokenAsync(new()
        {
            ["grant_type"] = "authorization_code", ["code"] = code,
            ["code_verifier"] = verifier, ["redirect_uri"] = options.RedirectUri.AbsoluteUri
        }, cancellationToken);
        if (!token.RootElement.TryGetProperty("scope", out var scopes) ||
            !scopes.GetString()!.Split(' ').Contains(FileScope) ||
            !token.RootElement.TryGetProperty("refresh_token", out var refreshToken) ||
            string.IsNullOrWhiteSpace(refreshToken.GetString()))
            throw new InvalidOperationException("Google Drive offline access was not granted. Connect Drive again.");

        return TokenProtector(owner).Protect(refreshToken.GetString()!);
    }

    public async Task<string> GetAccessTokenAsync(string owner, string protectedToken,
        CancellationToken cancellationToken = default)
    {
        using var token = await RequestTokenAsync(new()
        {
            ["grant_type"] = "refresh_token", ["refresh_token"] = TokenProtector(owner).Unprotect(protectedToken)
        }, cancellationToken);
        return token.RootElement.GetProperty("access_token").GetString()!;
    }

    public async Task<string> GetDriveUserIdAsync(string token, CancellationToken cancellationToken = default)
    {
        using var response = await SendAsync(HttpMethod.Get,
            "https://www.googleapis.com/drive/v3/about?fields=user(permissionId)", token, null, cancellationToken);
        response.EnsureSuccessStatusCode();
        using var json = await response.Content.ReadFromJsonAsync<JsonDocument>(cancellationToken);
        return json!.RootElement.GetProperty("user").GetProperty("permissionId").GetString()
            ?? throw new InvalidOperationException("Google did not identify the Drive account.");
    }

    public async Task<string> ReserveFileIdAsync(string token, CancellationToken cancellationToken = default)
    {
        using var response = await SendAsync(HttpMethod.Get, Files + "/generateIds?count=1&space=drive",
            token, null, cancellationToken);
        response.EnsureSuccessStatusCode();
        using var json = await response.Content.ReadFromJsonAsync<JsonDocument>(cancellationToken);
        return json!.RootElement.GetProperty("ids")[0].GetString()!;
    }

    public async Task<bool> IsFolderAvailableAsync(string token, string id, CancellationToken cancellationToken = default)
    {
        using var response = await SendAsync(HttpMethod.Get, FileUrl(id) + "?fields=mimeType,trashed",
            token, null, cancellationToken);
        if (response.StatusCode == HttpStatusCode.NotFound) return false;
        response.EnsureSuccessStatusCode();
        using var json = await response.Content.ReadFromJsonAsync<JsonDocument>(cancellationToken);
        return json!.RootElement.GetProperty("mimeType").GetString() == "application/vnd.google-apps.folder" &&
            (!json.RootElement.TryGetProperty("trashed", out var trashed) || !trashed.GetBoolean());
    }

    public async Task CreateFolderAsync(string token, string id, string name, string? parentId = null,
        CancellationToken cancellationToken = default)
    {
        using var response = await SendAsync(HttpMethod.Post, Files, token,
            JsonContent.Create(new { id, name, mimeType = "application/vnd.google-apps.folder", parents = Parents(parentId) },
                options: new JsonSerializerOptions { DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull }),
            cancellationToken);
        if (response.StatusCode != HttpStatusCode.Conflict)
            response.EnsureSuccessStatusCode();
    }

    // The caller owns the source stream.
    public async Task UploadAsync(string token, string id, string name, string parentId, Stream source,
        CancellationToken cancellationToken = default)
    {
        using var multipart = new MultipartContent("related");
        multipart.Add(JsonContent.Create(new { id, name, parents = Parents(parentId) }));
        multipart.Add(new BorrowedStreamContent(source)
        {
            Headers = { ContentType = new MediaTypeHeaderValue("application/octet-stream") }
        });
        using var response = await SendAsync(HttpMethod.Post,
            "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart", token, multipart, cancellationToken);
        if (response.StatusCode != HttpStatusCode.Conflict)
            response.EnsureSuccessStatusCode();
    }

    public async Task DownloadAsync(string token, string fileId, Stream destination, long maximumBytes,
        CancellationToken cancellationToken = default)
    {
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(maximumBytes);
        using var response = await SendAsync(HttpMethod.Get, FileUrl(fileId) + "?alt=media", token, null, cancellationToken);
        response.EnsureSuccessStatusCode();
        if (response.Content.Headers.ContentLength > maximumBytes)
            throw new InvalidDataException("The Drive file exceeds the import size limit.");
        using var source = await response.Content.ReadAsStreamAsync(cancellationToken);
        var buffer = new byte[81920];
        int count;
        while ((count = await source.ReadAsync(buffer.AsMemory(), cancellationToken)) != 0)
        {
            maximumBytes -= count;
            if (maximumBytes < 0)
                throw new InvalidDataException("The Drive file exceeds the import size limit.");
            await destination.WriteAsync(buffer.AsMemory(0, count), cancellationToken);
        }
    }

    public async Task DeleteStagedFileAsync(string token, string fileId,
        CancellationToken cancellationToken = default)
    {
        using var response = await SendAsync(HttpMethod.Delete, FileUrl(fileId), token, null, cancellationToken);
        if (response.StatusCode != HttpStatusCode.NotFound)
            response.EnsureSuccessStatusCode();
    }

    private ITimeLimitedDataProtector SessionProtector(string owner, string binding)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(owner);
        ArgumentException.ThrowIfNullOrWhiteSpace(binding);
        return protection.CreateProtector("GoogleDriveUpload.OAuth.v1", options.ClientId, owner, binding)
            .ToTimeLimitedDataProtector();
    }

    private IDataProtector TokenProtector(string owner) =>
        protection.CreateProtector("GoogleDriveUpload.Token.v1", options.ClientId, owner);

    private async Task<JsonDocument> RequestTokenAsync(Dictionary<string, string> fields, CancellationToken cancellationToken)
    {
        fields.Add("client_id", options.ClientId);
        fields.Add("client_secret", options.ClientSecret);
        using var content = new FormUrlEncodedContent(fields);
        using var response = await http.PostAsync(TokenEndpoint, content, cancellationToken);
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<JsonDocument>(cancellationToken))!;
    }

    private async Task<HttpResponseMessage> SendAsync(HttpMethod method, string url, string token,
        HttpContent? content, CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(method, url) { Content = content };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
    }

    private static string[]? Parents(string? parentId) => parentId is null ? null : [parentId];
    private static string FileUrl(string id) => Files + "/" + Uri.EscapeDataString(id);

    private sealed class BorrowedStreamContent(Stream source) : HttpContent
    {
        protected override Task SerializeToStreamAsync(Stream stream, TransportContext? context) =>
            source.CopyToAsync(stream);

        protected override Task SerializeToStreamAsync(Stream stream, TransportContext? context,
            CancellationToken cancellationToken) => source.CopyToAsync(stream, cancellationToken);

        protected override bool TryComputeLength(out long length)
        {
            length = source.CanSeek ? source.Length - source.Position : 0;
            return source.CanSeek;
        }
    }
}
