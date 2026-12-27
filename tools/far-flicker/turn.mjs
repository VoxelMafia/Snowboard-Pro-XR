// node turn.mjs <port or address> <name> '{"q":"desktop|quest","mt":1,"nears":[0.05,0.25],"n":3}' : the far range in a slow turn, counted against the same picture with exact depths. README.md
import p from 'puppeteer-core'; import fs from 'node:fs';
const [,,port,name,plan]=process.argv,P={q:'desktop',nears:[0.05,0.25],yaws:[0,1.2,2.4,3.6,4.8],n:6,step:0.0007,w:1280,h:720,fov:75,aa:1,...JSON.parse(plan??'{}')},out=process.env.OUT??'/tmp/far-flicker';
const b=await p.launch({executablePath:process.env.CHROME??'/usr/bin/google-chrome',args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--mute-audio'],defaultViewport:{width:P.w,height:P.h},protocolTimeout:600000});
fs.mkdirSync(out,{recursive:true});
const g=await b.newPage();g.on('pageerror',e=>console.log('ERR',e.message));g.on('console',m=>{const t=m.text();if(/error|warn|INVALID/i.test(m.type()+t))console.log('LOG',t.slice(0,300))});
await g.evaluateOnNewDocument(()=>{const raf=requestAnimationFrame.bind(window);window.__n=0;window.__halt=false;window.requestAnimationFrame=cb=>raf(t=>{if(__halt)return;if(window.__game)__n++;cb(t)})});
await g.goto(`${/^\d+$/.test(port)?'http://127.0.0.1:'+port:port}/?view=third&dream=0&menu=0&mountain=${P.mt??1}&quality=${P.q}${P.extra??''}`,{waitUntil:'domcontentloaded'});
await g.waitForFunction(()=>window.__game&&__n>=6,{timeout:300000,polling:300});
await g.evaluate(()=>{window.__halt=true});await new Promise(r=>setTimeout(r,1500));
const res=await g.evaluate(async P=>{
 const G=__game,R=G.renderer,S=G.scene,C=G.camera;
 G.renderer.setAnimationLoop?.(null);
 let range;S.traverse(o=>{if(o.material?.defines&&'STREAKS'in o.material.defines)range=o});
 const keep=new Set();for(let o=range;o;o=o.parent)keep.add(o);range.traverse(o=>keep.add(o));
 S.children.forEach(o=>{if(o.isLight||keep.has(o))return;const m=o.material;if(m?.type==='ShaderMaterial'&&(m.uniforms.uZenith||m.uniforms.uSeaY))return;o.__v=o.visible;o.visible=false});
 if(P.nobanner)range.children.forEach(c=>c.visible=false);
 const gl=R.getContext(),w=P.w,h=P.h;R.setPixelRatio(1);R.setSize(w,h,false);
 const eye=C.getWorldPosition(new C.position.constructor());
 const cam=C.clone(false);cam.fov=P.fov;cam.aspect=w/h;cam.far=C.far;cam.position.copy(eye);cam.matrixAutoUpdate=true;
 const shot=(near,yaw)=>{const exact=near===800;cam.near=near;cam.rotation.set(P.pitch??0.02,yaw,0,'YXZ');cam.updateProjectionMatrix();cam.updateMatrixWorld(true);R.setRenderTarget(null);R.render(S,cam);const a=new Uint8Array(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,a);return a};
 const pic=()=>R.domElement.toDataURL('image/png');
 const rows=[],pics={};
 window.__shot=shot;
 const truths={},mats=[range,...range.children].map(o=>o.material),src=mats.map(m=>m.vertexShader),plain=v=>v.replace(/gl_Position\.z = gl_Position\.w - [^;]*length\(modelMatrix[^;]*;/,'');
 const swap=f=>mats.forEach((m,i)=>{const v=f?plain(src[i]):src[i];if(m.vertexShader!==v){m.vertexShader=v;m.needsUpdate=true}});
 const real=gl.depthRange;swap(true);gl.depthRange=()=>{};real.call(gl,0,1);
 for(const yaw of P.yaws){const t=truths[yaw]=[];for(let i=0;i<P.n;i++){t.push(shot(800,yaw+i*P.step));if(i===0)pics['truth-'+yaw]=pic()}}
 swap(false);delete gl.depthRange;
 for(const yaw of P.yaws){const truth=truths[yaw];
  for(const near of P.nears){let wrong=0,flip=0,prev=null;const show=new Uint8Array(w*h);
   for(let i=0;i<P.n;i++){const a=shot(near,yaw+i*P.step);if(i===0)pics[near+'-'+yaw]=pic();const t=truth[i],bad=new Uint8Array(w*h);
    for(let k=0;k<w*h;k++){const d=Math.max(Math.abs(a[k*4]-t[k*4]),Math.abs(a[k*4+1]-t[k*4+1]),Math.abs(a[k*4+2]-t[k*4+2]));if(d>24){bad[k]=1;wrong++;show[k]=1}if(prev&&bad[k]!==prev[k])flip++}prev=bad}
   let u=0;for(let k=0;k<w*h;k++)u+=show[k];
   rows.push({yaw,near,wrongPerFrame:Math.round(wrong/P.n),changePerStep:Math.round(flip/(P.n-1)),touched:u})}}
 return{rows,pics,bits:gl.getParameter(gl.DEPTH_BITS),samples:gl.getParameter(gl.SAMPLES),near:C.near,tris:range.geometry.index.count/6,eye:eye.toArray(),order:range.renderOrder}},P);
for(const[k,d]of Object.entries(res.pics))fs.writeFileSync(`${out}/${name}-${k}.png`,Buffer.from(d.split(',')[1],'base64'));
console.log(name,JSON.stringify({bits:res.bits,samples:res.samples,near:res.near,tris:res.tris,order:res.order}));for(const r of res.rows)console.log(JSON.stringify(r));
let s={};for(const r of res.rows)(s[r.near]??=[0,0]),s[r.near][0]+=r.wrongPerFrame,s[r.near][1]+=r.changePerStep;console.log('SUM',JSON.stringify(s));
await b.close();
