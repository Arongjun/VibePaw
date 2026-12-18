// SPDX-License-Identifier: GPL-3.0-only
// Read-only evidence from the exact, isolated WebView2 instance. Never dispatch DOM input.
const port=Number(process.argv[2]);
function done(phase, diagnostics={}) {
  console.log(JSON.stringify({ok:phase==="canvas-ready",phase,...diagnostics}));
  process.exitCode=phase==="canvas-ready"?0:2;
}
async function probe() {
  if(!Number.isSafeInteger(port)||port<1024||port>65535) return done("invalid-loopback-port");
  const endpoint="http://127.0.0.1:"+port;
  let version;
  try {
    const response=await fetch(endpoint+"/json/version",{redirect:"error",signal:AbortSignal.timeout(2500)});
    if(!response.ok)return done("cdp-version-http",{status:response.status});
    version=await response.json();
  } catch(e) {return done("cdp-version-unreachable",{code:e.cause?.code||e.name});}
  const chromiumLike=typeof version["Protocol-Version"]==="string";
  if(!chromiumLike)return done("cdp-version-unrecognized");
  let list;
  try {
    const response=await fetch(endpoint+"/json/list",{redirect:"error",signal:AbortSignal.timeout(2500)});
    if(!response.ok)return done("cdp-targets-http",{status:response.status});
    list=await response.json();
  } catch(e) {return done("cdp-targets-unreachable",{code:e.cause?.code||e.name});}
  if(!Array.isArray(list))return done("cdp-targets-malformed");
  const pages=list.filter(t=>t.type==="page");
  const properRoute=target=>{
    try {
      const u=new URL(target.url);
      return (u.protocol==="tauri:"&&u.hostname==="localhost"
       || ["http:","https:"].includes(u.protocol)&&u.hostname==="tauri.localhost")
       && ["/","/index.html"].includes(u.pathname) && u.searchParams.get("obs")!=="1";
    }catch{return false;}
  };
  const localPages=pages.filter(properRoute);
  const main=localPages.filter(t=>t.title==="VibePaw"&&typeof t.webSocketDebuggerUrl==="string");
  const info={pageCount:pages.length,productionRouteCount:localPages.length,titleMatchCount:main.length,
    blankCount:pages.filter(t=>t.url==="about:blank").length};
  if(main.length!==1)return done("cdp-main-target-unready",info);
  let wsUrl;
  try {wsUrl=new URL(main[0].webSocketDebuggerUrl);}
  catch{return done("cdp-main-websocket-invalid",info);}
  if(wsUrl.protocol!=="ws:"||!["127.0.0.1","localhost","[::1]"].includes(wsUrl.hostname)||
    Number(wsUrl.port)!==port||!wsUrl.pathname.startsWith("/devtools/page/")||wsUrl.username||wsUrl.password)
    return done("cdp-main-websocket-out-of-scope",info);
  wsUrl.hostname="127.0.0.1";
  const expression=`(()=>{const c=document.querySelector('#stage3d');const b=c?.getBoundingClientRect();const cls=document.body?.classList;return {readyState:document.readyState,hidden:document.hidden,canvasHidden:c?.hidden??true,obs:cls?.contains('obs-mode')??false,pose:cls?.contains('peeking')??false,left:cls?.contains('peeking-left')??false,right:cls?.contains('peeking-right')??false,clip:c?.style.clipPath||'',design:c?.dataset.design||'',backing:[c?.width||0,c?.height||0],box:b?{x:b.x,y:b.y,w:b.width,h:b.height}:null,viewport:[innerWidth,innerHeight]};})()`;
  const ws=new WebSocket(wsUrl);
  const answer=await new Promise(resolve=>{
    const finish=result=>{clearTimeout(timeout);ws.close();resolve(result);};
    const timeout=setTimeout(()=>finish({phase:"cdp-state-deadline"}),3500);
    ws.addEventListener("open",()=>ws.send(JSON.stringify({id:1,method:"Runtime.evaluate",params:{expression,returnByValue:true}})));
    ws.addEventListener("error",()=>finish({phase:"cdp-websocket-handshake"}));
    ws.addEventListener("message",e=>{
      let m;
      try {m=JSON.parse(e.data);}catch{return;}
      if(m.id!==1)return;
      if(m.error||m.result?.exceptionDetails)return finish({phase:"cdp-state-rejected"});
      finish({phase:"cdp-state",state:m.result?.result?.value});
    });
  });
  if(!answer.state)return done(answer.phase,info);
  const d=answer.state;
  // Normal 1024x768 first launch auto-scales to 40%: stage width about 224.
  // Never require a 400px stage to prove the canvas exists and is usable.
  if(d.obs||d.hidden||d.canvasHidden||!d.design||!d.box||d.box.w<=20||d.box.h<=20||
    !d.backing.every(n=>Number.isFinite(n)&&n>20))return done("canvas-not-visible",{...info,state:d});
  return done("canvas-ready",{...info,state:d});
}
await probe().catch(e=>done("cdp-observer-error",{code:e.name}));
