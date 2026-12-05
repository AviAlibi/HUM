[CmdletBinding()]
param(
    [string[]]$FilePath,
    [string]$DirectoryPath,
    [string]$CertificateThumbprint = $env:CODE_SIGNING_THUMBPRINT,
    [ValidateSet('Sign', 'Verify', 'Certificate')]
    [string]$Action = 'Sign'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1') -ErrorAction Stop
$thumbprint = ($CertificateThumbprint -replace '\s', '').ToUpperInvariant()
if ($thumbprint -notmatch '^[0-9A-F]{40}$') {
    throw 'Set CODE_SIGNING_THUMBPRINT to the expected certificate thumbprint.'
}

if ($Action -ne 'Verify') {
    $certificate = Get-Item -LiteralPath "Cert:\CurrentUser\My\$thumbprint"
    if (-not $certificate.HasPrivateKey -or
        $certificate.NotBefore -gt (Get-Date) -or $certificate.NotAfter -le (Get-Date) -or
        '1.3.6.1.5.5.7.3.3' -notin @($certificate.EnhancedKeyUsageList | ForEach-Object { $_.ObjectId })) {
        throw 'The expected certificate needs a valid code-signing private key.'
    }
    $chain = New-Object System.Security.Cryptography.X509Certificates.X509Chain
    try {
        if (-not $chain.Build($certificate)) {
            throw 'The signing certificate is not trusted by this account. Follow the README certificate setup.'
        }
    } finally {
        $chain.Dispose()
    }
    if ($Action -eq 'Certificate') { return $certificate }
}

if ($DirectoryPath) {
    if ($FilePath) { throw 'Specify files or a directory, not both.' }
    $FilePath = @(Get-ChildItem -LiteralPath $DirectoryPath -Filter *.exe -Recurse -File |
        ForEach-Object { $_.FullName })
}
if (-not $FilePath) { throw 'At least one file is required.' }
$tool = $env:SIGNTOOL_PATH
if (-not $tool) {
    $command = Get-Command signtool.exe -ErrorAction SilentlyContinue
    if ($command) { $tool = $command.Source }
}
if (-not $tool) {
    $kits = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
    $tools = @(Get-ChildItem -Path (Join-Path $kits '*\x64\signtool.exe') -File |
        Sort-Object { [version]$_.Directory.Parent.Name } -Descending)
    if ($tools.Count -gt 0) { $tool = $tools[0].FullName }
}
if (-not $tool -or -not (Test-Path -LiteralPath $tool -PathType Leaf)) {
    throw 'Install Windows SDK Signing Tools, or set SIGNTOOL_PATH to signtool.exe.'
}

foreach ($file in $FilePath) {
    $path = (Resolve-Path -LiteralPath $file).ProviderPath
    if ($Action -eq 'Sign') {
        & $tool sign /s My /sha1 $thumbprint /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 $path
        if ($LASTEXITCODE -ne 0) { throw "Authenticode signing failed: $path" }
    }
    $signature = Get-AuthenticodeSignature -LiteralPath $path
    if ($signature.Status -ne 'Valid' -or -not $signature.SignerCertificate -or
        $signature.SignerCertificate.Thumbprint -ne $thumbprint -or
        -not $signature.TimeStamperCertificate) {
        throw "Signature, timestamp or expected signer verification failed: $path"
    }
    & $tool verify /pa /all /tw $path
    if ($LASTEXITCODE -ne 0) { throw "Authenticode verification failed: $path" }
}
