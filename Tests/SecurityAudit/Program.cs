using System.Security.Claims;
using System.Text;
using System.Reflection;
using BankStatementAnalytics.Controllers.Api;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.Mvc.Filters;
using Common.Framework.Deployment;
using Common.Framework.TransactionAi;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.DataProtection;
using BankStatementAnalytics.Services;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.Google;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
var checks = 0;
void Check(bool value, string name) { if (!value) throw new Exception(name); Console.WriteLine("PASS: " + name); checks++; }
var scratch = Path.Combine(Path.GetTempPath(), "bsa-security-" + Guid.NewGuid().ToString("N"));
Directory.CreateDirectory(scratch);
var protection = DataProtectionProvider.Create(new DirectoryInfo(Path.Combine(scratch, "keys")));
var root = Path.Combine(scratch, "sessions");
var store = new PersistentTicketStore(root, protection);
AuthenticationTicket Ticket(string name, int minutes = 30) => new(new ClaimsPrincipal(new ClaimsIdentity(
    new[] { new Claim(ClaimTypes.NameIdentifier, name) }, "test")), new AuthenticationProperties { ExpiresUtc = DateTimeOffset.UtcNow.AddMinutes(minutes) }, "test");
var alice = await store.StoreAsync(Ticket("alice"));
var bob = await store.StoreAsync(Ticket("bob"));
Check(alice != bob && alice.Length == 64, "users receive independent cryptographic session identifiers");
Check((await store.RetrieveAsync(alice))?.Principal.FindFirstValue(ClaimTypes.NameIdentifier) == "alice", "session resolves its own identity");
Check(!File.ReadAllText(Path.Combine(root, alice + ".ticket")).Contains("alice"), "stored sessions are protected");
var restarted = new PersistentTicketStore(root, protection);
Check(await restarted.RetrieveAsync(bob) != null, "active sessions survive application restart");
await store.RemoveAsync(alice);
await store.RenewAsync(alice, Ticket("alice"));
Check(await store.RetrieveAsync(alice) == null && await store.RetrieveAsync(bob) != null, "logout remains revoked after renewal without affecting another user");
var expired = await store.StoreAsync(Ticket("expired", -1));
Check(await store.RetrieveAsync(expired) == null, "expired sessions fail closed");
await File.WriteAllTextAsync(Path.Combine(root, bob + ".ticket"), "tampered");
Check(await store.RetrieveAsync(bob) == null, "tampered sessions fail closed");
Check(await store.RetrieveAsync("../outside") == null, "session keys cannot traverse directories");
await store.StoreAsync(Ticket("clear"));
await store.ClearAsync();
Check(!Directory.EnumerateFiles(root, "*.ticket").Any(), "restore can revoke pre-restore sessions");
var aiDirectory = Path.Combine(scratch, "transaction-ai");
var aiSettings = new TransactionAiSettings(aiDirectory, protection, "SecurityAudit.TransactionAi.v1");
var aiConnection = new TransactionAiConnection("gemini", "example-model", "synthetic-user-key");
await aiSettings.SaveAsync("test-workspace-1", aiConnection, default);
Check(!File.ReadAllText(Path.Combine(aiDirectory, "test-workspace-1")).Contains(aiConnection.ApiKey),
    "AI API key is protected at rest");
Check(await aiSettings.ReadAsync("test-workspace-1", default) == aiConnection
    && await aiSettings.ReadAsync("test-workspace-2", default) == null, "AI connections are scoped per user");
File.Copy(Path.Combine(aiDirectory, "test-workspace-1"), Path.Combine(aiDirectory, "test-workspace-2"));
try { await aiSettings.ReadAsync("test-workspace-2", default); throw new Exception("credential scope bypassed"); }
catch (System.Security.Cryptography.CryptographicException) { Check(true, "AI credentials cannot decrypt across scopes"); }
aiSettings.Remove("test-workspace-1");
Check(await aiSettings.ReadAsync("test-workspace-1", default) == null, "disconnect removes the saved AI credential");
try { aiSettings.Remove("../outside"); throw new Exception("credential path traversal accepted"); }
catch (ArgumentException) { Check(true, "AI credential scopes cannot traverse directories"); }
using var geminiHttp = new HttpClient(new SyntheticGeminiHandler());
var gemini = new GeminiTransactionCategorizationProvider(geminiHttp);
var predictions = await gemini.SuggestAsync(aiConnection.ApiKey, aiConnection.Model,
    [new(1, "Example Grocery Store", "debit")], [new(1, "Groceries")], default);
Check(predictions.SequenceEqual([new CategoryPrediction(1, 1)]), "Gemini adapter decodes structured category predictions");
var reply = await gemini.ReplyAsync(aiConnection.ApiKey, aiConnection.Model,
    [new(false, "Show a summary"), new(true, "Which account?"), new(false, "Use my selected account")],
    "Scoped test totals", default);
Check(reply == "Synthetic chat reply", "Gemini adapter sends conversation roles and extracts the chat reply");
var redacted = AiPrivacy.Redact("Sample Grocery · 1234 5678 9012 3456 · test@example.test · demo@upi · OTP: 123456");
Check(redacted.Contains("Sample Grocery") && !redacted.Contains("3456") && !redacted.Contains("@")
    && !redacted.Contains("123456"), "AI privacy removes common financial identifiers and credentials");
var sharingInputs = new[] { new CategorizationInput(7, "Grocer synthetic-user-key", "debit") };
var sharingOptions = new[] { new CategoryOption(11, "Groceries") };
var sharing = CategorySharing.Prepare(aiConnection, sharingInputs, sharingOptions);
Check(!sharing.Transactions[0].Merchant.Contains(aiConnection.ApiKey)
    && sharing.IsApproved(sharing.Fingerprint)
    && !CategorySharing.Prepare(aiConnection with { Model = "different-model" }, sharingInputs, sharingOptions).IsApproved(sharing.Fingerprint),
    "category preview redacts credentials and binds approval to the provider model");
Check(sharing.FilterPredictions([new(7, 11), new(80, 11)]).Count == 1
    && sharing.FilterPredictions([new(7, 11), new(7, 99)]).Count == 0
    && sharing.FilterPredictions([new(7, 99)]).Count == 0,
    "shared category validation rejects duplicate or unknown predictions");
Check(Encoding.UTF8.GetString(await BoundedUpload.ReadAsync(new MemoryStream("safe"u8.ToArray()), 4)) == "safe", "bounded upload accepts exact size limit");
try { await BoundedUpload.ReadAsync(new MemoryStream(new byte[5]), 4); throw new Exception("oversize accepted"); }
catch (ArgumentException) { Check(true, "bounded upload rejects excessive streamed bytes"); }
Console.WriteLine($"Passed {checks} shared security checks. Synthetic artifacts: {scratch}");

var oauthBuilder = WebApplication.CreateBuilder();
oauthBuilder.Logging.ClearProviders();
oauthBuilder.Services.AddDataProtection().PersistKeysToFileSystem(new DirectoryInfo(Path.Combine(scratch, "oauth-keys")));
oauthBuilder.WebHost.UseUrls("http://127.0.0.1:0");
oauthBuilder.Configuration.AddInMemoryCollection(new Dictionary<string,string?> {
    ["Authentication:Google:ClientId"] = "synthetic.apps.googleusercontent.com",
    ["Authentication:Google:ClientSecret"] = "synthetic-client-secret"
});
oauthBuilder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie();
oauthBuilder.Services.AddGoogleSignIn(oauthBuilder.Configuration);
var fakeGoogle = new SyntheticGoogleHandler();
oauthBuilder.Services.PostConfigure<GoogleOptions>("Google", options => options.Backchannel = new HttpClient(fakeGoogle));
await using var oauth = oauthBuilder.Build();
// Emulate TLS termination only within this disposable loopback host.
oauth.Use(async (context, next) => { context.Request.Scheme = "https"; await next(); });
oauth.UseAuthentication();
oauth.MapGet("/start", () => Results.Challenge(new AuthenticationProperties { RedirectUri = "/complete" }, ["Google"]));
oauth.MapGet("/complete", async (HttpContext context) => {
    var result = await context.AuthenticateAsync(GoogleAuthentication.ExternalScheme);
    return Results.Json(new { authenticated = result.Succeeded, verified = result.Principal?.FindFirstValue("email_verified") });
});
await oauth.StartAsync();
var oauthAddress = oauth.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
using var oauthHttp = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false }) { BaseAddress = new Uri(oauthAddress) };
async Task<(string State,string Cookies)> StartOAuth()
{
    using var response = await oauthHttp.GetAsync("/start");
    Check(response.StatusCode == System.Net.HttpStatusCode.Redirect, "Google challenge redirects to the provider");
    var state = QueryHelpers.ParseQuery(response.Headers.Location!.Query)["state"].ToString();
    var cookies = string.Join("; ", response.Headers.GetValues("Set-Cookie").Select(value => value.Split(';')[0]));
    Check(response.Headers.GetValues("Set-Cookie").All(value => value.Contains("secure", StringComparison.OrdinalIgnoreCase) && value.Contains("samesite=none", StringComparison.OrdinalIgnoreCase)), "correlation cookies require Secure and SameSite=None");
    return (state,cookies);
}
async Task<HttpResponseMessage> Callback((string State,string Cookies) flow, bool sendCookie = true)
{
    var request = new HttpRequestMessage(HttpMethod.Get, "/signin-google?code=synthetic-code&state=" + Uri.EscapeDataString(flow.State));
    if (sendCookie) request.Headers.TryAddWithoutValidation("Cookie", flow.Cookies);
    return await oauthHttp.SendAsync(request);
}
var missingCookieFlow = await StartOAuth();
using (var response = await Callback(missingCookieFlow, false))
    Check(response.Headers.Location?.OriginalString == "/login?googleError=correlation", "missing browser cookie fails closed with an actionable category");
var validFlow = await StartOAuth();
using (var response = await Callback(validFlow))
{
    Check(response.Headers.Location?.OriginalString == "/complete", "valid state and cookie complete the OAuth callback");
    using var complete = new HttpRequestMessage(HttpMethod.Get, "/complete");
    complete.Headers.TryAddWithoutValidation("Cookie", string.Join("; ", response.Headers.GetValues("Set-Cookie").Select(value => value.Split(';')[0])));
    using var completeResponse = await oauthHttp.SendAsync(complete);
    var json = await completeResponse.Content.ReadAsStringAsync();
    using var payload = System.Text.Json.JsonDocument.Parse(json);
    Check(payload.RootElement.GetProperty("authenticated").GetBoolean() &&
        string.Equals(payload.RootElement.GetProperty("verified").GetString(), "true", StringComparison.OrdinalIgnoreCase), "verified Google identity is carried in the protected external cookie");
}
fakeGoogle.FailCredentials = true;
var badCredentialsFlow = await StartOAuth();
using (var response = await Callback(badCredentialsFlow))
{
    Check(response.Headers.Location?.OriginalString == "/login?googleError=credentials", "provider credential rejection is classified without exposing its response");
    Check(!(response.Headers.ToString() + await response.Content.ReadAsStringAsync()).Contains(SyntheticGoogleHandler.SecretSentinel), "provider response secrets never enter browser errors");
}
await oauth.StopAsync();
// MVC executes status-only results after action filters return. Auditing the
// response's default 200 here would misreport denied writes and successful 204s.
foreach (var (actionResult, expectedStatus) in new (Microsoft.AspNetCore.Mvc.IActionResult, int)[] {
    (new Microsoft.AspNetCore.Mvc.NotFoundResult(), 404),
    (new Microsoft.AspNetCore.Mvc.NoContentResult(), 204),
    (new Microsoft.AspNetCore.Mvc.StatusCodeResult(429), 429),
})
{
    var audit = new AuditCapture();
    var filter = new SecurityBoundaryFilter(new ConfigurationBuilder().Build(), null!, audit);
    var http = new DefaultHttpContext();
    http.Request.Method = "DELETE";
    http.Request.Path = "/api/goals/1";
    http.User = new ClaimsPrincipal(new ClaimsIdentity(new[] { new Claim(ClaimTypes.NameIdentifier, "synthetic-auditor") }, "synthetic"));
    var action = new Microsoft.AspNetCore.Mvc.ActionContext(http, new Microsoft.AspNetCore.Routing.RouteData(), new Microsoft.AspNetCore.Mvc.Abstractions.ActionDescriptor());
    var filters = new List<Microsoft.AspNetCore.Mvc.Filters.IFilterMetadata>();
    var executing = new Microsoft.AspNetCore.Mvc.Filters.ActionExecutingContext(action, filters, new Dictionary<string, object?>(), new object());
    await filter.OnActionExecutionAsync(executing, () => Task.FromResult(new Microsoft.AspNetCore.Mvc.Filters.ActionExecutedContext(action, filters, new object()) { Result = actionResult }));
    Check(http.Response.StatusCode == 200 && audit.LastMessage?.EndsWith($" {expectedStatus}") == true,
        $"audit records status-only {expectedStatus} before MVC writes the response");
}
var admin = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Role, "Admin")], "test"));
var user = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Role, "User")], "test"));
var routes = new (Type Controller, string Method, bool OnPremUser)[]
{
    (typeof(AccountApiController), nameof(AccountApiController.BrowseFolders), false),
    (typeof(AccountApiController), nameof(AccountApiController.UpdateAutoImport), false),
    (typeof(StatementApiController), nameof(StatementApiController.TriggerSweep), false),
    (typeof(StatementApiController), nameof(StatementApiController.GetAutoImports), true),
    (typeof(SplitGroupsApiController), nameof(SplitGroupsApiController.GetLocalTakeoutStatus), false),
    (typeof(SplitGroupsApiController), nameof(SplitGroupsApiController.ImportTakeoutFromPath), false),
    (typeof(SplitGroupsApiController), nameof(SplitGroupsApiController.SweepAutoImport), false),
    (typeof(UpdateApiController), nameof(UpdateApiController.Installation), true),
};
foreach (var cloud in new[] { true, false })
{
    var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
    {
        ["Deployment:PublicHosting"] = cloud.ToString(),
        ["Database:Provider"] = "Postgres"
    }).Build();
    var capabilities = new DeploymentCapabilities(config, oauthBuilder.Environment);
    var filter = new SecurityBoundaryFilter(config, capabilities,
        Microsoft.Extensions.Logging.Abstractions.NullLogger<SecurityBoundaryFilter>.Instance);

    async Task<bool> Denied(Type controller, MethodInfo method, ClaimsPrincipal principal)
    {
        var http = new DefaultHttpContext { User = principal };
        http.Request.Scheme = "https";
        http.Request.Method = "GET";
        var descriptor = new ControllerActionDescriptor { ControllerTypeInfo = controller.GetTypeInfo(), MethodInfo = method };
        var action = new ActionContext(http, new Microsoft.AspNetCore.Routing.RouteData(), descriptor);
        var filters = new List<IFilterMetadata>();
        var executing = new ResourceExecutingContext(action, filters, []);
        await filter.OnResourceExecutionAsync(executing, () => Task.FromResult(new ResourceExecutedContext(action, filters)));
        return executing.Result is ObjectResult { StatusCode: 403 };
    }

    foreach (var (controller, method, onPremUser) in routes)
    {
        var endpoint = controller.GetMethod(method)!;
        Check(await Denied(controller, endpoint, admin) == cloud, $"{controller.Name}.{method} applies deployment availability");
        Check(await Denied(controller, endpoint, user) == (cloud || !onPremUser), $"{controller.Name}.{method} applies role availability");
    }

    foreach (var controller in new[] { typeof(BackupApiController), typeof(NetworkAccessApiController), typeof(UpdateApiController) })
    {
        var inheritedActions = controller.GetMethods().Where(method => method.DeclaringType != controller &&
            method.GetCustomAttributes(inherit: true).OfType<Microsoft.AspNetCore.Mvc.Routing.HttpMethodAttribute>().Any()).ToArray();
        Check(inheritedActions.Length > 0, $"{controller.Name} discovers inherited routes");
        foreach (var method in inheritedActions)
        {
            var windowsInstallerRoute = controller == typeof(UpdateApiController) &&
                method.Name is "StartDownload" or "CancelDownload" or "ApplyUpdate" or "DownloadFile";
            Check(await Denied(controller, method, admin) == (cloud || windowsInstallerRoute && !OperatingSystem.IsWindows()), $"{controller.Name}.{method.Name} applies controller availability");
        }
    }

    Check(!await Denied(typeof(StatementApiController), typeof(StatementApiController).GetMethod(nameof(StatementApiController.GetUploads))!, user),
        "shared upload history passes the deployment guard");
    Check(!await Denied(typeof(SplitGroupsApiController), typeof(SplitGroupsApiController).GetMethod(nameof(SplitGroupsApiController.ImportTakeout))!, user),
        "shared multipart Takeout upload passes the resource guard");

    var features = capabilities.Availability(isHttps: true);
    Check(features["hostFiles"] == !cloud && features["instanceBackup"] == !cloud && features["localCredentials"] == !cloud,
        "client capability payload matches the API rules");
}
Check(!DeploymentCapabilities.IsEnabled(DeploymentFeature.InstanceBackup, cloud: false, schemaTenancy: false, postgres: false),
    "SQLite does not enable whole-instance backups");
Check(!DeploymentCapabilities.IsEnabled(DeploymentFeature.InstanceBackup, cloud: false, schemaTenancy: true),
    "schema tenancy disables whole-instance backups");
Check(DeploymentCapabilities.IsEnabled(DeploymentFeature.WorkspaceBackup, cloud: true, schemaTenancy: true),
    "schema tenancy enables authenticated workspace snapshots");
Check(!DeploymentCapabilities.IsEnabled(DeploymentFeature.DesktopInstaller, cloud: false, schemaTenancy: false),
    "Linux installations do not expose Windows installer actions");
Check(DeploymentCapabilities.IsEnabled(DeploymentFeature.DesktopInstaller, cloud: false, schemaTenancy: false, windowsHost: true),
    "on-premises Windows installations retain installer actions");
foreach (var cloud in new[] { true, false })
{
    Check(DeploymentCapabilities.IsEnabled(DeploymentFeature.GoogleDriveUpload, cloud, schemaTenancy: false,
        googleConfigured: true, googleDriveEnabled: true), "Google Drive availability also works for independently configured deployments");
    Check(!DeploymentCapabilities.IsEnabled(DeploymentFeature.GoogleDriveUpload, cloud, schemaTenancy: false,
        googleConfigured: true, googleDriveEnabled: true, isHttps: false), "Google Drive requires HTTPS");
    Check(!DeploymentCapabilities.IsEnabled(DeploymentFeature.GoogleDriveUpload, cloud, schemaTenancy: false,
        googleConfigured: true, googleDriveEnabled: true, postgres: false), "Google Drive requires PostgreSQL");
}
Console.WriteLine($"Passed {checks} security, OAuth and deployment-capability checks.");

sealed class SyntheticGoogleHandler : HttpMessageHandler
{
    public const string SecretSentinel = "synthetic-never-expose-this-token";
    public bool FailCredentials { get; set; }
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var token = request.RequestUri!.AbsolutePath.EndsWith("/token", StringComparison.Ordinal);
        var body = token ? (FailCredentials ? "{\"error\":\"invalid_client\",\"error_description\":\"" + SecretSentinel + "\"}" : "{\"access_token\":\"synthetic-token\",\"token_type\":\"Bearer\",\"expires_in\":3600}")
            : "{\"sub\":\"synthetic-subject\",\"email\":\"synthetic@example.invalid\",\"email_verified\":true,\"name\":\"Synthetic\"}";
        return Task.FromResult(new HttpResponseMessage(token && FailCredentials ? System.Net.HttpStatusCode.BadRequest : System.Net.HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") });
    }
}

sealed class AuditCapture : ILogger<SecurityBoundaryFilter>
{
    public string? LastMessage { get; private set; }
    public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
    public bool IsEnabled(LogLevel level) => true;
    public void Log<TState>(LogLevel level, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        => LastMessage = formatter(state, exception);
}

sealed class SyntheticGeminiHandler : HttpMessageHandler
{
    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
    {
        var body = await request.Content!.ReadAsStringAsync(token);
        if (request.RequestUri?.AbsoluteUri != "https://generativelanguage.googleapis.com/v1beta/models/example-model:generateContent"
            || request.Headers.GetValues("x-goog-api-key").Single() != "synthetic-user-key"
            || body.Contains("synthetic-user-key"))
            throw new InvalidOperationException("Unexpected Gemini request.");

        using var json = System.Text.Json.JsonDocument.Parse(body);
        var root = json.RootElement;
        var categoryRequest = root.GetProperty("generationConfig").TryGetProperty("responseJsonSchema", out _);
        if (categoryRequest ? !body.Contains("Example Grocery Store") :
            !root.GetProperty("contents").EnumerateArray().Select(part => part.GetProperty("role").GetString())
                .SequenceEqual(["user", "model", "user"]) || !body.Contains("Scoped test totals"))
            throw new InvalidOperationException("Unexpected Gemini prompt.");

        return new(System.Net.HttpStatusCode.OK)
        {
            Content = new StringContent(categoryRequest ? """
                {"candidates":[{"content":{"parts":[{"thought":true,"text":"internal"},{"text":"[{\"id\":1,\"optionId\":1}]"}]}}]}
                """ : """
                {"candidates":[{"content":{"parts":[{"text":"Synthetic chat reply"}]}}]}
                """, Encoding.UTF8, "application/json")
        };
    }
}
