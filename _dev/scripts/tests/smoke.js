const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = 'F:/aim-warehousing-hero';
const MIME = { '.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.png':'image/png','.jpg':'image/jpeg','.mp4':'video/mp4','.webm':'video/webm' };
const sleep = ms => new Promise(r=>setTimeout(r,ms));
(async () => {
  const server = await new Promise(res => { const s = http.createServer((req,rq)=>{ const p=decodeURIComponent(req.url.split('?')[0]); const f=path.join(ROOT, p==='/'?'index.html':p); if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){rq.writeHead(404);return rq.end('x');} rq.writeHead(200,{'Content-Type':MIME[path.extname(f)]||'application/octet-stream'}); fs.createReadStream(f).pipe(rq);}); s.listen(8799,()=>res(s)); });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport:{width:1440,height:900} });
  const page = await ctx.newPage();
  const errs=[]; page.on('console',m=>{if(m.type()==='error')errs.push(m.text())}); page.on('pageerror',e=>errs.push('pageerror: '+e.message));
  const t0=Date.now();
  await page.goto('http://localhost:8799/index.html',{waitUntil:'commit'});
  await sleep(300);
  console.log('300ms:', JSON.stringify(await page.evaluate(()=>{
    const i=document.querySelector('.hero__poster img'); const r=i.getBoundingClientRect();
    return { loaders:document.querySelectorAll('.loader').length, logoImgs:[...document.querySelectorAll('img')].filter(x=>/logo/.test(x.src)).length,
      poster:i.complete&&i.naturalWidth>0, src:(i.currentSrc||i.src).split('/').pop(), box:[Math.round(r.width),Math.round(r.height)],
      ready:document.documentElement.classList.contains('is-ready'), mode:document.documentElement.dataset.mode, vRS:document.querySelector('[data-video]').readyState };
  })));
  let readyAt=null; for(let i=0;i<100;i++){ if(await page.evaluate(()=>document.documentElement.classList.contains('is-ready'))){readyAt=Date.now()-t0;break;} await sleep(20);}
  console.log('is-ready at', readyAt, 'ms');
  await sleep(600);
  const shot = await page.screenshot({path:'F:/aim-warehousing-hero/_dev/test-shots/instant/smoke-900.png'});
  console.log('900ms headline:', JSON.stringify(await page.evaluate(()=>{
    const h=document.querySelector('.stage--intro .stage__title'); const r=h.getBoundingClientRect();
    return { rect:[Math.round(r.left),Math.round(r.top),Math.round(r.width),Math.round(r.height)], spans:[...h.querySelectorAll('.line>span')].map(s=>getComputedStyle(s).transform) };
  })));
  // scroll to 40%
  await page.evaluate(()=>{const hero=document.querySelector('[data-hero]');const st=document.querySelector('[data-sticky]');window.scrollTo(0, hero.offsetTop+(hero.offsetHeight-st.offsetHeight)*0.4);});
  await sleep(800);
  console.log('after scroll:', JSON.stringify(await page.evaluate(()=>{
    const hero=document.querySelector('[data-hero]');const st=document.querySelector('[data-sticky]');
    return { p:(-hero.getBoundingClientRect().top/(hero.offsetHeight-st.offsetHeight)).toFixed(3),
      stages:[...document.querySelectorAll('.stage')].map(e=>+parseFloat(getComputedStyle(e).opacity).toFixed(2)),
      t:document.querySelector('[data-video]').currentTime, vRS:document.querySelector('[data-video]').readyState };
  })));
  await page.waitForFunction(()=>{const v=document.querySelector('[data-video]');return v&&v.readyState>=2&&v.duration>0;},null,{timeout:60000}).catch(()=>console.log('VIDEO NOT READY'));
  await sleep(600);
  console.log('video:', JSON.stringify(await page.evaluate(()=>({t:document.querySelector('[data-video]').currentTime, rs:document.querySelector('[data-video]').readyState, dur:document.querySelector('[data-video]').duration}))));
  console.log('errors:', errs);
  await browser.close(); server.close();
})();
