// SPDX-License-Identifier: GPL-3.0-only
// VibePaw — Shared high-craft cursor geometry, themes & paw-grip primitives

export const INTEGRATED_HOTSPOTS = {
  normal: { hotX: 10, hotY: 8 },
  help: { hotX: 10, hotY: 8 },
  working: { hotX: 10, hotY: 8 },
  busy: { hotX: 64, hotY: 64 },
  precision: { hotX: 38, hotY: 44 },
  text: { hotX: 30, hotY: 60 },
  handwriting: { hotX: 10, hotY: 10 },
  unavailable: { hotX: 38, hotY: 44 },
  vertical: { hotX: 30, hotY: 62 },
  horizontal: { hotX: 64, hotY: 86 },
  diagonal1: { hotX: 38, hotY: 44 },
  diagonal2: { hotX: 38, hotY: 44 },
  move: { hotX: 38, hotY: 44 },
  alternate: { hotX: 34, hotY: 14 },
  link: { hotX: 32, hotY: 12 },
  pin: { hotX: 10, hotY: 8 },
  person: { hotX: 10, hotY: 8 },
};

const stickerBuffers = new Map();

function makeOffscreenCanvas(w, h) {
  if (typeof document !== "undefined" && document.createElement) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  }
  if (typeof OffscreenCanvas !== "undefined") {
    return new OffscreenCanvas(w, h);
  }
  return null;
}

function getStickerBuffer(sizePx) {
  const key = Math.max(16, Math.round(sizePx));
  let buf = stickerBuffers.get(key);
  if (!buf) {
    const scene = makeOffscreenCanvas(key, key);
    if (!scene) return null;
    buf = {
      size: key,
      scene,
      sctx: scene.getContext("2d", { alpha: true }),
    };
    stickerBuffers.set(key, buf);
  }
  return buf;
}

/**
 * Straight-alpha cursor frame. Fully transparent texels are forced to RGB 0
 * so macOS and Windows bilinear cursor scaling cannot pull a white matte out
 * of empty pixels. Opaque and partial pixels, including interior white
 * highlights, are copied unchanged. This does not dilate a white outline.
 * @param {Uint8ClampedArray} src
 * @param {number} size
 * @returns {Uint8ClampedArray}
 */
export function composeCursorFrame(src, size) {
  const n = Math.max(0, size | 0) * Math.max(0, size | 0) * 4;
  const len = n > 0 && n <= src.length ? n : src.length - (src.length % 4);
  const out = new Uint8ClampedArray(len);
  for (let i = 0; i < len; i += 4) {
    const a = src[i + 3];
    if (a === 0) {
      out[i] = 0;
      out[i + 1] = 0;
      out[i + 2] = 0;
      out[i + 3] = 0;
    } else {
      out[i] = src[i];
      out[i + 1] = src[i + 1];
      out[i + 2] = src[i + 2];
      out[i + 3] = a;
    }
  }
  return out;
}

/**
 * One frame of the eight-frame system cursor. `phase` is omitted during live
 * studio play, so the 60fps preview stays event-driven. `scale` is the canvas
 * scale applied after the hotspot. `y` travels `targetPt` peak-to-peak at 48px;
 * `x` is a smaller cosine so frame 0 and frame 4 cannot match.
 */
export function nativeLoop(phase, scale, targetPt) {
  if (typeof phase !== "number" || !Number.isFinite(phase)) return null;
  const p = ((phase % 1) + 1) % 1;
  const frame = (Math.round(p * 8) + 8) % 8;
  const s = Math.sin(Math.PI * 2 * p);
  const c = Math.cos(Math.PI * 2 * p);
  const unit = (48 / 128) * (scale > 0 ? scale : 1);
  const amp = (targetPt / 2) / unit;
  return { frame, blink: frame === 6, s, c, y: s * amp, x: c * amp * 0.16 };
}

/**
 * Paints a 128×128 cursor scene into [0, sizePx] without disturbing the
 * caller's transform. The old vinyl dilation stamped a white silhouette at
 * 24 fractional offsets and then drew the scene over that opaque white pad.
 * Anti-aliased ink was baked into pale opaque pixels, and the stamps left a
 * thick white halo. The character art, ink contour, and hotspot stay as drawn.
 * `whiteColor` is accepted so existing call sites stay stable; it is not painted.
 */
export function renderStickerFrame(ctx, sizePx, drawSceneFn, _whiteColor = "#FFFFFF") {
  const buf = getStickerBuffer(sizePx);
  if (!buf || !buf.sctx) {
    ctx.save();
    ctx.clearRect(0, 0, sizePx, sizePx);
    const s = sizePx / 128;
    ctx.scale(s, s);
    drawSceneFn(ctx);
    ctx.restore();
    return;
  }

  const { size, scene, sctx } = buf;
  const scale = size / 128;

  sctx.save();
  sctx.setTransform(1, 0, 0, 1, 0, 0);
  sctx.clearRect(0, 0, size, size);
  sctx.scale(scale, scale);
  sctx.lineCap = "round";
  sctx.lineJoin = "round";
  drawSceneFn(sctx);
  sctx.restore();

  const img = sctx.getImageData(0, 0, size, size);
  img.data.set(composeCursorFrame(img.data, size));
  sctx.putImageData(img, 0, 0);

  ctx.save();
  ctx.clearRect(0, 0, sizePx, sizePx);
  ctx.drawImage(scene, 0, 0, sizePx, sizePx);
  ctx.restore();
}

export function roundedRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function makeLinearGrad(ctx, x0, y0, x1, y1, theme) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, theme.top);
  g.addColorStop(0.55, theme.mid);
  g.addColorStop(1, theme.bot);
  return g;
}

export function drawCharmMini(ctx, theme, cx, cy, scale = 1, rot = 0) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rot);
  ctx.scale(scale, scale);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  const charm = theme.charm || "star";
  if (charm === "tangerine") {
    ctx.fillStyle = theme.accent;
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = 1.9;
    ctx.beginPath();
    ctx.ellipse(0, 1, 5.2, 4.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = theme.accentHi || "#FFC954";
    ctx.beginPath();
    ctx.ellipse(-1.4, -0.4, 2.0, 1.3, -0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#5FB03D";
    ctx.beginPath();
    ctx.ellipse(1.6, -3.5, 2.8, 1.5, -0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (charm === "honey") {
    ctx.fillStyle = theme.accent;
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = 1.9;
    ctx.beginPath();
    ctx.roundRect(-4.8, -3.2, 9.6, 8.2, 3.6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = theme.accentHi || "#FFE875";
    ctx.beginPath();
    ctx.roundRect(-5.2, -4.6, 10.4, 3.0, 1.4);
    ctx.fill();
    ctx.stroke();
  } else if (charm === "bow") {
    const bowFill = theme.bowRed || theme.accent;
    ctx.fillStyle = bowFill;
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.ellipse(-3.6, 0, 3.2, 2.6, 0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(3.6, 0, 3.2, 2.6, -0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 2.0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (charm === "gift") {
    const moss = theme.giftMoss || "#6B8E3D";
    const cream = theme.fur || "#F5EBDE";
    const ribbon = theme.accent || "#C83E32";
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = 1.8;
    ctx.fillStyle = moss;
    ctx.beginPath();
    ctx.roundRect(-4.8, -2.4, 9.6, 7.6, 1.6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = cream;
    ctx.fillRect(-1.1, -2.0, 2.2, 6.8);
    ctx.fillStyle = ribbon;
    ctx.beginPath();
    ctx.ellipse(-2.4, -3.6, 2.4, 1.6, 0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(2.4, -3.6, 2.4, 1.6, -0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else {
    drawThemedStar(ctx, 0, 0, 5.2, 0, theme.sparkle || theme.accentHi || "#FFE35A", theme.ink);
  }
  ctx.restore();
}

/**
 * Tiny Santa hat: crimson felt cone, puffy cream brim and a pom-pom that
 * swings with `sway`. Brim center sits at (x, y); the cone droops right.
 */
export function drawMiniSantaHat(ctx, theme, x, y, scale = 1, rot = 0, sway = 0) {
  const red = theme.hatRed || theme.accent || "#B51F22";
  const fur = theme.fur || "#F5EBDE";
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(scale, scale);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const tipX = 8.5 + sway * 2.4;
  const tipY = -13.5 + Math.abs(sway) * 0.8;

  ctx.fillStyle = red;
  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(-7.4, -1.5);
  ctx.bezierCurveTo(-6.4, -10.5, 1.2, -15.6, tipX, tipY);
  ctx.bezierCurveTo(5.6, -9.6, 6.6, -5.0, 7.4, -1.5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = 6.6;
  ctx.beginPath();
  ctx.moveTo(-7.6, 0);
  ctx.quadraticCurveTo(0, -2.6, 7.6, 0);
  ctx.stroke();
  ctx.strokeStyle = fur;
  ctx.lineWidth = 4.2;
  ctx.stroke();

  ctx.fillStyle = fur;
  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = 1.9;
  ctx.beginPath();
  ctx.arc(tipX, tipY, 3.0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

export function drawThemedStar(ctx, x, y, r, rot, fill = "#FFE35A", ink = "#4E2F1D") {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const rad = i % 2 === 0 ? r : r * 0.42;
    const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
    if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
    else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.7;
  ctx.stroke();
  ctx.restore();
}

export function drawThemedTicks(ctx, x, y, rot, color = "#FF7B9C", scale = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(scale, scale);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.6;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(0, -10);
  ctx.lineTo(0, -4);
  ctx.moveTo(-7, -7);
  ctx.lineTo(-3.5, -3);
  ctx.moveTo(7, -7);
  ctx.lineTo(3.5, -3);
  ctx.stroke();
  ctx.restore();
}

export function drawThemedHeart(ctx, x, y, r, alpha = 1, fill = "#FF7B9C", ink = "#4E2F1D") {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.moveTo(0, r * 0.85);
  ctx.bezierCurveTo(-r * 1.15, r * 0.15, -r * 1.1, -r * 0.85, 0, -r * 0.3);
  ctx.bezierCurveTo(r * 1.1, -r * 0.85, r * 1.15, r * 0.15, 0, r * 0.85);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.restore();
}

/**
 * Chunky themed pointer arrow with exact sharpest tip at (tipX, tipY).
 * Body extends down-right cleanly so paws can wrap the stem or right shoulder
 * without touching the hotspot at (tipX, tipY).
 */
function getThemeStyle(theme) {
  return theme?.style || "citrus";
}

function inkWidth(theme, base) {
  return getThemeStyle(theme) === "comic" ? base + 0.35 : base;
}

function drawStyleStud(ctx, theme, cx, cy, scale = 1) {
  const style = getThemeStyle(theme);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  if (style === "sakura") {
    const bowFill = theme.bowRed || theme.accent;
    ctx.fillStyle = bowFill;
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(-2.8, 0, 2.5, 2.0, 0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(2.8, 0, 2.5, 2.0, -0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (style === "honey") {
    ctx.fillStyle = theme.accentHi || "#FFE066";
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 - Math.PI / 6;
      const px = Math.cos(a) * 3.8;
      const py = Math.sin(a) * 3.8;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(-1.1, -1.1, 1.0, 0, Math.PI * 2);
    ctx.fill();
  } else if (style === "comic") {
    drawThemedStar(ctx, 0, 0, 4.4, 0, theme.sparkle || theme.accentHi || "#FFE35A", theme.ink);
  } else if (style === "festive") {
    ctx.restore();
    drawMiniSantaHat(ctx, theme, cx - 0.6 * scale, cy + 2.6 * scale, 0.56 * scale, -0.12, 0);
    return;
  } else {
    // citrus: tangerine gem + fresh leaf
    ctx.fillStyle = theme.accent;
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(0, 0.5, 3.6, 3.0, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#5FB03D";
    ctx.beginPath();
    ctx.ellipse(1.5, -2.5, 2.2, 1.1, -0.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

export function drawThemedArrow(ctx, theme, tipX = 10, tipY = 8, scale = 1.0) {
  const style = getThemeStyle(theme);
  ctx.save();
  ctx.translate(tipX, tipY);
  ctx.scale(scale, scale);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  ctx.fillStyle = makeLinearGrad(ctx, 2, 2, 34, 46, theme);
  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = inkWidth(theme, 3.0);

  ctx.beginPath();
  ctx.moveTo(0, 0);
  if (style === "honey") {
    // Plump rounded caramel-bevel silhouette
    ctx.lineTo(2.4, 34.8);
    ctx.quadraticCurveTo(3.0, 39.2, 7.6, 36.6);
    ctx.lineTo(14.2, 31.2);
    ctx.lineTo(21.4, 47.4);
    ctx.quadraticCurveTo(24.0, 51.4, 28.4, 49.2);
    ctx.lineTo(32.8, 47.0);
    ctx.quadraticCurveTo(36.2, 44.8, 33.8, 40.4);
    ctx.lineTo(25.8, 24.8);
    ctx.lineTo(35.4, 23.2);
    ctx.quadraticCurveTo(39.4, 22.0, 36.2, 18.4);
  } else if (style === "sakura") {
    // Sculpted pearlescent petal curve
    ctx.lineTo(1.8, 34.6);
    ctx.quadraticCurveTo(2.2, 38.4, 6.2, 36.2);
    ctx.lineTo(14.0, 30.2);
    ctx.lineTo(21.8, 47.4);
    ctx.quadraticCurveTo(23.8, 50.8, 27.6, 48.8);
    ctx.lineTo(32.0, 46.7);
    ctx.quadraticCurveTo(35.2, 45.0, 33.3, 40.8);
    ctx.lineTo(25.4, 24.8);
    ctx.quadraticCurveTo(31.2, 23.8, 35.8, 22.8);
    ctx.quadraticCurveTo(38.6, 21.8, 36.0, 18.6);
  } else {
    ctx.lineTo(2, 35);
    ctx.quadraticCurveTo(2.4, 38.5, 6.4, 36.2);
    ctx.lineTo(13.8, 30.8);
    ctx.lineTo(21.4, 47.4);
    ctx.quadraticCurveTo(23.6, 51.0, 27.8, 49.0);
    ctx.lineTo(32.2, 46.9);
    ctx.quadraticCurveTo(35.6, 45.2, 33.6, 41.0);
    ctx.lineTo(25.6, 24.8);
    ctx.lineTo(35.2, 23.0);
    ctx.quadraticCurveTo(38.6, 22.0, 36.2, 18.8);
  }
  ctx.lineTo(2.6, 0.9);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Inner top-left gloss bevel
  ctx.strokeStyle = theme.white || "#FFFFFF";
  ctx.lineWidth = style === "comic" ? 2.4 : 2.0;
  ctx.beginPath();
  ctx.moveTo(4.2, 5.2);
  ctx.lineTo(5.0, 27.5);
  ctx.moveTo(6.6, 5.4);
  ctx.lineTo(24.6, 15.8);
  ctx.stroke();

  // Per-theme interior tail cuff / accent motif
  if (style === "sakura") {
    drawStyleStud(ctx, theme, 26.8, 41.0, 0.72);
  } else if (style === "honey") {
    ctx.strokeStyle = theme.accent || "#D97B22";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(21.0, 36.2);
    ctx.lineTo(29.8, 32.0);
    ctx.stroke();
    drawStyleStud(ctx, theme, 26.8, 41.2, 0.68);
  } else if (style === "comic") {
    drawStyleStud(ctx, theme, 26.8, 41.0, 0.76);
  } else if (style === "festive") {
    drawStyleStud(ctx, theme, 26.4, 40.6, 1.0);
  } else {
    drawStyleStud(ctx, theme, 26.8, 41.2, 0.72);
  }

  ctx.restore();
}

/**
 * Pointing hand cursor for Link state; exact index fingertip at (tipX, tipY).
 */
export function drawThemedPointingHand(ctx, theme, tipX = 32, tipY = 12, tapAmt = 0, clickBurst = 0) {
  const style = getThemeStyle(theme);
  ctx.save();
  ctx.translate(tipX, tipY + tapAmt);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  ctx.fillStyle = makeLinearGrad(ctx, -10, 0, 14, 44, theme);
  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = inkWidth(theme, 2.8);

  ctx.beginPath();
  // Index finger starting right at (0, 0)
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(4.6, 0.2, 5.2, 4.4, 5.2, 16.5);
  // Middle, ring, pinky bumps
  ctx.bezierCurveTo(8.5, 15.0, 11.4, 16.4, 11.4, 19.6);
  ctx.bezierCurveTo(14.8, 18.6, 17.2, 20.6, 17.0, 23.6);
  ctx.bezierCurveTo(19.6, 23.4, 21.0, 25.8, 20.2, 30.8);
  // Outer palm & rounded cuff
  ctx.bezierCurveTo(19.6, 36.8, 15.8, 41.8, 12.2, 43.2);
  ctx.lineTo(12.2, 47.4);
  ctx.quadraticCurveTo(12.2, 50.0, 9.0, 50.0);
  ctx.lineTo(-5.8, 50.0);
  ctx.quadraticCurveTo(-9.0, 50.0, -9.0, 47.2);
  ctx.lineTo(-9.0, 42.4);
  // Thumb tuck on left
  ctx.bezierCurveTo(-15.5, 38.2, -19.2, 29.8, -16.8, 25.4);
  ctx.bezierCurveTo(-15.0, 22.2, -10.8, 23.8, -6.2, 27.6);
  ctx.lineTo(-5.6, 15.8);
  ctx.bezierCurveTo(-5.6, 4.2, -4.6, 0.2, 0, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Styled cuff trim band
  roundedRectPath(ctx, -8.5, 42.5, 20.2, 6.8, 2.6);
  ctx.fillStyle =
    style === "sakura"
      ? theme.bowRed || theme.accent
      : style === "honey"
        ? theme.accentHi || "#FFE066"
        : style === "comic"
          ? theme.accentHi || "#FFE35A"
          : style === "festive"
            ? theme.fur || "#F5EBDE"
            : theme.accentHi || theme.mid;
  ctx.fill();
  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = 2.0;
  ctx.stroke();
  drawStyleStud(ctx, theme, 1.6, 45.9, 0.62);

  // Finger crease details
  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.moveTo(5.2, 17.2);
  ctx.lineTo(5.2, 25.6);
  ctx.moveTo(11.3, 19.8);
  ctx.lineTo(11.0, 26.8);
  ctx.moveTo(16.6, 23.6);
  ctx.lineTo(15.8, 28.8);
  ctx.stroke();

  // Soft glossy highlight along index finger
  ctx.strokeStyle = theme.white || "#FFFFFF";
  ctx.lineWidth = 1.9;
  ctx.beginPath();
  ctx.moveTo(-2.2, 5.8);
  ctx.lineTo(-2.2, 17.5);
  ctx.stroke();

  if (clickBurst > 0.25) {
    drawThemedTicks(ctx, -11, -1.5, -0.45, theme.coral || theme.accent, 0.78);
    drawThemedTicks(ctx, 11, -1.5, 0.45, theme.coral || theme.accent, 0.78);
  }
  ctx.restore();
}

/**
 * Chunky themed I-Beam for Text Select; vertical center at (cx, cy).
 */
export function drawThemedIBeam(
  ctx,
  theme,
  cx = 30,
  cy = 60,
  halfH = 44,
  charmRot = 0.2,
  caretAlpha = 0
) {
  const style = getThemeStyle(theme);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  const topY = -halfH;
  const botY = halfH;

  ctx.fillStyle = makeLinearGrad(ctx, -10, topY, 10, botY, theme);
  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = inkWidth(theme, 2.8);

  ctx.beginPath();
  ctx.moveTo(-14, topY);
  if (style === "sakura") {
    ctx.bezierCurveTo(-5, topY + 5.5, 5, topY + 5.5, 14, topY);
  } else {
    ctx.quadraticCurveTo(0, topY + 6.5, 14, topY);
  }
  ctx.quadraticCurveTo(16, topY + 5.5, 11.5, topY + 7.8);
  ctx.quadraticCurveTo(5.5, topY + 9.5, 4.6, topY + 14.0);
  ctx.lineTo(4.6, botY - 14.0);
  ctx.quadraticCurveTo(5.5, botY - 9.5, 11.5, botY - 7.8);
  ctx.quadraticCurveTo(16, botY - 5.5, 14, botY);
  if (style === "sakura") {
    ctx.bezierCurveTo(5, botY - 5.5, -5, botY - 5.5, -14, botY);
  } else {
    ctx.quadraticCurveTo(0, botY - 6.5, -14, botY);
  }
  ctx.quadraticCurveTo(-16, botY - 5.5, -11.5, botY - 7.8);
  ctx.quadraticCurveTo(-5.5, botY - 9.5, -4.6, botY - 14.0);
  ctx.lineTo(-4.6, topY + 14.0);
  ctx.quadraticCurveTo(-5.5, topY + 9.5, -11.5, topY + 7.8);
  ctx.quadraticCurveTo(-16, topY + 5.5, -14, topY);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Inner gloss line
  ctx.strokeStyle = theme.white || "#FFFFFF";
  ctx.lineWidth = style === "comic" ? 2.2 : 1.9;
  ctx.beginPath();
  ctx.moveTo(-1.8, topY + 13);
  ctx.lineTo(-1.8, botY - 13);
  ctx.stroke();

  // Neck collar bands styled per theme
  const collarColor =
    style === "sakura"
      ? theme.bowRed || theme.accent
      : style === "honey"
        ? theme.accentHi || "#FFE066"
        : style === "comic"
          ? theme.coral || theme.accent
          : theme.accent;
  ctx.fillStyle = collarColor;
  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = 1.7;
  for (const cyBand of [topY + 15.5, botY - 18.5]) {
    roundedRectPath(ctx, -5.6, cyBand, 11.2, 3.2, 1.4);
    ctx.fill();
    ctx.stroke();
  }

  // Center tick marks showing midpoint without blocking (cx, cy)
  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.moveTo(-6.5, 0);
  ctx.lineTo(-2.5, 0);
  ctx.moveTo(2.5, 0);
  ctx.lineTo(6.5, 0);
  ctx.stroke();

  // Animated reading/typing indicator pip along top serif
  if (caretAlpha > 0.1) {
    drawThemedStar(
      ctx,
      14,
      topY - 2,
      4.4,
      charmRot,
      theme.sparkle || theme.accentHi || "#FFE35A",
      theme.ink
    );
  } else {
    drawCharmMini(ctx, theme, -13, topY + 1, 0.72, charmRot * 0.4);
  }
  ctx.restore();
}

/**
 * Precision crosshair centered at (cx, cy) with clean sightline at center dot.
 */
export function drawThemedCrosshair(ctx, theme, cx = 38, cy = 44, arm = 23, dotPulse = 1.0) {
  const style = getThemeStyle(theme);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  const drawBar = (x, y, w, h) => {
    roundedRectPath(ctx, x, y, w, h, Math.min(w, h) * 0.48);
    ctx.fillStyle = makeLinearGrad(ctx, x, y, x + w, y + h, theme);
    ctx.fill();
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = inkWidth(theme, 2.5);
    ctx.stroke();

    // Crisp white specular glint on each reticle bar
    ctx.strokeStyle = theme.white || "#FFFFFF";
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    if (w < h) {
      ctx.moveTo(x + 2.0, y + 2.4);
      ctx.lineTo(x + 2.0, y + h - 2.4);
    } else {
      ctx.moveTo(x + 2.4, y + 2.0);
      ctx.lineTo(x + w - 2.4, y + 2.0);
    }
    ctx.stroke();
  };

  // Outer precision ring
  ctx.beginPath();
  ctx.arc(0, 0, arm * 0.62, 0, Math.PI * 2);
  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = inkWidth(theme, 4.8);
  ctx.stroke();
  ctx.strokeStyle = style === "sakura" ? theme.top : theme.mid;
  ctx.lineWidth = 2.3;
  ctx.stroke();

  // 4 cardinal bars leaving clear space around center (0, 0)
  const gap = 7.5;
  const barW = 7.4;
  drawBar(-barW / 2, -arm, barW, arm - gap);
  drawBar(-barW / 2, gap, barW, arm - gap);
  drawBar(-arm, -barW / 2, arm - gap, barW);
  drawBar(gap, -barW / 2, arm - gap, barW);

  // Clean crisp themed center target gem
  if (style === "comic") {
    drawThemedStar(ctx, 0, 0, 4.2 * dotPulse, 0, theme.sparkle || "#FFE35A", theme.ink);
  } else {
    ctx.beginPath();
    ctx.arc(0, 0, 3.1 * dotPulse, 0, Math.PI * 2);
    ctx.fillStyle = style === "sakura" ? theme.bowRed || theme.accent : theme.coral || theme.accent;
    ctx.fill();
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = 1.7;
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * No-entry / unavailable sign centered at (cx, cy).
 */
export function drawThemedProhibition(ctx, theme, cx = 38, cy = 44, r = 21, rot = 0) {
  const style = getThemeStyle(theme);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rot);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  const coral =
    style === "sakura"
      ? theme.bowRed || "#E62845"
      : style === "honey"
        ? theme.coral || "#E8685A"
        : theme.coral || "#FF7670";
  const ringFill = ctx.createLinearGradient(-r, -r, r, r);
  ringFill.addColorStop(0, "#FFD8D6");
  ringFill.addColorStop(0.55, coral);
  ringFill.addColorStop(1, "#D84A48");

  // Outer red/coral ring
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = ringFill;
  ctx.fill();
  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = inkWidth(theme, 2.8);
  ctx.stroke();

  // Inner circle cutout (cream-tinted white)
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.62, 0, Math.PI * 2);
  ctx.fillStyle = theme.top || "#FFF8F6";
  ctx.fill();
  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Top-left porcelain gloss arc
  ctx.strokeStyle = theme.white || "#FFFFFF";
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.81, Math.PI * 1.08, Math.PI * 1.46);
  ctx.stroke();

  // Diagonal bar across inner cutout
  ctx.save();
  ctx.rotate(-Math.PI / 4);
  roundedRectPath(ctx, -r * 0.72, -3.5, r * 1.44, 7.0, 3.5);
  ctx.fillStyle = ringFill;
  ctx.fill();
  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.strokeStyle = theme.white || "#FFFFFF";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(-r * 0.45, -1.5);
  ctx.lineTo(r * 0.45, -1.5);
  ctx.stroke();
  ctx.restore();

  ctx.restore();
}

/**
 * Chunky double-headed resize arrow centered at (cx, cy), rotated by `angle`.
 */
export function drawThemedDoubleArrow(ctx, theme, cx, cy, angle = 0, halfLen = 44) {
  const style = getThemeStyle(theme);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  const headLen = Math.min(18, halfLen * 0.44);
  const headHalfW = Math.min(13.5, halfLen * 0.34);
  const shaftHalfW = style === "honey" ? 5.3 : 4.9;
  const neckX = halfLen - headLen;

  ctx.fillStyle = makeLinearGrad(ctx, -halfLen, -headHalfW, halfLen, headHalfW, theme);
  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = inkWidth(theme, 2.8);

  ctx.beginPath();
  ctx.moveTo(-halfLen, 0);
  ctx.lineTo(-neckX, -headHalfW);
  ctx.quadraticCurveTo(-neckX + 2.2, -shaftHalfW, -neckX + 2.0, -shaftHalfW);
  ctx.lineTo(neckX - 2.0, -shaftHalfW);
  ctx.quadraticCurveTo(neckX - 2.2, -shaftHalfW, neckX, -headHalfW);
  ctx.lineTo(halfLen, 0);
  ctx.lineTo(neckX, headHalfW);
  ctx.quadraticCurveTo(neckX - 2.2, shaftHalfW, neckX - 2.0, shaftHalfW);
  ctx.lineTo(-neckX + 2.0, shaftHalfW);
  ctx.quadraticCurveTo(-neckX + 2.2, shaftHalfW, -neckX, headHalfW);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Styled neck accent stripes near each arrowhead when shaft is long enough
  if (neckX > 10) {
    ctx.strokeStyle =
      style === "sakura"
        ? theme.bowRed || theme.accent
        : style === "honey"
          ? theme.accent
          : style === "comic"
            ? theme.coral || theme.accent
            : theme.accent;
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    ctx.moveTo(-neckX + 5.0, -shaftHalfW + 1.2);
    ctx.lineTo(-neckX + 5.0, shaftHalfW - 1.2);
    ctx.moveTo(neckX - 5.0, -shaftHalfW + 1.2);
    ctx.lineTo(neckX - 5.0, shaftHalfW - 1.2);
    ctx.stroke();
  }

  // Inner gloss highlight
  ctx.strokeStyle = theme.white || "#FFFFFF";
  ctx.lineWidth = style === "comic" ? 2.1 : 1.8;
  ctx.beginPath();
  ctx.moveTo(-neckX + 1, -2.0);
  ctx.lineTo(neckX - 1, -2.0);
  ctx.stroke();

  ctx.restore();
}

/**
 * Four-way move cursor centered at (cx, cy).
 */
export function drawThemedMoveArrows(ctx, theme, cx = 38, cy = 44, span = 23) {
  drawThemedDoubleArrow(ctx, theme, cx, cy, 0, span);
  drawThemedDoubleArrow(ctx, theme, cx, cy, Math.PI / 2, span);

  // Clean center hub joining the two axes
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = makeLinearGrad(ctx, -8, -8, 8, 8, theme);
  ctx.beginPath();
  ctx.arc(0, 0, 7.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = inkWidth(theme, 2.2);
  ctx.stroke();
  drawStyleStud(ctx, theme, 0, 0, 0.72);
  ctx.restore();
}

/**
 * Upward single arrow (Alternate select) with tip at (tipX, tipY).
 */
export function drawThemedUpArrow(ctx, theme, tipX = 34, tipY = 14, stemLen = 44.5) {
  const style = getThemeStyle(theme);
  ctx.save();
  ctx.translate(tipX, tipY);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  ctx.fillStyle = makeLinearGrad(ctx, -18, 0, 18, stemLen, theme);
  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = inkWidth(theme, 2.9);

  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(17.5, 20.5);
  ctx.quadraticCurveTo(19.0, 22.8, 15.6, 22.8);
  ctx.lineTo(7.4, 22.8);
  ctx.lineTo(7.4, stemLen - 3.3);
  ctx.quadraticCurveTo(7.4, stemLen, 4.0, stemLen);
  ctx.lineTo(-4.0, stemLen);
  ctx.quadraticCurveTo(-7.4, stemLen, -7.4, stemLen - 3.3);
  ctx.lineTo(-7.4, 22.8);
  ctx.lineTo(-15.6, 22.8);
  ctx.quadraticCurveTo(-19.0, 22.8, -17.5, 20.5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Inner gloss highlight
  ctx.strokeStyle = theme.white || "#FFFFFF";
  ctx.lineWidth = style === "comic" ? 2.2 : 1.9;
  ctx.beginPath();
  ctx.moveTo(-2.5, 7.5);
  ctx.lineTo(-2.5, stemLen - 6.0);
  ctx.stroke();

  // Tail cuff accent
  drawStyleStud(ctx, theme, 0, stemLen - 8.5, 0.72);

  ctx.restore();
}

/**
 * Cute chunky stylus/pen with nib right at (nibX, nibY) angling down-right.
 */
export function drawThemedPen(
  ctx,
  theme,
  nibX = 10,
  nibY = 10,
  wobbleRot = 0,
  press = 0,
  phase = 0
) {
  const style = getThemeStyle(theme);
  ctx.save();
  ctx.translate(nibX, nibY + press);
  ctx.rotate(wobbleRot);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  // Small crisp dotted ink trail under active drawing motion (opaque so the dots stay crisp)
  const trailLen = 3;
  for (let i = 0; i < trailLen; i++) {
    const t = (phase + i * 0.35) % 1;
    const dx = -2 + i * 4.8 + Math.sin(t * Math.PI * 2) * 1.1;
    const dy = 11 + i * 1.4;
    ctx.beginPath();
    ctx.arc(dx, dy, 1.8 - i * 0.3, 0, Math.PI * 2);
    ctx.fillStyle = theme.coral || theme.accent;
    ctx.fill();
  }

  ctx.rotate(Math.PI * 0.285); // barrel aims steeply down-right so hand grips easily

  // Nib cone
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(14.5, -5.8);
  ctx.lineTo(14.5, 5.8);
  ctx.closePath();
  ctx.fillStyle = theme.top || "#FFF8EC";
  ctx.fill();
  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = inkWidth(theme, 2.6);
  ctx.stroke();

  // Colored ink tip dot at (0,0)
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(5.6, -2.2);
  ctx.lineTo(5.6, 2.2);
  ctx.closePath();
  ctx.fillStyle = theme.ink;
  ctx.fill();

  // Grip collar band
  roundedRectPath(ctx, 13.5, -6.5, 5.5, 13.0, 2.2);
  ctx.fillStyle = theme.accentHi || "#FFD466";
  ctx.fill();
  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Pastel main barrel (generous grip zone reaching toward character)
  roundedRectPath(ctx, 18.5, -6.2, 34.0, 12.4, 3.0);
  ctx.fillStyle = makeLinearGrad(ctx, 18.5, -6.2, 52.5, 6.2, theme);
  ctx.fill();
  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = inkWidth(theme, 2.7);
  ctx.stroke();

  // Per-theme barrel accent band & top gloss
  if (style === "sakura" || style === "comic") {
    roundedRectPath(ctx, 25.0, -5.5, 5.2, 11.0, 1.6);
    ctx.fillStyle = style === "sakura" ? theme.bowRed || theme.accent : theme.coral || theme.accent;
    ctx.fill();
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  ctx.strokeStyle = theme.white || "#FFFFFF";
  ctx.lineWidth = 1.9;
  ctx.beginPath();
  ctx.moveTo(22.0, -2.8);
  ctx.lineTo(48.5, -2.8);
  ctx.stroke();

  // Eraser / cap end
  roundedRectPath(ctx, 51.5, -6.0, 8.2, 12.0, 4.0);
  ctx.fillStyle = style === "sakura" ? theme.bowRed || theme.accent : theme.coral || theme.accent;
  ctx.fill();
  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = 2.6;
  ctx.stroke();

  ctx.restore();
}

/**
 * Busy orbital capsule spinner ring surrounding (cx, cy).
 * Uses opaque theme colors so the ring edge stays sharp with zero muddy halo.
 */
export function drawThemedSpinRing(ctx, theme, cx = 64, cy = 64, r = 46, f = 0) {
  const style = getThemeStyle(theme);
  ctx.save();
  ctx.translate(cx, cy);
  const segCount = 12;
  const activeIdx = f % segCount;

  // Crisp subtle backing track
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.strokeStyle = theme.ink;
  ctx.lineWidth = style === "comic" ? 8.0 : 7.4;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.strokeStyle = theme.top;
  ctx.lineWidth = 4.2;
  ctx.stroke();

  for (let i = 0; i < segCount; i++) {
    const dist = (i - activeIdx + segCount) % segCount;
    const isLead = dist === 0;
    const isTrail = dist >= segCount - 3;
    const a = (i / segCount) * Math.PI * 2 - Math.PI / 2;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;

    const beadR = isLead ? 6.4 : isTrail ? 4.9 : 3.3;
    ctx.beginPath();
    ctx.arc(px, py, beadR, 0, Math.PI * 2);
    ctx.fillStyle = isLead
      ? theme.accent
      : isTrail
        ? theme.mid
        : theme.bot;
    ctx.fill();
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = 1.9;
    ctx.stroke();

    if (isLead || isTrail) {
      ctx.beginPath();
      ctx.arc(px - beadR * 0.28, py - beadR * 0.28, beadR * 0.28, 0, Math.PI * 2);
      ctx.fillStyle = theme.white || "#FFFFFF";
      ctx.fill();
    }
  }

  // Orbiting mini theme charm on leading bead
  const leadA = (activeIdx / segCount) * Math.PI * 2 - Math.PI / 2;
  drawCharmMini(
    ctx,
    theme,
    Math.cos(leadA) * r,
    Math.sin(leadA) * r,
    0.84,
    Math.sin((f / 8) * Math.PI * 2) * 0.25
  );
  ctx.restore();
}

/**
 * Outlined circular/shield badge for Help / Working / Pin / Person.
 */
export function drawThemedBadge(ctx, theme, cx, cy, kind, bobY = 0, rot = 0, scale = 1) {
  ctx.save();
  ctx.translate(cx, cy + bobY);
  ctx.rotate(kind === "clock" ? Math.sin(rot * 2) * 0.08 : rot);
  ctx.scale(scale, scale);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  const bgGrad = makeLinearGrad(ctx, -12, -12, 12, 12, theme);

  if (kind === "question") {
    ctx.beginPath();
    ctx.arc(0, 0, 12.2, 0, Math.PI * 2);
    ctx.fillStyle = bgGrad;
    ctx.fill();
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = inkWidth(theme, 2.6);
    ctx.stroke();

    // Enamel highlight crescent
    ctx.strokeStyle = theme.white || "#FFFFFF";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, 9.2, Math.PI * 1.1, Math.PI * 1.48);
    ctx.stroke();

    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.arc(0, -2.5, 4.3, Math.PI * 0.9, Math.PI * 2.15);
    ctx.quadraticCurveTo(4.0, 2.2, 0, 3.2);
    ctx.lineTo(0, 4.4);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 7.6, 1.5, 0, Math.PI * 2);
    ctx.fillStyle = theme.ink;
    ctx.fill();
  } else if (kind === "clock") {
    ctx.beginPath();
    ctx.arc(0, 0, 12.5, 0, Math.PI * 2);
    ctx.fillStyle = theme.top || "#FFFDF7";
    ctx.fill();
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = inkWidth(theme, 2.6);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, 9.2, 0, Math.PI * 2);
    ctx.strokeStyle = theme.mid;
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Animated clock hands controlled smoothly by rot angle
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(rot * 2 - Math.PI / 2) * 5.8, Math.sin(rot * 2 - Math.PI / 2) * 5.8);
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(-Math.PI / 6) * 4.0, Math.sin(-Math.PI / 6) * 4.0);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, 1.7, 0, Math.PI * 2);
    ctx.fillStyle = theme.accent;
    ctx.fill();
  } else if (kind === "pin") {
    ctx.beginPath();
    ctx.moveTo(0, 13);
    ctx.bezierCurveTo(-10.5, 4.5, -11.5, -11.5, 0, -11.5);
    ctx.bezierCurveTo(11.5, -11.5, 10.5, 4.5, 0, 13);
    ctx.closePath();
    ctx.fillStyle = theme.coral || theme.accent;
    ctx.fill();
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = inkWidth(theme, 2.6);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, -2.5, 4.2, 0, Math.PI * 2);
    ctx.fillStyle = theme.white || "#FFFFFF";
    ctx.fill();
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = 2.0;
    ctx.stroke();
  } else if (kind === "person") {
    ctx.beginPath();
    ctx.arc(0, 0, 12.2, 0, Math.PI * 2);
    ctx.fillStyle = bgGrad;
    ctx.fill();
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = inkWidth(theme, 2.6);
    ctx.stroke();

    ctx.fillStyle = theme.white || "#FFFFFF";
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.arc(0, -3.2, 3.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 8.2, 6.4, Math.PI * 1.12, Math.PI * 1.88);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Draws a connected Layer-3 gripping arm bridge (optional) + rounded foreground
 * character paw onto a cursor edge/shaft so paws never look like detached circles.
 */
export function drawConnectedGripPaw(ctx, x, y, rot = 0, style = {}) {
  const {
    fill = "#FFE266",
    shade = "#EAA838",
    ink = "#5C3114",
    cuffColor = null,
    cuffInk = ink,
    rx = 6.2,
    ry = 5.0,
    thumbDir = 1,
    armFromX = null,
    armFromY = null,
    armW = 9.2,
    lineW = 2.5,
  } = style;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (armFromX != null && armFromY != null) {
    const dx = x - armFromX;
    const dy = y - armFromY;
    const dist = Math.hypot(dx, dy);
    if (dist > 1.5) {
      // Midpoint arches slightly outward along perpendicular normal so arms curve organically
      const nx = -dy / dist;
      const ny = dx / dist;
      const bow = Math.min(3.5, dist * 0.14) * (thumbDir >= 0 ? -1 : 1);
      const ctrlX = (armFromX + x) * 0.5 + nx * bow;
      const ctrlY = (armFromY + y) * 0.5 + ny * bow;

      // Outer ink outline of the connecting arm (butt cap at shoulder avoids belly slash)
      ctx.lineCap = "butt";
      ctx.beginPath();
      ctx.moveTo(armFromX, armFromY);
      ctx.quadraticCurveTo(ctrlX, ctrlY, x, y);
      ctx.strokeStyle = ink;
      ctx.lineWidth = armW + lineW * 2;
      ctx.stroke();

      // Main arm fill
      ctx.beginPath();
      ctx.moveTo(armFromX, armFromY);
      ctx.quadraticCurveTo(ctrlX, ctrlY, x, y);
      ctx.strokeStyle = fill;
      ctx.lineWidth = armW;
      ctx.stroke();

      // Subtle lower-edge shading along the arm
      ctx.beginPath();
      ctx.moveTo(armFromX + 0.6, armFromY + 1.1);
      ctx.quadraticCurveTo(ctrlX + 0.6, ctrlY + 1.1, x + 0.4, y + 0.9);
      ctx.strokeStyle = shade;
      ctx.lineWidth = Math.max(2.0, armW * 0.34);
      ctx.stroke();

      // Re-stroke upper arm highlight so shade stays along lower contour
      ctx.beginPath();
      ctx.moveTo(armFromX - 0.3, armFromY - 0.6);
      ctx.quadraticCurveTo(ctrlX - 0.3, ctrlY - 0.6, x - 0.2, y - 0.5);
      ctx.strokeStyle = fill;
      ctx.lineWidth = armW * 0.65;
      ctx.stroke();

      // Seamless shoulder cap fill to melt into character torso silhouette
      ctx.beginPath();
      ctx.arc(armFromX, armFromY, armW * 0.5, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineCap = "round";

      if (cuffColor) {
        const ang = Math.atan2(y - ctrlY, x - ctrlX);
        const cx = x - Math.cos(ang) * (rx * 0.82);
        const cy = y - Math.sin(ang) * (rx * 0.82);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(ang);
        roundedRectPath(ctx, -2.5, -armW * 0.58, 5.0, armW * 1.16, 2.2);
        ctx.fillStyle = cuffColor;
        ctx.fill();
        ctx.strokeStyle = cuffInk;
        ctx.lineWidth = 2.0;
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  // Foreground gripping paw oval
  ctx.translate(x, y);
  ctx.rotate(rot);

  ctx.fillStyle = fill;
  ctx.strokeStyle = ink;
  ctx.lineWidth = lineW;
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Warm lower shadow crescent inside paw
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(0, 0, rx - 1.1, ry - 1.1, 0, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = shade;
  ctx.beginPath();
  ctx.ellipse(0.6, ry * 0.55, rx * 0.92, ry * 0.6, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Small curled thumb / grip crease
  const ty = thumbDir * (ry * 0.56);
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.ellipse(-rx * 0.28, ty, rx * 0.34, ry * 0.34, thumbDir * 0.35, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = Math.max(1.8, lineW - 0.5);
  ctx.stroke();

  ctx.restore();
}

/**
 * Draws a detached foreground resting/peeking paw (useful when the character's
 * body/arms are tucked behind an object like a bar, I-beam, or wheel rim).
 */
export function drawRestingPaw(ctx, x, y, rot = 0, style = {}) {
  drawConnectedGripPaw(ctx, x, y, rot, {
    ...style,
    armFromX: null,
    armFromY: null,
  });
}

/**
 * Draws a smooth, thumb-free rounded oval mitten paw with a warm lower shade
 * crescent and NO connecting arm — strictly for close-contact resting on an
 * adjacent bar or vertical pole.
 */
export function drawCleanMittenPaw(ctx, x, y, rot = 0, style = {}) {
  const {
    fill = "#FFFFFF",
    shade = "#E8DFD2",
    ink = "#4A2610",
    rx = 5.8,
    ry = 4.6,
    lineW = 2.4,
  } = style;

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);

  ctx.fillStyle = fill;
  ctx.strokeStyle = ink;
  ctx.lineWidth = lineW;
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.save();
  ctx.beginPath();
  ctx.ellipse(0, 0, Math.max(1, rx - 1.1), Math.max(1, ry - 1.1), 0, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = shade;
  ctx.beginPath();
  ctx.ellipse(0.4, ry * 0.56, rx * 0.9, ry * 0.56, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.restore();
}
