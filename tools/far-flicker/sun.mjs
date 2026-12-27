// node sun.mjs <port or address> <name> <plan>: the sun's glare (picture with and without it) against how much of the sun is really free (16x16 pixels round it, exact depths)
import p from 'puppeteer-core'; import fs from 'node:fs';
const [,,port,name,plan]=process.argv,P={w:960,h:540,extra:'',spots:24,...JSON.parse(plan)};
const b=await p.launch({executablePath:process.env.CHROME??'/usr/bin/google-chrome',args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--mute-audio'],protocolTimeout:300000});
const out=process.env.OUT??'/tmp/far-flicker';fs.mkdirSync(out,{recursive:true});
const g=await b.newPage();await g.setViewport({width:P.w,height:P.h,isMobile:!!P.phone,hasTouch:!!P.phone});if(P.phone)await g.setUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36');
g.on('pageerror',e=>console.log('ERR',e.message));
await g.evaluateOnNewDocument(()=>{const raf=requestAnimationFrame.bind(window);window.__n=0;window.__halt=false;window.requestAnimationFrame=cb=>raf(t=>{if(__halt)return;if(window.__game&&__game.renderer.info.render.frame>0)__n++;cb(t)})});
await g.goto(`${/^\d+$/.test(port)?'http://127.0.0.1:'+port:port}/?dream=0&radio=0&menu=0&autopilot${P.extra}`,{waitUntil:'domcontentloaded'});
await g.waitForFunction(()=>window.__game&&__game.terrainView&&__n>=30,{timeout:60000,polling:300});await g.evaluate(()=>{window.__halt=true});await new Promise(r=>setTimeout(r,800));
const r=await g.evaluate(P=>{const G=__game,R=G.renderer,S=G.scene,gl=R.getContext(),{w,h}=P;let flare,sky=[],range;S.traverse(o=>{if(o.isLensflare)flare=o;const u=o.material?.uniforms;if(u&&(u.uZenith||u.uSeaY)&&!(o.material.defines&&'STREAKS'in o.material.defines))sky.push(o);if(o.material?.defines&&'STREAKS'in o.material.defines)range=o});
 if(!flare)return{none:G.quality.name};R.setPixelRatio(1);R.setSize(w,h,false);
 const V=new G.camera.position.constructor(),sun=V.clone(),c=G.camera.clone(false),eye=G.camera.getWorldPosition(V.clone());c.aspect=w/h;flare.getWorldPosition(sun);const dir=sun.clone().sub(eye).normalize(),anchor=flare.parent;c.near=P.near;c.fov=75;c.updateProjectionMatrix();
 const px=()=>{const a=new Uint8Array(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,a);return a};const draw=()=>{R.setRenderTarget(null);R.render(S,c);return px()};
 const base=c.position.clone();const rows=[];let pic=[];
 const D=[[0,0],[0,12],[0,-12],[8,25],[-8,-25],[15,6],[-15,-6],[20,-18],[-20,18],[0,40],[0,-40],[30,0]];
 for(let i=0;i<P.spots;i++){const [dx,dz]=D[i%D.length],dy=i===3?(P.up??900):i===5?400:i%4===2?-1.4:0;c.position.set(eye.x+dx,eye.y+dy,eye.z+dz);
  const s=G.spline.project(c.position.x+G.origin.x,c.position.z+G.origin.z,G.__s??2200,new Float64Array(2));
  const t=c.position.clone().add(dir);c.lookAt(t);c.updateMatrixWorld(true);S.children.forEach(o=>{});
  anchor.position.copy(c.position).addScaledVector(dir,3000);range.parent.position.x=c.position.x;range.parent.position.z=c.position.z;
  S.updateMatrixWorld(true);flare.visible=true;const a=draw();if(i<4)pic.push(R.domElement.toDataURL('image/jpeg',.9));flare.visible=false;const n=draw();let d=0;for(let k=0;k<a.length;k+=4)d+=a[k]-n[k];
  const bg=S.background,near=c.near;sky.forEach(o=>o.__v=o.visible);sky.forEach(o=>o.visible=false);
  // free = the background's colour stays when it is changed
  const C=bg.clone();S.background=C;C.setRGB(1,0,1);const m=draw();C.setRGB(0,1,0);const q=draw();S.background=bg;sky.forEach(o=>o.visible=o.__v);
  let f=0,rg=0;for(let y=h/2-8;y<h/2+8;y++)for(let x=w/2-8;x<w/2+8;x++){const k=(y*w+x)*4;if(Math.abs(m[k]-q[k])+Math.abs(m[k+1]-q[k+1])>120)f++}
  range.visible=false;S.background=C;C.setRGB(1,0,1);sky.forEach(o=>o.visible=false);const m2=draw();C.setRGB(0,1,0);const q2=draw();S.background=bg;sky.forEach(o=>o.visible=o.__v);range.visible=true;
  for(let y=h/2-8;y<h/2+8;y++)for(let x=w/2-8;x<w/2+8;x++){const k=(y*w+x)*4;if(Math.abs(m2[k]-q2[k])+Math.abs(m2[k+1]-q2[k+1])>120)rg++}
  rows.push([+(f/256).toFixed(2),+(rg/256).toFixed(2),Math.round(d/1000)])}
 return{rows,pic,q:G.quality.name}},P);
if(r.none)console.log(name,'no flare on',r.none);else{console.log(name,r.q,'[free, free of ground only, glare]',JSON.stringify(r.rows));r.pic.forEach((d,i)=>fs.writeFileSync(`${out}/S-${name}-${i}.jpg`,Buffer.from(d.split(',')[1],'base64')))}
await b.close();
