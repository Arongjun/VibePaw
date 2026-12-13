; SPDX-License-Identifier: GPL-3.0-only
; Copyright (c) 2026 Arong (VibePaw) - https://github.com/Arongjun/VibePaw
;
; Recover cursor state before removing the binary, but never on in-place updates.
Var InteractiveProfileVerified

; Do not even launch the installed binary under an elevated or unknown
; installer token. The Rust parent and child independently verify the full
; interactive identity before dispatch and before touching user data.
!macro VibePawCheckMediumInstallerToken
  StrCpy $0 2
  System::Call 'KERNEL32::GetCurrentProcess() p .r1'
  System::Call 'ADVAPI32::OpenProcessToken(p r1, i 8, *p .r2) i .r1'
  ${If} $1 <> 0
    ; TokenElevation = 20; TokenElevationType = 18; TokenIntegrityLevel = 25.
    System::Call 'ADVAPI32::GetTokenInformation(p r2, i 20, *i .r3, i 4, *i .r4) i .r1'
    ${If} $1 <> 0
    ${AndIf} $4 = 4
    ${AndIf} $3 = 0
      System::Call 'ADVAPI32::GetTokenInformation(p r2, i 18, *i .r3, i 4, *i .r4) i .r1'
      ${If} $1 <> 0
      ${AndIf} $4 = 4
        ${If} $3 = 1
        ${OrIf} $3 = 3
          System::Alloc 256
          Pop $5
          ${If} $5 P<> 0
            System::Call 'ADVAPI32::GetTokenInformation(p r2, i 25, p r5, i 256, *i .r4) i .r1'
            ${If} $1 <> 0
            ${AndIf} $4 >= 16
              ; The first member of TOKEN_MANDATORY_LABEL is the SID pointer.
              System::Call '*$5(p .r6)'
              System::Call 'ADVAPI32::IsWellKnownSid(p r6, i 67) i .r1' ; WinMediumLabelSid
              ${If} $1 <> 0
                StrCpy $0 0
              ${EndIf}
            ${EndIf}
            System::Free $5
          ${EndIf}
        ${EndIf}
      ${EndIf}
    ${EndIf}
    System::Call 'KERNEL32::CloseHandle(p r2)'
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  StrCpy $InteractiveProfileVerified 0
  ${If} $UpdateMode <> 1
    !insertmacro VibePawCheckMediumInstallerToken
    ${If} $0 = 0
      !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
      ClearErrors
      ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --restore-cursors-for-uninstall' $0
      ${If} ${Errors}
        StrCpy $0 1
      ${EndIf}
    ${EndIf}
    ${If} $0 = 0
      StrCpy $InteractiveProfileVerified 1
    ${Else}
      ; Keep .ani files that may still be referenced, and avoid deleting another profile.
      StrCpy $DeleteAppDataCheckboxState 0
      ${If} $0 = 2
        DetailPrint "VibePaw kept profile data to protect cursor files and other users' settings."
      ${Else}
        DetailPrint "VibePaw could not verify cursor recovery. Cursor data was kept."
        ${IfNot} ${Silent}
        ${AndIf} $PassiveMode <> 1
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
