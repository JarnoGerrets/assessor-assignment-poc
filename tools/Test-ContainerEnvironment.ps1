# Verify Compose interpolation without creating containers, databases or volumes.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$infra = Join-Path $root 'infrastructure'
$compose = Join-Path $infra 'Invoke-ContainerCompose.ps1'
$envFile = Join-Path ([IO.Path]::GetTempPath()) "poc-container-environment-$([guid]::NewGuid().ToString('N')).env"
$legacy = @{
    ConnectionStrings__DefaultConnection = 'Server=127.0.0.1;Port=3315;Database=assignments'
    ASSIGNMENT_PASSWORD = 'LegacyDatabaseSetting'
    ASSIGNMENT_PORT = '3315'
    ASSIGNMENT_TEST_PASSWORD = 'LegacyTestDatabaseSetting'
    ASSIGNMENT_TEST_PORT = '3316'
    SERVICE_BUS_CONNECTION_STRING = 'Endpoint=sb://localhost;UseDevelopmentEmulator=true;'
    MSSQL_SA_PASSWORD = 'LegacyEmulatorSetting'
    ACCEPT_EULA = 'N'
}
$keys = @($legacy.Keys) + 'API_PORT'
$original = @{}
$database = 'Server=mariadb;Database=assignments;User ID=assignment_app;Password=IsolatedFixture'
$broker = 'Endpoint=sb://servicebus;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true;'

function Assert-Restored($expected) {
    foreach ($name in $keys) {
        if ([Environment]::GetEnvironmentVariable($name, 'Process') -cne $expected[$name]) {
            throw "Compose did not preserve the caller's $name setting."
        }
    }
}

function Assert-ComposeSettings([string]$ExpectedPort, [string]$ExpectedBroker = $broker) {
    $rendered = & $compose @arguments config --format json
    if ($LASTEXITCODE -ne 0) { throw 'Compose configuration rendering failed.' }
    $config = $rendered | ConvertFrom-Json
    if ($config.services.api.environment.ConnectionStrings__DefaultConnection -cne $database -or
            $config.services.mariadb.environment.MARIADB_PASSWORD -cne 'IsolatedFixture') {
        throw 'Compose did not use the isolated database settings.'
    }
    foreach ($name in 'api', 'student-publisher', 'assessor-publisher', 'assessment-consumer') {
        if ($config.services.$name.environment.SERVICE_BUS_CONNECTION_STRING -cne $ExpectedBroker) {
            throw "Compose did not use the isolated broker setting for $name."
        }
    }
    if ($config.services.servicebus.environment.MSSQL_SA_PASSWORD -cne 'IsolatedSqlFixture' -or
            $config.services.servicebus.environment.ACCEPT_EULA -cne 'Y') {
        throw 'Compose did not use the isolated emulator settings.'
    }
    if ([string]$config.services.api.ports[0].published -ne $ExpectedPort) {
        throw 'Compose did not use the expected application port.'
    }
}

try {
    $clean = @{}
    foreach ($name in $keys) {
        $original[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
        [Environment]::SetEnvironmentVariable($name, [NullString]::Value, 'Process')
        $clean[$name] = $null
    }
    @(
        "ConnectionStrings__DefaultConnection=$database"
        "SERVICE_BUS_CONNECTION_STRING=$broker"
        'ASSIGNMENT_PASSWORD=IsolatedFixture'
        'MSSQL_SA_PASSWORD=IsolatedSqlFixture'
        'ACCEPT_EULA=Y'
        'API_PORT=18090'
    ) | Set-Content -LiteralPath $envFile -Encoding Ascii
    $arguments = @('-p', 'poc-container-environment-test', '--env-file', $envFile,
        '-f', (Join-Path $infra 'compose.app.yml'), '-f', (Join-Path $infra 'compose.mariadb.yml'),
        '-f', (Join-Path $infra 'compose.emulator.yml'), '--profile', 'integration')
    Assert-ComposeSettings '18090'
    Assert-Restored $clean

    $legacy['API_PORT'] = '18091'
    foreach ($name in $keys) {
        [Environment]::SetEnvironmentVariable($name, $legacy[$name], 'Process')
    }
    Assert-ComposeSettings '18091'
    Assert-Restored $legacy

    $httpOnly = Get-Content -LiteralPath $envFile | Where-Object { $_ -notmatch '^SERVICE_BUS_CONNECTION_STRING=' }
    $httpOnly | Set-Content -LiteralPath $envFile -Encoding Ascii
    Assert-ComposeSettings '18091' ''
    Assert-Restored $legacy

    $ErrorActionPreference = 'Continue'
    try {
        & $compose @arguments config --invalid-test-option 2>$null
        $status = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = 'Stop'
    }
    Assert-Restored $legacy
    if ($status -eq 0) { throw 'Compose did not return a failure for the invalid command.' }
    Write-Output 'PASS Compose uses isolated database and broker settings, preserves intentional port overrides, and restores the caller after success and failure.'
} finally {
    foreach ($name in $original.Keys) {
        if ($null -eq $original[$name]) {
            [Environment]::SetEnvironmentVariable($name, [NullString]::Value, 'Process')
        } else {
            [Environment]::SetEnvironmentVariable($name, $original[$name], 'Process')
        }
    }
    if (Test-Path -LiteralPath $envFile) { Remove-Item -LiteralPath $envFile }
}
