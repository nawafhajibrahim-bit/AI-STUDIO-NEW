$ErrorActionPreference = 'Stop'
$projectRoot = $PSScriptRoot

# Stop only local web services belonging to the old and current application ports.
foreach ($port in 5173, 4178, 5191, 4191, 5291, 4291, 5391, 4391) {
  Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique |
    ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }
}

$outLog = Join-Path $projectRoot 'ai-studio.log'
$errorLog = Join-Path $projectRoot 'ai-studio-error.log'
Remove-Item -LiteralPath $outLog, $errorLog -Force -ErrorAction SilentlyContinue
$npm = (Get-Command npm.cmd -ErrorAction Stop).Source
Start-Process -FilePath $npm -ArgumentList @('run', 'dev') -WorkingDirectory $projectRoot -WindowStyle Hidden -RedirectStandardOutput $outLog -RedirectStandardError $errorLog
