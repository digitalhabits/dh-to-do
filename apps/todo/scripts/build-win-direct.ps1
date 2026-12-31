# Build the Windows installers of Digital Habits: To-Do, x64 and ARM64, for
# people who cannot use the Microsoft Store. The Store package is another
# build: build-win-store.ps1. This is Timer's script (dh-timer,
# scripts/build-direct-win.ps1) with To-Do's names.
#
#   pnpm --dir apps/todo app:build:win-direct             signed, as in the Build workflow
#   pnpm --dir apps/todo app:build:win-direct -Unsigned   for a test on this computer
#
# It makes, in apps\todo\for-distribution\:
#   Digital-Habits-To-Do_windows_x64-setup.exe     the download, and what an
#   Digital-Habits-To-Do_windows_arm64-setup.exe   installed copy updates from
#   and a .sig beside each, for the updater
#
# The installer is for one person, and asks for no administrator password.
# The names have no version, so a link to the newest release never changes.
#
# From the environment: AZURE_CLIENT_ID, AZURE_TENANT_ID, AZURE_CLIENT_SECRET,
# AZURE_SIGNING_ACCOUNT and AZURE_SIGNING_PROFILE (sign-windows.ps1), and
# TAURI_SIGNING_PRIVATE_KEY(_PASSWORD) for the .sig files.
#
# ASCII only, here and in sign-windows.ps1: Windows PowerShell reads a file
# with no byte order mark as Windows-1252, and a long dash would break it.

param(
    [switch]$x64Only,
    [switch]$arm64Only,
    [switch]$Unsigned
)

$ErrorActionPreference = 'Stop'

# On GitHub this starts from PowerShell 7, whose module folders come along and
# hide the ones Windows PowerShell needs, such as for Get-AuthenticodeSignature.
if ($PSVersionTable.PSEdition -eq 'Desktop') {
    $env:PSModulePath = "$PSHOME\Modules;$env:PSModulePath"
}

# The name on the signature. A file signed by another account must not go out.
$signer = 'CN=Centre for Digital Habits CIC'

$AppRoot = Split-Path $PSScriptRoot -Parent
$signConfig = Join-Path $AppRoot 'src-tauri\tauri.signing.temp.conf.json'
Push-Location $AppRoot

try {
    $buildArgs = @('--bundles', 'nsis', '--features', 'direct', '--config', 'src-tauri/tauri.windows-direct.conf.json')

    if ($Unsigned) {
        Write-Host '  Not signed: Windows will warn about an unknown publisher.' -ForegroundColor Yellow
    }
    else {
        foreach ($name in 'AZURE_CLIENT_ID', 'AZURE_TENANT_ID', 'AZURE_CLIENT_SECRET', 'AZURE_SIGNING_ACCOUNT', 'AZURE_SIGNING_PROFILE', 'TAURI_SIGNING_PRIVATE_KEY') {
            if (-not [System.Environment]::GetEnvironmentVariable($name)) {
                Write-Host "  ERROR: no $name. For a test build, use -Unsigned." -ForegroundColor Red
                exit 1
            }
        }
        # Tauri runs this for each file it signs. Both paths must be absolute
        # and without a space: Tauri cannot run a quoted command.
        $signScript = Join-Path $PSScriptRoot 'sign-windows.ps1'
        $psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
        if ($signScript -match ' ') {
            Write-Host "  ERROR: Tauri cannot sign from a path with a space in it: $signScript" -ForegroundColor Red
            exit 1
        }
        $command = "$psExe -NoProfile -ExecutionPolicy Bypass -File $signScript %1"
        $json = @{ bundle = @{ createUpdaterArtifacts = $true; windows = @{ signCommand = $command } } } | ConvertTo-Json -Depth 5
        # Not Set-Content: Windows PowerShell would put a byte order mark first.
        [System.IO.File]::WriteAllText($signConfig, $json)
        $buildArgs += @('--config', 'src-tauri/tauri.signing.temp.conf.json')
    }

    # A build for release: only then does the usage count run
    # (src/usage-ping.ts). Not "windows": these people have no Store, so
    # Settings must not ask them for a review there. Tauri passes it on to
    # `pnpm build`.
    $env:VITE_TODO_STORE = 'windows-direct'

    $version = (Get-Content 'package.json' -Raw | ConvertFrom-Json).version
    $distDir = Join-Path $AppRoot 'for-distribution'
    New-Item -ItemType Directory -Path $distDir -Force | Out-Null

    $targets = @()
    if (-not $arm64Only) { $targets += 'x86_64-pc-windows-msvc' }
    if (-not $x64Only) { $targets += 'aarch64-pc-windows-msvc' }

    foreach ($target in $targets) {
        $arch = if ($target -like 'aarch64*') { 'arm64' } else { 'x64' }
        Write-Host "Building $arch..." -ForegroundColor Yellow
        rustup target add $target | Out-Null
        pnpm tauri build --target $target @buildArgs
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

        $source = Join-Path $AppRoot "src-tauri\target\$target\release\bundle\nsis\Digital Habits To-Do_${version}_${arch}-setup.exe"
        $name = "Digital-Habits-To-Do_windows_${arch}-setup.exe"
        $out = Join-Path $distDir $name
        Copy-Item $source $out -Force
        if (-not $Unsigned) {
            $signature = Get-AuthenticodeSignature $out
            if ($signature.Status -ne 'Valid') {
                Write-Host "  ERROR: $name is not signed: $($signature.StatusMessage)" -ForegroundColor Red
                exit 1
            }
            $subject = $signature.SignerCertificate.Subject
            if (-not $subject.StartsWith($signer)) {
                Write-Host "  ERROR: $name is signed by another name: $subject" -ForegroundColor Red
                exit 1
            }
            Write-Host "  Signed by $subject" -ForegroundColor Gray
            Copy-Item "$source.sig" "$out.sig" -Force
        }
        # .NET, not Get-FileHash, which is missing on some runners.
        $sha = [System.Security.Cryptography.SHA256]::Create()
        $digest = ($sha.ComputeHash([System.IO.File]::ReadAllBytes($out)) | ForEach-Object { $_.ToString('x2') }) -join ''
        $sha.Dispose()
        [System.IO.File]::WriteAllText("$out.sha256", "$digest  $name`n")
        Write-Host "  $out" -ForegroundColor Gray
    }
}
finally {
    # Run from a shell, the next build there is not one of these.
    Remove-Item Env:VITE_TODO_STORE -ErrorAction SilentlyContinue
    if (Test-Path $signConfig) { Remove-Item $signConfig }
    Pop-Location
}
