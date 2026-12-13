const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..', '..');
const MIME = {'.html':'text/html','.css':'text/css','.js':'text/javascript','.png':'image/png','.jpg':'image/jpeg','.mp4':'video/mp4','.webm':'video/webm'};
const s = http.createServer((q,r)=>{const p=decodeURIComponent(q.url.split('?')[0]);const f=path.join(ROOT,p==='/'?'index.html':p);
 if(!fs.existsSync(f)){r.writeHead(404);return r.end();} r.writeHead(200,{'Content-Type':MIME[path.extname(f)]||'application/octet-stream'});fs.createReadStream(f).pipe(r);});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function settle(p){let prev=null;for(let i=0;i<25;i++){const v=await p.evaluate(()=>parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--p'))||0);
 if(prev!==null&&Math.abs(v-prev)<0.0004){await sleep(120);return v;}prev=v;await sleep(150);}return prev;}
const STAGES=[[0,0.24],[0.24,0.63],[0.63,0.83],[0.83,1.00]];
s.listen(8780, async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({viewport:{width:320,height:568}});
  const p = await ctx.newPage();
  p.on('pageerror', e=>console.log('PAGEERROR', e.message));
  p.on('console', m=>{if(m.type()==='error')console.log('CONSOLE',m.text());});
  await p.goto('http://localhost:8780/index.html',{waitUntil:'domcontentloaded'});
  await p.waitForSelector('html.is-ready',{timeout:60000}); await sleep(2200);
  for (let s0=0;s0<4;s0++){
    const [a,bb]=STAGES[s0];const mid=(a+bb)/2;
    const y=await p.evaluate(([pp])=>{const hero=document.querySelector('[data-hero]');const st=document.querySelector('[data-sticky]');
      const r=Math.max(1,hero.offsetHeight-st.offsetHeight);return hero.offsetTop+r*pp;},[mid]);
    await p.evaluate(y=>window.scrollTo(0,y),y); await settle(p); await sleep(250);
  }
  // rotate
  await p.setViewportSize({width:568,height:320}); await sleep(500);
  await p.setViewportSize({width:320,height:568}); await settle(p); await sleep(200);
  const d = await p.evaluate(() => {
    const copy=document.querySelector('.hero__copy');const c=copy.getBoundingClientRect();
    const floor=c.bottom-(parseFloat(getComputedStyle(copy).paddingBottom)||0);
    const hero=document.querySelector('[data-hero]');
    return {copyH:getComputedStyle(hero).getPropertyValue('--copy-h'), floor:+floor.toFixed(2),
      p:getComputedStyle(document.documentElement).getPropertyValue('--p'),
      y:window.scrollY, innerH:innerHeight,
      stages:[...document.querySelectorAll('.stage')].map((el,i)=>({i,
        bottom:+el.getBoundingClientRect().bottom.toFixed(2),
        op:getComputedStyle(el).opacity, tr:getComputedStyle(el).transform, vis:getComputedStyle(el).visibility}))};
  });
  console.log(JSON.stringify(d,null,1));
  await b.close(); s.close();
});
