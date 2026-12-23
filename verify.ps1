# PROJECT: E Marks the Spot
# FILE: verify.ps1  (repository root)
# STATUS: NEW FILE
#
# PURPOSE:
#   ONE command that checks the whole project and writes a REPORT FILE you can paste to your developer or assistant. It is the fastest way to learn what is really broken.
#
# DETAILED EXPLANATION:
#   HOW TO RUN (from the repository root, in the VS Code terminal):
#       powershell -ExecutionPolicy Bypass -File .\verify.ps1
#   Add switches when you are ready:
#       -WithDatabase      also run the database tests (the privacy tests). They create and delete temporary test members, so they must run on a Neon BRANCH, never on live data.
#                          The script shows the database host and asks you to type YES first. See docs/TESTING.md for how to point at a branch safely.
#       -Smoke             also run the smoke test against a RUNNING server (start it first in another terminal with npm run dev).
#       -BaseUrl <address> the server to smoke test (default http://localhost:4000), for example your deployed API.
#   WHAT IT RUNS, in order: Node and npm versions; server typecheck; web typecheck; the server unit tests (and, with -WithDatabase, the database tests too); the doctor (settings and database health);
#   and optionally the smoke test.
#   THE REPORT: verify-report.txt next to this file. Passing steps show their last lines; FAILING steps show the error output (long output is shortened to the start and the end).
#   Addresses of databases and anything that looks like a secret are replaced by [hidden], but still read the file before sharing it. Copy it to the clipboard with:
#       Get-Content .\verify-report.txt | Set-Clipboard
#   The script never clears the screen, never changes your code and never changes your database (the database tests clean up after themselves).
#
# AI NOTE: Keep the secret filter (Protect-Text). Never add a step that deletes or changes real data. The exit code is 1 when any step failed.

param(
  [switch]$WithDatabase,
  [switch]$Smoke,
  [string]$BaseUrl = "http://localhost:4000"
)

$ErrorActionPreference = "Continue"
$script:Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$script:ReportPath = Join-Path $script:Root "verify-report.txt"
$script:Results = @()

function Protect-Text {
  param([string]$Text)
  $t = $Text -replace 'postgres(ql)?://\S+', 'postgres://[hidden]'
  $t = $t -replace '(?i)(password|passwd|secret|token|apikey|api_key|passkey)\s*[=:]\s*\S+', '$1=[hidden]'
  return $t
}

function Add-Report {
  param([string]$Text)
  Add-Content -Path $script:ReportPath -Value $Text -Encoding UTF8
}

function Invoke-Step {
  param([string]$Name, [string]$Folder, [string]$Command)
  Write-Host ""
  Write-Host "== $Name ..." -ForegroundColor Cyan
  $watch = [System.Diagnostics.Stopwatch]::StartNew()
  $code = 1
  $lines = @()
  Push-Location (Join-Path $script:Root $Folder)
  try {
    $lines = @(cmd /c "$Command 2>&1")
    $code = $LASTEXITCODE
  } catch {
    $lines = @($_.Exception.Message)
    $code = 1
  } finally {
    Pop-Location
  }
  $watch.Stop()
  $seconds = [math]::Round($watch.Elapsed.TotalSeconds, 1)
  $clean = @($lines | ForEach-Object { Protect-Text ([string]$_) })

  $status = "PASS"
  if ($code -ne 0) { $status = "FAIL" }

  Add-Report ""
  Add-Report "==== $Name : $status ($seconds s) ===="
  if ($code -eq 0) {
    $clean | Select-Object -Last 12 | ForEach-Object { Add-Report $_ }
  } elseif ($clean.Count -gt 450) {
    $clean | Select-Object -First 150 | ForEach-Object { Add-Report $_ }
    Add-Report "... ($($clean.Count - 450) lines left out) ..."
    $clean | Select-Object -Last 300 | ForEach-Object { Add-Report $_ }
  } else {
    $clean | ForEach-Object { Add-Report $_ }
  }

  if ($code -eq 0) { Write-Host "   PASS ($seconds s)" -ForegroundColor Green } else { Write-Host "   FAIL ($seconds s): see verify-report.txt" -ForegroundColor Red }
  $script:Results += [pscustomobject]@{ Step = $Name; Status = $status; Seconds = $seconds }
}

# ---- the report header -------------------------------------------------------------------------
Set-Content -Path $script:ReportPath -Value "E Marks the Spot: verification report" -Encoding UTF8
Add-Report ("Date: " + (Get-Date -Format "yyyy-MM-dd HH:mm:ss"))
Add-Report ("Node: " + (cmd /c "node --version 2>&1"))
Add-Report ("npm: " + (cmd /c "npm --version 2>&1"))
$commit = cmd /c "git rev-parse --short HEAD 2>&1"
Add-Report ("Git commit: " + $commit)
Add-Report ("Options: WithDatabase=" + $WithDatabase.IsPresent + " Smoke=" + $Smoke.IsPresent)

Write-Host "E Marks the Spot: verification" -ForegroundColor Yellow
Write-Host "Report file: $script:ReportPath"

# ---- the steps ---------------------------------------------------------------------------------
Invoke-Step -Name "Server typecheck" -Folder "server" -Command "npm run typecheck"
Invoke-Step -Name "Web typecheck" -Folder "web" -Command "npm run typecheck"

if ($WithDatabase) {
  $envFile = Join-Path $script:Root "server\.env"
  $hostName = "(unknown)"
  $url = $env:DATABASE_URL
  if (-not $url -and (Test-Path $envFile)) {
    $line = Get-Content $envFile | Where-Object { $_ -match '^\s*DATABASE_URL\s*=' } | Select-Object -First 1
    if ($line) { $url = ($line -split '=', 2)[1].Trim().Trim('"').Trim("'") }
  }
  if ($url -match '@([^/:?]+)') { $hostName = $Matches[1] }
  Write-Host ""
  Write-Host "The DATABASE tests create and delete temporary test members in this database:" -ForegroundColor Yellow
  Write-Host "   host: $hostName" -ForegroundColor Yellow
  Write-Host "Only continue if this is a Neon BRANCH made for testing, not your live data."
  $answer = Read-Host "Type YES to run the database tests"
  if ($answer -ceq "YES") {
    $env:TEST_DB = "yes"
    Invoke-Step -Name "Server tests (unit and database)" -Folder "server" -Command "npx tsx tests/run-all.ts"
    Remove-Item Env:TEST_DB -ErrorAction SilentlyContinue
  } else {
    Write-Host "   Database tests skipped." -ForegroundColor DarkYellow
    Add-Report ""
    Add-Report "==== Database tests: SKIPPED (not confirmed) ===="
    Invoke-Step -Name "Server unit tests" -Folder "server" -Command "npx tsx tests/run-all.ts"
  }
} else {
  Invoke-Step -Name "Server unit tests" -Folder "server" -Command "npx tsx tests/run-all.ts"
}

Invoke-Step -Name "Doctor (settings and database health)" -Folder "server" -Command "npx tsx scripts/doctor.ts"

if ($Smoke) {
  $env:SMOKE_BASE_URL = $BaseUrl
  Invoke-Step -Name "Smoke test of $BaseUrl" -Folder "server" -Command "npx tsx scripts/smoke.ts"
  Remove-Item Env:SMOKE_BASE_URL -ErrorAction SilentlyContinue
}

# ---- the summary -------------------------------------------------------------------------------
Write-Host ""
Write-Host "Summary" -ForegroundColor Yellow
$script:Results | Format-Table -AutoSize | Out-String | ForEach-Object { Write-Host $_ }
Add-Report ""
Add-Report "==== SUMMARY ===="
foreach ($r in $script:Results) { Add-Report ("{0,-6} {1}  ({2} s)" -f $r.Status, $r.Step, $r.Seconds) }

$failed = @($script:Results | Where-Object { $_.Status -eq "FAIL" }).Count
if ($failed -eq 0) {
  Write-Host "All steps passed." -ForegroundColor Green
  Add-Report "RESULT: all steps passed."
} else {
  Write-Host "$failed step(s) failed. Open verify-report.txt, or paste it to your developer or assistant." -ForegroundColor Red
  Add-Report "RESULT: $failed step(s) failed."
}
Write-Host "Copy the report with:  Get-Content .\verify-report.txt | Set-Clipboard"
exit $failed

# File: verify.ps1
# End of file