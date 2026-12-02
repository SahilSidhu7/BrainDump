; BrainDump installer customisations (included by electron-builder via nsis.include).

; Before installing, close any BrainDump running from the install folder ($INSTDIR).
; Claude Desktop / Claude Code run BrainDump's MCP server from a separate per-version copy in
; %LOCALAPPDATA%\BrainDump\mcp-runtime (0.1.5+), so those connections are left running.
; Versions before 0.1.5 ran it from the install folder; those processes are closed here too,
; re-checking for up to ~10 seconds because Claude may restart them.
!macro customCheckAppRunning
  DetailPrint "Closing BrainDump..."
  nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$d = '$INSTDIR\'; for ($$i = 0; $$i -lt 20; $$i++) { $$p = @(Get-CimInstance Win32_Process | Where-Object { $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith($$d, [StringComparison]::OrdinalIgnoreCase) }); if ($$p.Count -eq 0) { exit 0 }; $$p | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }; Start-Sleep -Milliseconds 500 }; exit 1"`
  Pop $R0
  ; PowerShell missing or blocked: fall back to closing BrainDump.exe processes by name.
  StrCmp $R0 0 bd_close_done
    nsExec::Exec `"$SYSDIR\taskkill.exe" /F /T /IM "${APP_EXECUTABLE_FILENAME}" /FI "USERNAME eq %USERNAME%"`
    Pop $R0
    Sleep 1000
  bd_close_done:
!macroend
