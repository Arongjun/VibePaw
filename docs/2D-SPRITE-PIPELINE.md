# VibePaw 2D Sprite-Rig 角色制作管线指南

VibePaw 现已将 **3D 模型角色（WebGL / Three.js）** 与 **2D 精绘角色（Sprite-Rig 序列帧）** 彻底解耦：

- **3D 管线**：`src/pet/live3d-*.js`（水豚噜噜、圣诞奶蛙、迪莫、乌萨奇、Hello Kitty、轻松熊、3D 小黑、工坊自定义宠）
- **2D 管线**：`src/pet/sprite2d-engine.js`（通用引擎）+ `src/assets/pets/<petId>/`（纯数据与图集资产目录）

未来制作任意新的 2D 精绘桌宠，**不需要重复写复杂的 Canvas 渲染代码**，只需按本规范产出资源目录并注册一条皮肤配置即可上线。

---

## 1. 标准目录结构

```text
src/assets/pets/<petId>/
├── rig.json              # 基础姿态尺寸、脚底锚点 (ax, ay) 与动态瞳孔椭圆区
├── anim.json             # 动作雪碧图规格 (sheets) 与分镜帧表 (clips)
├── stow.json             # 可选：收成球/变形与展开逐帧表
├── kbd65_keys.json       # 可选：65% 透视机械键盘键帽高亮坐标表
├── cat_sit.png           # 默认坐姿（原图）
├── cat_sit_blank.png     # 眼白空白版（运行时由引擎叠加动态追视黑瞳）
├── cat_sit_shut.png      # 闭眼版（眨眼瞬切）
├── cat_sleep.png         # 蜷睡定格
├── cat_held.png          # 拎起拖拽姿态（附 _blank / _shut）
├── kbd65.png             # 透视机械键盘底图
├── kbd65_caps.png        # 按下高亮键帽雪碧图
├── anim/*.png            # 动作雪碧图（打字双层、摸头、压扁、笑、惊讶、歪头、哈欠、睡觉链等）
├── stow/*.png            # 收起/展开逐帧图
├── cloud/*.png           # 云朵提醒插画（泡面、番茄、小歇、喝茶、闹钟等）
└── meal/*.png            # 干饭道具（盘子、煎蛋、茶杯）
```

配套语音与音效统一放在 `src/assets/sounds/` 下，**统一转码为 AAC `.m4a`（96kbps）** 以原生兼容 macOS WKWebView 与 Windows WebView2：

```bash
afconvert -f m4af -d aac -b 96000 input.ogg output.m4a
```

---

## 2. 四项核心技术要点

1. **脚底锚点对齐（Foot Anchor）**：
   - 所有姿态与雪碧图统一以角色两脚底中心 `(ax, ay)` 作为原点，不同画幅（如坐姿 `247×300`、打哈欠 `480×520`、睡觉 `360×192`）切换时角色脚底零跳动。
2. **动态瞳孔追视（Blank Eye Layer）**：
   - 美术只需多导出一张去掉黑瞳的 `*_blank.png`，在 `rig.json` 里标注左右眼椭圆 `(cx, cy, rx, ry, ang)` 和黑瞳半径 `pupil`，引擎会自动按椭圆裁剪并跟随全局鼠标平滑移动黑瞳。
3. **双层前景敲键（2-Layer Typing Composite）**：
   - `type_keys.png` 前半段（格 `0..21`）为键盘后方的角色全身，后半段（格 `22..43`）仅保留会盖在键盘与小黑球上面的前景猫爪像素；渲染顺序为 `本体 → kbd65 键盘 + 亮键帽 → 助威小跟班 → 前景爪层`，实现极其自然的真敲键遮挡感。
4. **半分辨率长动作省内存（`k` 缩放因子）**：
   - 帧数很多的长动画（如 192 帧 `sleepchain.png`、`pethand.png`）按 `1/k` 导出图集（`k = 2` 或 `2.5`），并在 `anim.json` 标注 `"k": 2`，引擎绘制时自动乘以 `k` 还原到标准坐姿像素空间，显存与安装包体积直降 75%。

---

## 3. 接入新 2D 角色的 3 步清单

1. 将资源目录放到 `src/assets/pets/<newId>/`；
2. 在 `src/pet/skins.js` 新增条目并设置 `renderType: "2d"` 与 `assetBase: "assets/pets/<newId>"`；
3. 在 `src/pet/live3d.js` 注册加载入口，复用 `Sprite2DAssetPack` 与 `SpriteClipPlayer` 即可自动进入菜单的 **2D 精绘** 分区。
