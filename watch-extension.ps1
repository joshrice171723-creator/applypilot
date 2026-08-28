param(
  [int]$PollMilliseconds = 5000
)

$ErrorActionPreference = 'Stop'
$extensionPath = (Resolve-Path $PSScriptRoot).Path
$chromePath = @(
  (Join-Path ${env:ProgramFiles} 'Google\Chrome\Application\chrome.exe'),
  (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe')
) | Where-Object { Test-Path $_ } | Select-Object -First 1

if (-not $chromePath) {
  throw 'Google Chrome was not found in the standard installation paths.'
}

# Keep development reloads isolated from the user's normal Chrome profile.
$profilePath = Join-Path $env:TEMP 'ApplyPilot-DevChrome'
New-Item -ItemType Directory -Force -Path $profilePath | Out-Null
$script:chromeProcess = $null

function Get-ExtensionSnapshot {
  return @(
    Get-ChildItem -LiteralPath $extensionPath -Recurse -File |
      Where-Object { $_.FullName -notlike "$profilePath*" } |
      ForEach-Object { "$($_.FullName)|$($_.Length)|$($_.LastWriteTimeUtc.Ticks)" }
  ) -join "`n"
}

function Start-DevChrome {
  if ($script:chromeProcess -and -not $script:chromeProcess.HasExited) { return }
  $arguments = @(
    "--user-data-dir=$profilePath",
    "--load-extension=$extensionPath",
    "--disable-extensions-except=$extensionPath",
    '--no-first-run',
    '--no-default-browser-check',
    'about:blank'
  )
  $script:chromeProcess = Start-Process -FilePath $chromePath -ArgumentList $arguments -PassThru
  Write-Host "ApplyPilot dev Chrome started (PID $($script:chromeProcess.Id))."
}

function Restart-DevChrome {
  if ($script:chromeProcess -and -not $script:chromeProcess.HasExited) {
    $oldPid = $script:chromeProcess.Id
    Write-Host 'Change detected; restarting ApplyPilot dev Chrome...'
    & taskkill.exe /PID $oldPid /T /F 2>$null | Out-Null
    $script:chromeProcess = $null
    Start-Sleep -Milliseconds 300
  }
  Start-DevChrome
}

$snapshot = Get-ExtensionSnapshot
try {
  Start-DevChrome
  Write-Host "Watching $extensionPath"
  Write-Host 'Press Ctrl+C to stop the watcher and its dedicated Chrome window.'

  while ($true) {
    Start-Sleep -Milliseconds $PollMilliseconds
    $currentSnapshot = Get-ExtensionSnapshot
    if ($currentSnapshot -ne $snapshot) {
      $snapshot = $currentSnapshot
      Restart-DevChrome
    }
  }
}
finally {
  if ($script:chromeProcess -and -not $script:chromeProcess.HasExited) {
    & taskkill.exe /PID $script:chromeProcess.Id /T /F 2>$null | Out-Null
  }
}
