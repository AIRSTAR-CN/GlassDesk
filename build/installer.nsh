; GlassDesk NSIS custom finish page:
; Adds a default-checked "开机自动启动 GlassDesk" checkbox using the per-user Startup folder (zero registry writes!)
; and cleans up the startup shortcut cleanly on uninstall.

!macro customFinishPage
  !ifndef HIDE_RUN_AFTER_FINISH
    Function StartApp
      ${if} ${isUpdated}
        StrCpy $1 "--updated"
      ${else}
        StrCpy $1 ""
      ${endif}
      ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
    FunctionEnd

    !define MUI_FINISHPAGE_RUN
    !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !endif

  Function EnableAutoStart
    SetShellVarContext current
    SetOutPath "$INSTDIR"
    CreateDirectory "$SMSTARTUP"
    CreateShortCut "$SMSTARTUP\GlassDesk.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0
  FunctionEnd

  !define MUI_FINISHPAGE_SHOWREADME
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "开机自动启动 GlassDesk"
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION "EnableAutoStart"

  !insertmacro MUI_PAGE_FINISH
!macroend

!macro customUnInstall
  SetShellVarContext current
  Delete "$SMSTARTUP\GlassDesk.lnk"
!macroend