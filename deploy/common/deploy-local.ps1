param(
    [Parameter(Mandatory=$true)][string]$ProjectRoot,
    [Parameter(Mandatory=$true)][string]$ConfigFile,
    [string]$InstallDir,
    [string]$ServiceName,
    [switch]$ForceClientBuild,
    [switch]$ForceRestore,
    [switch]$BuildOnly
)
$ErrorActionPreference = 'Stop'
if (-not (Get-Command Import-PowerShellDataFile -ErrorAction SilentlyContinue)) {
    Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Utility/Microsoft.PowerShell.Utility.psd1')
}
$totalWatch = [Diagnostics.Stopwatch]::StartNew()
$ProjectRoot = (Resolve-Path -LiteralPath $ProjectRoot).Path
$config = Import-PowerShellDataFile -LiteralPath $ConfigFile

function Resolve-DeployPath([string]$relative) {
    $resolved = [IO.Path]::GetFullPath((Join-Path $ProjectRoot $relative))
    if (-not $resolved.StartsWith($ProjectRoot.TrimEnd('\','/') + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Deploy paths must stay inside the project.'
    }
    return $resolved
}

function Invoke-DeployCommand {
    param([string]$Command, [string[]]$Arguments)
    & $Command @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Command failed (exit $LASTEXITCODE)." }
}

function Test-ClientDependenciesCurrent([string]$clientDir) {
    $lockMarker = Join-Path $clientDir 'node_modules/.package-lock.json'
    $viteBin = Join-Path $clientDir 'node_modules/.bin/vite.cmd'
    if (-not (Test-Path -LiteralPath $lockMarker) -or -not (Test-Path -LiteralPath $viteBin)) { return $false }
    $markerTime = (Get-Item -LiteralPath $lockMarker).LastWriteTimeUtc
    $inputs = @(
        (Join-Path $clientDir 'package.json'),
        (Join-Path $clientDir 'package-lock.json'),
        (Join-Path $clientDir 'vendor/common-client/package.json'),
        (Join-Path $clientDir '.npmrc')
    )
    foreach ($input in $inputs) {
        if ((Test-Path -LiteralPath $input) -and (Get-Item -LiteralPath $input).LastWriteTimeUtc -gt $markerTime) { return $false }
    }
    return $true
}

function Test-ClientBuildNeeded([string]$clientDir, [string]$wwwrootDir) {
    $indexHtml = Join-Path $wwwrootDir 'index.html'
    if (-not (Test-Path -LiteralPath $indexHtml)) { return $true }
    $outputTime = (Get-Item -LiteralPath $indexHtml).LastWriteTimeUtc
    $rootFiles = @('index.html', 'package.json', 'package-lock.json', '.env', '.env.production')
    foreach ($name in $rootFiles) {
        $path = Join-Path $clientDir $name
        if ((Test-Path -LiteralPath $path) -and (Get-Item -LiteralPath $path).LastWriteTimeUtc -gt $outputTime) { return $true }
    }
    foreach ($viteConfig in Get-ChildItem -LiteralPath $clientDir -Filter 'vite.config.*' -File -ErrorAction SilentlyContinue) {
        if ($viteConfig.LastWriteTimeUtc -gt $outputTime) { return $true }
    }
    foreach ($sub in @('src', 'public', 'vendor')) {
        $subPath = Join-Path $clientDir $sub
        if (-not (Test-Path -LiteralPath $subPath)) { continue }
        $newer = Get-ChildItem -LiteralPath $subPath -File -Recurse -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -notmatch '[\\/](node_modules|dist)[\\/]' -and $_.LastWriteTimeUtc -gt $outputTime } |
            Select-Object -First 1
        if ($newer) { return $true }
    }
    return $false
}

function Test-SharedAspNetRuntime([string]$majorVersion) {
    $runtimes = & dotnet --list-runtimes 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $runtimes) { return $false }
    $pattern = "^Microsoft\.AspNetCore\.App\s+$([regex]::Escape($majorVersion))\."
    return [bool]($runtimes | Where-Object { $_ -match $pattern })
}

$project = Resolve-DeployPath $config.ProjectFile
$projectDir = Split-Path $project -Parent
$projectName = [IO.Path]::GetFileNameWithoutExtension($project)
$baseName = $config.BaseName
if ($baseName -notmatch '^[A-Za-z0-9][A-Za-z0-9_-]*$') { throw 'Invalid artifact base name.' }
$runtime = if ($config.Runtime) { $config.Runtime } else { 'win-x64' }
if (-not $InstallDir) {
    $InstallDir = if ($config.InstallDir) { $config.InstallDir } else { Join-Path $env:ProgramFiles $config.ProductName }
}
if (-not $ServiceName) {
    $ServiceName = if ($config.ServiceName) { $config.ServiceName } else { $baseName }
}
$exePath = Join-Path $InstallDir "$baseName.exe"

if (-not $BuildOnly) {
    if (-not (Test-Path -LiteralPath $exePath)) {
        throw "Existing installation not found at '$exePath'. Run option [2] once and install the Setup EXE for first-time setup."
    }
    if (-not (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue)) {
        throw "Windows service '$ServiceName' is not registered. Run option [2] once and install the Setup EXE for first-time setup."
    }
}

$csprojXml = [xml](Get-Content -Raw -LiteralPath $project)
$tfm = @($csprojXml.Project.PropertyGroup.TargetFramework | Where-Object { $_ })[0]
$majorVersion = if ($tfm -match '^net(\d+)\.') { $Matches[1] } else { $null }
$selfContained = $true
if ($majorVersion -and (Test-SharedAspNetRuntime $majorVersion)) {
    $selfContained = $false
}
$modeLabel = if ($selfContained) { 'self-contained loose DLLs' } else { 'framework-dependent loose DLLs' }
Write-Host "`nFast local deploy ($modeLabel)"
if (-not $BuildOnly) {
    Write-Host "Target: $InstallDir (service: $ServiceName)"
}

$deployStateDir = Resolve-DeployPath '.build/local-deploy'
$publishDir = Join-Path $deployStateDir 'publish'
$modeFile = Join-Path $deployStateDir 'restore-mode.txt'
New-Item -ItemType Directory -Path $publishDir -Force > $null

$skipClient = $false
if ($config.ClientDirectory) {
    $clientDir = Resolve-DeployPath $config.ClientDirectory
    $wwwrootDir = Join-Path $projectDir 'wwwroot'
    if (-not $ForceClientBuild -and -not (Test-ClientBuildNeeded -clientDir $clientDir -wwwrootDir $wwwrootDir)) {
        $skipClient = $true
        Write-Host '  Client: unchanged, skipping Vite build.'
    } elseif (-not (Test-ClientDependenciesCurrent $clientDir)) {
        $npmWatch = [Diagnostics.Stopwatch]::StartNew()
        Write-Host '  Client: restoring dependencies (npm ci --prefer-offline)...'
        Push-Location -LiteralPath $clientDir
        try {
            Invoke-DeployCommand npm.cmd @('ci', '--prefer-offline')
        } finally { Pop-Location }
        Write-Host ("  Client deps ready in {0:n1}s." -f $npmWatch.Elapsed.TotalSeconds)
    } else {
        Write-Host '  Client: reusing existing node_modules.'
    }
}

$restoreMode = "$runtime|selfContained=$selfContained|singleFile=false"
$assetsPath = Join-Path (Resolve-DeployPath ".build/validation/obj/$projectName") 'project.assets.json'
$noRestore = $false
if (-not $ForceRestore -and (Test-Path -LiteralPath $assetsPath) -and (Test-Path -LiteralPath $modeFile)) {
    $savedMode = (Get-Content -Raw -LiteralPath $modeFile).Trim()
    $assetsTime = (Get-Item -LiteralPath $assetsPath).LastWriteTimeUtc
    $propsPath = Join-Path $ProjectRoot 'Directory.Build.props'
    $csprojCurrent = (Get-Item -LiteralPath $project).LastWriteTimeUtc -le $assetsTime
    $propsCurrent = (-not (Test-Path -LiteralPath $propsPath)) -or ((Get-Item -LiteralPath $propsPath).LastWriteTimeUtc -le $assetsTime)
    $hasRuntimeTarget = $false
    if ($tfm) {
        try {
            $assetsJson = Get-Content -Raw -LiteralPath $assetsPath | ConvertFrom-Json
            $expectedTarget = "$tfm/$runtime"
            $hasRuntimeTarget = $null -ne $assetsJson.targets -and $null -ne $assetsJson.targets.PSObject.Properties[$expectedTarget]
        } catch {
            $hasRuntimeTarget = $false
        }
    }
    if ($savedMode -eq $restoreMode -and $csprojCurrent -and $propsCurrent -and $hasRuntimeTarget) {
        $noRestore = $true
    }
}

$publishWatch = [Diagnostics.Stopwatch]::StartNew()
$publishArgs = @(
    'publish', $project,
    '-c', 'Release',
    '-r', $runtime,
    '--self-contained', $selfContained.ToString().ToLowerInvariant(),
    '-p:PublishSingleFile=false',
    '-p:ReuseClientDependencies=true',
    '-p:ValidationBuild=true',
    '-p:UseSharedCompilation=true',
    '-o', $publishDir
)
if ($skipClient) { $publishArgs += '-p:SkipClientBuild=true' }
if ($noRestore) { $publishArgs += '--no-restore' }

Write-Host ('  Publishing ' + $projectName + $(if ($noRestore) { ' (--no-restore)...' } else { '...' }))
Invoke-DeployCommand dotnet $publishArgs
[IO.File]::WriteAllText($modeFile, $restoreMode, [Text.UTF8Encoding]::new($false))
Write-Host ("  Published in {0:n1}s." -f $publishWatch.Elapsed.TotalSeconds)

# Never copy runtime data folders if one somehow existed in the publish output.
foreach ($folder in @('Data', 'Uploads', 'Logs', 'Sessions', 'secrets', 'backups')) {
    if (Test-Path -LiteralPath (Join-Path $publishDir $folder)) {
        throw "Refusing to deploy runtime data directory: $folder"
    }
}

if ($BuildOnly) {
    Write-Host ("`nBuild-only complete in {0:n1}s. Output: {1}" -f $totalWatch.Elapsed.TotalSeconds, $publishDir)
    return
}

$applyScript = Join-Path $deployStateDir 'apply-deploy.ps1'
$logFile = Join-Path $deployStateDir 'deploy.log'
if (Test-Path -LiteralPath $logFile) { Remove-Item -LiteralPath $logFile -Force }

$escapedSource = $publishDir.Replace("'", "''")
$escapedTarget = $InstallDir.Replace("'", "''")
$escapedService = $ServiceName.Replace("'", "''")
$escapedLog = $logFile.Replace("'", "''")

$applyContent = @"
`$ErrorActionPreference = 'Stop'
`$source = '$escapedSource'
`$target = '$escapedTarget'
`$serviceName = '$escapedService'
`$logPath = '$escapedLog'
`$lines = New-Object System.Collections.Generic.List[string]
function Write-Log([string]`$msg) {
    `$lines.Add(`$msg)
    Write-Host `$msg
}
try {
    `$svc = Get-Service -Name `$serviceName -ErrorAction Stop
    if (`$svc.Status -ne 'Stopped') {
        Write-Log "Stopping service '`$serviceName'..."
        Stop-Service -Name `$serviceName -Force -ErrorAction SilentlyContinue
        try {
            `$svc.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(20))
        } catch {
            Write-Log "Service did not stop within 20s; force-killing process..."
            `$pidLine = (sc.exe queryex `$serviceName | Select-String 'PID\s*:\s*(\d+)').Matches.Groups[1].Value
            if (`$pidLine -and `$pidLine -ne '0') {
                Stop-Process -Id ([int]`$pidLine) -Force -ErrorAction SilentlyContinue
                Start-Sleep -Seconds 2
            }
        }
    }

    # Copy changed DLLs, apphost, runtime files, and native runtimes without touching data, pgsql, uninstaller, or existing configs.
    Write-Log "Copying changed DLLs and app files..."
    `$appOut = & robocopy `$source `$target /E /FFT /R:2 /W:1 /NP /NDL /NJH /NFL /XD Data Uploads Logs Sessions pgsql secrets backups wwwroot /XF unins000.* appsettings.json appsettings.Development.json log4net.config
    `$appCode = `$LASTEXITCODE
    if (`$appCode -ge 8) { throw "robocopy app files failed (exit `$appCode): `$(`$appOut -join ' ')" }
    `$appSummary = (`$appOut | Where-Object { `$_ -match '^\s*(Files|Bytes)\s*:' }) -join '; '
    if (`$appSummary) { Write-Log "  App: `$appSummary" }

    foreach (`$cfg in @('appsettings.json', 'appsettings.Development.json', 'log4net.config')) {
        `$cfgSrc = Join-Path `$source `$cfg
        `$cfgDst = Join-Path `$target `$cfg
        if ((Test-Path -LiteralPath `$cfgSrc) -and -not (Test-Path -LiteralPath `$cfgDst)) {
            Copy-Item -LiteralPath `$cfgSrc -Destination `$cfgDst
            Write-Log "  Created missing config: `$cfg"
        }
    }

    `$wwwSrc = Join-Path `$source 'wwwroot'
    if (Test-Path -LiteralPath `$wwwSrc) {
        `$wwwDst = Join-Path `$target 'wwwroot'
        `$wwwOut = & robocopy `$wwwSrc `$wwwDst /MIR /FFT /R:2 /W:1 /NP /NDL /NJH /NFL
        `$wwwCode = `$LASTEXITCODE
        if (`$wwwCode -ge 8) { throw "robocopy wwwroot failed (exit `$wwwCode): `$(`$wwwOut -join ' ')" }
        `$wwwSummary = (`$wwwOut | Where-Object { `$_ -match '^\s*(Files|Bytes)\s*:' }) -join '; '
        if (`$wwwSummary) { Write-Log "  Web: `$wwwSummary" }
    }

    Write-Log "Starting service '`$serviceName'..."
    Start-Service -Name `$serviceName -ErrorAction Stop
    (Get-Service -Name `$serviceName).WaitForStatus('Running', [TimeSpan]::FromSeconds(30))
    Write-Log "Service '`$serviceName' is Running."
} catch {
    Write-Log "ERROR: `$(`$_.Exception.Message)"
    [IO.File]::WriteAllLines(`$logPath, `$lines, [Text.UTF8Encoding]::new(`$false))
    exit 1
}
[IO.File]::WriteAllLines(`$logPath, `$lines, [Text.UTF8Encoding]::new(`$false))
exit 0
"@
[IO.File]::WriteAllText($applyScript, $applyContent, [Text.UTF8Encoding]::new($false))

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$deployWatch = [Diagnostics.Stopwatch]::StartNew()
if ($isAdmin) {
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $applyScript
    $applyExit = $LASTEXITCODE
} else {
    Write-Host '  Requesting administrator privileges to restart service and copy DLLs...'
    $proc = Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -PassThru -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$applyScript`""
    $applyExit = $proc.ExitCode
    if (Test-Path -LiteralPath $logFile) {
        Get-Content -LiteralPath $logFile | ForEach-Object { Write-Host "  $_" }
    }
}
if ($applyExit -ne 0) {
    throw "Local DLL deploy failed (exit $applyExit)."
}
Write-Host ("`nDeployed to {0} in {1:n1}s (deploy step: {2:n1}s). No Inno Setup used." -f $InstallDir, $totalWatch.Elapsed.TotalSeconds, $deployWatch.Elapsed.TotalSeconds)
