param(
    [Parameter(Mandatory = $true)][string]$ConfigPath,
    [switch]$List
)

$ErrorActionPreference = 'Stop'
try {
    $configFile = (Resolve-Path -LiteralPath $ConfigPath).Path
    $config = ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($configFile))
    $root = Split-Path -Parent $configFile
    $prefix = $root.TrimEnd([char[]]@('\', '/')) + [IO.Path]::DirectorySeparatorChar
    $actions = @($config.Actions)
    if (!$config.Title -or !$actions.Count) { throw 'Configure a title and at least one action.' }

    $paths = @(foreach ($action in $actions) {
        if (!$action.Label -or !$action.Command -or [IO.Path]::IsPathRooted($action.Command)) {
            throw 'Each action needs a label and a project-relative command.'
        }
        $path = [IO.Path]::GetFullPath((Join-Path $root $action.Command))
        if (!$path.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) -or
            [IO.Path]::GetExtension($path) -notin @('.bat', '.cmd') -or
            !(Test-Path -LiteralPath $path -PathType Leaf)) {
            throw "Unknown project launcher: $($action.Command)"
        }
        $path
    })

    Write-Host ""
    Write-Host "  $($config.Title)"
    Write-Host ""
    for ($index = 0; $index -lt $actions.Count; $index++) {
        $action = $actions[$index]
        Write-Host ("  {0}. {1,-24} {2}" -f ($index + 1), $action.Label, $action.Description)
    }
    Write-Host "  0. Exit"
    if ($List) { exit 0 }

    $choice = Read-Host 'Choose an option'
    if ([string]::IsNullOrWhiteSpace($choice) -or $choice -eq '0') { exit 0 }
    if ($choice -notmatch '^[1-9][0-9]{0,2}$' -or [int]$choice -gt $actions.Count) {
        throw 'Choose an option shown in the menu.'
    }
    $index = [int]$choice - 1
    Push-Location -LiteralPath $root
    try {
        $arguments = @($actions[$index].Arguments | Where-Object { $null -ne $_ })
        & $paths[$index] @arguments
        $result = $LASTEXITCODE
    }
    finally { Pop-Location }
    exit $result
}
catch {
    Write-Error -ErrorAction Continue $_
    exit 1
}
