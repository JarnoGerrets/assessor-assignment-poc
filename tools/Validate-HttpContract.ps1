# Requires the repository .NET SDK and Python 3 (standard library only).
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $repoRoot
try {
    & python tools/check_http_examples.py
    if ($LASTEXITCODE -ne 0) { throw 'HTTP fixture consistency validation failed.' }
    & dotnet test tests/AssessorAssignment.Tests/AssessorAssignment.Tests.csproj --configuration Release --filter FullyQualifiedName~HttpExampleTests
    if ($LASTEXITCODE -ne 0) { throw 'Typed HTTP fixture validation failed.' }
}
finally {
    Pop-Location
}
