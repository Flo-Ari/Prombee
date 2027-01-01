#ifndef AppVersion
  #error AppVersion is required
#endif
[Setup]
AppId={{E7B57908-C881-4A19-BD64-25713CDCBF48}
AppName={cm:PrombeeName}
AppVersion={#AppVersion}
AppPublisher=Flo-Ari
AppPublisherURL=https://github.com/Flo-Ari/Prombee
DefaultDirName={userdocs}\Prombee
DefaultGroupName=Prombee
DisableProgramGroupPage=yes
DisableDirPage=no
UsePreviousAppDir=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64
ArchitecturesInstallIn64BitMode=x64
MinVersion=10.0.19045
OutputDir=..\..\..\dist\windows
OutputBaseFilename=Prombee-{#AppVersion}-Windows-x64-Setup
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
SetupIconFile=prombee.ico
UninstallDisplayIcon={app}\Prombee.exe
UninstallDisplayName={cm:PrombeeName}
VersionInfoDescription=Prombee
VersionInfoProductName=Prombee
Uninstallable=yes
; The updater waits for Prombee to exit. AppMutex also guards manual installs.
CloseApplications=no
AppMutex=Prombee.Desktop
LicenseFile=..\..\..\LICENSE
[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"
Name: "chinesesimp"; MessagesFile: "ChineseSimplified.isl"
[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"
[Dirs]
Name: "{app}\data"
[Files]
Source: "..\..\..\dist\windows\Prombee.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\..\..\LICENSE"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\..\..\NOTICE"; DestDir: "{app}"; Flags: ignoreversion
Source: "InnoSetup-LICENSE.txt"; DestDir: "{app}"; Flags: ignoreversion
[Icons]
Name: "{group}\{cm:PrombeeName}"; Filename: "{app}\Prombee.exe"; WorkingDir: "{app}"
Name: "{group}\{cm:PrombeeUninstall}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{cm:PrombeeName}"; Filename: "{app}\Prombee.exe"; WorkingDir: "{app}"; Tasks: desktopicon
[InstallDelete]
Type: files; Name: "{group}\Prombee.lnk"; Languages: chinesesimp
Type: files; Name: "{group}\Uninstall Prombee.lnk"; Languages: chinesesimp
Type: files; Name: "{autodesktop}\Prombee.lnk"; Languages: chinesesimp
Type: files; Name: "{group}\提示蜂.lnk"; Languages: english
Type: files; Name: "{group}\卸载提示蜂.lnk"; Languages: english
Type: files; Name: "{autodesktop}\提示蜂.lnk"; Languages: english
[Run]
Filename: "{app}\Prombee.exe"; Description: "{cm:LaunchProgram,{cm:PrombeeName}}"; Flags: nowait postinstall skipifsilent

[Registry]
Root: HKCU; Subkey: "Software\Prombee"; Flags: dontcreatekey uninsdeletekey
[UninstallDelete]
Type: dirifempty; Name: "{app}\data"
Type: dirifempty; Name: "{app}\Prombee-data"
Type: dirifempty; Name: "{app}"
[Messages]
english.UninstallAppFullTitle=Uninstall Prombee
english.ConfirmUninstall=Remove Prombee and its local prompts, attachments, settings and caches? Export documents you want to keep before continuing.
chinesesimp.ConfirmUninstall=卸载提示蜂并删除本地词集、附件、设置和缓存？请先另存需要保留的文档。
[CustomMessages]
english.PrombeeName=Prombee
english.PrombeeUninstall=Uninstall Prombee
chinesesimp.PrombeeName=提示蜂
chinesesimp.PrombeeUninstall=卸载提示蜂
[Code]
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  ResultCode: Integer;
begin
  if (CurUninstallStep = usUninstall) and FileExists(ExpandConstant('{app}\Prombee.exe')) then
  begin
    if not Exec(ExpandConstant('{app}\Prombee.exe'), '--uninstall-data', ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, ResultCode) then
      RaiseException('Cannot start Prombee data cleanup. Close Prombee and retry uninstall.');
    if ResultCode <> 0 then
      RaiseException('Cannot completely remove Prombee data. Close Prombee and retry uninstall.');
  end;
end;
