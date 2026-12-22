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
Var SnapOtterRemoveWsl

; Tauri's NSIS template gives every bundle.fileAssociations extension an
; APP_ASSOCIATE call. It ignores rank (so Alternate still overwrites the
; per-user default handler), and its APP_UNASSOCIATE writes an empty default
; and leaves the <Class>_backup value and a new .ext key behind. The hooks
; below record the baseline before Tauri writes, put the real default back
; during install and offer the ProgID through OpenWithProgids, then restore
; the baseline and remove Tauri's backup values on uninstall.
!define SNAPOTTER_ASSOC_KEY "Software\SnapOtter\InstallerFileAssoc"
!define SNAPOTTER_CLASSES "Software\Classes"

Var SnapOtterAssocIndex
Var SnapOtterAssocName
Var SnapOtterAssocChar
Var SnapOtterAssocPresent
Var SnapOtterAssocOwp
Var SnapOtterAssocFlags
Var SnapOtterAssocDefault
Var SnapOtterAssocProgId
Var SnapOtterAssocCommand
Var SnapOtterAssocExpected
Var SnapOtterAssocValueIndex
Var SnapOtterAssocValueName
Var SnapOtterAssocSubIndex
Var SnapOtterAssocSubName
Var SnapOtterAssocSuffix
Var SnapOtterAssocBackupName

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

; Sets $SnapOtterWslReady to 1 when wsl.exe can be called safely without the
; inbox stub offering to install WSL. Any registered distro counts, not just
; SnapOtter, and so does a WSL installation with no distro left: after a manual
; `wsl --unregister SnapOtter`, Lxss has no distro keys, yet the WSL VM may
; still hold the last runtime disk attached and RMDir then fails on it.
!macro SNAPOTTER_FIND_WSL_READY
  StrCpy $SnapOtterWslReady 0
  ${If} $SnapOtterRegistered = 1
    StrCpy $SnapOtterWslReady 1
  ${Else}
    ClearErrors
    EnumRegKey $R5 HKCU "Software\Microsoft\Windows\CurrentVersion\Lxss" 0
    ${If} ${Errors}
      StrCpy $R5 ""
    ${EndIf}
    ${If} $R5 != ""
      StrCpy $SnapOtterWslReady 1
    ${Else}
      ; Independent of registered distros: the Store WSL service, the inbox
      ; WSL service, or WSL's own per-user registry values. None of these
      ; exist on a machine that never installed WSL, so its inbox stub is
      ; never invoked.
      ReadRegStr $R6 HKLM "SYSTEM\CurrentControlSet\Services\WslService" "ImagePath"
      ${If} $R6 == ""
        ReadRegStr $R6 HKLM "SYSTEM\CurrentControlSet\Services\LxssManager" "ImagePath"
      ${EndIf}
      ${If} $R6 == ""
        ReadRegStr $R6 HKCU "Software\Microsoft\Windows\CurrentVersion\Lxss" "DefaultVersion"
      ${EndIf}
      ${If} $R6 != ""
        StrCpy $SnapOtterWslReady 1
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

; Detaches each runtime disk (runtimes\<ver>\runtime.vhdx) from the WSL VM,
; which keeps an attached file open, so RMDir can delete it. Runs for any
; leftover runtime disk whenever WSL is installed, even with no distro
; registered. One path at a time and always the full path: a bare
; `wsl --unmount` would detach the user's own disks too, and a relative path
; is not found.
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
  ; Snapshot the extension keys and default values before Tauri writes its
  ; file associations. A value under Baseline holds two flags: whether the
  ; default value existed, and whether OpenWithProgids already existed.
  ; The first install keeps the snapshot across upgrades.
  ReadRegStr $SnapOtterAssocFlags HKCU "${SNAPOTTER_ASSOC_KEY}" "Version"
  StrCmp $SnapOtterAssocFlags "1" SnapOtterPreDone
  DeleteRegKey HKCU "${SNAPOTTER_ASSOC_KEY}"
  WriteRegStr HKCU "${SNAPOTTER_ASSOC_KEY}" "Version" "1"
  StrCpy $SnapOtterAssocIndex 0
SnapOtterPreLoop:
  ClearErrors
  EnumRegKey $SnapOtterAssocName HKCU "${SNAPOTTER_CLASSES}" $SnapOtterAssocIndex
  IfErrors SnapOtterPreDone
  StrCmp $SnapOtterAssocName "" SnapOtterPreDone
  StrCpy $SnapOtterAssocChar $SnapOtterAssocName 1
  StrCmp $SnapOtterAssocChar "." 0 SnapOtterPreNext
  StrCpy $SnapOtterAssocPresent 0
  StrCpy $SnapOtterAssocValueIndex 0
SnapOtterPreValueLoop:
  ClearErrors
  EnumRegValue $SnapOtterAssocValueName HKCU "${SNAPOTTER_CLASSES}\$SnapOtterAssocName" $SnapOtterAssocValueIndex
  IfErrors SnapOtterPreValueDone
  StrCmp $SnapOtterAssocValueName "" 0 SnapOtterPreValueNext
  StrCpy $SnapOtterAssocPresent 1
  Goto SnapOtterPreValueDone
SnapOtterPreValueNext:
  IntOp $SnapOtterAssocValueIndex $SnapOtterAssocValueIndex + 1
  Goto SnapOtterPreValueLoop
SnapOtterPreValueDone:
  StrCpy $SnapOtterAssocOwp 0
  StrCpy $SnapOtterAssocSubIndex 0
SnapOtterPreSubLoop:
  ClearErrors
  EnumRegKey $SnapOtterAssocSubName HKCU "${SNAPOTTER_CLASSES}\$SnapOtterAssocName" $SnapOtterAssocSubIndex
  IfErrors SnapOtterPreSubDone
  StrCmp $SnapOtterAssocSubName "" SnapOtterPreSubDone
  StrCmp $SnapOtterAssocSubName "OpenWithProgids" 0 SnapOtterPreSubNext
  StrCpy $SnapOtterAssocOwp 1
  Goto SnapOtterPreSubDone
SnapOtterPreSubNext:
  IntOp $SnapOtterAssocSubIndex $SnapOtterAssocSubIndex + 1
  Goto SnapOtterPreSubLoop
SnapOtterPreSubDone:
  StrCpy $SnapOtterAssocFlags "$SnapOtterAssocPresent$SnapOtterAssocOwp"
  WriteRegStr HKCU "${SNAPOTTER_ASSOC_KEY}\Baseline" "$SnapOtterAssocName" "$SnapOtterAssocFlags"
  StrCmp $SnapOtterAssocPresent "1" 0 SnapOtterPreNext
  ReadRegStr $SnapOtterAssocDefault HKCU "${SNAPOTTER_CLASSES}\$SnapOtterAssocName" ""
  WriteRegStr HKCU "${SNAPOTTER_ASSOC_KEY}\BaselineDefault" "$SnapOtterAssocName" "$SnapOtterAssocDefault"
SnapOtterPreNext:
  IntOp $SnapOtterAssocIndex $SnapOtterAssocIndex + 1
  Goto SnapOtterPreLoop
SnapOtterPreDone:
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Tauri's uninstaller runs MUI_UNGETLANGUAGE, which shows an "Installer
  ; Language" dialog when this value is missing. Save the installer's chosen
  ; language so the uninstaller opens straight on its own page.
  WriteRegStr HKCU "${MANUPRODUCTKEY}" "Installer Language" $LANGUAGE

  ; Tauri's APP_ASSOCIATE made every extension default to its new class
  ; even though the config says rank Alternate. Put each baseline default
  ; back, list the class under OpenWithProgids instead, and drop the backup
  ; value Tauri wrote. The cleanup list remembers what to undo.
  StrCpy $SnapOtterAssocExpected "$\"$INSTDIR\snapotter-desktop.exe$\" $\"%1$\""
  StrCpy $SnapOtterAssocIndex 0
SnapOtterPostLoop:
  ClearErrors
  EnumRegKey $SnapOtterAssocName HKCU "${SNAPOTTER_CLASSES}" $SnapOtterAssocIndex
  IfErrors SnapOtterPostDone
  StrCmp $SnapOtterAssocName "" SnapOtterPostDone
  StrCpy $SnapOtterAssocChar $SnapOtterAssocName 1
  StrCmp $SnapOtterAssocChar "." 0 SnapOtterPostNext
  ReadRegStr $SnapOtterAssocProgId HKCU "${SNAPOTTER_CLASSES}\$SnapOtterAssocName" ""
  StrCmp $SnapOtterAssocProgId "" SnapOtterPostNext
  ReadRegStr $SnapOtterAssocCommand HKCU "${SNAPOTTER_CLASSES}\$SnapOtterAssocProgId\shell\open\command" ""
  StrCmp $SnapOtterAssocCommand $SnapOtterAssocExpected 0 SnapOtterPostNext
  WriteRegStr HKCU "${SNAPOTTER_ASSOC_KEY}\Touched" "$SnapOtterAssocName" "$SnapOtterAssocProgId"
  ReadRegStr $SnapOtterAssocFlags HKCU "${SNAPOTTER_ASSOC_KEY}\Baseline" "$SnapOtterAssocName"
  StrCpy $SnapOtterAssocPresent $SnapOtterAssocFlags 1
  StrCmp $SnapOtterAssocPresent "1" 0 SnapOtterPostNoDefault
  ReadRegStr $SnapOtterAssocDefault HKCU "${SNAPOTTER_ASSOC_KEY}\BaselineDefault" "$SnapOtterAssocName"
  WriteRegStr HKCU "${SNAPOTTER_CLASSES}\$SnapOtterAssocName" "" "$SnapOtterAssocDefault"
  Goto SnapOtterPostDefaultDone
SnapOtterPostNoDefault:
  DeleteRegValue HKCU "${SNAPOTTER_CLASSES}\$SnapOtterAssocName" ""
SnapOtterPostDefaultDone:
  StrCpy $SnapOtterAssocSuffix "_backup"
  StrCpy $SnapOtterAssocBackupName "$SnapOtterAssocProgId$SnapOtterAssocSuffix"
  DeleteRegValue HKCU "${SNAPOTTER_CLASSES}\$SnapOtterAssocName" "$SnapOtterAssocBackupName"
  WriteRegStr HKCU "${SNAPOTTER_CLASSES}\$SnapOtterAssocName\OpenWithProgids" "$SnapOtterAssocProgId" ""
SnapOtterPostNext:
  IntOp $SnapOtterAssocIndex $SnapOtterAssocIndex + 1
  Goto SnapOtterPostLoop
SnapOtterPostDone:
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; Tauri runs this check right after the hook. Run it first as well, so a
  ; user who cancels at "close SnapOtter" leaves the runtime and data as they
  ; were. The second run finds nothing to close.
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"

  !insertmacro SNAPOTTER_FIND_WSL
  !insertmacro SNAPOTTER_FIND_DISTRO
  !insertmacro SNAPOTTER_FIND_WSL_READY
  StrCpy $SnapOtterRemoveWsl 1
  ${If} $SnapOtterRegistered = 1
  ${AndIf} ${FileExists} "$SnapOtterWsl"
    ; Stop the runtime so no file in the app's data is in use.
    nsExec::Exec '"$SnapOtterWsl" --terminate SnapOtter'
    Pop $0
    ${If} $DeleteAppDataCheckboxState = 1
    ${AndIf} $UpdateMode <> 1
      ; Deletes the distro's VHDX too, but only if WSL actually dropped the
      ; distro: deleting the folder while it is still registered would leave
      ; WSL pointing at a missing disk. Check the registry again on failure.
      nsExec::Exec '"$SnapOtterWsl" --unregister SnapOtter'
      Pop $0
      ${If} $0 != 0
        !insertmacro SNAPOTTER_FIND_DISTRO
        ${If} $SnapOtterRegistered = 1
          StrCpy $SnapOtterRemoveWsl 0
        ${EndIf}
      ${EndIf}
    ${EndIf}
  ${EndIf}

  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    ; The shell's files (paths.rs), the Windows backend's, and WebView2's
    ; user data folder. wsl\ is empty once the distro is unregistered, or
    ; holds an orphaned VHDX when WSL itself was removed first.
    ${If} $SnapOtterRemoveWsl = 1
      !insertmacro SNAPOTTER_DETACH_DISKS
      RMDir /r "$LOCALAPPDATA\SnapOtter\runtimes"
      RMDir /r "$LOCALAPPDATA\SnapOtter\wsl"
    ${Else}
      ; Keep the registered distro's disk and tell the user how to finish.
      IfSilent SnapOtterWslKept
      MessageBox MB_OK|MB_ICONEXCLAMATION "SnapOtter could not remove the SnapOtter WSL distribution, so its disk was kept. Run wsl --unregister SnapOtter in PowerShell, then delete %LOCALAPPDATA%\SnapOtter."
      SnapOtterWslKept:
    ${EndIf}
    RMDir /r "$LOCALAPPDATA\SnapOtter\downloads"
    RMDir /r "$LOCALAPPDATA\SnapOtter\logs"
    RMDir /r "$LOCALAPPDATA\SnapOtter\reports"
    Delete "$LOCALAPPDATA\SnapOtter\analytics-choice.json"
    Delete "$LOCALAPPDATA\SnapOtter\shell.json"
    Delete "$LOCALAPPDATA\SnapOtter\shell.json.damaged*"
    Delete "$LOCALAPPDATA\SnapOtter\shell.lock"
    Delete "$LOCALAPPDATA\SnapOtter\wsl-setup.json"
    Delete "$LOCALAPPDATA\SnapOtter\webview-cleanup"
    Delete "$LOCALAPPDATA\SnapOtter\pending-telemetry.json"
    Delete "$LOCALAPPDATA\SnapOtter\pending-update"
    Delete "$LOCALAPPDATA\SnapOtter\fleet-test-restart-requested"
    RMDir /r "$LOCALAPPDATA\com.snapotter.desktop"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Restore every extension Tauri's APP_ASSOCIATE changed. Its APP_UNASSOCIATE
  ; already wrote an empty default for a missing baseline and left the
  ; <Class>_backup value, so rebuild the default from our snapshot, drop our
  ; OpenWithProgids value, and delete .ext keys that did not exist before.
  ReadRegStr $SnapOtterAssocFlags HKCU "${SNAPOTTER_ASSOC_KEY}" "Version"
  StrCmp $SnapOtterAssocFlags "1" 0 SnapOtterUnDone
  StrCpy $SnapOtterAssocSuffix "_backup"
  StrCpy $SnapOtterAssocValueIndex 0
SnapOtterUnLoop:
  ClearErrors
  EnumRegValue $SnapOtterAssocName HKCU "${SNAPOTTER_ASSOC_KEY}\Touched" $SnapOtterAssocValueIndex
  IfErrors SnapOtterUnDone
  StrCmp $SnapOtterAssocName "" SnapOtterUnDone
  ReadRegStr $SnapOtterAssocProgId HKCU "${SNAPOTTER_ASSOC_KEY}\Touched" "$SnapOtterAssocName"
  ReadRegStr $SnapOtterAssocFlags HKCU "${SNAPOTTER_ASSOC_KEY}\Baseline" "$SnapOtterAssocName"
  StrCmp $SnapOtterAssocFlags "" SnapOtterUnAbsentFlags
  StrCpy $SnapOtterAssocPresent $SnapOtterAssocFlags 1
  StrCpy $SnapOtterAssocOwp $SnapOtterAssocFlags 1 1
  Goto SnapOtterUnFlagsDone
SnapOtterUnAbsentFlags:
  StrCpy $SnapOtterAssocPresent 0
  StrCpy $SnapOtterAssocOwp 0
SnapOtterUnFlagsDone:
  StrCmp $SnapOtterAssocPresent "1" 0 SnapOtterUnRemoveDefault
  ReadRegStr $SnapOtterAssocDefault HKCU "${SNAPOTTER_ASSOC_KEY}\BaselineDefault" "$SnapOtterAssocName"
  WriteRegStr HKCU "${SNAPOTTER_CLASSES}\$SnapOtterAssocName" "" "$SnapOtterAssocDefault"
  Goto SnapOtterUnDefaultDone
SnapOtterUnRemoveDefault:
  DeleteRegValue HKCU "${SNAPOTTER_CLASSES}\$SnapOtterAssocName" ""
SnapOtterUnDefaultDone:
  StrCpy $SnapOtterAssocBackupName "$SnapOtterAssocProgId$SnapOtterAssocSuffix"
  DeleteRegValue HKCU "${SNAPOTTER_CLASSES}\$SnapOtterAssocName" "$SnapOtterAssocBackupName"
  DeleteRegValue HKCU "${SNAPOTTER_CLASSES}\$SnapOtterAssocName\OpenWithProgids" "$SnapOtterAssocProgId"
  StrCmp $SnapOtterAssocOwp "0" 0 SnapOtterUnKeepOwp
  DeleteRegKey /ifempty HKCU "${SNAPOTTER_CLASSES}\$SnapOtterAssocName\OpenWithProgids"
SnapOtterUnKeepOwp:
  StrCmp $SnapOtterAssocFlags "" 0 SnapOtterUnKeepExt
  DeleteRegKey /ifempty HKCU "${SNAPOTTER_CLASSES}\$SnapOtterAssocName"
SnapOtterUnKeepExt:
  IntOp $SnapOtterAssocValueIndex $SnapOtterAssocValueIndex + 1
  Goto SnapOtterUnLoop
SnapOtterUnDone:
  DeleteRegKey HKCU "${SNAPOTTER_ASSOC_KEY}"
  DeleteRegKey /ifempty HKCU "Software\SnapOtter"

  ; Tauri removes the program, shortcuts and registry keys before this hook.
  ; A custom install folder (/D=...) is not the data root, so nothing else
  ; removes %LOCALAPPDATA%\SnapOtter once our files there are gone. RMDir
  ; without /r only takes the folder when it is empty, so kept data stays.
  RMDir "$LOCALAPPDATA\SnapOtter"
!macroend
