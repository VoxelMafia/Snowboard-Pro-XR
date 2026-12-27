// node ledges.mjs <port or address> <name> [plan] : the range in a slow turn: each picture against the same one drawn 4x4 as fine (what an eye would see). "extra" = how much a pixel jumps from picture to picture beyond what the fine one does.
import p from 'puppeteer-core'; import fs from 'node:fs';
const [,,port,name,plan]=process.argv,P={q:'desktop',yaws:[0,1.2,3.6],n:5,step:0.0003,w:640,h:200,fov:17,ss:4,pitch:0.03,...JSON.parse(plan??'{}')},out=process.env.OUT??'/tmp/far-flicker';
const b=await p.launch({executablePath:process.env.CHROME??'/usr/bin/google-chrome',args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--mute-audio'],defaultViewport:{width:P.w,height:P.h},protocolTimeout:600000});
fs.mkdirSync(out,{recursive:true});
const g=await b.newPage();g.on('pageerror',e=>console.log('ERR',e.message));
await g.evaluateOnNewDocument(()=>{const raf=requestAnimationFrame.bind(window);window.__n=0;window.__halt=false;window.requestAnimationFrame=cb=>raf(t=>{if(__halt)return;if(window.__game)__n++;cb(t)})});
await g.goto(`${/^\d+$/.test(port)?'http://127.0.0.1:'+port:port}/?view=third&dream=0&menu=0&mountain=1&quality=${P.q}`,{waitUntil:'domcontentloaded'});
await g.waitForFunction(()=>window.__game&&__n>=6,{timeout:300000,polling:300});
await g.evaluate(()=>{window.__halt=true});await new Promise(r=>setTimeout(r,1200));
const res=await g.evaluate(async P=>{
 const G=__game,R=G.renderer,S=G.scene,C=G.camera;R.setAnimationLoop?.(null);
 let range;S.traverse(o=>{if(o.material?.defines&&'STREAKS'in o.material.defines)range=o});
 const keep=new Set();for(let o=range;o;o=o.parent)keep.add(o);keep.add(range);
 S.children.forEach(o=>{if(o.isLight||keep.has(o))return;o.visible=false});range.children.forEach(c=>c.visible=false);
 const gl=R.getContext(),{w,h,ss}=P;R.setPixelRatio(1);
 const cam=C.clone(false);C.getWorldPosition(cam.position);cam.fov=P.fov;cam.aspect=w/h;
 const shot=(k,yaw)=>{R.setSize(w*k,h*k,false);cam.near=0.25;cam.rotation.set(P.pitch,yaw,0,'YXZ');cam.updateProjectionMatrix();cam.updateMatrixWorld(true);R.setRenderTarget(null);R.render(S,cam);
  const W=w*k,a=new Uint8Array(W*h*k*4);gl.readPixels(0,0,W,h*k,gl.RGBA,gl.UNSIGNED_BYTE,a);const o=new Float32Array(w*h);
  for(let y=0;y<h*k;y++)for(let x=0;x<W;x++)o[(y/k|0)*w+(x/k|0)]+=a[(y*W+x)*4+1]/(k*k);return[o,R.domElement.toDataURL('image/png')]};
 const rows=[],pics={},M=range.material,F=M.fragmentShader,fineF=F.replace('float fp = length(fwidth(vP))',`float fp = ${ss}.0 * length(fwidth(vP))`).replace('fwidth(lie)',`${ss}.0 * fwidth(lie)`);
 const T={};M.fragmentShader=fineF;M.needsUpdate=true;for(const yaw of P.yaws)T[yaw]=Array.from({length:P.n},(_,i)=>shot(ss,yaw+i*P.step));M.fragmentShader=F;M.needsUpdate=true;const spots=[];
 for(const yaw of P.yaws){let pa,pt,extra=0,err=0,big=0,nr=0,ma=0,mt=0,range0=0;
  for(let i=0;i<P.n;i++){const [a,ia]=shot(1,yaw+i*P.step),[t,it]=T[yaw][i];if(i<3)pics[`${yaw}-${i}`]=ia;if(i===0)pics[`${yaw}-fine`]=it;
   for(let k=0;k<w*h;k++){ma+=a[k];mt+=t[k];err+=Math.abs(a[k]-t[k]);if(pa){const e=Math.max(0,Math.abs(a[k]-pa[k])-Math.abs(t[k]-pt[k]));extra+=e;if(e>30){big++;spots.push([yaw,i,k%w,h-1-(k/w|0),e|0])}}}pa=a;pt=t}
  rows.push({yaw,extra:+(extra/(P.n-1)/1000).toFixed(1),big:Math.round(big/(P.n-1)),err:+(err/P.n/1000).toFixed(1),mean:+(ma/P.n/w/h).toFixed(2),meanFine:+(mt/P.n/w/h).toFixed(2)})}
 return{rows,pics,spots}},P);
for(const[k,d]of Object.entries(res.pics))fs.writeFileSync(`${out}/L-${name}-${k}.png`,Buffer.from(d.split(',')[1],'base64'));
for(const r of res.rows)console.log(name,JSON.stringify(r));fs.writeFileSync(`${out}/L-${name}.json`,JSON.stringify(res.spots));await b.close();
