# Forward Compose arguments while scoping the legacy development settings.
$composeArguments = $args
$developmentVariables = @(
    'ConnectionStrings__DefaultConnection'
    'ASSIGNMENT_PASSWORD'
    'ASSIGNMENT_PORT'
    'ASSIGNMENT_TEST_PASSWORD'
    'ASSIGNMENT_TEST_PORT'
    'SERVICE_BUS_CONNECTION_STRING'
    'MSSQL_SA_PASSWORD'
    'ACCEPT_EULA'
)
$previous = @{}
try {
    foreach ($name in $developmentVariables) {
        $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
        [Environment]::SetEnvironmentVariable($name, [NullString]::Value, 'Process')
    }
    & docker compose @composeArguments
    exit $LASTEXITCODE
} finally {
    foreach ($name in $previous.Keys) {
        if ($null -eq $previous[$name]) {
            [Environment]::SetEnvironmentVariable($name, [NullString]::Value, 'Process')
        } else {
            [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process')
        }
    }
}
