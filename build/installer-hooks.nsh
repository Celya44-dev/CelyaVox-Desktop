; Custom NSIS configuration for CelyaVox installer
; This file is included by electron-builder (nsis.include).
; electron-builder calls the customInstall macro at the end of its install section.
;
; NSIS quoting: the outer string is delimited by backquotes (`) so that the
; double quotes needed by Windows command lines can be used freely inside.

!macro customInstall
  ; Démarrage automatique pour tous les utilisateurs (HKLM, vue 64 bits).
  ; Chaque utilisateur peut le désactiver dans le Gestionnaire des tâches ; ce choix
  ; (HKCU\...\StartupApproved\Run) est conservé lors des mises à jour.
  DetailPrint "Enabling automatic start at logon for all users..."
  SetRegView 64
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCT_NAME}" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
  SetRegView lastused

  ; Execute post-installation script (registers tel:/callto: protocol handlers).
  ; The installer already runs elevated (per-machine install); the script also
  ; re-launches itself with elevation if needed.
  DetailPrint "Registering tel:/callto: protocol handlers..."
  ExecWait `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\postinstall_windows.ps1" -InstallDir "$INSTDIR" -AppName "${PRODUCT_NAME}"` $0

  ; If PowerShell fails, fallback to batch script
  ${If} $0 != 0
    DetailPrint "PowerShell script failed (code $0), falling back to batch script"
    ; cmd /c strips the outermost quotes, hence the extra pair around the whole command
    ExecWait `cmd.exe /c ""$INSTDIR\postinstall_windows.bat" "$INSTDIR" "${PRODUCT_NAME}""` $0
  ${EndIf}
!macroend

!macro customUnInstall
  ; Retirer le démarrage automatique (tous utilisateurs) ...
  SetRegView 64
  DeleteRegValue HKLM "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCT_NAME}"
  SetRegView lastused
  ; ... et l'ancienne entrée utilisateur créée par les versions précédentes de l'application
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "electron.app.${PRODUCT_NAME}"
!macroend
