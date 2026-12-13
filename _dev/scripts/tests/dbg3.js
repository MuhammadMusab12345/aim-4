const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = 'F:/aim-warehousing-hero';
const MIME = { '.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.png':'image/png','.jpg':'image/jpeg','.mp4':'video/mp4','.webm':'video/webm' };
const sleep = ms => new Promise(r=>setTimeout(r,ms));
(async () => {
  const server = await new Promise(res => { const s = http.createServer((req,rq)=>{ const p=decodeURIComponent(req.url.split('?')[0]); const f=path.join(ROOT, p==='/'?'index.html':p); if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){rq.writeHead(404);return rq.end('x');} rq.writeHead(200,{'Content-Type':MIME[path.extname(f)]||'application/octet-stream'}); fs.createReadStream(f).pipe(rq);}); s.listen(8797,()=>res(s)); });
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport:{width:1440,height:900} })).newPage();
  const t0 = Date.now();
  page.on('request', r => console.log(`${Date.now()-t0}ms REQ  ${r.url().slice(0,110)}`));
  page.on('requestfinished', r => console.log(`${Date.now()-t0}ms DONE ${r.url().slice(0,110)}`));
  page.on('requestfailed', r => console.log(`${Date.now()-t0}ms FAIL ${r.url().slice(0,110)} :: ${r.failure() && r.failure().errorText}`));
  await page.goto('http://localhost:8797/index.html', { waitUntil: 'commit' });
  for (let i = 0; i < 12; i++) {
    const s = await page.evaluate(() => ({ rs: document.readyState, cls: document.documentElement.className, now: Math.round(performance.now()) }));
    console.log(`${Date.now()-t0}ms STATE ${JSON.stringify(s)}`);
    if (s.cls.includes('is-ready')) break;
    await sleep(300);
  }
  await browser.close(); server.close();
})();
