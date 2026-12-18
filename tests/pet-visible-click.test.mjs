// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { alphaHitAt, alphaHitBits, createPetContextPress, createVisibleHitReader, HIT_COLS, HIT_ROWS, HIT_BYTES } from "../src/pet-visible-click.js";

const rgba = () => new Uint8ClampedArray(HIT_COLS*HIT_ROWS*4);
function pixel(data,col,row,alpha) { data[(row*HIT_COLS+col)*4+3]=alpha; }
test("rendered alpha, holes, and displayed clipping decide the hit instead of a keyboard rectangle", () => {
  const data=rgba();
  pixel(data,80,60,255); pixel(data,81,60,150);
  pixel(data,20,86,220); pixel(data,200,180,255);
  const mask=alphaHitBits(data,{left:0.18,top:0.01,right:1,bottom:1});
  assert.equal(mask.length,HIT_BYTES);
  assert.equal(alphaHitAt(mask,201,151),true);
  assert.equal(alphaHitAt(mask,203,151),false);
  assert.equal(alphaHitAt(mask,51,216),false);
  assert.equal(alphaHitAt(mask,501,451),true);
  for(const [x,y] of [[NaN,0],[0,Infinity],[-1,3],[560,500],[500,520]])assert.equal(alphaHitAt(mask,x,y),false);
});
test("reuse one scratch reader, do not publish identical frames, update when the visible model moves", () => {
 const data=rgba(); let created=0,drew=0;
 const reader=createVisibleHitReader(()=>{created++;return {getContext:()=>({clearRect(){},drawImage(){drew++;},getImageData:()=>({data})})};});
 const src={width:100,height:100};
 pixel(data,80,60,255);const initial=reader.read(src);
 assert.ok(initial);assert.equal(reader.read(src),null);
 pixel(data,80,60,0);pixel(data,81,60,255);
 const shifted=reader.read(src);assert.ok(shifted);
 assert.equal(alphaHitAt(initial,201,151),true);
 assert.equal(alphaHitAt(shifted,201,151),false);
 assert.equal(alphaHitAt(shifted,203,151),true);
 reader.clear();assert.ok(reader.read(src));assert.equal(created,1);assert.equal(drew,4);
});
test("same Windows right press is consumed once whether contextmenu or mouseup wins; cancel and blank do not open", () => {
 const press=createPetContextPress();
 assert.equal(press.begin(false),null);assert.equal(press.take(null,true),false);
 const first=press.begin(true);
 assert.equal(press.take(first,true),true);assert.equal(press.take(first,true),false);
 const old=press.begin(true),next=press.begin(true);
 assert.equal(press.take(old,true),false);assert.equal(press.take(next,false),false);
 const interrupted=press.begin(true);press.cancel();assert.equal(press.take(interrupted,true),false);
});
test("production app and native wire share dimensions and do not fall back to broad desk rectangles after a mask", () => {
 const js=readFileSync(new URL("../src/app.js",import.meta.url),"utf8");
 const native=readFileSync(new URL("../src-tauri/src/hit.rs",import.meta.url),"utf8");
 assert.match(js,/updateVisibleHitFromFrame\(now, viewport, kbVisible\);/);
 assert.match(js,/const rects = silhouette \? \[\]/);
 assert.match(js,/petVisibleBytes = Array\.from\(next\)/);
 assert.match(js,/sampledAt - visibleHitAt < 112/);
 assert.match(js,/visible: surfaceVisible/);
 assert.match(native,/!SURFACE_VISIBLE\.load/);
 assert.match(js,/if \(isPetCanvas\(e\.target\)\) finishPetContext/);
 assert.match(native,/alpha_hit\(bits, lx, ly\) \|\| in_shapes\(&\[\], &shape\.rects/);
 assert.match(native,new RegExp("const HIT_COLS: usize = "+HIT_COLS+";"));
 assert.match(native,new RegExp("const HIT_ROWS: usize = "+HIT_ROWS+";"));
});
