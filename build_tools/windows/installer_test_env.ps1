$version = (Get-Content frontend/package.json -Raw | ConvertFrom-Json).version
$install = Join-Path $env:RUNNER_TEMP 'Prombee installed 测试'
function Invoke-InstallerPhase($phase, $program, $flags) {
  $log = Join-Path $env:RUNNER_TEMP "prombee-$phase.log"
  Write-Host "Prombee installer test: $phase"
  $process = Start-Process $program -ArgumentList ($flags + "/LOG=`"$log`"") -PassThru
  try {
    if (-not $process.WaitForExit(120000)) {
      $process.Kill($true)
      throw "Prombee installer phase $phase timed out."
    }
    if ($process.ExitCode -ne 0) {
      throw "Prombee installer phase $phase exited with code $($process.ExitCode)."
    }
  } catch {
    if (Test-Path $log) { Get-Content $log -Tail 80 }
    throw
  }
}
$quiet = @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART')
$setup = "dist/windows/Prombee-$version-Windows-x64-Setup.exe"
$installFlags = $quiet + "/DIR=`"$install`""
