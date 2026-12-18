// SPDX-License-Identifier: GPL-3.0-only
// Read-only evidence from the exact, isolated WebView2 instance. Never dispatch DOM input.
const port = Number(process.argv[2]);
if (!Number.isSafeInteger(port) || port < 1024 || port > 65535) throw Error("Invalid temporary port");
const list=await (await fetch(`http://127.0.0.1:${port}/json/list`,{signal:AbortSignal.timeout(2500)})).json();
const main=list.filter(t=>{
  if(t.type!=="page" || !t.webSocketDebuggerUrl) return false;
  try {const u=new URL(t.url);return ["tauri.localhost","localhost"].includes(u.hostname) && (u.pathname==="/" || u.pathname==="/index.html");}
  catch{return false;}
});
if(main.length!==1) throw Error(`Expected one product main viewport; found ${main.length}`);
const wsUrl=new URL(main[0].webSocketDebuggerUrl);
if(!["127.0.0.1","localhost"].includes(wsUrl.hostname)||Number(wsUrl.port)!==port)throw Error("Non-local read denied");
const ws=new WebSocket(wsUrl);
const expression=`(()=>{const c=document.querySelector('#stage3d');const b=c?.getBoundingClientRect(); return {hidden:document.hidden,ready:!!b&&!c.hidden&&b.width>400,pose:document.body.classList.contains('peeking'),left:document.body.classList.contains('peeking-left'),right:document.body.classList.contains('peeking-right'),clip:c?.style.clipPath||'',design:c?.dataset.design||'',width:b?.width||0};})()`;
const data=await new Promise((resolve,reject)=>{
  const timeout=setTimeout(()=>{ws.close();reject(Error("WebView2 state deadline"));},3000);
  ws.addEventListener("open",()=>ws.send(JSON.stringify({id:1,method:"Runtime.evaluate",params:{expression,returnByValue:true}})));
  ws.addEventListener("error",()=>{clearTimeout(timeout);reject(Error("Read-only WebView2 connection failed"));});
  ws.addEventListener("message",e=>{const m=JSON.parse(e.data);if(m.id!==1)return;clearTimeout(timeout);ws.close();if(m.error||m.result?.exceptionDetails)reject(Error("State read failed"));else resolve(m.result?.result?.value);});
});
if(!data||!data.ready||data.hidden)throw Error("Actual model is not visible");
console.log(JSON.stringify(data));
