$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '../..')
$metadata = cargo metadata --format-version 1 --no-deps | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Cannot read Cargo workspace.' }
$version = ($metadata.packages | Where-Object name -eq 'prombee').version
$revision = $metadata.metadata.prombee.build
if ($null -eq $revision) { $revision = 1 }
if ($version -notmatch '^\d+\.\d+\.\d+$' -or $revision -notin (1..99)) { throw 'Invalid release version or revision.' }

$compiler = Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6/ISCC.exe'
if (-not (Test-Path $compiler)) { throw 'Install Inno Setup 6 before building the Windows installer.' }
$sdk = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots').KitsRoot10
$rc = Get-ChildItem "$sdk\bin\*\x64\rc.exe" | Sort-Object FullName -Descending | Select-Object -First 1
if (!$rc) { throw 'Windows SDK resource compiler is required.' }
$out = New-Item -ItemType Directory -Force dist/windows
$resource = Join-Path $out.FullName 'prombee.res'
$numbers = $version.Replace('.', ',') + ",$revision"
$source = Join-Path $out.FullName 'prombee.rc'
$template = Get-Content build_tools/windows/prombee.rc -Raw -Encoding UTF8
$template.Replace('VERSION_NUMBERS', $numbers).Replace('VERSION_TEXT', '"' + $version + '"') |
    Set-Content $source -Encoding UTF8
& $rc.FullName /nologo /fo $resource /i "$PWD\build_tools\packaging\windows" $source
if ($LASTEXITCODE -ne 0) { throw 'Resource compilation failed.' }
# Limit the resource to the executable (no resources in dependencies or the cdylib).
cargo rustc --release -p prombee --bin prombee -- -C "link-arg=$resource"
if ($LASTEXITCODE -ne 0) { throw 'Windows build failed.' }
$exe = Join-Path $out.FullName 'Prombee.exe'
Copy-Item (Join-Path $metadata.target_directory 'release/prombee.exe') $exe -Force
$info = (Get-Item $exe).VersionInfo
if ($info.ProductVersion -ne $version -or $info.FilePrivatePart -ne $revision -or
    $info.FileDescription -notin @('Prombee', '提示蜂') -or $info.ProductName -ne $info.FileDescription) {
    throw 'Incorrect Windows version resource.'
}
& $compiler "/DAppVersion=$version" build_tools/packaging/windows/prombee.iss
if ($LASTEXITCODE -ne 0) { throw 'Windows installer build failed.' }
Write-Host "Ready: dist/windows/Prombee-$version-Windows-x64-Setup.exe"
