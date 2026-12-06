# Windows 密码护盾桌面实测

在已登录、已解锁的 Windows x64 测试账号中运行。使用当前工作区编出的 VibePaw、WebView2 Runtime、Node.js 22 或更高版本、Microsoft Edge 和独立的 Electron 运行时。Edge 使用临时用户目录，Electron 只加载本地测试页。测试期间让三个临时窗口依次取得焦点。

先启动待测的 `vibepaw.exe`。保持普通隐私模式和手动护盾均为关闭状态，然后在测试包所在目录运行以下命令，按实际安装位置替换路径。

```powershell
node .\run.mjs "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" "C:\test-tools\electron\electron.exe" ".\vibepaw.exe"
```

脚本核对监听端口所属进程的路径，订阅真实 OBS 事件流。它依次打开 WinForms、Edge 和 Electron 的普通输入框与密码框。固定测试字符为 `7`，请勿在测试期间输入其他内容。输出只包含用例名称、字段类型、护盾状态和事件计数。

| 检查 | 通过条件 |
| --- | --- |
| 普通框基线 | 字段长度增加 1，收到一次按下和一次抬起 |
| 切入密码框后的首键 | 焦点切换后立即输入，字段长度增加 1，事件流中该键名出现 0 次 |
| 停留在密码框 | 字段长度增加 1，系统护盾已开启，带键名事件总数为 0 |
| 返回普通框 | 系统护盾解除，按下和抬起均恢复 |
| 手动开启后进出密码框 | 整个切换期间护盾保持开启，两个字段均能收到输入，带键名事件总数为 0 |
| 主动解除手动护盾 | 普通框再次收到输入，按下和抬起均恢复 |

只有看到三个窗口分别输出 `PASS` 并且进程退出码为 0，才能记录三项通过。失焦、输入未送达、事件流断开或超时都会导致本轮无法通过。

## 2026-12-06 Windows 真机结果

Windows 11（10.0.26200.0），VibePaw 1.6.0 x64，程序 SHA-256 为 `b91749f5dd1fc1703e91393890f625eb812cc16d866bcc48944fc8310699fb8f`。最终脚本在同一台电脑上连续两轮退出码均为 0。下表记录每次输入一个测试字符后真实 OBS 事件流中的计数。

| 测试窗口 | 密码框首键 / 后续键的键名数 | 返回普通框的按下 / 抬起 | 手动护盾进出密码框 | 手动关闭后的按下 / 抬起 |
| --- | --- | --- | --- | --- |
| WinForms TextBox | 0 / 0 | 1 / 1 | 持续开启，两个框均为 0 个键名 | 1 / 1 |
| Edge 158.0.4370.61 | 0 / 0 | 1 / 1 | 持续开启，两个框均为 0 个键名 | 1 / 1 |
| Electron 38.8.0 | 0 / 0 | 1 / 1 | 持续开启，两个框均为 0 个键名 | 1 / 1 |

早期调试中，远程终端曾占用前台，脚本因无法确认输入目标而中止。另有一次 Electron 窗口刚打开时普通框收到测试字符，OBS 收到按下但缺少抬起。该现象出现在进入密码框之前，最终两轮未复现，原因尚未确定。

## Windows 接续验证

从仓库根目录执行以下命令构建当前提交。启动新编译的程序，在独立的 Windows 测试账号中执行上面的桌面用例。

```powershell
npm ci
npm test
cargo build --locked --release --features tauri/custom-protocol --manifest-path src-tauri/Cargo.toml
.\src-tauri\target\release\vibepaw.exe
```

用例脚本位于 `tests/windows-privacy/run.mjs`。从仓库根目录运行时，将命令中的脚本和程序路径分别改为 `.\tests\windows-privacy\run.mjs`、`.\src-tauri\target\release\vibepaw.exe`。

优先复查 Electron 冷启动时普通框首个按键缺少抬起事件的现象。分别记录刚启动和窗口稳定后的按下、抬起计数，以及护盾和 SSE 连接状态。用这些结果区分 Windows 输入钩子、焦点识别和 OBS 传输三个环节。之前两轮通过对应上面记录的程序哈希；本次桥接改动需要用新构建在 Windows 上复验。
