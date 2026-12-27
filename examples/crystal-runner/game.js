'use strict';
(() => {
  const canvas=document.getElementById('game'), ctx=canvas.getContext('2d');
  const score=document.getElementById('score'), message=document.getElementById('message'), error=document.getElementById('error');
  const keys=new Set();
  const crystals=[[-310,-280],[270,-310],[360,190],[-240,270],[20,20]];
  let player={x:0,z:380}, collected=new Set(), won=false, runtime, previous=0, accumulator=0;
  try { const binary=Uint8Array.from(atob(VIBE_GAME.bytes),c=>c.charCodeAt(0)); runtime=createWasmRuntime({...VIBE_GAME,bytes:binary},()=>{}); }
  catch(e) { error.hidden=false; error.textContent=`Не удалось запустить VIBE: ${e.message}`; return; }
  function reset(){ player={x:0,z:380};collected=new Set();won=false;message.hidden=true;score.textContent='0 / 5';keys.clear(); }
  document.getElementById('restart').addEventListener('click',reset);
  document.getElementById('restart-win').addEventListener('click',reset);
  function keyName(k){return ({arrowup:'up',w:'up',arrowdown:'down',s:'down',arrowleft:'left',a:'left',arrowright:'right',d:'right'})[k.toLowerCase()];}
  window.addEventListener('keydown',e=>{const key=keyName(e.key);if(key){e.preventDefault();keys.add(key);}if(e.key.toLowerCase()==='r')reset();});
  window.addEventListener('keyup',e=>{const key=keyName(e.key);if(key){e.preventDefault();keys.delete(key);}});window.addEventListener('blur',()=>keys.clear());
  document.querySelectorAll('[data-key]').forEach(button=>{const key=button.dataset.key;button.addEventListener('pointerdown',e=>{e.preventDefault();keys.add(key);button.setPointerCapture(e.pointerId);});for(const type of ['pointerup','pointercancel','lostpointercapture'])button.addEventListener(type,()=>keys.delete(key));});
  // Perspective projection from a fixed elevated camera looking toward the origin.
  const eye=[0,9,13], forward=[0,-9/Math.hypot(9,13),-13/Math.hypot(9,13)], up=[0,13/Math.hypot(9,13),-9/Math.hypot(9,13)];
  function project(v){const dx=v[0]-eye[0],dy=v[1]-eye[1],dz=v[2]-eye[2];const depth=dx*forward[0]+dy*forward[1]+dz*forward[2];const y=dx*up[0]+dy*up[1]+dz*up[2];return [480+dx*700/depth,340-y*700/depth,depth];}
  function polygon(vertices,color){ctx.beginPath();vertices.forEach((v,i)=>{const p=project(v);if(i===0)ctx.moveTo(p[0],p[1]);else ctx.lineTo(p[0],p[1]);});ctx.closePath();ctx.fillStyle=color;ctx.fill();ctx.strokeStyle='#314b3433';ctx.lineWidth=1;ctx.stroke();}
  function box(x,z,size,height,colors){const l=x-size/2,r=x+size/2,f=z+size/2,b=z-size/2;polygon([[l,0,f],[r,0,f],[r,height,f],[l,height,f]],colors[0]);polygon([[r,0,f],[r,0,b],[r,height,b],[r,height,f]],colors[1]);polygon([[l,height,f],[r,height,f],[r,height,b],[l,height,b]],colors[2]);}
  function draw(){const bg=ctx.createLinearGradient(0,0,0,650);bg.addColorStop(0,'#c8e4be');bg.addColorStop(1,'#91ba89');ctx.fillStyle=bg;ctx.fillRect(0,0,960,650);
    polygon([[-5.3,-.25,-5.3],[5.3,-.25,-5.3],[5.3,-.25,5.3],[-5.3,-.25,5.3]],'#5b8559');
    for(let z=-5;z<5;z++)for(let x=-5;x<5;x++)polygon([[x,0,z],[x+1,0,z],[x+1,0,z+1],[x,0,z+1]],(x+z)%2===0?'#99c884':'#a4d48e');
    const items=crystals.map((p,i)=>({x:p[0]/100,z:p[1]/100,index:i})).filter(p=>!collected.has(p.index));items.push({x:player.x/100,z:player.z/100,index:-1});items.sort((a,b)=>a.z-b.z);
    for(const item of items){if(item.index<0){box(item.x,item.z,.63,.75,['#354b62','#28374f','#9ed2ea']);box(item.x,item.z,.42,1.03,['#f6c995','#d9a77d','#ffe0b4']);}else{box(item.x,item.z,.43,.85,['#d18b29','#a4681c','#fff0a1']);}}
  }
  function step(){if(won)return;const dx=Number(keys.has('right'))-Number(keys.has('left')),dz=Number(keys.has('down'))-Number(keys.has('up'));player.x=runtime.callInt('move',[player.x,dx]);player.z=runtime.callInt('move',[player.z,dz]);crystals.forEach(([x,z],i)=>{if(!collected.has(i)&&runtime.callInt('near',[player.x,player.z,x,z])===1)collected.add(i);});score.textContent=`${collected.size} / ${crystals.length}`;if(collected.size===crystals.length){won=true;message.hidden=false;}}
  function frame(time){if(previous)accumulator+=Math.min(time-previous,80);previous=time;try{while(accumulator>=1000/60){step();accumulator-=1000/60;}draw();requestAnimationFrame(frame);}catch(e){error.hidden=false;error.textContent=`Ошибка игры: ${e.message}`;}}
  draw();requestAnimationFrame(frame);
})();
