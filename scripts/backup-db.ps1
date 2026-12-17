param(
  [string]$DbHost = "localhost",
  [int]$DbPort = 5432,
  [string]$DbUser = "postgres",
  [string]$DbName = "homestay_db",
  [string]$BackupDir = ".\backups"
)

if (-not (Test-Path $BackupDir)) {
  New-Item -ItemType Directory -Path $BackupDir | Out-Null
}

$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$outFile = Join-Path $BackupDir "${DbName}_${timestamp}.dump"

$pgDump = "C:\Program Files\PostgreSQL\18\bin\pg_dump.exe"
if (-not (Test-Path $pgDump)) {
  $pgDump = "pg_dump"
}

Write-Host "Creating PostgreSQL backup at $outFile ..."
& $pgDump -h $DbHost -p $DbPort -U $DbUser -F c -b -v -f $outFile $DbName

if ($LASTEXITCODE -ne 0) {
  Write-Error "Backup failed with exit code $LASTEXITCODE"
  exit $LASTEXITCODE
}

Write-Host "Backup completed successfully: $outFile"
