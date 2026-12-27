param(
    [switch]$SkipClient,
    [switch]$SkipBackend
)

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..\..')).Path
Write-Host "Repo root: $repoRoot"

if (-not $SkipClient) {
    Write-Host "`n=== CLIENT CHECKS ==="
    Push-Location (Join-Path $repoRoot 'Client')
    try {
        Write-Host "--- Native alert/confirm scan ---"
        $dialogHits = Get-ChildItem (Join-Path $repoRoot 'Client\src') -Recurse -Include *.js,*.jsx,*.ts,*.tsx |
            Select-String -Pattern '(?<![a-zA-Z0-9_])(window\.)?(alert|confirm)\('
        if ($dialogHits) {
            Write-Host "WARN: Found native alert/confirm calls:"
            $dialogHits | Format-Table Path,LineNumber,Line -AutoSize
        } else {
            Write-Host "PASS: 0 native alert/confirm calls in Client/src"
        }

        npm run lint
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

        npm run typecheck
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

        npm test
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

        npm run build
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    } finally {
        Pop-Location
    }
}

if (-not $SkipBackend) {
    Write-Host "`n=== BACKEND BUILD & OFFLINE SUITES ==="
    Push-Location $repoRoot
    try {
        dotnet build BankStatementAnalytics/BankStatementAnalytics.csproj -p:ValidationBuild=true --no-restore
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

        $suites = @(
            'GPayMatching',
            'ImportReliability',
            'SecurityAudit',
            'SharedBills',
            'SbiStatements',
            'UpdateInstallation',
            'LinuxDeployment'
        )
        foreach ($suite in $suites) {
            Write-Host "`n--- Running Tests/$suite ---"
            dotnet run --project "Tests/$suite" -p:ValidationBuild=true --no-restore
            if ($LASTEXITCODE -ne 0) {
                Write-Host "FAILED: Tests/$suite (EXIT=$LASTEXITCODE)"
                exit $LASTEXITCODE
            }
            Write-Host "PASS: Tests/$suite"
        }
    } finally {
        Pop-Location
    }
}

Write-Host "`n=== ALL REQUESTED VERIFICATION CHECKS PASSED ==="
