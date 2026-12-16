# SPDX-License-Identifier: GPL-3.0-only
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_REPOSITORY -ne 'Arongjun/VibePaw' -or $env:GITHUB_REF -ne 'refs/heads/qa/vibepaw-windows-final') { throw 'Only disposable QA runners are supported.' }
function Trial([int]$n,[int]$variant,[int]$saver) {
  $exe = @("stable","candidate","six")[$variant]
  $base = Join-Path $env:RUNNER_TEMP ("vp-isolated-{0}-{1}-{2}" -f $n,$variant,$saver)
  $settings = Join-Path $base '.config\vibepaw'
  $paths = @($settings,"$base\Local","$base\Roaming","$base\WebView2","$base\Temp")
  New-Item -ItemType Directory -Path $paths -ErrorAction Stop | Out-Null
  @{enabled=$true;targetFlakes=340;snowOnWindows=$true;snowOnDock=$true;saveBattery=[bool]$saver;autoBatterySaver=$false;audioEnabled=$false;interactiveMode=$false;autoClear=$false;garlandsEnabled=$false;christmasTreesEnabled=$false} | ConvertTo-Json -Compress | Set-Content "$settings\snow-scene.json" -Encoding utf8NoBOM
  '{"enabled":false,"noticeAcked":true}' | Set-Content "$settings\presence.json" -Encoding utf8NoBOM
  $pi = [Diagnostics.ProcessStartInfo]::new()
  $pi.FileName = (Resolve-Path '.\measure.exe').Path
  $pi.UseShellExecute = $false
  foreach ($arg in @((Resolve-Path ".\$exe.exe").Path,$n,$variant,$saver)) { $pi.ArgumentList.Add([string]$arg) }
  foreach ($k in @($pi.Environment.Keys)) {
    if ($k -match '(?i)TOKEN|CREDENTIAL|SECRET|PASSWORD|KEY|AUTH_|^ACTIONS_|^GIT_CONFIG') { [void]$pi.Environment.Remove($k) }
  }
  $isolated=@{
    USERPROFILE=$base; HOME=$base; LOCALAPPDATA="$base\Local"; APPDATA="$base\Roaming"; TEMP="$base\Temp"; TMP="$base\Temp"
    WEBVIEW2_USER_DATA_FOLDER="$base\WebView2"; WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--disable-background-networking --proxy-server=127.0.0.1:1 --proxy-bypass-list=*.localhost;localhost;127.0.0.1'
    VP_ISOLATED_RUN='1'; HTTP_PROXY='http://127.0.0.1:1'; HTTPS_PROXY='http://127.0.0.1:1'; NO_PROXY='localhost,127.0.0.1'
  }
  foreach ($k in $isolated.Keys) { $pi.Environment[$k]=$isolated[$k] }
  Write-Host "trial=$n version=$exe saver=$saver"
  $p=[Diagnostics.Process]::Start($pi)
  if (-not $p.WaitForExit(100000)) { $p.Kill($true); throw "Test timeout" }
  if ($p.ExitCode -ne 0) { throw "No valid result: $exe trial $n code $($p.ExitCode)" }
}
# Counterbalance startup/order effects. Never run both overlays simultaneously.
foreach ($n in 1..5) {
  $first=$n % 2
  Trial $n $first 0
  Trial $n (1-$first) 0
}
Trial 6 0 1
Trial 6 1 1

