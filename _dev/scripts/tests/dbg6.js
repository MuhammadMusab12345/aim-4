const { chromium } = require('playwright');
const sleep = ms => new Promise(r=>setTimeout(r,ms));
(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport:{width:1440,height:900} })).newPage();
  page.on('pageerror', e => console.log('PAGEERROR', e.message));
  await page.goto('file:///F:/aim-warehousing-hero/index.html', { waitUntil: 'commit' });
  await page.waitForFunction(() => { const v=document.querySelector('[data-video]'); return v && v.readyState>=2; }, null, {timeout:15000});
  const out = await page.evaluate(async () => {
    const v = document.querySelector('[data-video]');
    const log = [];
    v.addEventListener('play', () => log.push('event:play'));
    v.addEventListener('playing', () => log.push('event:playing'));
    const p = v.play();
    log.push('play() called, paused=' + v.paused);
    const r = await Promise.race([p.then(()=>'resolved').catch(e=>'rejected:'+e.name), new Promise(res=>setTimeout(()=>res('TIMEOUT after 4s'),4000))]);
    log.push('play() -> ' + r + ' paused=' + v.paused + ' t=' + v.currentTime);
    return log;
  });
  console.log(out.join('\n'));
  await browser.close();
})();
