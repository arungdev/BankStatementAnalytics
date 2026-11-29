namespace BankStatementAnalytics.Services;

public static class GoogleCloudMode
{
    public const string MethodClaim = "bsa.login.method";
    public static bool Enabled(IConfiguration config) => config.GetValue<bool>("Deployment:PublicHosting");
    public static bool PublicOnly(HttpContext context, IConfiguration config) => !DeploymentCapabilities.IsEnabled(DeploymentFeature.LocalCredentials, Enabled(config), false, isHttps: context.Request.IsHttps);
}
