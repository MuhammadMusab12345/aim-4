const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..', '..');
const MIME = {'.html':'text/html','.css':'text/css','.js':'text/javascript','.png':'image/png','.jpg':'image/jpeg','.mp4':'video/mp4','.webm':'video/webm'};
const s = http.createServer((q,r)=>{const p=decodeURIComponent(q.url.split('?')[0]);const f=path.join(ROOT,p==='/'?'index.html':p);
 if(!fs.existsSync(f)){r.writeHead(404);return r.end();} r.writeHead(200,{'Content-Type':MIME[path.extname(f)]||'application/octet-stream'});fs.createReadStream(f).pipe(r);});
s.listen(8778, async () => {
  const b = await chromium.launch();
  for (const [w,h] of [[320,568],[360,740]]) {
    const ctx = await b.newContext({viewport:{width:w,height:h}});
    const p = await ctx.newPage();
    await p.goto('http://localhost:8778/index.html',{waitUntil:'domcontentloaded'});
    await p.waitForSelector('html.is-ready',{timeout:60000}); await new Promise(r=>setTimeout(r,2500));
    const out = await p.evaluate(() => {
      const row = document.querySelector('.stage--intro .stage__actions');
      const rr = row.getBoundingClientRect();
      const bs = [...row.querySelectorAll('.btn')].map(x=>{const r=x.getBoundingClientRect();
        return {t:x.textContent.trim(), w:+r.width.toFixed(2), h:r.height, top:+r.top.toFixed(1), left:+r.left.toFixed(1), right:+r.right.toFixed(1)};});
      const cs = getComputedStyle(row);
      return {rowW:+rr.width.toFixed(2), rowH:+rr.height, gap:cs.gap, wrap:cs.flexWrap,
        panelW:+document.querySelector('.hero__copy').getBoundingClientRect().width.toFixed(2),
        sameRow: Math.abs(bs[0].top-bs[1].top)<1, bs};
    });
    console.log(w+'x'+h, JSON.stringify(out,null,1));
    await ctx.close();
  }
  await b.close(); s.close();
});
