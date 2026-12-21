[CmdletBinding()]
param(
    [string]$CertificateThumbprint = $env:CODE_SIGNING_THUMBPRINT,
    [string]$OutputDirectory,
    [switch]$ImportCertificate
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1') -ErrorAction Stop
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1') -ErrorAction Stop
$null = Get-Command Get-FileHash -ErrorAction Stop
$root = Split-Path $PSScriptRoot -Parent
$versionData = & node -p "JSON.stringify([require(process.argv[1]).version,require(process.argv[2]).version,require(process.argv[2]).packages[''].version])" `
    (Join-Path $root 'package.json') (Join-Path $root 'package-lock.json')
if ($LASTEXITCODE -ne 0) { throw 'Cannot read package release versions.' }
$versions = $versionData | ConvertFrom-Json
$version = $versions[0]
if ($version -notmatch '^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$' -or
    $versions[1] -ne $version -or $versions[2] -ne $version) {
    throw 'package.json and package-lock.json must have the same valid release version.'
}
if ([string]::IsNullOrWhiteSpace($CertificateThumbprint)) {
    $CertificateThumbprint = [Environment]::GetEnvironmentVariable('CODE_SIGNING_THUMBPRINT', 'User')
}
$thumbprint = ($CertificateThumbprint -replace '\s', '').ToUpperInvariant()
if ($thumbprint -notmatch '^[0-9A-F]{40}$') {
    throw 'No valid signing thumbprint is configured. Run the one-time certificate setup in readme.md.'
}
$defaultOutput = -not $OutputDirectory
if ($defaultOutput) { $OutputDirectory = Join-Path $root "release\windows-v$version" }
$output = [IO.Path]::GetFullPath($OutputDirectory)
if (-not $defaultOutput -and (Test-Path -LiteralPath $output)) {
    throw 'Release output already exists. Choose a new output directory; nothing was overwritten.'
}

$temporary = $null
$removeMy = $false
$trustedPaths = @()
$certificate = $null
$oldThumbprint = $env:CODE_SIGNING_THUMBPRINT
$oldOutput = $env:HUM_RELEASE_OUTPUT
Push-Location $root
try {
    if ($ImportCertificate) {
        if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or
            $env:GITHUB_EVENT_NAME -notin @('push', 'workflow_dispatch')) {
            throw 'Secret-based certificate import is restricted to trusted GitHub release runs.'
        }
        if (Test-Path -LiteralPath "Cert:\CurrentUser\My\$thumbprint") {
            throw 'CI certificate import requires a clean signing account.'
        }
        $temporary = Join-Path ([IO.Path]::GetTempPath()) ("hum-signing-" + [guid]::NewGuid().ToString('N'))
        $null = New-Item -ItemType Directory -Path $temporary
        $acl = Get-Acl -LiteralPath $temporary
        $acl.SetAccessRuleProtection($true, $false)
        $rule = New-Object Security.AccessControl.FileSystemAccessRule(
            [Security.Principal.WindowsIdentity]::GetCurrent().User,
            'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
        $acl.AddAccessRule($rule)
        Set-Acl -LiteralPath $temporary -AclObject $acl
        $pfx = Join-Path $temporary 'signer.pfx'
        $public = Join-Path $temporary 'signer.cer'
        $bytes = $null
        $password = $null
        try {
            if (-not $env:CODE_SIGNING_CERT -or -not $env:CODE_SIGNING_PASSWORD) { throw 'Missing credentials.' }
            $bytes = [Convert]::FromBase64String($env:CODE_SIGNING_CERT)
            [IO.File]::WriteAllBytes($pfx, $bytes)
            $password = ConvertTo-SecureString $env:CODE_SIGNING_PASSWORD -AsPlainText -Force
            $data = Get-PfxData -FilePath $pfx -Password $password
            if (@($data.EndEntityCertificates).Count -ne 1 -or
                @($data.OtherCertificates).Count -ne 0 -or
                $data.EndEntityCertificates[0].Thumbprint -ne $thumbprint -or
                $data.EndEntityCertificates[0].Subject -ne $data.EndEntityCertificates[0].Issuer) {
                throw 'Unexpected certificate.'
            }
            $removeMy = $true
            $null = Import-PfxCertificate -FilePath $pfx -Password $password -CertStoreLocation Cert:\CurrentUser\My
            $null = Export-Certificate -Cert "Cert:\CurrentUser\My\$thumbprint" -FilePath $public
            foreach ($store in @('Cert:\LocalMachine\Root', 'Cert:\CurrentUser\TrustedPublisher')) {
                $path = "$store\$thumbprint"
                if (-not (Test-Path -LiteralPath $path)) {
                    $trustedPaths += $path
                    $null = Import-Certificate -FilePath $public -CertStoreLocation $store
                }
            }
        } catch {
            throw 'Certificate import failed. Check the PFX secrets, password and pinned thumbprint; credential details are suppressed.'
        } finally {
            if ($null -ne $bytes) { [Array]::Clear($bytes, 0, $bytes.Length) }
            if ($null -ne $password) { $password.Dispose() }
            Remove-Item Env:\CODE_SIGNING_CERT, Env:\CODE_SIGNING_PASSWORD -ErrorAction SilentlyContinue
            if (Test-Path -LiteralPath $pfx) { Remove-Item -LiteralPath $pfx -Force }
        }
    }
    Remove-Item Env:\CODE_SIGNING_CERT, Env:\CODE_SIGNING_PASSWORD -ErrorAction SilentlyContinue
    $env:CODE_SIGNING_THUMBPRINT = $thumbprint
    $env:HUM_RELEASE_OUTPUT = $output
    $certificate = & (Join-Path $PSScriptRoot 'Sign-Windows.ps1') -Action Certificate -CertificateThumbprint $thumbprint
    if ($defaultOutput -and (Test-Path -LiteralPath $output)) {
        $existingOutput = Get-Item -LiteralPath $output -Force
        $releaseDirectory = Get-Item -LiteralPath (Split-Path $output -Parent) -Force
        if (-not $existingOutput.PSIsContainer -or
            ($existingOutput.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
            ($releaseDirectory.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'Cannot replace the default release output because it or its parent is not a regular directory.'
        }
        Write-Output "Replacing existing release output: $output"
        Remove-Item -LiteralPath $output -Recurse -Force
    }
    $null = New-Item -ItemType Directory -Path $output
    & npm.cmd test
    if ($LASTEXITCODE -ne 0) { throw 'Unit tests failed.' }
    $workerPython = Join-Path $root '.venv\Scripts\python.exe'
    $oldPath = $env:PATH
    try {
        if (Test-Path -LiteralPath $workerPython -PathType Leaf) {
            $env:PATH = "$(Split-Path $workerPython -Parent);$oldPath"
        }
        & npm.cmd run worker:build
    } finally {
        $env:PATH = $oldPath
    }
    if ($LASTEXITCODE -ne 0) { throw 'Music worker build failed.' }
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw 'Production build failed.' }
    & node (Join-Path $root 'node_modules\electron-builder\cli.js') --config (Join-Path $PSScriptRoot 'windows-release.cjs') --win nsis --x64 --publish never
    if ($LASTEXITCODE -ne 0) { throw 'Signed packaging failed.' }
    $installer = Join-Path $output "HUM Setup $version.exe"
    $files = @($installer) + @(Get-ChildItem -LiteralPath (Join-Path $output 'win-unpacked') -Filter *.exe -Recurse -File | ForEach-Object { $_.FullName })
    & (Join-Path $PSScriptRoot 'Sign-Windows.ps1') -Action Verify -FilePath $files -CertificateThumbprint $thumbprint
    $publicCertificate = Join-Path $output 'HUM-CodeSigning.cer'
    $null = Export-Certificate -Cert $certificate -FilePath $publicCertificate
    $artifacts = @($installer, "$installer.blockmap", $publicCertificate)
    $checksums = foreach ($artifact in $artifacts) {
        $hash = Get-FileHash -LiteralPath $artifact -Algorithm SHA256
        '{0}  {1}' -f $hash.Hash.ToLowerInvariant(), [IO.Path]::GetFileName($artifact)
    }
    [IO.File]::WriteAllLines((Join-Path $output 'SHA256SUMS.txt'), [string[]]$checksums, (New-Object Text.UTF8Encoding($false)))
    Write-Output "Verified signed Windows release: $output"
} finally {
    if ($certificate) { $certificate.Dispose() }
    if ($removeMy -and (Test-Path -LiteralPath "Cert:\CurrentUser\My\$thumbprint")) {
        Remove-Item -LiteralPath "Cert:\CurrentUser\My\$thumbprint" -DeleteKey -Force
    }
    foreach ($path in $trustedPaths) {
        if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force }
    }
    if ($temporary) {
        $public = Join-Path $temporary 'signer.cer'
        if (Test-Path -LiteralPath $public) { Remove-Item -LiteralPath $public -Force }
        Remove-Item -LiteralPath $temporary
    }
    $env:CODE_SIGNING_THUMBPRINT = $oldThumbprint
    $env:HUM_RELEASE_OUTPUT = $oldOutput
    Pop-Location
}
