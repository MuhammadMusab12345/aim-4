const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = 'F:/aim-warehousing-hero';
const MIME = { '.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.png':'image/png','.jpg':'image/jpeg','.mp4':'video/mp4','.webm':'video/webm' };
const sleep = ms => new Promise(r=>setTimeout(r,ms));
(async () => {
  const server = await new Promise(res => { const s = http.createServer((req,rq)=>{ const p=decodeURIComponent(req.url.split('?')[0]); const f=path.join(ROOT, p==='/'?'index.html':p); if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){rq.writeHead(404);return rq.end('x');} rq.writeHead(200,{'Content-Type':MIME[path.extname(f)]||'application/octet-stream'}); fs.createReadStream(f).pipe(rq);}); s.listen(8796,()=>res(s)); });
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport:{width:1440,height:900} })).newPage();
  const t0 = Date.now();
  await page.goto('http://localhost:8796/index.html', { waitUntil: 'commit' });
  for (const at of [300, 700, 900]) {
    await sleep(Math.max(0, at - (Date.now()-t0)));
    await page.screenshot({ path: `F:/aim-warehousing-hero/_dev/test-shots/instant/probe-${at}ms.png` });
    console.log(at, 'shot at', Date.now()-t0, JSON.stringify(await page.evaluate(()=>({rs:document.readyState, cls:document.documentElement.className}))));
  }
  await browser.close(); server.close();
})();
