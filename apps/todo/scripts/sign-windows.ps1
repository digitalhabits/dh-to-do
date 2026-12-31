# Sign one Windows file with the Centre's Azure signing account, as Timer
# does. Tauri runs it for each file it puts in the installer, and for the
# installer itself (build-win-direct.ps1).
#
# ASCII only: see build-win-direct.ps1.

param(
    [Parameter(Mandatory = $true, Position = 0)]
    [string]$BinaryPath
)

$ErrorActionPreference = 'Stop'

$endpoint = if ($env:AZURE_SIGNING_ENDPOINT) { $env:AZURE_SIGNING_ENDPOINT } else { 'https://neu.codesigning.azure.net' }

# The signing library is x64. An ARM64 computer needs to know where .NET for x64 is.
$dotnetX64 = 'C:\Program Files\dotnet\x64'
if ((Test-Path $dotnetX64) -and -not $env:DOTNET_ROOT) { $env:DOTNET_ROOT = $dotnetX64 }

$cli = Join-Path $env:USERPROFILE '.cargo\bin\trusted-signing-cli.exe'
if (-not (Test-Path $cli)) {
    Write-Host 'trusted-signing-cli is missing: cargo install trusted-signing-cli --locked'
    exit 1
}

# What the tool writes to its error stream must not stop the script by itself.
$ErrorActionPreference = 'Continue'
& $cli -e $endpoint -a $env:AZURE_SIGNING_ACCOUNT -c $env:AZURE_SIGNING_PROFILE -d 'Digital Habits: To-Do' $BinaryPath
exit $LASTEXITCODE
