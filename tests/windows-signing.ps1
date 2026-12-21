[CmdletBinding()]
param([switch]$Package)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1') -ErrorAction Stop
if ($Package -and $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
    throw 'Full import/packaging tests run only on disposable GitHub-hosted Windows runners.'
}
$root = Split-Path $PSScriptRoot -Parent
& (Join-Path $PSScriptRoot 'windows-release-python.ps1')
$sign = Join-Path $root 'scripts\Sign-Windows.ps1'
$release = Join-Path $root 'scripts\Release-Windows.ps1'
$temporary = Join-Path ([IO.Path]::GetTempPath()) ("hum-signing-test-" + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $temporary
$certificate = $null
$thumbprint = $null
$rootStore = 'Cert:\CurrentUser\Root'
if ($env:GITHUB_ACTIONS -eq 'true' -and $env:RUNNER_ENVIRONMENT -eq 'github-hosted') {
    $rootStore = 'Cert:\LocalMachine\Root'
}
$original = @{}
foreach ($name in @('CODE_SIGNING_CERT', 'CODE_SIGNING_PASSWORD', 'CODE_SIGNING_THUMBPRINT', 'GITHUB_ACTIONS', 'GITHUB_EVENT_NAME')) {
    $original[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}

function Assert-Fails([scriptblock]$Operation) {
    $failed = $false
    try { & $Operation | Out-Null } catch { $failed = $true }
    if (-not $failed) { throw 'Expected signing operation to fail.' }
}

function Remove-TestCertificate {
    foreach ($store in @($rootStore, 'Cert:\CurrentUser\TrustedPublisher', 'Cert:\CurrentUser\My')) {
        $path = "$store\$thumbprint"
        if (Test-Path -LiteralPath $path) {
            if ($store -eq 'Cert:\CurrentUser\My') { Remove-Item -LiteralPath $path -DeleteKey -Force }
            else { Remove-Item -LiteralPath $path -Force }
        }
    }
}

try {
    $certificate = New-SelfSignedCertificate -Type CodeSigningCert -Subject ("CN=Hum pipeline test " + [guid]::NewGuid().ToString('N')) `
        -CertStoreLocation Cert:\CurrentUser\My -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256 `
        -KeyExportPolicy Exportable -NotAfter (Get-Date).AddDays(1)
    $thumbprint = $certificate.Thumbprint
    $public = Join-Path $temporary 'test.cer'
    $null = Export-Certificate -Cert $certificate -FilePath $public
    foreach ($store in @($rootStore, 'Cert:\CurrentUser\TrustedPublisher')) {
        $null = Import-Certificate -FilePath $public -CertStoreLocation $store
    }
    $binary = Join-Path $temporary 'fixture.exe'
    Add-Type -TypeDefinition 'public class HumSigningFixture { public static void Main() {} }' -OutputAssembly $binary -OutputType ConsoleApplication
    & $sign -FilePath $binary -CertificateThumbprint $thumbprint
    & $sign -Action Verify -FilePath $binary -CertificateThumbprint $thumbprint
    Assert-Fails { & $sign -Action Verify -FilePath $binary -CertificateThumbprint ('0' * 40) }
    $tampered = Join-Path $temporary 'tampered.exe'
    $content = [IO.File]::ReadAllBytes($binary)
    $content[1024] = $content[1024] -bxor 1
    [IO.File]::WriteAllBytes($tampered, $content)
    Assert-Fails { & $sign -Action Verify -FilePath $tampered -CertificateThumbprint $thumbprint }
    $noTimestamp = Join-Path $temporary 'no-timestamp.ps1'
    Set-Content -LiteralPath $noTimestamp -Value 'Write-Output "fixture"'
    $null = Set-AuthenticodeSignature -LiteralPath $noTimestamp -Certificate $certificate -HashAlgorithm SHA256
    Assert-Fails { & $sign -Action Verify -FilePath $noTimestamp -CertificateThumbprint $thumbprint }

    if ($Package) {
        $local = Join-Path $temporary 'local release'
        & $release -CertificateThumbprint $thumbprint -OutputDirectory $local
        Assert-Fails { & $release -CertificateThumbprint $thumbprint -OutputDirectory $local }
        $pfx = Join-Path $temporary 'test.pfx'
        $passwordText = [guid]::NewGuid().ToString('N')
        $password = ConvertTo-SecureString $passwordText -AsPlainText -Force
        try { $null = Export-PfxCertificate -Cert $certificate -FilePath $pfx -Password $password }
        finally { $password.Dispose() }
        $env:CODE_SIGNING_CERT = [Convert]::ToBase64String([IO.File]::ReadAllBytes($pfx))
        $env:CODE_SIGNING_PASSWORD = $passwordText
        $env:CODE_SIGNING_THUMBPRINT = $thumbprint
        $env:GITHUB_ACTIONS = 'true'
        $env:GITHUB_EVENT_NAME = 'workflow_dispatch'
        $certificate.Dispose()
        $certificate = $null
        Remove-TestCertificate
        & $release -ImportCertificate -OutputDirectory (Join-Path $temporary 'CI release')
        foreach ($store in @($rootStore, 'Cert:\CurrentUser\TrustedPublisher', 'Cert:\CurrentUser\My')) {
            if (Test-Path -LiteralPath "$store\$thumbprint") { throw 'CI leaked its imported certificate.' }
        }
        $env:CODE_SIGNING_CERT = 'invalid-secret-marker'
        $env:CODE_SIGNING_PASSWORD = 'invalid-password-marker'
        $errors = @(& { try { & $release -ImportCertificate -OutputDirectory (Join-Path $temporary 'invalid') }
            catch { $_.Exception.Message } })
        if (($errors -join '') -notmatch 'Certificate import failed' -or ($errors -join '') -match 'invalid-secret-marker|invalid-password-marker') {
            throw 'Certificate import did not safely reject/redact invalid secrets.'
        }
    }
    Write-Output 'Signing tests passed: timestamp, expected signer, tampering and missing timestamp.'
    if ($Package) { Write-Output 'Full local/CI signed packaging, cleanup and overwrite protection passed.' }
} finally {
    if ($certificate) { $certificate.Dispose() }
    if ($thumbprint) { Remove-TestCertificate }
    foreach ($name in $original.Keys) { [Environment]::SetEnvironmentVariable($name, $original[$name], 'Process') }
    Remove-Item -LiteralPath $temporary -Recurse -Force
}
