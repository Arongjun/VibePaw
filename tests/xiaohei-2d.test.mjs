import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createXiaohei2DLive, createXiaoheiLive } from "../src/pet/live2d-xiaohei.js";
import { SKINS, SKINS_2D, SKINS_3D, getSkinRenderType } from "../src/pet/skins.js";
import { Sprite2DAssetPack, compileAnimClip, compileStowClip, resolveKbd65KeyId } from "../src/pet/sprite2d-engine.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function mockContext() {
  return new Proxy({}, {
    get(target, key) {
      if (!(key in target)) target[key] = () => {};
      return target[key];
    },
    set(target, key, value) {
      target[key] = value;
      return true;
    },
  });
}

function mockCanvas() {
  const context = mockContext();
  return { clientWidth: 560, clientHeight: 520, width: 0, height: 0, getContext: () => context };
}

test("独立 2D 小黑实现遵守 live 适配器契约", () => {
  const live = createXiaohei2DLive(mockCanvas());
  assert.equal(live.id, "xiaohei2d");
  assert.equal(live.renderer, "canvas2d-rig");
  assert.equal(live.hitTest(280, 150)?.part, "head");
  assert.equal(live.hitTest(100, 450)?.part, "desk");
  assert.ok(live.visiblePetBounds().right > live.visiblePetBounds().left);
  assert.ok(live.visibleHeadBounds().bottom > live.visibleHeadBounds().top);
  const t = performance.now();
  assert.equal(live.frame({ now: t, showKeyboard: true }), false);
  const strike = live.press("a");
  assert.equal(strike.side, "L");
  assert.ok(strike.point);
  assert.equal(live.frame({ now: t + 40, showKeyboard: true }), false);
  assert.equal(live.stats().frames, 2);
  const hitVersion = live.hitVersion;
  live.frame({ now: t + 80, showKeyboard: false, peekSide: "left" });
  assert.ok(live.hitVersion > hitVersion);
  live.poke("head", 1, 2);
  assert.equal(live.moodState().strike > 0, true);
  live.release("a");
  live.dispose();
  assert.equal(live.frame({ now: t + 100 }), false);
});

test("2D/3D 角色管线严格分区，且小黑 2D 精灵资产清单完整无缺图", () => {
  assert.equal(getSkinRenderType("xiaohei2d"), "2d");
  assert.equal(getSkinRenderType("capybara"), "3d");
  assert.equal(SKINS_2D.map((s) => s.id).includes("xiaohei2d"), true);
  assert.equal(SKINS_3D.map((s) => s.id).includes("xiaohei2d"), false);
  assert.equal(SKINS_2D.length + SKINS_3D.length, SKINS.length);

  const assetDir = path.join(ROOT, "src/assets/pets/xiaohei");
  const rig = JSON.parse(fs.readFileSync(path.join(assetDir, "rig.json"), "utf8"));
  const anim = JSON.parse(fs.readFileSync(path.join(assetDir, "anim.json"), "utf8"));
  const stow = JSON.parse(fs.readFileSync(path.join(assetDir, "stow.json"), "utf8"));
  const hdPack = JSON.parse(fs.readFileSync(path.join(assetDir, "hd-pack.json"), "utf8"));
  const hdSet = new Set(hdPack.files);
  assert.equal(hdSet.size, 35, "35 张 100% 原始无损大图归入高清扩展包");
  assert.ok(rig.cat_sit && rig.cat_sit.eyes.length === 2);
  assert.ok(fs.existsSync(path.join(assetDir, "cat_sit.png")));
  assert.ok(fs.existsSync(path.join(assetDir, "cat_sit_blank.png")));
  assert.ok(fs.existsSync(path.join(assetDir, "kbd65.png")));

  // 核心动作剪辑要么随包内置于磁盘，要么登记在 SHA-256 校验的高清扩展包清单中，零遗漏
  for (const clip of ["body_smile", "surprise_body", "body_tilt", "body_yawn", "body_hum", "body_wind", "sleep_in", "wake", "eat", "eat_end", "body_hxout", "body_hxin"]) {
    const frames = compileAnimClip(anim, clip);
    assert.ok(Array.isArray(frames) && frames.length > 0, `clip ${clip} compiles`);
    for (const f of frames) {
      const sh = anim.sheets[f.sheet];
      const available = sh && (fs.existsSync(path.join(assetDir, sh.file)) || hdSet.has(sh.file));
      assert.ok(available, `missing sheet ${sh?.file} for ${clip}`);
    }
  }
  for (const branch of ["A", "B"]) {
    const frames = compileStowClip(stow, branch);
    assert.ok(frames.length > 5);
    for (const f of frames) {
      assert.ok(fs.existsSync(path.join(assetDir, f.file)), `missing stow frame ${f.file}`);
    }
  }
  assert.equal(resolveKbd65KeyId("ret"), "Enter");
  assert.equal(resolveKbd65KeyId("space"), "Space");
  assert.equal(resolveKbd65KeyId("a"), "A");
});

test("2D 小黑支持收成球防连点、撸猫手充能弹小黑球与全套动作状态机", () => {
  let popped = 0;
  const live = createXiaoheiLive(mockCanvas(), { onPopHeixiu: () => { popped += 1; } });
  assert.equal(live.toggleCompact(1000), true);
  assert.equal(live.toggleCompact(1200), true, "0.6s 内防连点不回弹");
  assert.equal(live.toggleCompact(1700), false, "超过 0.6s 正常展开");

  assert.equal(live.setHandMode(true), true);
  live.handPointerDown({ x: 280, y: 240 }, 2000);
  live.handPointerMove({ x: 310, y: 240 });
  const up = live.handPointerUp(3100);
  assert.equal(up.poppedHeixiu, true);
  assert.equal(popped, 1);
  live.setHandMode(false);

  assert.equal(live.triggerAction("sleep", 3500), true);
  assert.equal(live.triggerAction("wake", 4000), true);
  assert.equal(live.triggerAction("wind", 4200), true);
  assert.equal(live.triggerAction("eat", 4400), true);
  assert.equal(live.triggerAction("hum", 4600), true);
  assert.equal(live.triggerAction("yawn", 4800), true);
  assert.equal(live.triggerAction("tea", 5000), true);
  assert.equal(live.triggerAction("lookback", 5200), true);
  assert.equal(live.triggerAction("bored", 5400), true);
  assert.equal(live.triggerAction("peek_pose", 5500), true);
  assert.equal(live.triggerAction("back", 5550), true);
  assert.equal(live.triggerAction("earflickL", 5580), true);
  assert.equal(live.triggerAction("walk", 5620), true);
  assert.equal(live.triggerAction("run", 5660), true);
  assert.equal(live.triggerAction("entrance", 5700), true);
  live.dispose();
});

test("拎绳拖拽、划水 360° 出场、散步奔跑、和弦砸键、全 15 张高阶图集与大设置中心完整接入", () => {
  const assetDir = path.join(ROOT, "src/assets/pets/xiaohei");
  const anim = JSON.parse(fs.readFileSync(path.join(assetDir, "anim.json"), "utf8"));
  const hdPack = JSON.parse(fs.readFileSync(path.join(assetDir, "hd-pack.json"), "utf8"));
  const hdSet = new Set(hdPack.files);
  const rustHdSrc = fs.readFileSync(path.join(ROOT, "src-tauri/src/hd_assets.rs"), "utf8");
  assert.ok(rustHdSrc.includes(hdPack.archiveSha256), "Rust 编译期硬编码整包 SHA-256 与 hd-pack.json 一致");
  for (const rel of hdPack.files) {
    assert.equal(fs.existsSync(path.join(assetDir, rel)), false, `${rel} 已剥离出主安装包`);
    assert.ok(rustHdSrc.includes(`"${rel}"`), `Rust 白名单包含 ${rel}`);
  }
  for (const shKey of [
    "lift_W", "lift_S1", "lift_S2", "lift_S3", "lift_S4", "lift_L", "lift_D",
    "boot_swim", "body_tea_a", "body_tea_b", "body_tea_c", "body_lookback",
    "body_earflickL", "body_peek", "body_back", "walk", "run",
    "bored", "bored2_lie", "bored2_loop", "bored2_close", "bored2_listen", "bored2_stretch",
    "qbubble", "face", "eyelid", "type_chord", "type_tv_heads",
  ]) {
    const sh = anim.sheets[shKey];
    const available = sh && (fs.existsSync(path.join(assetDir, sh.file)) || hdSet.has(sh.file));
    assert.ok(available, `missing anim sheet ${shKey}`);
  }
  for (const clip of ["body_tea", "body_lookback", "body_earflickL", "body_peek", "body_back", "walk_start", "walk_loop", "walk_stop", "run_start", "run", "run_stop"]) {
    const frames = compileAnimClip(anim, clip);
    assert.ok(Array.isArray(frames) && frames.length > 0, `clip ${clip} compiles`);
  }
  for (const variant of ["loop", "close", "stretch", "listen"]) {
    const frames = compileAnimClip(anim, "daze_body", { variant });
    assert.ok(Array.isArray(frames) && frames.length > 20, `daze_body variant ${variant} compiles`);
  }

  // 精选纯猫与风景壁纸全部就绪（含缩略图）
  const wpDir = path.join(ROOT, "src/assets/ui/wallpapers");
  for (const name of ["grass_cat.jpg", "firefly_forest.jpg", "beach_cat.jpg", "lake_fishing.jpg", "rain_umbrella.jpg", "moon_tower.jpg"]) {
    assert.ok(fs.existsSync(path.join(wpDir, name)), `missing wallpaper ${name}`);
    assert.ok(fs.existsSync(path.join(wpDir, "thumbs", name)), `missing wallpaper thumb ${name}`);
  }

  // 毛玻璃大设置中心严格遵守 CSP、零 innerHTML、零原生弹窗与最小权限
  const scHtml = fs.readFileSync(path.join(ROOT, "src/settings-center.html"), "utf8");
  const scJs = fs.readFileSync(path.join(ROOT, "src/settings-center.js"), "utf8");
  const scCap = JSON.parse(fs.readFileSync(path.join(ROOT, "src-tauri/capabilities/settings-center.json"), "utf8"));
  assert.match(scHtml, /Content-Security-Policy/);
  assert.doesNotMatch(scJs, /\binnerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b/);
  assert.doesNotMatch(scJs, /\b(?:alert|confirm|prompt)\s*\(/);
  assert.deepEqual(scCap.windows, ["settings-center"]);

  // 大设置页与指针工坊均采用「隐藏建窗 → 首屏渲染解码完成后显窗 + 兜底定时器」零闪烁机制
  const libRs = fs.readFileSync(path.join(ROOT, "src-tauri/src/lib.rs"), "utf8");
  const cursorRs = fs.readFileSync(path.join(ROOT, "src-tauri/src/cursor_theme.rs"), "utf8");
  const csJs = fs.readFileSync(path.join(ROOT, "src/cursor-studio.js"), "utf8");
  assert.match(libRs, /fn reveal_settings_center\b/);
  assert.match(scJs, /invoke\("reveal_settings_center"\)/);
  assert.match(cursorRs, /pub fn reveal_cursor_studio\b/);
  assert.match(cursorRs, /\.visible\(false\)/);
  assert.match(csJs, /invoke\("reveal_cursor_studio"\)/);
});

test("Sprite2DAssetPack LRU 自动回收非核心大图并保护常驻核心图", () => {
  const pack = new Sprite2DAssetPack("assets/pets/xiaohei");
  const coreImg = { src: "cat_sit.png", complete: true, naturalWidth: 247 };
  const big1 = { src: "anim/boot_swim.png", complete: true, naturalWidth: 3328 };
  const big2 = { src: "anim/body_tea_c.png", complete: true, naturalWidth: 7360 };
  const big3 = { src: "anim/sleepchain.png", complete: true, naturalWidth: 5000 };
  pack.pinned.add("cat_sit.png");
  pack.images.set("cat_sit.png", coreImg);
  pack.images.set("anim/boot_swim.png", big1);
  pack.images.set("anim/body_tea_c.png", big2);
  pack.images.set("anim/sleepchain.png", big3);
  pack.lastUsedAt.set("cat_sit.png", 1000);
  pack.lastUsedAt.set("anim/boot_swim.png", 1000);
  pack.lastUsedAt.set("anim/body_tea_c.png", 49000);
  pack.lastUsedAt.set("anim/sleepchain.png", 50000);

  pack.evictIdle({ maxDynamic: 1, idleMs: 45000, now: 51000 });
  assert.equal(pack.images.has("cat_sit.png"), true, "核心常驻图永不被驱逐");
  assert.equal(pack.images.has("anim/boot_swim.png"), false, "超 45s 闲置大图被释放");
  assert.equal(big1.src, "", "被驱逐图像置空 src 释放显存");
  assert.equal(pack.images.has("anim/body_tea_c.png"), false, "超 LRU 上限最旧动态图被释放");
  assert.equal(pack.images.has("anim/sleepchain.png"), true, "最新使用的动态图保留");
});
