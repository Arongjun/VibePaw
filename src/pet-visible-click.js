// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw
// Project the rendered silhouette into a small BASE_W×BASE_H normalized bitmap.
export const HIT_COLS = 224, HIT_ROWS = 208, HIT_BYTES = HIT_COLS * HIT_ROWS / 8;
export const HIT_BOX_W = 560, HIT_BOX_H = 520;
export const HIT_ALPHA = 164;
const ACCEPTING_DEFAULT_VIEW = Object.freeze({ left:0, top:0, right:1, bottom:1 });

export function alphaHitBits(data, viewport = ACCEPTING_DEFAULT_VIEW) {
  if (!data || data.length !== HIT_COLS * HIT_ROWS * 4) return null;
  const bits = new Uint8Array(HIT_BYTES);
  for (let row=0;row<HIT_ROWS;row++) {
    const v=(row+.5)/HIT_ROWS;
    if (v<viewport.top || v>=viewport.bottom) continue;
    for (let col=0;col<HIT_COLS;col++) {
      const u=(col+.5)/HIT_COLS;
      if (u<viewport.left || u>=viewport.right) continue;
      const i=row*HIT_COLS+col;
      if (data[i*4+3]>=HIT_ALPHA) bits[i>>3]|=1<<(i&7);
    }
  }
  return bits;
}

export function alphaHitAt(bits,x,y) {
  if (!bits || !Number.isFinite(x) || !Number.isFinite(y)
      || x<0 || y<0 || x>=HIT_BOX_W || y>=HIT_BOX_H || bits.length!==HIT_BYTES) return false;
  const i=Math.floor(y*HIT_ROWS/HIT_BOX_H)*HIT_COLS+Math.floor(x*HIT_COLS/HIT_BOX_W);
  return (bits[i>>3] & (1<<(i&7)))!==0;
}

export function createVisibleHitReader(createCanvas) {
  let sample, ctx, prior;
  return {
    clear() { prior=null; },
    read(source, viewport) {
      if (!source.width || !source.height) return null;
      try {
        if (!ctx) {
          sample=createCanvas();
          sample.width=HIT_COLS;sample.height=HIT_ROWS;
          ctx=sample.getContext("2d",{willReadFrequently:true});
        }
        if (!ctx) return null;
        ctx.clearRect(0,0,HIT_COLS,HIT_ROWS);
        ctx.drawImage(source,0,0,HIT_COLS,HIT_ROWS);
        const next=alphaHitBits(ctx.getImageData(0,0,HIT_COLS,HIT_ROWS).data,viewport??ACCEPTING_DEFAULT_VIEW);
        if (!next || (prior && next.every((v,i)=>v===prior[i]))) return null;
        prior=next;
        return next;
      } catch { return null; }
    },
  };
}

export function createPetContextPress() {
  let pending=null;
  return {
    begin(visible) { pending=visible ? {} : null; return pending; },
    current() { return pending; },
    take(token, visible) {
      if (!token || pending!==token) return false;
      pending=null;
      return visible===true;
    },
    cancel() { pending=null; },
  };
}
