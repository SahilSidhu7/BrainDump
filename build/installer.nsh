; BrainDump installer customisations (included by electron-builder via nsis.include).

; Claude Desktop and Claude Code run BrainDump's MCP server as background BrainDump.exe processes.
; The default check asks the user to close them and gives up if one is still there (Claude may
; restart it), which blocks updates with "BrainDump cannot be closed". Instead, force-close every
; BrainDump.exe of this user, re-checking for up to ~10 seconds. Claude reconnects on its own later.
!macro customCheckAppRunning
  DetailPrint "Closing BrainDump (including Claude's BrainDump connections)..."
  StrCpy $R1 0
  bd_close_loop:
    nsExec::Exec `"$SYSDIR\taskkill.exe" /F /T /IM "${APP_EXECUTABLE_FILENAME}" /FI "USERNAME eq %USERNAME%"`
    Pop $R0
    Sleep 500
    ; findstr exits 0 when a BrainDump.exe process is still listed
    nsExec::Exec `"$SYSDIR\cmd.exe" /C "$SYSDIR\tasklist.exe" /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FO CSV /NH | "$SYSDIR\findstr.exe" /B /I /C:"$\"${APP_EXECUTABLE_FILENAME}$\""`
    Pop $R0
    IntOp $R1 $R1 + 1
    StrCmp $R0 0 0 bd_close_done
    IntCmp $R1 20 bd_close_done bd_close_loop bd_close_done
  bd_close_done:
!macroend
