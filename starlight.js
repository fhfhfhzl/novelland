/* White starlight follows the pointer; decorative, never intercepts clicks. */
(() => {
  const fine = matchMedia('(hover: hover) and (pointer: fine)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const canvas = document.createElement('canvas');
  canvas.id = 'cursor-starlight';
  canvas.setAttribute('aria-hidden','true');
  document.body.append(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  let particles=[], frame=0, last=null, w=0, h=0;
  const enabled=()=>fine.matches&&!reduced.matches;
  function resize(){
    w=innerWidth;h=innerHeight;const d=Math.min(devicePixelRatio||1,2);
    canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);
    ctx.setTransform(d,0,0,d,0,0);
  }
  function clear(){particles=[];last=null;if(frame)cancelAnimationFrame(frame);frame=0;ctx.clearRect(0,0,w,h);}
  function sparkle(x,y,now){
    const size=3+Math.random()*6;
    particles.push({x:x+(Math.random()-.5)*7,y:y+(Math.random()-.5)*7,size,born:now,life:480+Math.random()*360,rotation:(Math.random()-.5)*.8,vx:(Math.random()-.5)*.032,vy:.012+Math.random()*.025});
  }
  function paint(now){
    frame=0;ctx.clearRect(0,0,w,h);
    if(!enabled()){clear();return;}
    particles=particles.filter(p=>now-p.born<p.life);
    for(const p of particles){
      const age=Math.max(0,now-p.born),t=age/p.life,s=p.size*(1-t*.65);
      ctx.save();ctx.translate(p.x+p.vx*age,p.y+p.vy*age);ctx.rotate(p.rotation);
      ctx.globalAlpha=Math.min(1,(1-t)*1.6);
      ctx.fillStyle='#fff';ctx.shadowColor='#81b4d4';ctx.shadowBlur=5;
      ctx.beginPath();ctx.moveTo(0,-s);ctx.quadraticCurveTo(s*.15,-s*.15,s,0);
      ctx.quadraticCurveTo(s*.15,s*.15,0,s);ctx.quadraticCurveTo(-s*.15,s*.15,-s,0);
      ctx.quadraticCurveTo(-s*.15,-s*.15,0,-s);ctx.fill();ctx.restore();
    }
    if(particles.length)frame=requestAnimationFrame(paint);
  }
  addEventListener('pointermove',e=>{
    if(!enabled()||e.pointerType==='touch')return;
    const now=performance.now(),x=e.clientX,y=e.clientY;
    if(!last||now-last.time>100){sparkle(x,y,now);last={x,y,time:now};}
    else {
      const dx=x-last.x,dy=y-last.y,dist=Math.hypot(dx,dy);
      if(dist<9)return;
      const count=Math.min(7,Math.floor(dist/9));
      for(let i=1;i<=count;i++)sparkle(last.x+dx*i/count,last.y+dy*i/count,now);
      last={x,y,time:now};
    }
    if(particles.length>95)particles.splice(0,particles.length-95);
    if(!frame)frame=requestAnimationFrame(paint);
  },{passive:true});
  addEventListener('resize',resize,{passive:true});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)clear();});
  fine.addEventListener('change',clear);reduced.addEventListener('change',clear);
  resize();
})();
