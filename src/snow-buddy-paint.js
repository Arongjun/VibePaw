// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

// A single simulation-time pose is used in both passes of the curved Dock
// clip. The theatre never owns a canvas, timer, collision body or hit target.
const ink = "#37516b", crust = "#813e2e", crumb = "#e99546", snow = "#fffdf3";
const ruby = "#dc3249", spruce = "#138477", gold = "#ffc756", ice = "#aad8ef";
const unit = n => Math.min(1, Math.max(0, n));
const lerp = (a, b, u) => a + (b - a) * u;
const arc = (t, a, b) => Math.sin(Math.PI * unit((t - a) / (b - a)));
function ease(t, a, b) {
  const u = unit((t - a) / (b - a));
  return u * u * (3 - 2 * u);
}
function height(s, x) {
  const u = Math.min(35.999, Math.max(0, 18 + x / 12));
  const col = Math.floor(u);
  return -1 - lerp(s.bank[col], s.bank[col + 1], u - col);
}
function paint(g, fill, edge, size = 1.6) {
  g.fillStyle = fill;
  g.fill();
  if (edge) {
    g.lineWidth = size;
    g.strokeStyle = edge;
    g.stroke();
  }
}
function oval(g, x, y, rx, ry, fill, edge, size) {
  g.beginPath();
  g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  paint(g, fill, edge, size);
}
function line(g, c, size, x, y, a, b, h, k) {
  g.beginPath();
  g.moveTo(x, y);
  if (h == null) g.lineTo(a, b);
  else g.quadraticCurveTo(a, b, h, k);
  g.strokeStyle = c;
  g.lineWidth = size;
  g.stroke();
}
function box(g, x, y, w, h, r, c, edge) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
  paint(g, c, edge);
}
function star(g, x, y, r, turn = 0) {
  g.beginPath();
  for (let k = 0; k < 10; k++) {
    const a = k * Math.PI / 5 + turn;
    const d = k % 2 ? r * .55 : r;
    g.lineTo(x + Math.sin(a) * d, y - Math.cos(a) * d);
  }
  g.closePath();
  paint(g, "#ffe86b", "#b46b32", 1.25);
  line(g, snow, 1.6, x - r * .28, y - .22 * r, x - .05 * r, y - .4 * r);
}
function powder(g, x, y, u, spread, bright = false) {
  if (u <= 0 || u >= 1) return;
  g.save();
  g.globalAlpha *= 1 - u * u;
  for (let i = -3; i <= 3; i++) {
    const dx = i * spread / 3 * u;
    const dy = (15 + 3 * (i % 3) + (bright ? 6 : 0)) * Math.sin(u * 2.85);
    if (bright && Math.abs(i) === 2) star(g, x + dx, y - dy, 4.7, u * i);
    else oval(g, x + dx, y - dy, 4 - u * 2, 3.8 - u * 2, snow, "#a2cce0", .9);
  }
  g.restore();
}
function puff(g, x, y, r, spin) {
  g.save();
  g.translate(x, y);
  g.rotate(spin);
  oval(g, 0, 0, r, r, ice, ink);
  oval(g, -r * .11, -r * .1, .88 * r, .86 * r, snow);
  oval(g, -.44 * r, -.34 * r, r * .15, r * .11, "#c1e9f7");
  oval(g, .24 * r, .45 * r, r * .13, r * .19, "#dbedf5");
  g.restore();
}
function glint(g, x, y, r) {
  line(g, gold, 2.5, x, y - r, x, y + r);
  line(g, snow, 1.8, x - r, y, x + r, y);
}

export { ink, crust, crumb, snow, ruby, spruce, gold, ice, unit, lerp, arc, ease, height, paint, oval, line, box, star, powder, puff, glint };
