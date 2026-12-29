// Local artwork only. Keep a tiny luminance map instead of the full wallpaper.
const Liquid = (() => {
  const body=document.body;
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');
  let cfg={},map=null,active=false,away=false,palette=null;
  const pixels=(image,w,h)=>{
    const canvas=document.createElement('canvas');
    canvas.width=w;canvas.height=h;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(image,0,0,w,h);
    return ctx.getImageData(0,0,w,h).data;
  };
  function contrast(el) {
    if(!cfg.adaptiveText) {delete el.dataset.tone;return;}
    if(!map){
      if(cfg.wallpaperMode?.startsWith('preset-')){
        el.dataset.tone=cfg.wallpaperMode==='preset-aurora'?'light':'dark';
      } else delete el.dataset.tone;
      return;
    }
    const left=parseFloat(el.style.left)||0, top=parseFloat(el.style.top)||0;
    const w=parseFloat(el.style.width)||1,h=parseFloat(el.style.height)||1;
    let light=0;
    for(let i=0;i<5;i++)for(let j=0;j<4;j++){
      const x=Math.max(0,Math.min(47,Math.floor((left+w*(i+.5)/5)/innerWidth*48)));
      const y=Math.max(0,Math.min(26,Math.floor((top+h*(j+.5)/4)/innerHeight*27)));
      const k=4*(48*y+x);
      light+=map[k]*.2126+map[k+1]*.7152+map[k+2]*.0722;
    }
    const opacity=cfg.glassOpacity??.22;
    const value=light/20*(1-opacity)+(cfg.theme==='dark-frost'?26:249)*opacity;
    el.dataset.tone=value>140?'light':'dark';
  }
  const refresh=()=>document.querySelectorAll('#boxes-container .glass-box').forEach(contrast);
  function sample(image){
    try { map=image?pixels(image,48,27):null; } catch { map=null; }
    refresh();
  }
  function theme(){
    const enabled=cfg.albumColors && palette;
    body.classList.toggle('album-light',!!enabled);
    if(!enabled){
      body.style.removeProperty('--album-accent');
      body.style.removeProperty('--album-core');
    }
    if(enabled){
      body.style.setProperty('--album-accent',palette.peak);
      body.style.setProperty('--album-core',palette.glow);
    }
  }
  function artwork(img){
    palette=null;
    if(img)try {
      const p=pixels(img,28,28);
      const buckets=Array.from({length:18},()=>({w:0,r:0,g:0,b:0}));
      for(let i=0;i<p.length;i+=4){
        const r=p[i],g=p[i+1],b=p[i+2], max=Math.max(r,g,b),min=Math.min(r,g,b);
        const chroma=max-min;
        if(p[i+3]<128 || max<38 || chroma<18)continue;
        const hue=(Math.atan2(Math.sqrt(3)*(g-b),2*r-g-b)+2*Math.PI)%(2*Math.PI);
        const a=buckets[Math.floor(hue*18/(2*Math.PI))];
        const w=chroma*(1-Math.abs(max+min-265)/560);
        a.w+=w;a.r+=r*w;a.g+=g*w;a.b+=b*w;
      }
      const best=buckets.sort((a,b)=>b.w-a.w)[0];
      if(best.w>0){
        const max=Math.max(best.r,best.g,best.b);
        const color=(floor,alpha)=>'rgba('+[best.r,best.g,best.b].map(n=>Math.round(floor+(255-floor)*n/max)).join(',')+','+alpha+')';
        palette={barTop:color(130,.96),barMid:color(208,.96),barBot:color(65,.4),peak:color(158,1),
          waveFill1:color(42,.48),waveFill2:color(135,.34),waveStroke:color(162,.95),glow:color(46,.55),baseline:color(170,.35)};
      }
    } catch {}
    theme();
  }
  function stage(){
    const on=!!(cfg.musicIdle && away && active && (cfg.lyricsWheel?.enabled || cfg.audioWave?.enabled));
    if(body.classList.contains('music-showcase')===on)return;
    body.classList.toggle('music-showcase',on);
    window.dispatchEvent(new Event('showcase-changed'));
  }
  function wake(){if(away){away=false;stage();}}
  for(const evt of ['mousemove','pointerdown','keydown','wheel','dragenter'])window.addEventListener(evt,wake,{capture:true,passive:true});
  document.addEventListener('pointerdown',e=>{
    if(!cfg.liquidGlass||reduce.matches||e.button!==0)return;
    const card=e.target.closest('.glass-box,.expanded-modal,.settings-dialog');
    if(!card)return;
    const r=card.getBoundingClientRect();
    const ring=document.createElement('i');
    ring.className='water-ring';
    ring.style.left=(e.clientX-r.left)+'px';ring.style.top=(e.clientY-r.top)+'px';
    card.appendChild(ring);
    const fx=ring.animate([{scale:.08,opacity:.75},{scale:1,opacity:0}],{duration:540,easing:'cubic-bezier(.18,.65,.34,1)'});
    fx.finished.catch(()=>{}).finally(()=>ring.remove());
  },true);
  return {
    apply(next){
      cfg=next;
      body.classList.toggle('liquid',!!cfg.liquidGlass);
      body.classList.toggle('words-on',!!cfg.karaoke);
      refresh();theme();stage();
    },
    idle(flag){away=flag;stage();},
    playing(flag){active=flag;stage();},
    sample,contrast,artwork,
    colors:()=>cfg.albumColors?palette:null,
    movement:()=>!!cfg.liquidGlass && !reduce.matches,
  };
})();
