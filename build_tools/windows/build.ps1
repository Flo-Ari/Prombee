$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '../..')
if (-not (Test-Path '.venv-windows/Scripts/python.exe')) {
    py -3.12 -m venv .venv-windows
    if ($LASTEXITCODE -ne 0) { throw 'Python 3.12 is required for building.' }
}
$Python = '.venv-windows/Scripts/python.exe'
& $Python -m pip install -r backend/requirements/windows.txt
if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }
npm --prefix frontend ci
if ($LASTEXITCODE -ne 0) { throw 'Frontend dependencies failed.' }
npm --prefix frontend run build
if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed.' }
& $Python -m PyInstaller build_tools/windows/app.spec --noconfirm --workpath .cache/prombee/pyinstaller-windows --distpath dist/windows
if ($LASTEXITCODE -ne 0) { throw 'Windows build failed.' }
$Compiler = Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6/ISCC.exe'
if (-not (Test-Path $Compiler)) { throw 'Install Inno Setup 6 before building the Windows installer.' }
$Version = (Get-Content frontend/package.json -Raw | ConvertFrom-Json).version
& $Python build_tools/check_bundle_version.py dist/windows/Prombee.exe $Version
if ($LASTEXITCODE -ne 0) { throw 'Installer payload version does not match the release.' }
& $Compiler "/DAppVersion=$Version" build_tools/packaging/windows/prombee.iss
if ($LASTEXITCODE -ne 0) { throw 'Windows installer build failed.' }
Write-Host "Ready: dist/windows/Prombee-$Version-Windows-x64-Setup.exe"
