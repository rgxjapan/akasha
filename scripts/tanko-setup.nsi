!include "MUI2.nsh"
Unicode True

Name "Tankō"
OutFile "..\release\Tanko-5.2.0-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\Tankō"
InstallDirRegKey HKCU "Software\Tankō" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma

!define MUI_ICON "..\resources\icon.ico"
!define MUI_UNICON "..\resources\icon.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\tanko.exe"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

Section "WebView2 Runtime" SecWebView2
  ReadRegStr $0 HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  ${If} $0 == ""
    ReadRegStr $0 HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  ${EndIf}
  ${If} $0 == ""
    DetailPrint "Installing Microsoft Edge WebView2 Runtime..."
    nsExec::ExecToLog 'powershell -NoProfile -ExecutionPolicy Bypass -Command "Invoke-WebRequest -Uri https://go.microsoft.com/fwlink/p/?LinkId=2124703 -OutFile \"$TEMP\MicrosoftEdgeWebview2Setup.exe\"; Start-Process -Wait \"$TEMP\MicrosoftEdgeWebview2Setup.exe\" -ArgumentList \"/silent /install\""'
  ${EndIf}
SectionEnd

Section "Tankō" SecMain
  nsExec::Exec 'taskkill /F /IM tanko.exe'
  SetOutPath "$INSTDIR"
  File "..\src-tauri\target\release\tanko.exe"
  SetOutPath "$INSTDIR\demo-library"
  File /r "..\demo-library\*.*"

  WriteRegStr HKCU "Software\Tankō" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Tankō" "DisplayName" "Tankō"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Tankō" "DisplayVersion" "5.2.0"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Tankō" "Publisher" "rgxjapan (kawaiisenpai)"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Tankō" "DisplayIcon" "$INSTDIR\tanko.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Tankō" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  CreateDirectory "$SMPROGRAMS\Tankō"
  CreateShortcut "$SMPROGRAMS\Tankō\Tankō.lnk" "$INSTDIR\tanko.exe" "" "$INSTDIR\tanko.exe" 0
  CreateShortcut "$SMPROGRAMS\Tankō\Uninstall Tankō.lnk" "$INSTDIR\Uninstall.exe" "" "$INSTDIR\Uninstall.exe" 0
  CreateShortcut "$DESKTOP\Tankō.lnk" "$INSTDIR\tanko.exe" "" "$INSTDIR\tanko.exe" 0
SectionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /F /IM tanko.exe'
  Delete "$DESKTOP\Tankō.lnk"
  Delete "$SMPROGRAMS\Tankō\Tankō.lnk"
  Delete "$SMPROGRAMS\Tankō\Uninstall Tankō.lnk"
  RMDir "$SMPROGRAMS\Tankō"
  Delete "$INSTDIR\tanko.exe"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir /r "$INSTDIR\demo-library"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\Tankō"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Tankō"
SectionEnd
