# SPDX-License-Identifier: GPL-3.0-only
param([Parameter(Mandatory)][string]$App)
$ErrorActionPreference='Stop'
$sha='3d9af3c6884c0a9cb26031f8a2d2384855899db4'
if($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_REPOSITORY -ne 'Arongjun/VibePaw' -or
   $env:GITHUB_REF -ne 'refs/heads/qa/vibe-1.9.10-edge-native' -or $env:GITHUB_ACTIONS -ne 'true') {throw 'Disposable repository QA only; do not run on a personal desktop.'}
$absolute=(Resolve-Path -LiteralPath $App).Path
$temp=(Resolve-Path -LiteralPath $env:RUNNER_TEMP).Path.TrimEnd('\')+'\'
if(-not $absolute.StartsWith($temp,[StringComparison]::OrdinalIgnoreCase) -or [IO.Path]::GetFileName($absolute) -ine 'vibepaw.exe'){throw 'App must be an installed executable under disposable runner temp.'}
if((git -C candidate rev-parse HEAD) -ne $sha){throw 'Unexpected tested source'}
$desk=(& "$PSScriptRoot\probe.ps1" | Where-Object {$_ -is [string]}) | ConvertFrom-Json
if(-not $desk.interactiveDesktopCandidate){throw 'NATIVE_NOT_RUN: no active interactive input desktop'}
if(Get-Process VibePaw -ErrorAction SilentlyContinue){throw 'Existing VibePaw process; refusing to inject input'}
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class EdgeInput {
    [StructLayout(LayoutKind.Sequential)] public struct Point { public int X,Y; }
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int L,T,R,B; }
    [StructLayout(LayoutKind.Sequential)] struct Mouse { public int dx,dy; public uint data,flags,time; public UIntPtr extra; }
    [StructLayout(LayoutKind.Explicit)] struct Data { [FieldOffset(0)] public Mouse m; }
    [StructLayout(LayoutKind.Sequential)] struct Input { public uint kind; public Data u; }
    [StructLayout(LayoutKind.Sequential)] struct MonitorInfo { public int size;public Rect screen,work; public uint flags; }
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern int GetSystemMetrics(int kind);
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h,uint flags);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out Rect r);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point p);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out Point p);
    [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h,uint mode);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern bool GetMonitorInfo(IntPtr h, ref MonitorInfo info);
    [DllImport("user32.dll", SetLastError=true)] static extern uint SendInput(uint count, ref Input data, int size);
    public static Rect Work(IntPtr h) {
        var m=new MonitorInfo{size=Marshal.SizeOf(typeof(MonitorInfo))};
        if(!GetMonitorInfo(MonitorFromWindow(h,2),ref m)) throw new Exception("GetMonitorInfo failed");
        return m.work;
    }
    public static IntPtr RootAt(int x,int y) { return GetAncestor(WindowFromPoint(new Point{X=x,Y=y}),2); }
    public static bool Send(int x,int y,uint flag) {
        var i=new Input{kind=0};
        i.u.m=new Mouse{
            dx=(int)Math.Round(((double)x-GetSystemMetrics(76))*65535/Math.Max(1,GetSystemMetrics(78)-1)),
            dy=(int)Math.Round(((double)y-GetSystemMetrics(77))*65535/Math.Max(1,GetSystemMetrics(79)-1)),
            flags=flag|0xc001};
        return SendInput(1,ref i,Marshal.SizeOf(typeof(Input)))==1;
    }
}
'@
[void][EdgeInput]::SetProcessDpiAwarenessContext([IntPtr](-4))
function Read-State {
    $raw=& node "$PSScriptRoot\observe.mjs" $script:port 2>$null
    if($LASTEXITCODE -ne 0){throw 'WebView2 viewport/state not observable'}
    return ($raw | ConvertFrom-Json)
}
function Bounds {
    $r=[EdgeInput+Rect]::new()
    if(-not [EdgeInput]::GetWindowRect($script:hwnd,[ref]$r)){throw 'Production HWND not available'}
    return $r
}
function Find-Target {
    $r=Bounds
    $first=[Math]::Max($script:work.L+8,$r.L+65)
    $last=[Math]::Min($script:work.R-9,$r.R-65)
    $best=$null; $bestDist=[double]::PositiveInfinity
    for($y=$r.T+115;$y -lt [Math]::Min($r.T+345,$script:work.B-12);$y+=12) {
      for($x=$first;$x -lt $last;$x+=12) {
        # Moving in first lets the shipped per-pixel native hit test refresh. Only target the candidate HWND.
        $d=[Math]::Abs($x-($first+$last)/2)+[Math]::Abs($y-($r.T+235))
        if($d -gt $bestDist){continue}
        if([EdgeInput]::RootAt($x,$y) -eq $script:hwnd) { $best=@($x,$y);$bestDist=$d }
      }
    }
    if($best){return $best}
    # Window ignore follows the last sampled pointer, so probe a short, bounded central list.
    foreach($fy in @(0.38,0.32,0.43,0.25)) {
      $y=[Math]::Min($script:work.B-12,[int]($r.T+($r.B-$r.T)*$fy))
      foreach($fx in @(0.5,0.38,0.62,0.22,0.78)) {
        $x=[int]($first+($last-$first)*$fx)
        [void][EdgeInput]::Send($x,$y,0); Start-Sleep -Milliseconds 145
        if([EdgeInput]::RootAt($x,$y) -eq $script:hwnd){return @($x,$y)}
      }
    }
    throw 'Visible production pet cannot be acquired through native hit testing'
}
function Drag([int]$toX,[bool]$inward=$false) {
    $p=Find-Target
    if($inward) { $toX=$p[0]+$toX }
    $y=$p[1]; $x=$p[0]; $checkedEnd=$x
    if($toX -le $script:work.L -or $toX -ge $script:work.R){throw 'Gesture outside bounded test screen'}
    if(-not [EdgeInput]::Send($x,$y,0)){throw 'OS pointer move rejected'}
    Start-Sleep -Milliseconds 180
    if([EdgeInput]::RootAt($x,$y) -ne $script:hwnd){throw 'Candidate did not own actual press point'}
    if(-not [EdgeInput]::Send($x,$y,2)){throw 'OS left down rejected'}
    try {
      Start-Sleep -Milliseconds 360
      if([EdgeInput]::GetAsyncKeyState(1) -ge 0){throw 'OS left did not stay held'}
      foreach($i in 1..20) {
        $checkedEnd=[int]($x+($toX-$x)*$i/20)
        if(-not [EdgeInput]::Send($checkedEnd,$y,0)){throw 'OS drag move rejected'}
        Start-Sleep -Milliseconds 35
      }
      $cursor=[EdgeInput+Point]::new()
      if(-not [EdgeInput]::GetCursorPos([ref]$cursor) -or [Math]::Abs($cursor.X-$toX) -gt 3){throw 'Actual OS cursor did not reach endpoint'}
      $held=Bounds
      if($inward){$detached=Read-State;if($detached.pose -or $detached.clip){throw 'Face still clipped before inward release'}}
    } finally {
      if(-not [EdgeInput]::Send($checkedEnd,$y,4)){throw 'OS left up rejected'}
    }
    Start-Sleep -Milliseconds 950
    if([EdgeInput]::GetAsyncKeyState(1) -lt 0){throw 'OS left release not observed'}
    $after=Bounds
    if([Math]::Abs($after.L-$held.L)-gt 6 -or [Math]::Abs($after.T-$held.T)-gt 6){throw 'Window moved after release'}
    return @{startX=$x;endX=$toX;windowX=$after.L;heldFrom=$held.L;upVerified=$true}
}
$root=Join-Path $env:RUNNER_TEMP ('vp-edge-profile-'+[guid]::NewGuid().ToString('n'))
$settings=Join-Path $root '.config\vibepaw'
foreach($path in @($settings,"$root\Local","$root\Roaming","$root\WebView2","$root\Temp")){New-Item -ItemType Directory -Path $path -Force|Out-Null}
'{"enabled":false,"noticeAcked":true}' | Set-Content "$settings\presence.json" -Encoding utf8NoBOM
'{"enabled":false}' | Set-Content "$settings\snow-scene.json" -Encoding utf8NoBOM
$portFinder=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0);$portFinder.Start();$script:port=$portFinder.LocalEndpoint.Port;$portFinder.Stop()
$psInfo=[Diagnostics.ProcessStartInfo]::new($absolute);$psInfo.UseShellExecute=$false
foreach($k in @($psInfo.Environment.Keys)){if($k -match '(?i)TOKEN|CREDENTIAL|SECRET|PASSWORD|KEY|AUTH_|^ACTIONS_|^GIT_CONFIG'){[void]$psInfo.Environment.Remove($k)}}
$vars=@{USERPROFILE=$root;HOME=$root;LOCALAPPDATA="$root\Local";APPDATA="$root\Roaming";TEMP="$root\Temp";TMP="$root\Temp";WEBVIEW2_USER_DATA_FOLDER="$root\WebView2";WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-address=127.0.0.1 --remote-debugging-port=$script:port --disable-background-networking --proxy-server=127.0.0.1:1 --proxy-bypass-list=*.localhost;localhost;127.0.0.1";HTTP_PROXY='http://127.0.0.1:1';HTTPS_PROXY='http://127.0.0.1:1';NO_PROXY='localhost,127.0.0.1'}
foreach($k in $vars.Keys){$psInfo.Environment[$k]=$vars[$k]}
$proc=$null
$old=[EdgeInput+Point]::new();[void][EdgeInput]::GetCursorPos([ref]$old)
try {
    $proc=[Diagnostics.Process]::Start($psInfo)
    $initial=$null
    foreach($i in 1..30) {
      Start-Sleep -Milliseconds 750
      $proc.Refresh()
      if($proc.HasExited){throw 'Installed candidate exited'}
      if($proc.MainWindowHandle -ne [IntPtr]::Zero) {
        try {$initial=Read-State;break} catch {}
      }
    }
    if(-not $initial){throw 'NATIVE_NOT_RUN: installed WebView2 UI or observation never ready'}
    $script:hwnd=$proc.MainWindowHandle
    $script:work=[EdgeInput]::Work($script:hwnd)
    $dpi=[EdgeInput]::GetDpiForWindow($script:hwnd)
    if($dpi-ne 96 -or [EdgeInput]::GetSystemMetrics(80)-ne 1){throw 'NATIVE_NOT_RUN: harness scope is one 100% screen only'}
    if($initial.pose -or $initial.clip){throw 'Not starting from normal released pose'}
    $wv=@($proc | ForEach-Object {
      Get-CimInstance Win32_Process -Filter "Name = 'msedgewebview2.exe'" | Where-Object {$_.CommandLine -like "*$root*"}
    })
    if(-not $wv){throw 'Installed app has no isolated msedgewebview2 process'}
    $log=[ordered]@{source=$sha; appSha=(Get-FileHash -LiteralPath $absolute -Algorithm SHA256).Hash; webview2=$true; dpi=$dpi; screens=1; workWidth=$work.R-$work.L; workHeight=$work.B-$work.T; initial=$initial; input='Win32 SendInput, not human/DOM'; physicalMultiMonitor='NOT_RUN'}
    $log.left=Drag ($work.L+8)
    $log.leftState=Read-State
    if(-not $log.leftState.pose -or -not $log.leftState.left -or -not $log.leftState.clip){throw ('Left automatic peek not verified: '+($log|ConvertTo-Json -Depth 8 -Compress))}
    $log.inwardFromLeft=Drag 171 $true
    $log.inwardLeftState=Read-State
    if($log.inwardLeftState.pose -or $log.inwardLeftState.clip){throw 'Left release re-cropped or re-docked'}
    $log.right=Drag ($work.R-9)
    $log.rightState=Read-State
    if(-not $log.rightState.pose -or -not $log.rightState.right -or -not $log.rightState.clip){throw ('Right automatic peek not verified: '+($log|ConvertTo-Json -Depth 8 -Compress))}
    $log.inwardFromRight=Drag -171 $true
    $log.inwardRightState=Read-State
    if($log.inwardRightState.pose -or $log.inwardRightState.clip){throw 'Right release re-cropped or re-docked'}
    $log.nativeGesture='PASS'
    $log | ConvertTo-Json -Depth 8 -Compress
} finally {
    if([EdgeInput]::GetAsyncKeyState(1) -lt 0){[void][EdgeInput]::Send($old.X,$old.Y,4)}
    else{[void][EdgeInput]::Send($old.X,$old.Y,0)}
    if($proc -and -not $proc.HasExited){$proc.Kill($true);[void]$proc.WaitForExit(5000)}
    Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
}
