; SPDX-License-Identifier: GPL-3.0-only
; Copyright (c) 2026 Arong (VibePaw) - https://github.com/Arongjun/VibePaw
;
; Recover cursor state before removing the binary, but never on in-place updates.
; The helper checks Explorer's actual user token and relaunches under it if needed.
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
    ClearErrors
    ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --restore-cursors-for-uninstall' $0
    ${If} ${Errors}
      StrCpy $0 1
    ${EndIf}
    ${If} $0 <> 0
      ; Keep .ani files that may still be referenced, and avoid deleting another profile.
      StrCpy $DeleteAppDataCheckboxState 0
      ${If} $0 = 2
        DetailPrint "VibePaw kept profile data to protect cursor files and other users' settings."
      ${Else}
        DetailPrint "VibePaw could not verify cursor recovery. Cursor data was kept."
        ${IfNot} ${Silent}
          MessageBox MB_OK|MB_ICONEXCLAMATION "VibePaw could not verify cursor recovery. Cursor files were kept. If needed, select your original scheme in Windows Mouse settings."
        ${EndIf}
      ${EndIf}
    ${EndIf}
    ClearErrors
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegValue HKLM "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
    DeleteRegValue HKLM "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${PRODUCTNAME}"
    ClearErrors
  ${EndIf}
!macroend
