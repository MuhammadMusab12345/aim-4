/* The hero must open with no loading screen.
   - no .loader, no logo splash, poster + headline inside ~700 ms
     (screenshots at 300 ms and 900 ms) on 1440x900 and 390x844
   - throttled network (~1.5 Mbps): scroll to 40% right after load, the text
     stage follows, no console errors, and once the video has data the frame
     equals timeAt(p) with no further scrolling
   - no visual jump between the poster and the first video frame
   - the same over file://
   - prefers-reduced-motion and live desktop <-> compact switching
   Screenshots land in ./_dev/test-shots/instant. */

const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const OUT = path.resolve(__dirname, '..', '..', 'test-shots', 'instant');
const PORT = 8793;

const TIMELINE = [[0, 0], [0.03, 0], [0.88, 13.9], [1, 15.1]];
const TIMELINE_COMPACT = [[0, 0], [0.04, 0], [0.88, 10.3], [1, 11.5]];
const STAGES_DESKTOP = [[0, 0.24], [0.24, 0.63], [0.63, 0.83], [0.83, 1]];
const STAGES_COMPACT_S = [[0, 1.4], [1.4, 6.2], [6.2, 9.5], [9.5, 11.5]];

function progressAt(t, T) {
  if (t <= T[0][1]) return T[0][0];
  for (let i = 1; i < T.length; i++) {
    const t1 = T[i][1], p1 = T[i][0], t0 = T[i - 1][1], p0 = T[i - 1][0];
    if (t <= t1) {
      const dt = t1 - t0;
      return dt <= 0 ? p1 : p0 + (p1 - p0) * ((t - t0) / dt);
    }
  }
  return T[T.length - 1][0];
}
const STAGES_COMPACT = STAGES_COMPACT_S.map(([a, b]) =>
  [progressAt(a, TIMELINE_COMPACT), progressAt(b, TIMELINE_COMPACT)]);

function stageIndexAt(p, mode) {
  const S = mode === 'compact' ? STAGES_COMPACT : STAGES_DESKTOP;
  let idx = 0;
  for (let i = 0; i < S.length; i++) if (p >= S[i][0]) idx = i;
  return idx;
}

/* the visible stages must be exactly the one that owns this progress */
function stageFails(stages, p, mode) {
  const want = stageIndexAt(p, mode);
  const out = [];
  if (stages[want] < 0.9) out.push(`stage ${want} opacity ${stages[want]}`);
  stages.forEach((op, i) => { if (i !== want && op > 0.6) out.push(`stage ${i} also visible (${op})`); });
  return out;
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.webm': 'video/webm', '.txt': 'text/plain'
};

function serve() {
  return new Promise((res) => {
    const s = http.createServer((req, rq) => {
      const p = decodeURIComponent(req.url.split('?')[0]);
      const file = path.join(ROOT, p === '/' ? 'index.html' : p);
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        rq.writeHead(404); return rq.end('nope');
      }
      rq.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(rq);
    });
    s.listen(PORT, () => res(s));
  });
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/* Playwright's own screenshot() waits for web fonts, which would ruin a
   300 ms / 900 ms deadline - capture the frame straight from the compositor. */
async function shot(page, cdp, opts) {
  const args = { format: 'png' };
  if (opts && opts.clip) {
    args.clip = { x: opts.clip.x, y: opts.clip.y, width: opts.clip.width, height: opts.clip.height, scale: 1 };
  }
  const { data } = await cdp.send('Page.captureScreenshot', args);
  const buf = Buffer.from(data, 'base64');
  if (opts && opts.path) fs.writeFileSync(opts.path, buf);
  return buf;
}

function timeAt(p, T) {
  for (let i = 1; i < T.length; i++) {
    const p1 = T[i][0];
    if (p <= p1) {
      const t1 = T[i][1], p0 = T[i - 1][0], t0 = T[i - 1][1];
      return t0 + (t1 - t0) * ((p - p0) / (p1 - p0 || 1));
    }
  }
  return T[T.length - 1][1];
}

const ignoreConsole = (t) => /googleapis|gstatic|fonts\.|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED/.test(t);

function watch(page) {
  const errors = [];
  page.on('console', m => { if (m.type() === 'error' && !ignoreConsole(m.text())) errors.push('console: ' + m.text()); });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  return errors;
}

/* brightest pixel inside a rect of a screenshot (headline must be white) */
const peakInRect = async ({ shot, rect }) => {
  const img = await new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error('img'));
    i.src = 'data:image/png;base64,' + shot;
  });
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const x = c.getContext('2d');
  x.drawImage(img, 0, 0);
  const d = x.getImageData(Math.round(rect.x), Math.round(rect.y),
    Math.max(1, Math.round(rect.w)), Math.max(1, Math.round(rect.h))).data;
  let peak = 0, n = 0, bright = 0;
  for (let i = 0; i < d.length; i += 4) {
    const l = Math.max(d[i], d[i + 1], d[i + 2]);
    peak = Math.max(peak, l);
    n++;
    if (l > 235) bright++;
  }
  return { peak, brightPct: +(bright / n * 100).toFixed(2) };
};

/* mean absolute difference (0..1) between two screenshots */
const meanDiff = async ({ a, b }) => {
  const load = (s) => new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error('img'));
    i.src = 'data:image/png;base64,' + s;
  });
  const [ia, ib] = await Promise.all([load(a), load(b)]);
  const w = Math.min(ia.naturalWidth, ib.naturalWidth);
  const h = Math.min(ia.naturalHeight, ib.naturalHeight);
  const px = (im) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d');
    x.drawImage(im, 0, 0, w, h);
    return x.getImageData(0, 0, w, h).data;
  };
  const da = px(ia), db = px(ib);
  let sum = 0;
  for (let i = 0; i < da.length; i += 4) {
    sum += Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]);
  }
  return sum / (da.length / 4 * 3 * 255);
};

async function scrollRange(page) {
  return page.evaluate(() => {
    const hero = document.querySelector('[data-hero]');
    const sticky = document.querySelector('[data-sticky]');
    return Math.max(1, hero.offsetHeight - sticky.offsetHeight);
  });
}

async function scrollToP(page, p) {
  const y = await page.evaluate(([p]) => {
    const hero = document.querySelector('[data-hero]');
    const sticky = document.querySelector('[data-sticky]');
    const range = Math.max(1, hero.offsetHeight - sticky.offsetHeight);
    return hero.offsetTop + range * p;
  }, [p]);
  await page.evaluate(y => window.scrollTo(0, y), y);
}

async function waitSettle(page) {
  let prev = null;
  for (let i = 0; i < 40; i++) {
    const p = await page.evaluate(() =>
      parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--p')) || 0);
    if (prev !== null && Math.abs(p - prev) < 0.0003) { await sleep(120); return p; }
    prev = p;
    await sleep(100);
  }
  return prev;
}

async function waitVideo(page, timeout) {
  await page.waitForFunction(() => {
    const v = document.querySelector('[data-video]');
    return v && v.readyState >= 2 && isFinite(v.duration) && v.duration > 0;
  }, null, { timeout: timeout || 60000 });
}

/* waits until video.currentTime is within tol of want (no scrolling) */
async function waitClock(page, want, tol, timeout) {
  const t0 = Date.now();
  for (;;) {
    const t = await page.evaluate(() => document.querySelector('[data-video]').currentTime);
    if (Math.abs(t - want) <= tol) return { ok: true, t, ms: Date.now() - t0 };
    if (Date.now() - t0 > (timeout || 10000)) return { ok: false, t, ms: Date.now() - t0 };
    await sleep(120);
  }
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const server = await serve();
  const browser = await chromium.launch();
  const problems = [];
  const log = [];
  const check = (tag, fails, extra) => {
    const line = (fails.length ? 'FAIL ' : 'ok   ') + tag + (extra ? ' ' + extra : '') +
      (fails.length ? '\n       -> ' + fails.join(' | ') : '');
    log.push(line);
    if (fails.length) problems.push(tag + ': ' + fails.join(' | '));
  };

  const URL = `http://localhost:${PORT}/index.html`;

  /* ======================================================================
     1) FIRST PAINT: no loader, poster + headline inside ~700 ms
     ====================================================================== */
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    const key = `${w}x${h}`;
    const mode = w <= 1100 && h >= w ? 'compact' : 'desktop';
    const wantPoster = mode === 'compact' ? 'poster-mobile.jpg' : 'poster.jpg';
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    const errors = watch(page);

    const t0 = Date.now();
    await page.goto(URL, { waitUntil: 'commit' });

    // is-ready must land within ~700 ms of navigation (polled in parallel
    // so the screenshots stay on their own schedule)
    let readyAt = null;
    const pollReady = (async () => {
      while (readyAt === null && Date.now() - t0 < 4000) {
        if (await page.evaluate(() => document.documentElement.classList.contains('is-ready'))) {
          readyAt = Date.now() - t0; return;
        }
        await sleep(15);
      }
    })();

    await sleep(Math.max(0, 300 - (Date.now() - t0)));
    const shot300 = await shot(page, cdp, { path: path.join(OUT, `${key}-300ms.png`) });

    const early = await page.evaluate(() => {
      const img = document.querySelector('.hero__poster img');
      const r = img.getBoundingClientRect();
      const v = document.querySelector('[data-video]');
      return {
        loaders: document.querySelectorAll('.loader').length,
        loaderish: [...document.querySelectorAll('[class*="loader"]')].length,
        logos: [...document.querySelectorAll('img')].filter(i => /logo/.test(i.src)).length,
        posterSrc: (img.currentSrc || img.src).split('/').pop(),
        posterLoaded: img.complete && img.naturalWidth > 0,
        posterVisible: r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight &&
          getComputedStyle(img).visibility !== 'hidden' && parseFloat(getComputedStyle(img).opacity) > 0.99,
        posterBox: { w: Math.round(r.width), h: Math.round(r.height) },
        videoReady: v.readyState,
        mode: document.documentElement.dataset.mode || null
      };
    });
    const f300 = [];
    if (early.loaders) f300.push(`${early.loaders} .loader element(s)`);
    if (early.loaderish) f300.push(`${early.loaderish} element(s) with "loader" in the class name`);
    if (early.logos) f300.push(`${early.logos} logo <img> on screen`);
    if (!early.posterLoaded) f300.push('poster image not loaded at 300 ms');
    if (!early.posterVisible) f300.push('poster not visible at 300 ms');
    if (!early.posterSrc.endsWith(wantPoster)) f300.push('poster ' + early.posterSrc);
    check(`${key} first paint (300ms)`, f300,
      `poster=${early.posterSrc} ${early.posterBox.w}x${early.posterBox.h} videoRS=${early.videoReady}`);

    await sleep(Math.max(0, 900 - (Date.now() - t0)));
    const shot900 = await shot(page, cdp, { path: path.join(OUT, `${key}-900ms.png`) });
    const late = await page.evaluate(([shot]) => {
      const h1 = document.querySelector('.stage--intro .stage__title');
      const r = h1.getBoundingClientRect();
      const spans = [...h1.querySelectorAll('.line > span')];
      return {
        rect: { x: r.left, y: r.top, w: r.width, h: r.height },
        inView: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth,
        spansUp: spans.map(s => getComputedStyle(s).transform),
        text: h1.textContent.trim().replace(/\s+/g, ' '),
        ready: document.documentElement.classList.contains('is-ready'),
        peak: null
      };
    }, [shot900.toString('base64')]);
    late.peak = await page.evaluate(peakInRect, { shot: shot900.toString('base64'), rect: late.rect });
    await pollReady;
    const f900 = [];
    if (readyAt === null) f900.push('html.is-ready never appeared');
    else if (readyAt > 700) f900.push(`is-ready at ${readyAt} ms (> 700)`);
    if (!late.ready) f900.push('no is-ready at 900 ms');
    if (!late.inView) f900.push('headline outside the viewport');
    if (late.peak.peak < 250) f900.push('headline not white (peak ' + late.peak.peak + ')');
    if (late.peak.brightPct < 0.5) f900.push('headline barely visible (' + late.peak.brightPct + '% bright)');
    if (errors.length) f900.push(...errors);
    check(`${key} headline (900ms)`, f900,
      `readyAt=${readyAt}ms peak=${late.peak.peak} bright=${late.peak.brightPct}% spans=${late.spansUp.join(' / ')}`);

    await ctx.close();
  }

  /* ======================================================================
     2) POSTER -> VIDEO: no jump at the top (video held back by a route)
     ====================================================================== */
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    const errors = watch(page);
    let release = null;
    const gate = new Promise(r => { release = r; });
    await page.route('**/assets/video/**', async (route) => {
      await gate;
      route.continue();
    });

    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => {
      const i = document.querySelector('.hero__poster img');
      return i && i.complete && i.naturalWidth > 0;
    });
    await page.waitForFunction(() => document.documentElement.classList.contains('is-ready'), null, { timeout: 5000 });
    await sleep(400);                       // let the intro settle
    const before = await page.evaluate(() => document.querySelector('[data-video]').readyState);
    const clip = await page.evaluate(() => ({ x: 0, y: 0, width: innerWidth, height: Math.round(innerHeight * 0.4) }));
    const shotA = await shot(page, cdp, { path: path.join(OUT, 'jump-before-video.png'), clip });

    release();
    await waitVideo(page, 60000);
    await waitClock(page, 0, 0.05, 15000);
    await sleep(300);
    const shotB = await shot(page, cdp, { path: path.join(OUT, 'jump-after-video.png'), clip });
    const diff = await page.evaluate(meanDiff, { a: shotA.toString('base64'), b: shotB.toString('base64') });

    const f = [];
    if (before !== 0) f.push('video already had data before the first shot (readyState ' + before + ')');
    if (diff > 0.03) f.push(`poster vs first frame differ by ${(diff * 100).toFixed(2)}%`);
    if (errors.length) f.push(...errors);
    check('poster -> first video frame (no jump)', f, `diff=${(diff * 100).toFixed(3)}%`);
    await ctx.close();
  }

  /* ======================================================================
     3) THROTTLED NETWORK (~1.5 Mbps): scroll to 40% right after load
     ====================================================================== */
  const DOWN = Math.round(1.5 * 1024 * 1024 / 8);       // 196608 B/s
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    const key = `${w}x${h}`;
    const mode = w <= 1100 && h >= w ? 'compact' : 'desktop';
    const T = mode === 'compact' ? TIMELINE_COMPACT : TIMELINE;
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errors = watch(page);
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency: 50, downloadThroughput: DOWN, uploadThroughput: DOWN
    });

    const t0 = Date.now();
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await scrollToP(page, 0.4);           // immediately after load
    const scrollAt = Date.now() - t0;

    await sleep(700);
    const during = await page.evaluate(() => {
      const hero = document.querySelector('[data-hero]');
      const sticky = document.querySelector('[data-sticky]');
      const range = Math.max(1, hero.offsetHeight - sticky.offsetHeight);
      const stages = [...document.querySelectorAll('.stage')].map(el => +parseFloat(getComputedStyle(el).opacity).toFixed(2));
      return {
        p: -hero.getBoundingClientRect().top / range,
        y: scrollY,
        stages,
        t: document.querySelector('[data-video]').currentTime,
        ready: document.querySelector('[data-video]').readyState,
        loaders: document.querySelectorAll('.loader').length,
        bar: getComputedStyle(document.querySelector('.rail__fill')).transform
      };
    });

    const f = [];
    if (Math.abs(during.p - 0.4) > 0.01) f.push(`p=${during.p.toFixed(3)} want 0.4`);
    f.push(...stageFails(during.stages, during.p, mode).map(s => 'while loading: ' + s));
    if (during.loaders) f.push('loader present');
    if (during.ready >= 2 && Math.abs(during.t - timeAt(0.4, T)) > 0.3) f.push('clock moved too early');

    // the video finishes loading on its own: the frame must match the scroll
    const waited0 = Date.now();
    let readyMs = null;
    try { await waitVideo(page, 300000); readyMs = Date.now() - waited0; } catch (e) { f.push('video never got data (300 s)'); }

    const readP = () => page.evaluate(() => {
      const hero = document.querySelector('[data-hero]');
      const sticky = document.querySelector('[data-sticky]');
      return -hero.getBoundingClientRect().top / Math.max(1, hero.offsetHeight - sticky.offsetHeight);
    });
    const expected = timeAt(await readP(), T);   // the scroll never moved
    let clock = { ok: false, t: -1, ms: 0 };
    if (readyMs !== null) clock = await waitClock(page, expected, 0.25, 15000);
    const after = await page.evaluate(() => ({
      y: scrollY,
      t: document.querySelector('[data-video]').currentTime,
      p: (() => { const hero = document.querySelector('[data-hero]'); const sticky = document.querySelector('[data-sticky]');
        return -hero.getBoundingClientRect().top / Math.max(1, hero.offsetHeight - sticky.offsetHeight); })()
    }));
    if (!clock.ok) f.push(`clock ${clock.t.toFixed(2)} want ${expected.toFixed(2)} (no scroll in between)`);
    if (Math.abs(after.y - during.y) > 2) f.push(`page scrolled on its own: ${during.y} -> ${after.y}`);
    if (errors.length) f.push(...errors);

    await page.screenshot({ path: path.join(OUT, `${key}-throttled-40pct.png`) });
    check(`throttle 1.5Mbps ${key}`, f,
      `scroll@${scrollAt}ms ready=${readyMs}ms clock=${clock.t.toFixed(2)}/${expected.toFixed(2)} in ${clock.ms}ms p=${after.p.toFixed(3)}`);
    await ctx.close();
  }

  /* ======================================================================
     4) file:// - poster first, video scrubs, no errors
     ====================================================================== */
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errors = watch(page);
    const fileUrl = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
    const t0 = Date.now();
    await page.goto(fileUrl, { waitUntil: 'commit' });
    await sleep(300);
    const early = await page.evaluate(() => {
      const img = document.querySelector('.hero__poster img');
      const r = img.getBoundingClientRect();
      return {
        loaders: document.querySelectorAll('.loader').length,
        posterLoaded: img.complete && img.naturalWidth > 0 && r.height > 0,
        posterSrc: (img.currentSrc || img.src).split('/').pop()
      };
    });
    const f = [];
    if (early.loaders) f.push('loader present');
    if (!early.posterLoaded) f.push('poster not visible at 300 ms');
    if (!early.posterSrc.endsWith('poster.jpg')) f.push('poster ' + early.posterSrc);

    await page.waitForFunction(() => document.documentElement.classList.contains('is-ready'), null, { timeout: 5000 });
    await scrollToP(page, 0.4);
    const p = await waitSettle(page);
    try { await waitVideo(page, 60000); } catch (e) { f.push('video never loaded over file://'); }
    const clock = await waitClock(page, timeAt(p, TIMELINE), 0.3, 15000);
    if (!clock.ok) f.push(`clock ${clock.t.toFixed(2)} want ${timeAt(p, TIMELINE).toFixed(2)}`);
    if (errors.length) f.push(...errors);
    await page.screenshot({ path: path.join(OUT, 'file-proto.png') });
    check('file://', f, `poster at ${Date.now() - t0}ms clock=${clock.t.toFixed(2)}`);
    await ctx.close();
  }

  /* ======================================================================
     5) prefers-reduced-motion
     ====================================================================== */
  {
    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'reduce'
    });
    const page = await ctx.newPage();
    const errors = watch(page);
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.documentElement.classList.contains('is-ready'), null, { timeout: 5000 });
    await sleep(300);
    const r = await page.evaluate(() => {
      const span = document.querySelector('.stage--intro .line > span');
      const text = document.querySelector('.stage--intro .stage__text');
      return {
        transform: getComputedStyle(span).transform,
        transition: getComputedStyle(span).transitionDuration,
        textOpacity: getComputedStyle(text).opacity,
        reveal: getComputedStyle(document.querySelector('[data-reveal]')).opacity
      };
    });
    const f = [];
    if (r.transform !== 'none') f.push('headline still transformed: ' + r.transform);
    if (r.textOpacity !== '1') f.push('intro text opacity ' + r.textOpacity);
    if (r.reveal !== '1') f.push('services reveal opacity ' + r.reveal);
    await scrollToP(page, 0.4);
    const p = await waitSettle(page);
    const stages = await page.evaluate(() =>
      [...document.querySelectorAll('.stage')].map(el => +parseFloat(getComputedStyle(el).opacity).toFixed(2)));
    f.push(...stageFails(stages, p, 'desktop'));
    try { await waitVideo(page, 60000); } catch (e) { f.push('video never loaded'); }
    const clock = await waitClock(page, timeAt(p, TIMELINE), 0.3, 15000);
    if (!clock.ok) f.push(`clock ${clock.t.toFixed(2)} want ${timeAt(p, TIMELINE).toFixed(2)}`);
    if (errors.length) f.push(...errors);
    await page.screenshot({ path: path.join(OUT, 'reduced-motion.png') });
    check('prefers-reduced-motion', f, `t=${clock.t.toFixed(2)}`);
    await ctx.close();
  }

  /* ======================================================================
     6) LIVE MODE SWITCHING desktop -> compact -> desktop
     ====================================================================== */
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errors = watch(page);
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await waitVideo(page, 60000);
    await scrollToP(page, 0.5);
    await waitSettle(page);

    const posterOf = () => page.evaluate(() => {
      const i = document.querySelector('.hero__poster img');
      return (i.currentSrc || i.src).split('/').pop();
    });

    const f = [];
    if ((await posterOf()) !== 'poster.jpg') f.push('desktop poster ' + await posterOf());

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.documentElement.dataset.mode === 'compact', null, { timeout: 10000 });
    if ((await posterOf()) !== 'poster-mobile.jpg') f.push('compact poster ' + await posterOf());
    try { await waitVideo(page, 60000); } catch (e) { f.push('compact video never loaded'); }
    const pc = await waitSettle(page);
    const wantC = timeAt(pc, TIMELINE_COMPACT);
    const cc = await waitClock(page, wantC, 0.35, 15000);
    if (!cc.ok) f.push(`compact clock ${cc.t.toFixed(2)} want ${wantC.toFixed(2)}`);
    const cs = await page.evaluate(() => ({
      stages: [...document.querySelectorAll('.stage')].map(el => +parseFloat(getComputedStyle(el).opacity).toFixed(2)),
      copyH: getComputedStyle(document.querySelector('[data-hero]')).getPropertyValue('--copy-h').trim(),
      objX: getComputedStyle(document.documentElement).getPropertyValue('--obj-x').trim()
    }));
    if (!cs.copyH) f.push('--copy-h missing in compact');
    if (cs.objX !== '50%') f.push('compact --obj-x ' + cs.objX);
    f.push(...stageFails(cs.stages, pc, 'compact').map(s => 'compact: ' + s));
    await page.screenshot({ path: path.join(OUT, 'switch-compact.png') });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForFunction(() => document.documentElement.dataset.mode === 'desktop', null, { timeout: 10000 });
    if ((await posterOf()) !== 'poster.jpg') f.push('poster after switch back ' + await posterOf());
    try { await waitVideo(page, 60000); } catch (e) { f.push('desktop video never loaded after switch'); }
    const pd = await waitSettle(page);
    const wantD = timeAt(pd, TIMELINE);
    const dc = await waitClock(page, wantD, 0.35, 15000);
    if (!dc.ok) f.push(`desktop clock ${dc.t.toFixed(2)} want ${wantD.toFixed(2)}`);
    const ds = await page.evaluate(() => ({
      stages: [...document.querySelectorAll('.stage')].map(el => +parseFloat(getComputedStyle(el).opacity).toFixed(2)),
      copyH: getComputedStyle(document.querySelector('[data-hero]')).getPropertyValue('--copy-h').trim(),
      loaders: document.querySelectorAll('.loader').length
    }));
    if (ds.copyH) f.push('leftover --copy-h ' + ds.copyH);
    if (ds.loaders) f.push('loader present after switching');
    f.push(...stageFails(ds.stages, pd, 'desktop').map(s => 'desktop: ' + s));
    if (errors.length) f.push(...errors);
    await page.screenshot({ path: path.join(OUT, 'switch-desktop.png') });
    check('live mode switching', f, `compact t=${cc.t.toFixed(2)}/${wantC.toFixed(2)} desktop t=${dc.t.toFixed(2)}/${wantD.toFixed(2)}`);
    await ctx.close();
  }

  await browser.close();
  server.close();

  console.log(log.join('\n'));
  console.log(`\n${problems.length} problem(s)`);
  if (problems.length) console.log(problems.join('\n'));
}

main().catch(e => { console.error(e); process.exit(1); });
