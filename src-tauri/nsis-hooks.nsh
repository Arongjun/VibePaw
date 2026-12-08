; SPDX-License-Identifier: GPL-3.0-only
; Copyright (c) 2026 Arong (VibePaw) - https://github.com/Arongjun/VibePaw
;
; Remove VibePaw autostart registry entries on full uninstall while preserving
; user autostart settings during in-place updates ($UpdateMode = 1).

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${PRODUCTNAME}"
    DeleteRegValue HKLM "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
    DeleteRegValue HKLM "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${PRODUCTNAME}"
    ClearErrors
  ${EndIf}
!macroend
