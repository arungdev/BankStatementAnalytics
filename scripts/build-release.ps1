param([switch]$SkipPush, [switch]$Publish, [switch]$Interactive, [string]$Version, [switch]$KeepVersion, [switch]$ExportImage, [switch]$Offline, [switch]$SkipChecks, [switch]$CleanClient, [switch]$LocalDeploy, [switch]$BuildOnly)
$ErrorActionPreference = 'Stop'
if (-not (Get-Command Import-PowerShellDataFile -ErrorAction SilentlyContinue)) {
    Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Utility/Microsoft.PowerShell.Utility.psd1')
}
$projectRoot = Split-Path $PSScriptRoot -Parent
if ($LocalDeploy) {
    & "$projectRoot/deploy/common/deploy-local.ps1" -ProjectRoot $projectRoot -ConfigFile "$PSScriptRoot/release.config.psd1" -BuildOnly:$BuildOnly
} elseif ($Interactive) {
    & "$projectRoot/deploy/common/build-menu.ps1" -ProjectRoot $projectRoot -ConfigFile "$PSScriptRoot/release.config.psd1"
} else {
    & "$projectRoot/deploy/common/build-release.ps1" -ProjectRoot $projectRoot -ConfigFile "$PSScriptRoot/release.config.psd1" -SkipPush:$SkipPush -Publish:$Publish -Version $Version -KeepVersion:$KeepVersion -ExportImage:$ExportImage -Offline:$Offline -SkipChecks:$SkipChecks -CleanClient:$CleanClient
}
