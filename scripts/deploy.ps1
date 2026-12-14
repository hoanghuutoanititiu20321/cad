$ErrorActionPreference = "Stop"

$VpsHost = "root@103.173.226.207"
$ProjectDir = Split-Path -Parent $PSScriptRoot
$ArchivePath = Join-Path $env:TEMP "cad.tar.gz"
$RemoteScriptLocal = Join-Path $env:TEMP "setup-postgres-vps.sh"

Write-Host "=== [1/4] Dong goi ma nguon FormCAD ($ProjectDir) ===" -ForegroundColor Cyan
if (Test-Path $ArchivePath) { Remove-Item $ArchivePath -Force }
tar -czf $ArchivePath `
  --exclude="node_modules" `
  --exclude=".next" `
  --exclude=".git" `
  --exclude="file" `
  --exclude=".data" `
  --exclude=".env*" `
  -C $ProjectDir .

# Ensure Unix LF line endings for remote bash script
$rawScript = Get-Content -Path (Join-Path $PSScriptRoot "setup-postgres-vps.sh") -Raw
$unixScript = $rawScript -replace "`r`n", "`n"
[System.IO.File]::WriteAllText($RemoteScriptLocal, $unixScript, (New-Object System.Text.UTF8Encoding $false))

$sizeKb = [Math]::Round((Get-Item $ArchivePath).Length / 1KB, 1)
Write-Host "-> Da dong goi: $ArchivePath ($sizeKb KB)" -ForegroundColor Green

Write-Host "=== [2/4] Tai ma nguon len VPS ($VpsHost) ===" -ForegroundColor Cyan
scp $ArchivePath $RemoteScriptLocal "${VpsHost}:/root/"

Write-Host "=== [3/4] Cai PostgreSQL (neu chua co), Build & Restart PM2 ===" -ForegroundColor Cyan
ssh $VpsHost "bash /root/setup-postgres-vps.sh"

Write-Host "=== [4/4] Kiem tra song https://formcad.vn ===" -ForegroundColor Cyan
Start-Sleep -Seconds 2
$urls = @("https://formcad.vn", "https://formcad.vn/studio", "https://formcad.vn/api/auth/me")
foreach ($u in $urls) {
  $res = Invoke-WebRequest -Uri $u -UseBasicParsing -TimeoutSec 15
  Write-Host "  $u -> HTTP $($res.StatusCode)" -ForegroundColor Green
}
Write-Host "HOAN TAT DEPLOY FORMCAD SAAS!" -ForegroundColor Green
