cask "vibepaw" do
  arch arm: "aarch64", intel: "x64"

  version "1.9.11"
  sha256 arm:   "@MAC_ARM64_SHA256@",
         intel: "@MAC_INTEL_SHA256@"

  url "https://github.com/Arongjun/VibePaw/releases/download/v#{version}/VibePaw_#{version}_#{arch}.dmg",
      verified: "github.com/Arongjun/VibePaw/"
  name "VibePaw"
  desc "3D desktop pets, animated cursors and local AI task notifications"
  homepage "https://vibepaw.app/"

  auto_updates true

  app "VibePaw.app"

  postflight do
    bundle = "#{appdir}/VibePaw.app"
    system_command "/usr/bin/codesign",
                   args: ["--verify", "--deep", "--strict", "-R", '=identifier "com.arong.vibepaw"', bundle]
    attrs = system_command "/usr/bin/xattr", args: [bundle]
    if attrs.stdout.lines.map(&:strip).include?("com.apple.quarantine")
      system_command "/usr/bin/xattr", args: ["-d", "com.apple.quarantine", bundle]
    end
  end

  caveats <<~EOS
    VibePaw uses an ad hoc signature, not Apple notarization.
    This cask clears only the verified app bundle's quarantine attribute.
    如需全局键鼠互动，请在「系统设置 → 隐私与安全性 → 输入监控」中允许 VibePaw。
  EOS
end
