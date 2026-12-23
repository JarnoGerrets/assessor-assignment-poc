# Dot-source to reuse setup credentials in a new terminal.
foreach ($line in Get-Content -LiteralPath (Join-Path $PSScriptRoot '.env')) {
    if ($line -match '^(ASSIGNMENT_(?:TEST_)?(?:PASSWORD|PORT))=([A-Za-z0-9]+)$') {
        [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2], 'Process')
    }
}
if (-not $env:ASSIGNMENT_PASSWORD -or -not $env:ASSIGNMENT_TEST_PASSWORD) {
    throw 'Run setup.ps1 first. Use alphanumeric database passwords in infrastructure/.env.'
}
if (-not $env:ASSIGNMENT_PORT) { $env:ASSIGNMENT_PORT = 3315 }
$env:ConnectionStrings__DefaultConnection = "Server=127.0.0.1;Port=$env:ASSIGNMENT_PORT;Database=assignments;User ID=assignment_app;Password=$env:ASSIGNMENT_PASSWORD"
