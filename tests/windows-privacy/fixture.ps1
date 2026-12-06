# SPDX-License-Identifier: GPL-3.0-only
param(
    [ValidateSet("Native", "Driver", "ReleaseAfterCrash")] [string]$Action,
    [ValidatePattern("^VPTest-[a-f0-9]{16}$")] [string]$Tag
)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
if ($Action -eq "Native") {
    $form = New-Object Windows.Forms.Form
    $form.StartPosition = "CenterScreen"
    $form.TopMost = $true
    $form.Text = "$Tag/plain/0/0"
    $form.Width = 440
    $form.Height = 180
    $plain = New-Object Windows.Forms.TextBox
    $secret = New-Object Windows.Forms.TextBox
    $secret.UseSystemPasswordChar = $true
    $plain.SetBounds(20, 20, 350, 30)
    $secret.SetBounds(20, 70, 350, 30)
    $plain.TabIndex = 0
    $secret.TabIndex = 1
    $form.Controls.AddRange(@($plain, $secret))
    $script:plainUps = 0
    $update = {
        $fieldName = if ($secret.Focused) { "secret" } else { "plain" }
        $form.Text = "$Tag/$fieldName/$($plain.TextLength)/$($secret.TextLength)/$script:plainUps"
    }
    $plain.Add_KeyUp({ if ($_.KeyCode -eq [Windows.Forms.Keys]::D7) { $script:plainUps++; & $update } })
    foreach ($box in @($plain, $secret)) {
        $box.Add_GotFocus($update)
        $box.Add_TextChanged($update)
    }
    $form.Add_Shown({ $form.Activate(); [void]$plain.Focus(); & $update })
    [Windows.Forms.Application]::Run($form)
    exit
}
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class FixtureWindow {
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int left, top, right, bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct Point { public int x, y; }
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window, uint flag);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern void mouse_event(uint flags, int x, int y, uint data, UIntPtr extra);
    [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    public static void ActivateVisibleCaption(IntPtr window) {
        Rect r;
        Point previous;
        if (window == IntPtr.Zero || window == GetForegroundWindow() ||
            !GetWindowRect(window, out r) || !GetCursorPos(out previous)) return;
        Point caption = new Point { x = r.left + (r.right - r.left) / 3, y = r.top + 14 };
        if (GetAncestor(WindowFromPoint(caption), 2) != window) return;
        if (!SetCursorPos(caption.x, caption.y)) return;
        try {
            if (GetAncestor(WindowFromPoint(caption), 2) == window) {
                mouse_event(2, 0, 0, 0, UIntPtr.Zero);
                mouse_event(4, 0, 0, 0, UIntPtr.Zero);
            }
        } finally { SetCursorPos(previous.x, previous.y); }
    }
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int size);
}
"@
if ($Action -eq "ReleaseAfterCrash") {
    [FixtureWindow]::keybd_event(0x37, 0, 2, [UIntPtr]::Zero)
    exit
}
function Invoke-FixtureAction([string]$Action, [string]$Field) {
    $text = New-Object Text.StringBuilder 256
    [void][FixtureWindow]::GetWindowText([FixtureWindow]::GetForegroundWindow(), $text, 256)
    if ($Action -eq "Activate" -and $text.ToString() -notlike "*$Tag/*") {
        $window = Get-Process | Where-Object { $_.MainWindowTitle -like "*$Tag/*" } | Select-Object -First 1
        if ($window) {
            $shell = New-Object -ComObject WScript.Shell
            [void]$shell.AppActivate($window.Id)
            [FixtureWindow]::ActivateVisibleCaption($window.MainWindowHandle)
        }
    }
    $text = New-Object Text.StringBuilder 256
    [void][FixtureWindow]::GetWindowText([FixtureWindow]::GetForegroundWindow(), $text, 256)
    if (($text.ToString() -replace '\p{Cf}', '') -notmatch "^$Tag/((?:plain|secret)/\d+/\d+(?:/\d+)*)\b") {
        if ($Action -in @("Title", "Activate")) { return "waiting" }
        throw "Test fixture lost foreground focus"
    }
    $status = $Matches[1]
    $role = $status.Split('/')[0]
    if ($Action -in @("Title", "Activate")) {
        Write-Output $status
    } elseif ($role -ne $Field) {
        throw "Unexpected test field"
    } elseif ($Action -eq "Hold") {
        if ($script:holding) { throw "Test key already held" }
        $script:holding = $true
        [FixtureWindow]::keybd_event(0x37, 0, 0, [UIntPtr]::Zero)
    } elseif ($Action -eq "Release") {
        if (-not $script:holding) { throw "Test key was not held" }
        [FixtureWindow]::keybd_event(0x37, 0, 2, [UIntPtr]::Zero)
        $script:holding = $false
    } elseif ($Action -eq "Tab" -or $Action -eq "TabProbe") {
        [Windows.Forms.SendKeys]::SendWait("{TAB}")
        if ($Action -eq "TabProbe") {
            $timer = [Diagnostics.Stopwatch]::StartNew()
            do {
                [void]$text.Clear()
                [void][FixtureWindow]::GetWindowText([FixtureWindow]::GetForegroundWindow(), $text, 256)
                if (($text.ToString() -replace '\p{Cf}', '') -match "^$Tag/secret/") {
                    [Windows.Forms.SendKeys]::SendWait("7")
                    return
                }
                Start-Sleep -Milliseconds 5
            } while ($timer.ElapsedMilliseconds -lt 1000)
            throw "Password field did not receive focus"
        }
    } else {
        [Windows.Forms.SendKeys]::SendWait("7")
    }
}

$script:holding = $false
try {
    while ($null -ne ($line = [Console]::ReadLine())) {
        try {
            if ($line -notmatch '^(Activate|Title|Tab|TabProbe|Probe|Hold|Release) (plain|secret)$') {
                throw "Invalid fixture command"
            }
            $result = Invoke-FixtureAction $Matches[1] $Matches[2]
            [Console]::WriteLine("OK $result")
        } catch {
            [Console]::WriteLine("FAIL $($_.Exception.Message)")
        }
    }
} finally {
    if ($script:holding) { [FixtureWindow]::keybd_event(0x37, 0, 2, [UIntPtr]::Zero) }
}
