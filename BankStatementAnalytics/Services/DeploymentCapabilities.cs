using System.Reflection;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Controllers;

namespace BankStatementAnalytics.Services;

public enum DeploymentFeature
{
    HostFiles,
    ImportHistory,
    OriginalUploads,
    NetworkAccess,
    InstanceBackup,
    SoftwareUpdates,
    DesktopInstaller,
    WorkspaceBackup,
    NotificationFixture,
    GoogleLink,
    GoogleDriveUpload,
    LocalCredentials
}

public sealed class DeploymentCapabilities(IConfiguration configuration, IWebHostEnvironment environment)
{
    public bool IsEnabled(DeploymentFeature feature, bool isHttps = true) => IsEnabled(feature,
        configuration.GetValue<bool>("Deployment:PublicHosting"),
        Tenancy.AppTenantRuntime.Enabled, environment.IsDevelopment(),
        GoogleAuthentication.IsConfigured(configuration),
        postgres: string.Equals(configuration["Database:Provider"], "Postgres", StringComparison.OrdinalIgnoreCase),
        isHttps: isHttps, windowsHost: OperatingSystem.IsWindows(),
        googleDriveEnabled: AppDriveImportService.IsEnabled(configuration));

    public bool Allows(DeploymentFeature feature, ClaimsPrincipal user) =>
        IsEnabled(feature) && (!RequiresAdministrator(feature) || user.IsInRole("Admin"));

    public IReadOnlyDictionary<string, bool> Availability(bool isHttps) =>
        Enum.GetValues<DeploymentFeature>().ToDictionary(
            FeatureKey, feature => IsEnabled(feature, isHttps));

    public static IEnumerable<string> AdministratorFeatures() =>
        Enum.GetValues<DeploymentFeature>().Where(RequiresAdministrator).Select(FeatureKey);

    private static string FeatureKey(DeploymentFeature feature) =>
        JsonNamingPolicy.CamelCase.ConvertName(feature.ToString());

    public static bool IsEnabled(DeploymentFeature feature, bool cloud, bool schemaTenancy,
        bool development = false, bool googleConfigured = false, bool postgres = true, bool isHttps = true, bool windowsHost = false, bool googleDriveEnabled = false) => feature switch
    {
        DeploymentFeature.HostFiles or DeploymentFeature.ImportHistory or DeploymentFeature.OriginalUploads
            or DeploymentFeature.NetworkAccess or DeploymentFeature.SoftwareUpdates => !cloud,
        DeploymentFeature.DesktopInstaller => !cloud && windowsHost,
        DeploymentFeature.InstanceBackup => !cloud && !schemaTenancy && postgres,
        DeploymentFeature.WorkspaceBackup => schemaTenancy,
        DeploymentFeature.NotificationFixture => !cloud && development,
        DeploymentFeature.GoogleLink => !cloud && googleConfigured,
        DeploymentFeature.GoogleDriveUpload => googleDriveEnabled && googleConfigured && postgres && isHttps,
        DeploymentFeature.LocalCredentials => !cloud || !isHttps,
        _ => false
    };

    private static bool RequiresAdministrator(DeploymentFeature feature) =>
        feature is DeploymentFeature.HostFiles or DeploymentFeature.InstanceBackup or DeploymentFeature.DesktopInstaller;

    public bool Allows(ControllerActionDescriptor action, ClaimsPrincipal user) =>
        action.ControllerTypeInfo.GetCustomAttributes<RequiresDeploymentFeatureAttribute>(inherit: true)
            .Concat(action.MethodInfo.GetCustomAttributes<RequiresDeploymentFeatureAttribute>(inherit: true))
            .Where(requirement => requirement.AppliesTo(action.MethodInfo.Name))
            .All(requirement => Allows(requirement.Feature, user));
}

[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method, AllowMultiple = true, Inherited = true)]
public sealed class RequiresDeploymentFeatureAttribute(DeploymentFeature feature, params string[] methods) : Attribute
{
    public DeploymentFeature Feature { get; } = feature;

    public bool AppliesTo(string method) => methods.Length == 0 || methods.Contains(method, StringComparer.Ordinal);
}
