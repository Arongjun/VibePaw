import assert from 'node:assert/strict';
import test from 'node:test';
import { Pile, SnowEngine } from '../src/snow-engine.js';

const window = {id:17,x:190,y:180,w:550,h:220,zOrder:1,cornerRadius:8};
const blocker = {x:140,y:180,w:705,h:120,zOrder:0};
function scene(platform='windows'){
  const e=new SnowEngine({enabled:true,autoClear:false,garlandsEnabled:false,christmasTreesEnabled:false});
  e.setPlatform(platform);
  let ts=1000;
  const sync=(y,occ,extra={})=>e.syncSurfaces({screenW:980,screenH:660,scaleFactor:1.5,workAreaTop:0,
    windows:Number.isFinite(y)?[{...window,y}]:[],occluders:occ?[blocker]:[],tsMs:ts+=16,...extra});
  sync(180,false);
  const p=e.windows[0].pile;
  for(let i=0;i<p.n;i++)p.h[i]=Math.min(p.capAt(i),8+i/200);
  p.touch();
  return {e,p,sync,stock:p.total(),old:[...p.h]};
}

test('temporary Windows cover physically parks the same bank without hidden growth or input',()=>{
 const {e,p,sync,stock,old}=scene();
 for(let turn=0;turn<12;turn++){
  sync(181,true);
  assert.equal(e.windows[0].topY,181);
  assert.equal(p.occ.every(v=>v===1),true);
  assert.equal(p.total(),0,'covered stock is not interactable height');
  assert.deepEqual([...p.coveredHeights],old);
  assert.equal(e._hitSurface(450,176),null,'visible tip above a covered support is not a hit target');
  assert.notEqual(e._sweep(450,154,200,true,null,null)?.surface?.id,window.id);
  const v=p.version;
  sync(181,true);
  assert.equal(p.version,v,'covered geometry with same mask never invalidates cached paths');
  for(let i=0;i<24;i++){
   p.add(Math.floor(p.n/2),23);
   p.relax();
  }
  assert.equal(p.total(),0);
  assert.deepEqual([...p.coveredHeights],old);
  sync(180,true);
  assert.deepEqual([...p.h],old,'moving away restores once, without duplication');
  assert.equal(p.total(),stock);
  assert.equal(p.coveredHeights,null);
  assert.equal(p.occ.every(v=>v===0),true);
 }
});

test('partial Windows cover preserves only affected columns and never sources a shake',()=>{
 const {e,p,sync,old}=scene();
 sync(181,true,{occluders:[{...blocker,x:310,w:160}]});
 const affected=[...p.occ].map(Boolean);
 assert.ok(affected.includes(true)&&affected.includes(false));
 const hiddenBefore=[...p.coveredHeights];
 assert.deepEqual(hiddenBefore,old.map((h,i)=>affected[i]?h:0));
 let i=affected.indexOf(true)+12;
 assert.ok(affected[i]);
 p.add(i,100);
 assert.equal(p.h[i],0);
 assert.deepEqual([...p.coveredHeights],hiddenBefore);
 e.trigger('shake_off');
 assert.equal(p.coveredHeights,null,'explicit clearing consumes parked snow too');
 sync(180,false);
 assert.equal(p.total(),0);
 assert.equal(p.coveredHeights,null);
});

test('no archived snow survives real removal, disabling, fullscreen, handoff or unsupported geometry',()=>{
 for(const ending of ['removed','disabled','windowsOff','fullscreen','space','resize','clear','saturated','platform']){
  const {e,p,sync}=scene();
  sync(181,true);
  assert.ok(p.coveredHeights,ending);
  if(ending==='removed')sync(null,false);
  if(ending==='disabled')e.setConfig({enabled:false});
  if(ending==='windowsOff')e.setConfig({snowOnWindows:false});
  if(ending==='fullscreen')sync(181,true,{fullscreenActive:true});
  if(ending==='space')sync(181,true,{spaceSwitched:true});
  if(ending==='resize')sync(181,true,{windows:[{...window,y:181,w:520}]});
  if(ending==='clear')p.clear();
  if(ending==='saturated')sync(181,true,{occluders:Array(48).fill(blocker)});
  if(ending==='platform')e.setPlatform('macos');
  assert.equal(p.coveredHeights,null,ending);
  e.setConfig({enabled:true,snowOnWindows:true});
  sync(180,false,{fullscreenActive:false});
  assert.equal(e.windows[0].pile.total(),0,ending);
  assert.ok(e.clumps.every(c=>!c.ledge),ending);
 }
 const {p,sync}=scene('macos');
 sync(181,true);
 assert.equal(p.total(),0);
 assert.equal(p.coveredHeights,null,'macOS stays on old collision/paint behavior');
 const huge=new Pile(9000,28);
 huge.h.fill(2);
 huge.applyOcclusion(0,41,[{x:0,y:10,w:9000,h:55,zOrder:0}],1,true);
 assert.equal(huge.coveredHeights,null,'no unbounded hidden-copies allocation');
 assert.equal(huge.total(),0);
});

test('stock cannot grow back above a smaller cap or become unsupported shoulder snow',()=>{
 const p=new Pile(200,30,{cornerRadius:18,inset:0,estimated:true});
 p.h.fill(12);
 p.applyOcclusion(0,41,[{x:0,y:10,w:200,h:55,zOrder:0}],1,true);
 assert.ok(p.supportLo>0);
 assert.ok(p.coveredHeights.slice(0,p.supportLo).every(v=>v===0));
 p.setMaxHeight(5);
 const saved=[...p.coveredHeights];
 p.setMaxHeight(30);
 p.applyOcclusion(0,41,[],1,true);
 assert.deepEqual([...p.h],saved,'no enlargement when the cap was reduced then expanded');
 assert.equal(p.coveredHeights,null);
});
