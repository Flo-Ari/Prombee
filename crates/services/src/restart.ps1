param([int]$oldPid, [string]$target, [string]$stage, [string]$dataDir)
$env:PROMBEE_DATA_DIR = $dataDir
$ErrorActionPreference = 'Stop'
$deadline = (Get-Date).AddSeconds(180)
while (Get-Process -Id $oldPid -ErrorAction SilentlyContinue) {
  if ((Get-Date) -gt $deadline) { exit 1 }
  Start-Sleep -Milliseconds 250
}
if ($stage) {
  # Inno Setup preserves its installed directory and owns the uninstall entry.
  # Installation is requested only after the user confirms in the update page.
  $directory = Split-Path -Parent $target
  $setup = Start-Process -FilePath $stage -ArgumentList @('/SILENT', '/SUPPRESSMSGBOXES', '/NORESTART', ('/DIR="' + $directory + '"')) -Wait -PassThru
  if ($setup.ExitCode -ne 0) {
    Start-Process -FilePath $target -ArgumentList @('--data-dir', ('"' + $dataDir + '"'))
    throw "Installer exited with code $($setup.ExitCode)"
  }
}
Start-Process -FilePath $target -ArgumentList @('--data-dir', ('"' + $dataDir + '"'))
