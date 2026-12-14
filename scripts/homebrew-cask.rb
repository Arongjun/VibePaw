# 由 finalize-latest-json.mjs 绑定已验证的构建摘要后输出 vibepaw.rb。
# Homebrew Tap Cask 模板（发布到 github.com/Arongjun/homebrew-tap 的 Casks/vibepaw.rb）
# 安装命令：brew install --cask arongjun/tap/vibepaw

cask "vibepaw" do
  version "1.9.4"

  on_arm do
    sha256 "@MAC_ARM64_SHA256@"
    url "https://github.com/Arongjun/VibePaw/releases/download/v#{version}/VibePaw_#{version}_aarch64.dmg"
  end
  on_intel do
    sha256 "@MAC_INTEL_SHA256@"
    url "https://github.com/Arongjun/VibePaw/releases/download/v#{version}/VibePaw_#{version}_x64.dmg"
  end

  name "VibePaw"
  desc "Lightweight 3D desktop keyboard & mouse pet, 17-state cursor studio & AI coding companion"
  homepage "https://vibepaw.app"

  auto_updates true
  depends_on macos: ">= :catalina"

  app "VibePaw.app"

  postflight do
    system_command "/usr/bin/xattr",
                   args: ["-cr", "#{appdir}/VibePaw.app"]
  end

  caveats <<~EOS
    首次启动请在「系统设置 → 隐私与安全性 → 输入监控」中开启 VibePaw。
    OBS overlay: copy your private browser-source URL from the pet menu.
    Built-in MCP Server: #{appdir}/VibePaw.app/Contents/MacOS/vibepaw --mcp
  EOS

  zap trash: [
    "~/Library/Application Support/com.arong.vibepaw",
    "~/Library/Caches/com.arong.vibepaw",
    "~/Library/Preferences/com.arong.vibepaw.plist",
    "~/Library/LaunchAgents/VibePaw.plist",
    "~/.config/vibepaw",
    "~/.vibepaw",
  ]
end
