const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = 'F:/aim-warehousing-hero';
const MIME = { '.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.png':'image/png','.jpg':'image/jpeg','.mp4':'video/mp4','.webm':'video/webm' };
const sleep = ms => new Promise(r=>setTimeout(r,ms));
(async () => {
  const server = await new Promise(res => { const s = http.createServer((req,rq)=>{ const p=decodeURIComponent(req.url.split('?')[0]); const f=path.join(ROOT, p==='/'?'index.html':p); if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){rq.writeHead(404);return rq.end('x');} rq.writeHead(200,{'Content-Type':MIME[path.extname(f)]||'application/octet-stream'}); fs.createReadStream(f).pipe(rq);}); s.listen(8798,()=>res(s)); });
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport:{width:1440,height:900} })).newPage();
  page.on('pageerror', e => console.log('PAGEERROR', e.message));
  await page.addInitScript(() => {
    window.__t = { start: performance.now(), dcl: null, load: null, raf: 0, fonts: null, ready: null };
    document.addEventListener('DOMContentLoaded', () => { window.__t.dcl = performance.now(); }, { once: true });
    addEventListener('load', () => { window.__t.load = performance.now(); }, { once: true });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { window.__t.fonts = performance.now(); });
    const count = () => { window.__t.raf++; requestAnimationFrame(count); };
    requestAnimationFrame(count);
    const mo = new MutationObserver(() => {
      if (document.documentElement.classList.contains('is-ready')) { window.__t.ready = performance.now(); mo.disconnect(); }
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  });
  await page.goto('http://localhost:8798/index.html', { waitUntil: 'commit' });
  for (let i = 0; i < 20; i++) {
    const s = await page.evaluate(() => ({ ...window.__t, rs: document.readyState,
      cls: document.documentElement.className, now: performance.now() }));
    console.log(JSON.stringify(s));
    if (s.ready !== null) break;
    await sleep(250);
  }
  await browser.close(); server.close();
})();
