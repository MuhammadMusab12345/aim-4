const { chromium } = require('playwright');
const sleep = ms => new Promise(r=>setTimeout(r,ms));
(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport:{width:1440,height:900} })).newPage();
  page.on('console', m => console.log('CONSOLE', m.type(), m.text()));
  page.on('pageerror', e => console.log('PAGEERROR', e.message));
  await page.addInitScript(() => {
    window.__ev = [];
    const t0 = performance.now();
    document.addEventListener('DOMContentLoaded', () => {
      const v = document.querySelector('[data-video]');
      ['loadstart','loadedmetadata','loadeddata','canplay','canplaythrough','play','playing','pause','seeked','seeking','emptied','error','stalled','suspend','abort','durationchange'].forEach(ev =>
        v.addEventListener(ev, () => window.__ev.push(`${Math.round(performance.now())}ms ${ev} rs=${v.readyState} t=${v.currentTime.toFixed(2)} dur=${v.duration}`)));
      window.__ev.push(`${Math.round(performance.now())}ms DCL src=${v.currentSrc||v.src||'-'}`);
    }, {once:true});
  });
  const t0 = Date.now();
  await page.goto('file:///F:/aim-warehousing-hero/index.html', { waitUntil: 'commit' });
  await sleep(2500);
  await page.evaluate(() => { const hero=document.querySelector('[data-hero]'); const st=document.querySelector('[data-sticky]'); window.scrollTo(0,(hero.offsetHeight-st.offsetHeight)*0.4); });
  await sleep(2500);
  console.log(JSON.stringify(await page.evaluate(() => window.__ev), null, 1));
  console.log('state', JSON.stringify(await page.evaluate(() => { const v=document.querySelector('[data-video]'); return {rs:v.readyState, t:v.currentTime, dur:v.duration, paused:v.paused, seeking:v.seeking, src:v.currentSrc, cls:document.documentElement.className}; })));
  await browser.close();
})();
