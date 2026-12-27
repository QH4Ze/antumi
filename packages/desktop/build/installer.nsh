; Registers antumi:// links for the user (or for everyone, as they chose to install); the uninstaller
; takes it away again, unless another copy of the app has it since. An update runs both, in that order.
!macro customInstall
  WriteRegStr SHELL_CONTEXT "Software\Classes\antumi" "" "URL:Antumi"
  WriteRegStr SHELL_CONTEXT "Software\Classes\antumi" "URL Protocol" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\antumi\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\antumi\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
!macroend

!macro customUnInstall
  ReadRegStr $R0 SHELL_CONTEXT "Software\Classes\antumi\shell\open\command" ""
  ${if} $R0 == '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
    DeleteRegKey SHELL_CONTEXT "Software\Classes\antumi"
  ${endIf}
!macroend
