# SPDX-License-Identifier: GPL-3.0-only
# Read only: no pointer movement, input hooks, window focus, install, elevation or networking.
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'This probe only runs on Windows.' }
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class VibePawDeskProbe {
    [DllImport("user32.dll")] private static extern IntPtr GetProcessWindowStation();
    [DllImport("user32.dll")] private static extern IntPtr GetThreadDesktop(uint id);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("user32.dll", SetLastError=true)] private static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint desiredAccess);
    [DllImport("user32.dll")] private static extern bool CloseDesktop(IntPtr handle);
    [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern bool GetUserObjectInformationW(IntPtr handle, int index, StringBuilder result, int bytes, out int needed);
    [DllImport("wtsapi32.dll", EntryPoint="WTSQuerySessionInformationW", SetLastError=true)]
    private static extern bool WtsQuery(IntPtr server, int id, int kind, out IntPtr result, out int count);
    [DllImport("wtsapi32.dll", EntryPoint="WTSFreeMemory")] private static extern void FreeWts(IntPtr result);
    private static string Name(IntPtr handle) {
        if (handle == IntPtr.Zero) return null;
        var name = new StringBuilder(256); int needed;
        return GetUserObjectInformationW(handle, 2 /* UOI_NAME */, name, name.Capacity*2, out needed)
            ? name.ToString() : null;
    }
    public static int SessionState(int id) {
        IntPtr result; int bytes;
        if (!WtsQuery(IntPtr.Zero, id, 8 /* WTSConnectState */, out result, out bytes)) return -1;
        try { return bytes >= 4 ? Marshal.ReadInt32(result) : -1; }
        finally { FreeWts(result); }
    }
    public static string Station() { return Name(GetProcessWindowStation()); }
    public static string Current() { return Name(GetThreadDesktop(GetCurrentThreadId())); }
    public static string Input() {
        var desktop = OpenInputDesktop(0, false, 0x1 /* DESKTOP_READOBJECTS */);
        if (desktop == IntPtr.Zero) return null;
        try { return Name(desktop); }
        finally { CloseDesktop(desktop); }
    }
}
'@
$id = [Diagnostics.Process]::GetCurrentProcess().SessionId
$state = [VibePawDeskProbe]::SessionState($id)
$station = [VibePawDeskProbe]::Station()
$current = [VibePawDeskProbe]::Current()
$inputName = [VibePawDeskProbe]::Input()
$available = [Environment]::UserInteractive -and $id -ne 0 -and $state -eq 0 -and
    $station -ieq 'WinSta0' -and $current -ieq 'Default' -and $inputName -ieq $current
[ordered]@{
    interactiveDesktopCandidate = [bool]$available
    sessionId = $id
    sessionState = $state
    windowStation = $station
    processDesktop = $current
    currentInputDesktop = $inputName
    nativeGesture = 'NOT_RUN'
} | ConvertTo-Json -Compress
if (-not $available) { Write-Warning 'Active input desktop unavailable or unproven. Do not claim native gesture coverage.' }
