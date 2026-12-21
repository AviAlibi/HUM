$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = Split-Path $PSScriptRoot -Parent
$temporary = Join-Path ([IO.Path]::GetTempPath()) ("hum-release-python-test-" + [guid]::NewGuid().ToString('N'))
$scripts = Join-Path $temporary 'scripts'
$null = New-Item -ItemType Directory -Path $scripts -Force

function node {
    $global:LASTEXITCODE = 0
    '["1.0.0","1.0.0","1.0.0"]'
}

function npm.cmd {
    $global:LASTEXITCODE = 0
    if ($args.Count -eq 2 -and $args[0] -eq 'run' -and $args[1] -eq 'worker:build') {
        $env:HUM_TEST_OBSERVED_PYTHON = (Get-Command python -CommandType Application | Select-Object -First 1).Source
        if ($env:HUM_TEST_WORKER_RESULT -eq 'throw') { throw 'worker-build-test-stop' }
        if ($env:HUM_TEST_WORKER_RESULT -eq 'failure') { $global:LASTEXITCODE = 1 }
    } elseif ($args.Count -eq 2 -and $args[0] -eq 'run' -and $args[1] -eq 'build') {
        throw 'production-build-test-stop'
    }
}

$previousObservedPython = [Environment]::GetEnvironmentVariable('HUM_TEST_OBSERVED_PYTHON', 'Process')
$previousWorkerResult = [Environment]::GetEnvironmentVariable('HUM_TEST_WORKER_RESULT', 'Process')
try {
    Copy-Item -LiteralPath (Join-Path $root 'scripts\Release-Windows.ps1') -Destination $scripts
    $sign = @'
param($Action, $CertificateThumbprint)
$certificate = New-Object PSObject
Add-Member -InputObject $certificate -MemberType ScriptMethod -Name Dispose -Value {}
return $certificate
'@
    Set-Content -LiteralPath (Join-Path $scripts 'Sign-Windows.ps1') -Value $sign
    $release = Join-Path $scripts 'Release-Windows.ps1'
    $originalPath = $env:PATH
    $fallbackPython = (Get-Command python -CommandType Application | Select-Object -First 1).Source
    $venvPython = Join-Path $temporary '.venv\Scripts\python.exe'

    foreach ($case in @(
        @{ Venv = $true; Result = 'throw'; Error = 'worker-build-test-stop' },
        @{ Venv = $true; Result = 'failure'; Error = 'Music worker build failed.' },
        @{ Venv = $true; Result = 'success'; Error = 'production-build-test-stop' },
        @{ Venv = $false; Result = 'throw'; Error = 'worker-build-test-stop' }
    )) {
        if ($case.Venv) {
            $null = New-Item -ItemType Directory -Path (Split-Path $venvPython -Parent) -Force
            $null = New-Item -ItemType File -Path $venvPython -Force
            $expectedPython = $venvPython
        } else {
            Remove-Item -LiteralPath $venvPython
            $expectedPython = $fallbackPython
        }
        $env:HUM_TEST_OBSERVED_PYTHON = $null
        $env:HUM_TEST_WORKER_RESULT = $case.Result
        $caught = $null
        try {
            & $release -CertificateThumbprint ('0' * 40) -OutputDirectory (Join-Path $temporary "output-$($case.Venv)-$($case.Result)")
        } catch {
            $caught = $_.Exception.Message
        }
        if ($caught -ne $case.Error) { throw "Unexpected release result: $caught" }
        if ($env:HUM_TEST_OBSERVED_PYTHON -ne $expectedPython) {
            throw "Expected Python '$expectedPython', got '$env:HUM_TEST_OBSERVED_PYTHON'."
        }
        if ($env:PATH -ne $originalPath) { throw 'Release did not restore PATH after the worker build.' }
    }

    $env:HUM_TEST_WORKER_RESULT = 'throw'
    $defaultOutput = Join-Path $temporary 'release\windows-v1.0.0'
    $otherOutput = Join-Path $temporary 'release\windows-v2.0.0'
    $caught = $null
    try { & $release -CertificateThumbprint ('0' * 40) }
    catch { $caught = $_.Exception.Message }
    if ($caught -ne 'worker-build-test-stop' -or -not (Test-Path -LiteralPath $defaultOutput -PathType Container)) {
        throw 'Missing default output was not created.'
    }

    $null = New-Item -ItemType Directory -Path $defaultOutput, $otherOutput -Force
    $oldFile = Join-Path $defaultOutput 'old-release.txt'
    $otherFile = Join-Path $otherOutput 'other-release.txt'
    Set-Content -LiteralPath $oldFile -Value 'old release'
    Set-Content -LiteralPath $otherFile -Value 'other release'
    $caught = $null
    try { & $release -CertificateThumbprint ('0' * 40) }
    catch { $caught = $_.Exception.Message }
    if ($caught -ne 'worker-build-test-stop') { throw "Unexpected default release result: $caught" }
    if (-not (Test-Path -LiteralPath $defaultOutput -PathType Container) -or
        (Test-Path -LiteralPath $oldFile) -or -not (Test-Path -LiteralPath $otherFile)) {
        throw 'Default output was not replaced safely.'
    }

    $caught = $null
    try { & $release -CertificateThumbprint ('0' * 40) -OutputDirectory $otherOutput }
    catch { $caught = $_.Exception.Message }
    if ($caught -notmatch 'Release output already exists' -or -not (Test-Path -LiteralPath $otherFile)) {
        throw 'Existing explicit output was not preserved.'
    }

    Remove-Item -LiteralPath $defaultOutput
    Set-Content -LiteralPath $defaultOutput -Value 'not a directory'
    $caught = $null
    try { & $release -CertificateThumbprint ('0' * 40) }
    catch { $caught = $_.Exception.Message }
    if ($caught -notmatch 'not a regular directory' -or -not (Test-Path -LiteralPath $defaultOutput -PathType Leaf)) {
        throw 'A file at the default output path was not preserved.'
    }
    Write-Output 'Windows release Python selection and output tests passed.'
} finally {
    [Environment]::SetEnvironmentVariable('HUM_TEST_OBSERVED_PYTHON', $previousObservedPython, 'Process')
    [Environment]::SetEnvironmentVariable('HUM_TEST_WORKER_RESULT', $previousWorkerResult, 'Process')
    Remove-Item Function:\node, Function:\npm.cmd -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $temporary -Recurse -Force
}
