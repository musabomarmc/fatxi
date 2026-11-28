# One-time setup (Windows, run as Administrator): turn the local MongoDB service into a single-node
# replica set named "rs0". The Products module needs this for stock transactions.
#
#   - Backs up mongod.cfg next to it (mongod.cfg.bak-<timestamp>) before changing anything
#   - Adds:  replication:
#              replSetName: rs0
#   - Restarts the MongoDB service and runs rs.initiate() once
#   - Existing databases and data are kept as they are
#
# Safe to run twice: it skips steps that are already done.
# Undo: restore the .bak file over mongod.cfg and restart the "MongoDB" service.
param(
    [string]$Mongosh = "$env:LOCALAPPDATA\Programs\mongosh\mongosh.exe",
    [string]$ServiceName = "MongoDB"
)
$ErrorActionPreference = "Stop"
$log = Join-Path $PSScriptRoot "enable-mongodb-replica-set.log"
Start-Transcript -Path $log -Force | Out-Null
try {
    $svc = Get-CimInstance Win32_Service -Filter "Name = '$ServiceName'"
    if (-not $svc) { throw "No Windows service named '$ServiceName' was found." }
    if ($svc.PathName -notmatch '--config\s+"([^"]+)"') { throw "Couldn't find the --config path in the service command line: $($svc.PathName)" }
    $cfg = $Matches[1]
    if (-not (Test-Path $Mongosh)) { $found = Get-Command mongosh -ErrorAction SilentlyContinue; if ($found) { $Mongosh = $found.Source } else { throw "mongosh not found. Pass -Mongosh <path to mongosh.exe>." } }
    Write-Host "Config:  $cfg"
    Write-Host "mongosh: $Mongosh"

    $text = Get-Content $cfg -Raw
    if ($text -match '(?m)^replication:') {
        Write-Host "mongod.cfg already has a replication section - leaving it as is."
    } else {
        $backup = "$cfg.bak-$(Get-Date -Format yyyyMMdd-HHmmss)"
        Copy-Item $cfg $backup
        Write-Host "Backup:  $backup"
        if ($text -match '(?m)^#replication:\s*$') {
            $text = $text -replace '(?m)^#replication:\s*$', "replication:`r`n  replSetName: rs0`r`n"
        } else {
            $text = $text.TrimEnd() + "`r`n`r`nreplication:`r`n  replSetName: rs0`r`n"
        }
        [System.IO.File]::WriteAllText($cfg, $text, (New-Object System.Text.UTF8Encoding($false)))
        Write-Host "Added replication: replSetName: rs0"
    }

    Write-Host "Restarting the $ServiceName service..."
    Restart-Service -Name $ServiceName -Force
    $ready = $false
    for ($i = 0; $i -lt 30 -and -not $ready; $i++) {
        Start-Sleep -Seconds 1
        $out = & $Mongosh --quiet --eval "db.hello().ok" "mongodb://localhost:27017/admin?directConnection=true" 2>$null
        if ("$out".Trim() -eq "1") { $ready = $true }
    }
    if (-not $ready) { throw "MongoDB didn't come back after the restart. Check the log in the MongoDB 'log' folder; restore the .bak file to undo." }

    $init = "try { rs.status().ok ? 'already initiated' : 'unknown' } catch (e) { rs.initiate({ _id: 'rs0', members: [{ _id: 0, host: 'localhost:27017' }] }).ok ? 'initiated' : 'failed' }"
    $result = & $Mongosh --quiet --eval $init "mongodb://localhost:27017/admin?directConnection=true"
    Write-Host "Replica set: $result"

    $primary = $false
    for ($i = 0; $i -lt 30 -and -not $primary; $i++) {
        Start-Sleep -Seconds 1
        $out = & $Mongosh --quiet --eval "db.hello().isWritablePrimary + ':' + db.hello().setName" "mongodb://localhost:27017/admin?directConnection=true" 2>$null
        if ("$out".Trim() -eq "true:rs0") { $primary = $true }
    }
    if (-not $primary) { throw "The replica set didn't become primary. Run: mongosh --eval 'rs.status()'" }
    Write-Host ""
    Write-Host "SUCCESS: MongoDB is now replica set 'rs0' (primary). Your data is unchanged." -ForegroundColor Green
} catch {
    Write-Host ""
    Write-Host "FAILED: $($_.Exception.Message)" -ForegroundColor Red
} finally {
    Stop-Transcript | Out-Null
    Write-Host ""
    Read-Host "Press Enter to close"
}
