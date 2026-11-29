param([switch]$Production, [switch]$Processing)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
[void][IO.Directory]::CreateDirectory((Join-Path (Get-Location) '.data'))
function Write-PrivateFile($path,$content) {
    [IO.File]::WriteAllText($path, '', [Text.UTF8Encoding]::new($false))
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    icacls.exe $path /inheritance:r /grant:r ("*" + $sid + ":(F)") '*S-1-5-18:(F)' | Out-Null
    if ($LASTEXITCODE) { throw 'Could not restrict the secret file.' }
    [IO.File]::WriteAllText($path, $content, [Text.UTF8Encoding]::new($false))
}
$location = (Get-Location).Path
$passwordFile = Join-Path $location '.data/local-accounts.json'
if (!(Test-Path -LiteralPath $passwordFile)) {
    $credentials = [ordered]@{}
    foreach ($name in 'viewer','guest','editor','operations','support','admin') {
        $credentials[$name] = [guid]::NewGuid().ToString('N')
    }
    Write-PrivateFile $passwordFile ($credentials | ConvertTo-Json)
}
$serviceFile = Join-Path $location '.data/service-key'
if (!(Test-Path -LiteralPath $serviceFile)) {
    Write-PrivateFile $serviceFile ([guid]::NewGuid().ToString('N'))
}
$env:ACCOUNT_PASSWORDS = Get-Content -LiteralPath $passwordFile -Raw
$env:PLAYBACK_KEY = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
$env:SERVICE_KEY = Get-Content -LiteralPath $serviceFile -Raw
$env:NEXT_TELEMETRY_DISABLED = '1'
if ($Processing) {
    & .venv\Scripts\python.exe -m uvicorn main:app --app-dir services/processing --host 127.0.0.1 --port 4469
} else {
    try {
        $service = Invoke-RestMethod -Uri 'http://127.0.0.1:4469/health' -TimeoutSec 2
        if ($service.status -eq 'ok') {
            $env:PROCESSING_URL = 'http://127.0.0.1:4469'
            $env:LOCAL_WORKER = '1'
        }
    } catch {}
    if ($Production) { npm.cmd start } else { npm.cmd run dev }
}
exit $LASTEXITCODE
