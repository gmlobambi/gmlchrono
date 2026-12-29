; GML Chrono Setup Script
; Le code de licence est demandé par l'application au premier lancement.
; Sert aussi aux mises à jour : l'application le relance avec /SILENT.
; Compatible Inno Setup 6.6.1

#define MyAppName "GML Chrono"
#define MyAppVersion "2.1.3"
#define MyAppPublisher "Gamalliel Mpourou Obambi"
#define MyAppURL "https://www.gmlchrono.com"
#define MyAppExeName "gml-chrono.exe"
#define MyAppId "{{F8E2D1C4-9B7A-4E3F-8D2C-1A5B6C7D8E9F}}"

[Setup]
AppId={#MyAppId}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
AllowNoIcons=yes
LicenseFile=LICENSE.txt
OutputDir=out\installer
OutputBaseFilename=GMLChronoSetup_{#MyAppVersion}
SetupIconFile=assets\icons\win\icon.ico
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=admin
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\{#MyAppExeName}
DisableProgramGroupPage=yes
DisableWelcomePage=no

[Languages]
Name: "french"; MessagesFile: "compiler:Languages\French.isl"

[Tasks]
Name: "desktopicon"; Description: "Créer une icône sur le bureau"; GroupDescription: "Icônes supplémentaires:"

[InstallDelete]
; Présent dans les versions 2.1.1 et antérieures, plus utilisé
Type: files; Name: "{app}\resources\cloudflared.exe"

[Files]
Source: "out\GML Chrono-win32-x64\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{group}\Désinstaller {#MyAppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Lancer {#MyAppName}"; Flags: nowait postinstall skipifsilent
; Après une mise à jour lancée depuis l'application : la rouvrir automatiquement
Filename: "{app}\{#MyAppExeName}"; Flags: nowait runasoriginaluser skipifnotsilent
