; SnapOtter NSIS hooks (spec 5.3), written against tauri-bundler 2.10.4's
; installer.nsi (the bundler @tauri-apps/cli 2.12.4 ships).
;
; Tauri's uninstaller asks whether to delete the application data. The WSL
; distro holds the user's library, so it goes only when that box is ticked,
; and never during an updater run (/UPDATE) or a silent uninstall, where the
; box is never shown. These hooks only ever name the SnapOtter distro, and
; only call wsl.exe once the registry says WSL has a registered distro.
;
; The program and the data share %LOCALAPPDATA%\SnapOtter (a per-user
; install), so data is deleted by name, never with RMDir /r on $INSTDIR,
; which could be a folder the user picked. Tauri ends with RMDir "$INSTDIR"
; (no /r), which removes the folder only once nothing of ours is left in it.

Var SnapOtterWsl
Var SnapOtterRegistered
Var SnapOtterWslReady

!macro SNAPOTTER_FIND_WSL
  ; The installer is 32-bit, so $SYSDIR is SysWOW64, which has no wsl.exe.
  ${If} ${FileExists} "$WINDIR\Sysnative\wsl.exe"
    StrCpy $SnapOtterWsl "$WINDIR\Sysnative\wsl.exe"
  ${Else}
    StrCpy $SnapOtterWsl "$WINDIR\System32\wsl.exe"
  ${EndIf}
!macroend

; Sets $SnapOtterRegistered to 1 when this user has a distro named SnapOtter.
; WSL lists each registered distro as a GUID key under Lxss. Reading it first
; keeps wsl.exe from running at all on a machine without the distro, where an
; inbox wsl.exe can stop and offer to install WSL.
!macro SNAPOTTER_FIND_DISTRO
  StrCpy $SnapOtterRegistered 0
  StrCpy $R4 0
  ${Do}
    ClearErrors
    EnumRegKey $R5 HKCU "Software\Microsoft\Windows\CurrentVersion\Lxss" $R4
    ${If} ${Errors}
    ${OrIf} $R5 == ""
      ${Break}
    ${EndIf}
    ReadRegStr $R6 HKCU "Software\Microsoft\Windows\CurrentVersion\Lxss\$R5" "DistributionName"
    ${If} $R6 == "SnapOtter"
      StrCpy $SnapOtterRegistered 1
      ${Break}
    ${EndIf}
    IntOp $R4 $R4 + 1
  ${Loop}
!macroend

; Sets $SnapOtterWslReady to 1 when WSL has a registered distro for this user,
; which means wsl.exe can be called without the inbox stub offering to install
; WSL. Any distro counts, not just SnapOtter: a user who unregistered SnapOtter
; by hand may still have a runtime disk attached to the WSL VM.
!macro SNAPOTTER_FIND_WSL_READY
  StrCpy $SnapOtterWslReady 0
  ${If} $SnapOtterRegistered = 1
    StrCpy $SnapOtterWslReady 1
  ${Else}
    ClearErrors
    EnumRegKey $R5 HKCU "Software\Microsoft\Windows\CurrentVersion\Lxss" 0
    ${If} ${Errors}
    ${OrIf} $R5 == ""
      StrCpy $SnapOtterWslReady 0
    ${Else}
      StrCpy $SnapOtterWslReady 1
    ${EndIf}
  ${EndIf}
!macroend

; Detaches each runtime disk (runtimes\<ver>\runtime.vhdx) from the WSL VM,
; which keeps an attached file open, so RMDir can delete it. One path at a
; time and always the full path: a bare `wsl --unmount` would detach the
; user's own disks too, and a relative path is not found.
!macro SNAPOTTER_DETACH_DISKS
  ${If} $SnapOtterWslReady = 1
  ${AndIf} ${FileExists} "$SnapOtterWsl"
    ClearErrors
    FindFirst $R7 $R8 "$LOCALAPPDATA\SnapOtter\runtimes\*"
    ${DoUntil} ${Errors}
      ${If} $R8 != "."
      ${AndIf} $R8 != ".."
      ${AndIf} ${FileExists} "$LOCALAPPDATA\SnapOtter\runtimes\$R8\runtime.vhdx"
        nsExec::Exec '"$SnapOtterWsl" --unmount "$LOCALAPPDATA\SnapOtter\runtimes\$R8\runtime.vhdx"'
        Pop $0
      ${EndIf}
      FindNext $R7 $R8
    ${Loop}
    FindClose $R7
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
!macroend

!macro NSIS_HOOK_POSTINSTALL
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; Tauri runs this check right after the hook. Run it first as well, so a
  ; user who cancels at "close SnapOtter" leaves the runtime and data as they
  ; were. The second run finds nothing to close.
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"

  !insertmacro SNAPOTTER_FIND_WSL
  !insertmacro SNAPOTTER_FIND_DISTRO
  !insertmacro SNAPOTTER_FIND_WSL_READY
  ${If} $SnapOtterRegistered = 1
  ${AndIf} ${FileExists} "$SnapOtterWsl"
    ; Stop the runtime so no file in the app's data is in use.
    nsExec::Exec '"$SnapOtterWsl" --terminate SnapOtter'
    Pop $0
    ${If} $DeleteAppDataCheckboxState = 1
    ${AndIf} $UpdateMode <> 1
      ; Deletes the distro's VHDX too.
      nsExec::Exec '"$SnapOtterWsl" --unregister SnapOtter'
      Pop $0
    ${EndIf}
  ${EndIf}

  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    ; The shell's files (paths.rs) and the Windows backend's. wsl\ is empty
    ; once the distro is unregistered, or holds an orphaned VHDX when WSL
    ; itself was removed first.
    !insertmacro SNAPOTTER_DETACH_DISKS
    RMDir /r "$LOCALAPPDATA\SnapOtter\runtimes"
    RMDir /r "$LOCALAPPDATA\SnapOtter\wsl"
    RMDir /r "$LOCALAPPDATA\SnapOtter\downloads"
    RMDir /r "$LOCALAPPDATA\SnapOtter\logs"
    Delete "$LOCALAPPDATA\SnapOtter\shell.json"
    Delete "$LOCALAPPDATA\SnapOtter\shell.lock"
    Delete "$LOCALAPPDATA\SnapOtter\wsl-setup.json"
    Delete "$LOCALAPPDATA\SnapOtter\fleet-test-restart-requested"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
!macroend
