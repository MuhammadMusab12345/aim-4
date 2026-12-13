const { chromium } = require('playwright');
const sleep = ms => new Promise(r=>setTimeout(r,ms));
(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport:{width:1440,height:900} })).newPage();
  page.on('pageerror', e => console.log('PAGEERROR', e.message));
  await page.addInitScript(() => {
    window.__ev = [];
    const t0 = performance.now();
    const log = s => window.__ev.push(Math.round(performance.now()) + 'ms ' + s);
    const origPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      log('CALL play() rs=' + this.readyState + ' paused=' + this.paused + ' src=' + (this.currentSrc||'').split('/').pop());
      const p = origPlay.apply(this, arguments);
      p.then(() => log('play resolved')).catch(e => log('play rejected ' + e.name));
      return p;
    };
    const origPause = HTMLMediaElement.prototype.pause;
    HTMLMediaElement.prototype.pause = function () { log('CALL pause()'); return origPause.apply(this, arguments); };
    const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
    Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
      configurable: true,
      get() { return d.get.call(this); },
      set(v) { log('SET currentTime=' + v + ' rs=' + this.readyState + ' seeking=' + this.seeking); d.set.call(this, v); }
    });
    const attach = v => {
      if (v.__done) return; v.__done = true;
      ['loadstart','loadedmetadata','loadeddata','canplay','play','playing','pause','seeking','seeked','emptied','error','abort','stalled'].forEach(ev =>
        v.addEventListener(ev, () => log('EV ' + ev + ' rs=' + v.readyState + ' t=' + v.currentTime.toFixed(3) + ' dur=' + v.duration)));
      log('attached video src=' + (v.currentSrc||v.getAttribute('src')||'-'));
    };
    const mo = new MutationObserver(muts => {
      for (const m of muts) for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (n.tagName === 'VIDEO') attach(n);
        n.querySelectorAll && n.querySelectorAll('video').forEach(attach);
      }
    });
    mo.observe(document, { childList: true, subtree: true });
  });
  await page.goto('file:///F:/aim-warehousing-hero/index.html', { waitUntil: 'commit' });
  await sleep(600);
  await page.evaluate(() => { const hero=document.querySelector('[data-hero]'); const st=document.querySelector('[data-sticky]'); window.scrollTo(0,(hero.offsetHeight-st.offsetHeight)*0.4); });
  await sleep(3000);
  console.log(JSON.stringify(await page.evaluate(() => window.__ev), null, 1));
  console.log('state', JSON.stringify(await page.evaluate(() => { const v=document.querySelector('[data-video]'); return {rs:v.readyState, t:v.currentTime, dur:v.duration, paused:v.paused, seeking:v.seeking, cls:document.documentElement.className}; })));
  await browser.close();
})();

