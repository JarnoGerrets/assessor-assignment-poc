# Local development setup for Assessor Assignment PoC. Windows PowerShell 5.1+.
# Run from a PowerShell session; the connection variable remains available there.
& {
    $ErrorActionPreference = 'Stop'
    Push-Location $PSScriptRoot
    try {
        function Invoke-Checked {
            param([string]$Command, [string[]]$Arguments)
            & $Command @Arguments
            if ($LASTEXITCODE -ne 0) { throw "$Command failed (exit $LASTEXITCODE)." }
        }
        foreach ($command in @('git','dotnet','docker')) {
            if (-not (Get-Command $command -ErrorAction SilentlyContinue)) {
                throw "$command is not installed or is not on PATH. See README prerequisites."
            }
        }
        $sdk = & dotnet --version
        if ($LASTEXITCODE -ne 0 -or "$sdk" -notmatch '^10\.\d+\.\d+$') {
            throw 'A stable .NET 10 SDK is required.'
        }
        Invoke-Checked docker @('compose','version')
        Invoke-Checked docker @('info','--format','{{.ServerVersion}}')
        Write-Host '[OK] .NET 10 and Docker available.' -ForegroundColor Green

        $envFile = Join-Path $PSScriptRoot 'infrastructure/.env'
        $composeFile = Join-Path $PSScriptRoot 'infrastructure/docker-compose.yml'
        if (-not (Test-Path $composeFile)) { throw 'Docker Compose file missing.' }
        & git check-ignore -q -- infrastructure/.env
        if ($LASTEXITCODE -ne 0) { throw 'infrastructure/.env is not ignored by Git. Fix .gitignore first.' }
        if (-not (Test-Path $envFile)) {
            Write-Host 'Review the Microsoft licence terms for the Service Bus Emulator and SQL Server Developer edition before accepting.'
            Write-Host 'https://learn.microsoft.com/en-us/azure/service-bus-messaging/test-locally-with-service-bus-emulator'
            Write-Host 'https://www.microsoft.com/en-us/sql-server/sql-server-downloads'
            if ((Read-Host 'Type ACCEPT to accept the applicable licence terms') -cne 'ACCEPT') {
                Write-Host 'Setup cancelled. No credentials created.'
                return
            }
            $bytes = New-Object byte[] 24
            $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
            try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
            $password = 'Aa9!' + [BitConverter]::ToString($bytes).Replace('-', '')
            @('ACCEPT_EULA=Y', "MSSQL_SA_PASSWORD=$password") | Set-Content -LiteralPath $envFile -Encoding Ascii
            Write-Host '[OK] Local credentials generated.' -ForegroundColor Green
        } else {
            Write-Host '[OK] Existing local configuration retained.' -ForegroundColor Green
        }
        $config = Get-Content -LiteralPath $envFile
        if (-not ($config -match '^\s*ACCEPT_EULA\s*=\s*Y\s*$') -or -not ($config -match '^\s*MSSQL_SA_PASSWORD\s*=\s*\S+')) {
            throw 'Existing infrastructure/.env requires ACCEPT_EULA=Y and a valid MSSQL_SA_PASSWORD. It has not been overwritten.'
        }
        foreach ($key in @('ASSIGNMENT_PASSWORD','ASSIGNMENT_TEST_PASSWORD')) {
            if (-not ($config -match "^$key=")) {
                $bytes = New-Object byte[] 24
                $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
                try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
                Add-Content -LiteralPath $envFile -Encoding Ascii -Value ("`r`n$key=" + [BitConverter]::ToString($bytes).Replace('-', ''))
            }
        }
        . ./infrastructure/database.ps1
        # Prevent inherited shell variables from silently overriding the local .env.
        $oldPassword = [Environment]::GetEnvironmentVariable('MSSQL_SA_PASSWORD','Process')
        $oldEula = [Environment]::GetEnvironmentVariable('ACCEPT_EULA','Process')
        try {
            Remove-Item Env:MSSQL_SA_PASSWORD -ErrorAction SilentlyContinue
            Remove-Item Env:ACCEPT_EULA -ErrorAction SilentlyContinue
            Invoke-Checked docker @('compose','--env-file',$envFile,'-f',$composeFile,'config','--quiet')
            Invoke-Checked docker @('compose','--env-file',$envFile,'-f',$composeFile,'up','-d','--wait')
            Invoke-Checked docker @('compose','-f','infrastructure/docker-compose.mariadb-test.yml','up','-d','--wait')
        } finally {
            [Environment]::SetEnvironmentVariable('MSSQL_SA_PASSWORD',$oldPassword,'Process')
            [Environment]::SetEnvironmentVariable('ACCEPT_EULA',$oldEula,'Process')
        }
        $deadline = (Get-Date).AddMinutes(5)
        $healthy = $false
        do {
            try {
                $response = Invoke-RestMethod -Uri 'http://localhost:5300/health' -TimeoutSec 5
                $healthy = $response.status -eq 'healthy'
            } catch { $healthy = $false }
            if (-not $healthy) { Start-Sleep -Seconds 3 }
        } until ($healthy -or (Get-Date) -ge $deadline)
        if (-not $healthy) { throw 'Service bus not healthy. Inspect docker compose logs in infrastructure/.' }
        Write-Host '[OK] Service bus healthy.' -ForegroundColor Green
        # Microsoft emulator-only placeholder, not a production credential.
        $env:SERVICE_BUS_CONNECTION_STRING = 'Endpoint=sb://localhost;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true;'
        Invoke-Checked dotnet @('restore')
        Invoke-Checked dotnet @('build','--configuration','Release','--no-restore')
        Invoke-Checked dotnet @('test','--configuration','Release','--no-build')
        Write-Host 'Development environment ready. Run publishers from this same PowerShell window.' -ForegroundColor Green
    } finally { Pop-Location }
}
