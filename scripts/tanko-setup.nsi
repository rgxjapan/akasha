!include "MUI2.nsh"

Name "Tankō"
OutFile "..\release\Tanko-4.0.0-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\Tankō"
InstallDirRegKey HKCU "Software\Tankō" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma

!define MUI_ICON "..\resources\icon.ico"
!define MUI_UNICON "..\resources\icon.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\Tanko.exe"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

Section "Tankō" SecMain
  SetOutPath "$INSTDIR"
  File /r "..\publish-win\*.*"
  SetOutPath "$INSTDIR\demo-library"
  File /r "..\demo-library\*.*"

  WriteRegStr HKCU "Software\Tankō" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Tankō" "DisplayName" "Tankō"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Tankō" "DisplayVersion" "4.0.0"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Tankō" "Publisher" "rgxjapan (kawaiisenpai)"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Tankō" "DisplayIcon" "$INSTDIR\Tanko.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Tankō" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  CreateDirectory "$SMPROGRAMS\Tankō"
  CreateShortcut "$SMPROGRAMS\Tankō\Tankō.lnk" "$INSTDIR\Tanko.exe" "" "$INSTDIR\Tanko.exe" 0
  CreateShortcut "$SMPROGRAMS\Tankō\Uninstall Tankō.lnk" "$INSTDIR\Uninstall.exe" "" "$INSTDIR\Uninstall.exe" 0
  CreateShortcut "$DESKTOP\Tankō.lnk" "$INSTDIR\Tanko.exe" "" "$INSTDIR\Tanko.exe" 0
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\Tankō.lnk"
  Delete "$SMPROGRAMS\Tankō\Tankō.lnk"
  Delete "$SMPROGRAMS\Tankō\Uninstall Tankō.lnk"
  RMDir "$SMPROGRAMS\Tankō"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "Software\Tankō"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Tankō"
SectionEnd
