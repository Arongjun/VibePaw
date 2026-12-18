// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

export const EDGE_RELEASE_GAP_DIP = 10;
const clip = (n, min, max) => Math.max(min, Math.min(max, n));
const validRect = (r) => !!r && [r.left, r.top, r.right, r.bottom].every(Number.isFinite)
  && r.left < r.right && r.top < r.bottom;
const extent = (a, b, c, d) => Math.max(0, Math.min(b, d) - Math.max(a, c));
const rect = (position, size) => {
  const r = { left: position?.x, top: position?.y,
    right: position?.x + size?.width, bottom: position?.y + size?.height };
  return validRect(r) ? r : null;
};

/**
 * Release-only edge decision, entirely in native desktop pixels. Model bounds
 * are actual viewport CSS projections (never the transparent window or pointer).
 * An interior monitor seam is not an edge, and no measurements means no dock.
 */
export function planPetEdgeDock({ bounds, stage, position, windowScale, monitors, dragDeltaX = 0 }) {
  if (!validRect(bounds) || ![stage?.left, stage?.top, stage?.width, stage?.height,
    position?.x, position?.y, windowScale].every(Number.isFinite)
    || stage.width <= 0 || stage.height <= 0 || windowScale <= 0 || !Array.isArray(monitors)) return null;
  const screenX = position.x + stage.left * windowScale;
  const screenY = position.y + stage.top * windowScale;
  const viewportW = stage.width * windowScale, viewportH = stage.height * windowScale;
  const figure = {
    left: screenX + bounds.left * windowScale, top: screenY + bounds.top * windowScale,
    right: screenX + bounds.right * windowScale, bottom: screenY + bounds.bottom * windowScale,
  };
  const seen = new Set();
  const screens = monitors.flatMap((monitor) => {
    const desktop = rect(monitor?.position, monitor?.size);
    const area = rect(monitor?.workArea?.position, monitor?.workArea?.size) || desktop;
    const scale = monitor?.scaleFactor;
    if (!area || !Number.isFinite(scale) || scale <= 0) return [];
    // Mirrored displays share one desktop rectangle, not an interior seam.
    const key = [area.left, area.top, area.right, area.bottom].join(",");
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ area, scale }];
  });
  const overlap = (area) => extent(figure.left, figure.right, area.left, area.right)
    * extent(figure.top, figure.bottom, area.top, area.bottom);
  const centerX = (figure.left + figure.right) / 2, centerY = (figure.top + figure.bottom) / 2;
  const hasCenter = (r) => centerX >= r.left && centerX < r.right && centerY >= r.top && centerY < r.bottom;
  let active = null, covered = 0;
  for (const screen of screens) {
    const weight = overlap(screen.area);
    if (weight > covered || (weight > 0 && weight === covered && hasCenter(screen.area))) {
      active = screen;
      covered = weight;
    }
  }
  // If the character visibly spans two work areas, let it stay between them.
  if (!active || screens.some((screen) => screen !== active && overlap(screen.area) > 0)) return null;
  const { area, scale } = active;
  const limit = EDGE_RELEASE_GAP_DIP * scale;
  const viewport = {
    left: clip((area.left - screenX) / viewportW, 0, 1),
    top: clip((area.top - screenY) / viewportH, 0, 1),
    right: clip((area.right - screenX) / viewportW, 0, 1),
    bottom: clip((area.bottom - screenY) / viewportH, 0, 1),
  };
  if (!validRect(viewport)) return null;
  // Positive means clearance inside the desktop. Negative means the pet
  // has passed the rim, not moved farther from it. Admit this only on an
  // outward drag which leaves a usable part of the real silhouette exposed.
  const visible = extent(figure.left, figure.right, area.left, area.right);
  const enoughVisible = visible >= .25 * (figure.right - figure.left);
  const choices = [["left", figure.left - area.left, -1], ["right", area.right - figure.right, 1]];
  choices.sort((a, b) => Math.abs(a[1]) - Math.abs(b[1]));
  for (const [side, clearance, direction] of choices) {
    if (clearance > limit || (clearance < -limit && (!enoughVisible
      || !Number.isFinite(dragDeltaX) || dragDeltaX * direction <= limit / 2))) continue;
    const gap = Math.abs(clearance);
    const edge = area[side];
    const seam = screens.some(({ area: other }) => other !== area
      && (side === "left" ? other.left < edge && other.right >= edge - 1
        : other.right > edge && other.left <= edge + 1)
      && extent(figure.top, figure.bottom, other.top, other.bottom) > 0);
    if (!seam) return { side, viewport, gap };
  }
  return null;
}
