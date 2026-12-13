/* Acceptance checks for the AIM hero (Playwright + a tiny static server).
   - compact viewports must load hero-m-720 (never hero-1080 / old files)
   - the first frame must be the rear doors, not the truck
   - 5 screenshots per viewport (middle of stage 0..3 + the end)
   - headline pixels must be pure white when a stage is fully visible
   - no console errors, no horizontal overflow, no gap under the video fade
   - desktop must be unchanged (hero-1080, truck at t=0, 4 stages)
   - 1440x900 -> 390x844 -> 1440x900 live mode switching
   Screenshots land in ./_dev/test-shots. */

const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const OUT = path.resolve(__dirname, '..', '..', 'test-shots');
const REF = path.join(__dirname, 'ref');
const PORT = 8781;

const COMPACT_VPS = [[390, 844], [360, 740], [430, 932], [768, 1024], [820, 1180], [844, 390]];
const DESKTOP_VPS = [[1440, 900], [1920, 1080]];

/* --- copies of the timing in js/main.js (checked against the page) --- */
const TIMELINE = [[0, 0], [0.03, 0], [0.88, 13.9], [1, 15.1]];
const STAGES_DESKTOP = [[0, 0.24], [0.24, 0.63], [0.63, 0.83], [0.83, 1]];
const TIMELINE_COMPACT = [[0, 0], [0.04, 0], [0.88, 10.3], [1, 11.5]];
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
const STAGES_COMPACT = STAGES_COMPACT_S.map(([a, b]) =>
  [progressAt(a, TIMELINE_COMPACT), progressAt(b, TIMELINE_COMPACT)]);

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

async function waitSettle(page) {
  let prev = null;
  for (let i = 0; i < 30; i++) {
    const p = await page.evaluate(() =>
      parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--p')) || 0);
    if (prev !== null && Math.abs(p - prev) < 0.0003) { await sleep(150); return p; }
    prev = p;
    await sleep(120);
  }
  return prev;
}

async function scrollToP(page, p) {
  const y = await page.evaluate(([p]) => {
    const hero = document.querySelector('[data-hero]');
    const sticky = document.querySelector('[data-sticky]');
    const range = Math.max(1, hero.offsetHeight - sticky.offsetHeight);
    return hero.offsetTop + range * p;
  }, [p]);
  await page.evaluate(y => window.scrollTo(0, y), y);
  return waitSettle(page);
}

/* waits until the mode's video is loaded and the loading overlay is gone */
async function waitMode(page, mode) {
  const file = mode === 'compact' ? 'hero-m-720' : 'hero-1080';
  await page.waitForFunction(([mode, file]) => {
    const root = document.documentElement;
    const v = document.querySelector('[data-video]');
    return root.dataset.mode === mode &&
      root.dataset.videoFile === file &&
      !root.classList.contains('is-loading') &&
      root.classList.contains('is-ready') &&
      v && v.readyState >= 2;
  }, [mode, file], { timeout: 60000 });
}

/* ---- pixel helpers: everything runs inside the page (canvas) ---- */
/* Compares a band of the screenshot with the same band of two reference
   frames, each rendered the way the video renders it (object-fit: cover,
   object-position 50% 50% into the video box). */
const SIG_SCRIPT = async ({ shot, box, y0, y1, doors, truck }) => {
  const N = 32;
  const load = (src) => new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error('img'));
    i.src = src;
  });
  const norm = (a) => {
    let m = 0;
    for (const v of a) m += v;
    m /= a.length;
    let s = 0;
    for (const v of a) s += (v - m) * (v - m);
    s = Math.sqrt(s / a.length) || 1;
    return a.map(v => (v - m) / s);
  };
  const sigOf = (ctx, sx, sy, sw, sh) => {
    const c = document.createElement('canvas');
    c.width = N; c.height = N;
    const x = c.getContext('2d');
    x.drawImage(ctx.canvas, sx, sy, sw, sh, 0, 0, N, N);
    const d = x.getImageData(0, 0, N, N).data;
    const out = [];
    for (let i = 0; i < N * N; i++) out.push((d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114) / 255);
    return out;
  };
  const dist = (a, b) => {
    let s = 0;
    for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
    return s / a.length;
  };

  const band = {
    x: Math.round(box.x) + 2,
    y: Math.round(box.y + box.h * y0),
    w: Math.round(box.w) - 4,
    h: Math.round(box.h * (y1 - y0))
  };

  // the screenshot band, exactly as the browser painted it
  const shotImg = await load('data:image/png;base64,' + shot);
  const sc = document.createElement('canvas');
  sc.width = band.w; sc.height = band.h;
  const sx2 = sc.getContext('2d');
  sx2.drawImage(shotImg, band.x, band.y, band.w, band.h, 0, 0, band.w, band.h);
  const got = norm(sigOf(sx2, 0, 0, band.w, band.h));

  // a reference frame rendered into the same video box, then the same band
  const refSig = async (b64) => {
    const img = await load('data:image/jpeg;base64,' + b64);
    const bw = Math.round(box.w), bh = Math.round(box.h);
    const c = document.createElement('canvas');
    c.width = bw; c.height = bh;
    const x = c.getContext('2d');
    const sa = img.naturalWidth / img.naturalHeight, ta = bw / bh;
    let sx = 0, sy = 0, sw = img.naturalWidth, sh = img.naturalHeight;
    if (sa > ta) { sh = img.naturalHeight; sw = sh * ta; sx = (img.naturalWidth - sw) / 2; }
    else { sw = img.naturalWidth; sh = sw / ta; sy = (img.naturalHeight - sh) / 2; }
    x.drawImage(img, sx, sy, sw, sh, 0, 0, bw, bh);
    const b = document.createElement('canvas');
    b.width = band.w; b.height = band.h;
    b.getContext('2d').drawImage(c, band.x - Math.round(box.x), band.y - Math.round(box.y),
      band.w, band.h, 0, 0, band.w, band.h);
    return norm(sigOf(b.getContext('2d'), 0, 0, band.w, band.h));
  };

  const dDoors = dist(got, await refSig(doors));
  const dTruck = dist(got, await refSig(truck));
  return { dDoors: +dDoors.toFixed(4), dTruck: +dTruck.toFixed(4), match: dDoors < dTruck ? 'doors' : 'truck' };
};

/* brightest pixel inside a rect of the screenshot (headline must be #fff) */
const PEAK_SCRIPT = async ({ shot, rect }) => {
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
  let maxR = 0, maxG = 0, maxB = 0, n = 0, bright = 0;
  for (let i = 0; i < d.length; i += 4) {
    maxR = Math.max(maxR, d[i]); maxG = Math.max(maxG, d[i + 1]); maxB = Math.max(maxB, d[i + 2]);
    const l = (d[i] + d[i + 1] + d[i + 2]) / 3;
    n++; if (l > 240) bright++;
  }
  return { maxR, maxG, maxB, brightPct: +(bright / n * 100).toFixed(1) };
};

const REFS = {
  doors: fs.readFileSync(path.join(REF, 'doors.jpg')).toString('base64'),
  truck: fs.readFileSync(path.join(REF, 'truck.jpg')).toString('base64')
};

const FORBIDDEN_OLD = [/hero-720\./, /\/hero\.(mp4|webm)/];

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const server = await serve();
  const browser = await chromium.launch();
  const problems = [];
  const log = [];

  const check = (vp, tag, fails) => {
    if (fails.length) { problems.push(`${vp} ${tag}: ${fails.join(' | ')}`); log.push(`FAIL ${vp} ${tag} -> ${fails.join(' | ')}`); }
    else log.push(`ok   ${vp} ${tag}`);
  };

  for (const [w, h] of [...COMPACT_VPS, ...DESKTOP_VPS]) {
    const key = `${w}x${h}`;
    const mode = COMPACT_VPS.some(v => v[0] === w && v[1] === h) ? 'compact' : 'desktop';
    const wantFile = mode === 'compact' ? 'hero-m-720' : 'hero-1080';
    const stages = mode === 'compact' ? STAGES_COMPACT : STAGES_DESKTOP;
    const timeline = mode === 'compact' ? TIMELINE_COMPACT : TIMELINE;
    const isSplit = mode === 'compact' && w <= 1100 && h >= w;   // portrait compact

    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errors = [];
    const reqs = [];
    const ignore = (t) => /googleapis|gstatic|fonts\.|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED/.test(t);
    page.on('console', m => { if (m.type() === 'error' && !ignore(m.text())) errors.push('console: ' + m.text()); });
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    page.on('request', r => reqs.push(r.url()));

    await page.goto(`http://localhost:${PORT}/index.html`, { waitUntil: 'domcontentloaded' });
    await waitMode(page, mode);
    await sleep(2200);                       // let the intro animation finish

    /* ---------- network + poster ---------- */
    const netFails = [];
    const forbidden = mode === 'compact' ? [/hero-1080/, ...FORBIDDEN_OLD] : [/hero-m-720/, ...FORBIDDEN_OLD];
    const got = reqs.filter(u => /assets\/video\//.test(u));
    if (!got.some(u => u.includes(wantFile))) netFails.push(`no ${wantFile} request (${got.join(',') || 'none'})`);
    for (const u of got) for (const re of forbidden) if (re.test(u)) netFails.push('forbidden ' + u);
    const fileAttr = await page.evaluate(() => document.documentElement.dataset.videoFile);
    if (fileAttr !== wantFile) netFails.push('videoFile ' + fileAttr);
    const poster = await page.evaluate(() => {
      const img = document.querySelector('.hero__poster img');
      return (img && (img.currentSrc || img.src)) || '';
    });
    const wantPoster = mode === 'compact' ? 'poster-mobile.jpg' : 'poster.jpg';
    if (!poster || !poster.endsWith(wantPoster)) netFails.push('poster ' + poster);
    check(key, 'network', netFails);

    /* ---------- first frame: doors (compact) / truck (desktop) ---------- */
    const frameFails = [];
    await scrollToP(page, 0);
    await sleep(500);
    const t0 = await page.evaluate(() => document.querySelector('[data-video]').currentTime);
    if (t0 > 0.12) frameFails.push('start time ' + t0.toFixed(2));
    const vr = await page.evaluate(() => {
      const r = document.querySelector('[data-video]').getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height };
    });
    const band = { x: vr.x + 2, y: vr.y + vr.h * 0.25, w: vr.w - 4, h: vr.h * 0.35 };
    const shot0 = await page.screenshot();
    const sig = await page.evaluate(SIG_SCRIPT, { shot: shot0.toString('base64'), box: vr, y0: 0.25, y1: 0.6, ...REFS });
    const want = mode === 'compact' ? 'doors' : 'truck';
    if (sig.match !== want) frameFails.push(`first frame is ${sig.match} (doors=${sig.dDoors} truck=${sig.dTruck})`);
    check(key, `first-frame(${sig.match} d=${sig.dDoors}/t=${sig.dTruck})`, frameFails);

    /* ---------- stage screenshots ---------- */
    const copyH0 = await page.evaluate(() =>
      getComputedStyle(document.querySelector('[data-hero]')).getPropertyValue('--copy-h').trim());

    for (let s = 0; s < 4; s++) {
      const [a, b] = stages[s];
      const p = (a + b) / 2;
      await scrollToP(page, p);
      await sleep(350);

      const name = `${mode === 'compact' ? 'c' : 'd'}${key}_stage${s}.png`;
      const shot = await page.screenshot({ path: path.join(OUT, name) });

      const r = await page.evaluate(([p, s]) => {
        const out = {};
        const hero = document.querySelector('[data-hero]');
        const sticky = document.querySelector('[data-sticky]');
        const video = document.querySelector('[data-video]');
        const copy = document.querySelector('.hero__copy');
        out.pNow = parseFloat(getComputedStyle(hero).getPropertyValue('--p')) || 0;
        out.copyH = getComputedStyle(hero).getPropertyValue('--copy-h').trim();
        out.split = matchMedia('(orientation: portrait) and (max-width: 1100px)').matches;
        out.compactMode = document.documentElement.dataset.mode === 'compact';
        out.videoTime = video.currentTime;
        out.hScroll = document.documentElement.scrollWidth - document.documentElement.clientWidth;
        out.vr = (() => { const q = video.getBoundingClientRect(); return { t: q.top, b: q.bottom, l: q.left, r: q.right, h: q.height }; })();
        out.cTop = copy.getBoundingClientRect().top;
        out.barVisible = getComputedStyle(document.querySelector('.hero__bar')).display !== 'none';

        const vis = [...document.querySelectorAll('.stage')].map((el, i) => {
          const op = parseFloat(getComputedStyle(el).opacity);
          const title = el.querySelector('.stage__title');
          const tr = title.getBoundingClientRect();
          const cs = getComputedStyle(el);
          const tcs = getComputedStyle(title);
          const er = el.getBoundingClientRect();
          const btns = [...el.querySelectorAll('.btn')].map(b => {
            const q = b.getBoundingClientRect();
            return { text: b.textContent.trim(), top: Math.round(q.top), bottom: Math.round(q.bottom),
              left: Math.round(q.left), right: Math.round(q.right),
              inside: q.left >= -1 && q.right <= innerWidth + 1 && q.top >= -1 && q.bottom <= innerHeight + 1 };
          });
          return {
            i, op, visible: op > 0.05 && cs.visibility !== 'hidden',
            titleTop: Math.round(tr.top), titleBottom: Math.round(tr.bottom),
            titleLeft: Math.round(tr.left), titleRight: Math.round(tr.right),
            titleColor: tcs.color, titleOpacity: tcs.opacity, titleShadow: tcs.textShadow !== 'none',
            stageOpacity: op, stageTransform: cs.transform, blend: cs.mixBlendMode,
            stageTop: Math.round(er.top), stageBottom: Math.round(er.bottom),
            inViewport: tr.top >= -1 && tr.bottom <= innerHeight + 1 &&
              tr.left >= -1 && tr.right <= innerWidth + 1,
            paraHidden: !el.querySelector('.stage__text') ||
              getComputedStyle(el.querySelector('.stage__text')).display === 'none',
            paraLines: (() => {
              const p = el.querySelector('.stage__text');
              if (!p || getComputedStyle(p).display === 'none') return null;
              const lh = parseFloat(getComputedStyle(p).lineHeight) || 24;
              return +(p.getBoundingClientRect().height / lh).toFixed(2);
            })(),
            btns
          };
        });
        out.vis = vis;
        out.current = vis.filter(v => v.visible).map(v => v.i);
        out.objX = getComputedStyle(document.documentElement).getPropertyValue('--obj-x').trim();
        out.scrollLen = getComputedStyle(document.documentElement).getPropertyValue('--scroll-length').trim();
        out.railVisible = getComputedStyle(document.querySelector('[data-rail]')).display !== 'none';
        return out;
      }, [p, s]);

      const fails = [];
      if (r.hScroll > 0) fails.push(`h-scroll +${r.hScroll}px`);
      if (r.compactMode !== (mode === 'compact')) fails.push('mode ' + r.compactMode);
      if (!r.current.includes(s)) fails.push('stage ' + s + ' not visible (' + r.current + ')');
      const others = r.current.filter(i => i !== s);
      if (others.length) fails.push('other stages visible: ' + others);

      const v = r.vis[s];
      if (v && Math.abs(v.stageOpacity - 1) > 0.005) fails.push('opacity ' + v.stageOpacity);
      if (v && v.titleColor !== 'rgb(255, 255, 255)') fails.push('title color ' + v.titleColor);
      if (v && v.titleOpacity !== '1') fails.push('title opacity ' + v.titleOpacity);
      if (v && v.stageTransform !== 'none') fails.push('stage transform ' + v.stageTransform);
      if (v && v.blend !== 'normal') fails.push('blend ' + v.blend);
      if (v && !v.inViewport) fails.push('title outside viewport');
      if (v) for (const b of v.btns) if (!b.inside) fails.push(`button "${b.text}" outside viewport`);
      if (r.scrollLen !== (mode === 'compact' ? '460vh' : '600vh'))
        fails.push('--scroll-length ' + r.scrollLen);
      if (r.railVisible === isSplit) fails.push('rail visible=' + r.railVisible + ' split=' + isSplit);
      if (v && !v.paraHidden && v.paraLines != null && v.paraLines > 3.1)
        fails.push('paragraph not clamped: ' + v.paraLines + ' lines');
      // landscape compact is short: the paragraph must be gone, not squeezed
      if (mode === 'compact' && !isSplit && v && !v.paraHidden) fails.push('paragraph shown in short landscape');
      if (v && mode === 'compact' && isSplit) {
        // the whole stage must sit inside the navy panel, never over the video
        if (v.stageTop < r.cTop - 1) fails.push('stage above panel ' + v.stageTop + '<' + r.cTop);
        if (v.stageBottom > h + 1) fails.push('stage past viewport ' + v.stageBottom);
        // panel is copyH tall with 24px bottom padding: the stage must stay inside it
        if (v.stageBottom > h - 8) fails.push('stage overflows panel: ' + v.stageBottom + '/' + h);
      }

      // video clock must follow this mode's timeline
      const wantT = timeAt(p, timeline);
      if (Math.abs(r.videoTime - wantT) > 0.35) fails.push(`t=${r.videoTime.toFixed(2)} want ${wantT.toFixed(2)}`);

      if (mode === 'compact') {
        if (r.copyH !== copyH0) fails.push(`--copy-h changed ${copyH0} -> ${r.copyH}`);
        if (isSplit) {
          // text hangs from the top of the panel: no gap under the video fade
          const gap = v ? v.titleTop - r.vr.b : 999;
          if (!(gap >= -1 && gap <= 40)) fails.push(`gap video->headline ${gap}px`);
          if (!r.barVisible) fails.push('progress bar missing');
          if (Math.abs(r.vr.b - r.cTop) > 1) fails.push('video not flush with panel');
          if (r.objX !== '50%') fails.push('compact object-position not centered: ' + r.objX);

          // headline pixels must be pure white over the navy panel
          const tr = { x: v.titleLeft, y: v.titleTop, w: v.titleRight - v.titleLeft, h: v.titleBottom - v.titleTop };
          const peak = await page.evaluate(PEAK_SCRIPT, { shot: shot.toString('base64'), rect: tr });
          if (peak.maxR < 250 || peak.maxG < 250 || peak.maxB < 250)
            fails.push(`headline not white: rgb(${peak.maxR},${peak.maxG},${peak.maxB})`);
        }
      } else {
        if (r.objX === '') fails.push('--obj-x not set on desktop');
        if (r.copyH) fails.push('--copy-h set on desktop: ' + r.copyH);
      }

      log.push(`     ${key} s${s} p=${p.toFixed(3)} t=${r.videoTime.toFixed(2)}` +
        ` vis=[${r.current}] gap=${v && isSplit ? (v.titleTop - r.vr.b) : '-'} ` +
        `copyH=${r.copyH || '-'} objX=${r.objX || '-'} stageB=${v ? v.stageBottom : '-'} sb=${h}`);
      check(key, `stage${s}`, fails);
    }

    /* ---------- the end ---------- */
    await scrollToP(page, 1);
    await sleep(350);
    const endShot = await page.screenshot({ path: path.join(OUT, `${mode === 'compact' ? 'c' : 'd'}${key}_end.png`) });
    const endR = await page.evaluate(() => {
      const video = document.querySelector('[data-video]');
      const vis = [...document.querySelectorAll('.stage')].map((el, i) =>
        ({ i, op: parseFloat(getComputedStyle(el).opacity) }));
      return {
        p: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--p')) || 0,
        t: video.currentTime, dur: video.duration, vis,
        hScroll: document.documentElement.scrollWidth - document.documentElement.clientWidth
      };
    });
    const endFails = [];
    if (endR.p < 0.985) endFails.push('p=' + endR.p);
    if (endR.hScroll > 0) endFails.push('h-scroll');
    const shown = endR.vis.filter(v => v.op > 0.95).map(v => v.i);
    if (shown.join() !== '3') endFails.push('end stages [' + shown + '] opacity ' +
      endR.vis.map(v => v.op.toFixed(2)).join(','));
    const lastEnd = stages[3][1];
    if (Math.abs(endR.t - timeAt(1, timeline)) > 0.35) endFails.push(`t=${endR.t.toFixed(2)}`);
    if (endR.dur && Math.abs(endR.dur - (mode === 'compact' ? 11.54 : 15.17)) > 0.1)
      endFails.push('duration ' + endR.dur);
    check(key, 'end', endFails);

    if (errors.length) check(key, 'console', errors);
    else check(key, 'console', []);

    await ctx.close();
  }

  /* ---------- live mode switching ---------- */
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errors = [];
    const reqs = [];
    const ignore = (t) => /googleapis|gstatic|fonts\.|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED/.test(t);
    page.on('console', m => { if (m.type() === 'error' && !ignore(m.text())) errors.push('console: ' + m.text()); });
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    page.on('request', r => reqs.push(r.url()));

    await page.goto(`http://localhost:${PORT}/index.html`, { waitUntil: 'domcontentloaded' });
    await waitMode(page, 'desktop');
    await sleep(1200);
    await scrollToP(page, 0.5);
    await sleep(400);
    const mid = await page.evaluate(() => ({
      t: document.querySelector('[data-video]').currentTime,
      p: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--p')) || 0
    }));

    const fails = [];
    // -> compact
    await page.setViewportSize({ width: 390, height: 844 });
    await waitMode(page, 'compact');
    await sleep(800);
    const c = await page.evaluate(() => {
      const hero = document.querySelector('[data-hero]');
      const v = document.querySelector('[data-video]');
      const r = v.getBoundingClientRect();
      const copy = document.querySelector('.hero__copy').getBoundingClientRect();
      return {
        mode: document.documentElement.dataset.mode,
        file: document.documentElement.dataset.videoFile,
        poster: (document.querySelector('.hero__poster img').currentSrc || ''),
        t: v.currentTime,
        split: matchMedia('(orientation: portrait) and (max-width: 1100px)').matches,
        copyH: getComputedStyle(hero).getPropertyValue('--copy-h').trim(),
        flush: Math.abs(r.bottom - copy.top) <= 1,
        hScroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        loading: document.documentElement.classList.contains('is-loading')
      };
    });
    if (c.mode !== 'compact') fails.push('mode ' + c.mode);
    if (c.file !== 'hero-m-720') fails.push('file ' + c.file);
    if (!c.poster.endsWith('poster-mobile.jpg')) fails.push('poster ' + c.poster);
    if (!c.split || !c.copyH || !c.flush) fails.push('not a split layout ' + JSON.stringify(c));
    if (c.hScroll > 0) fails.push('h-scroll ' + c.hScroll);
    if (c.loading) fails.push('stuck loading');
    // the scroll position is unchanged, so the new config maps it to its own time
    const cP = await page.evaluate(() => {
      const hero = document.querySelector('[data-hero]');
      const sticky = document.querySelector('[data-sticky]');
      const range = Math.max(1, hero.offsetHeight - sticky.offsetHeight);
      return Math.min(1, Math.max(0, -hero.getBoundingClientRect().top / range));
    });
    const cWant = timeAt(cP, TIMELINE_COMPACT);
    if (Math.abs(c.t - cWant) > 0.4) fails.push(`t=${c.t.toFixed(2)} want ${cWant.toFixed(2)} at p=${cP.toFixed(3)}`);
    check('switch->compact', 'layout', fails);

    // and back
    const fails2 = [];
    await page.setViewportSize({ width: 1440, height: 900 });
    await waitMode(page, 'desktop');
    await sleep(800);
    const d = await page.evaluate(() => {
      const hero = document.querySelector('[data-hero]');
      const v = document.querySelector('[data-video]');
      return {
        mode: document.documentElement.dataset.mode,
        file: document.documentElement.dataset.videoFile,
        poster: (document.querySelector('.hero__poster img').currentSrc || ''),
        t: v.currentTime,
        copyH: getComputedStyle(hero).getPropertyValue('--copy-h').trim(),
        objX: getComputedStyle(document.documentElement).getPropertyValue('--obj-x').trim(),
        hScroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        loading: document.documentElement.classList.contains('is-loading'),
        stageOp: [...document.querySelectorAll('.stage')].map(el => getComputedStyle(el).opacity),
        stageTf: [...document.querySelectorAll('.stage')].map(el => getComputedStyle(el).transform)
      };
    });
    if (d.mode !== 'desktop') fails2.push('mode ' + d.mode);
    if (d.file !== 'hero-1080') fails2.push('file ' + d.file);
    if (!d.poster.endsWith('poster.jpg')) fails2.push('poster ' + d.poster);
    if (d.copyH) fails2.push('leftover --copy-h ' + d.copyH);
    if (!d.objX) fails2.push('--obj-x missing');
    if (d.hScroll > 0) fails2.push('h-scroll ' + d.hScroll);
    if (d.loading) fails2.push('stuck loading');
    const visNow = d.stageOp.map((op, i) => ({ op, i })).filter(v => v.op > 0.05);
    if (!visNow.length) fails2.push('no visible stage');
    for (const v of visNow) {
      if (d.stageTf[v.i] !== 'none') fails2.push(`stage ${v.i} transform ${d.stageTf[v.i]}`);
      if (Math.abs(v.op - 1) > 0.005) fails2.push(`stage ${v.i} opacity ${v.op}`);
    }
    check('switch->desktop', 'layout', fails2);

    // the desktop timeline is intact after coming back
    const fails3 = [];
    await scrollToP(page, 0.5);
    await sleep(500);
    const back = await page.evaluate(() => ({
      t: document.querySelector('[data-video]').currentTime,
      vis: [...document.querySelectorAll('.stage')].map(el => +parseFloat(getComputedStyle(el).opacity).toFixed(2))
    }));
    const wantT = timeAt(0.5, TIMELINE);
    if (Math.abs(back.t - wantT) > 0.35) fails3.push(`t=${back.t.toFixed(2)} want ${wantT.toFixed(2)}`);
    if (back.vis[1] < 0.95) fails3.push('stage1 opacity ' + back.vis[1]);
    check('switch->desktop', 'timeline', fails3);

    const urls = [...new Set(reqs.filter(u => /assets\/video\//.test(u)))];
    log.push('     switch requests: ' + urls.join(' , '));
    if (!urls.some(u => u.includes('hero-1080'))) check('switch', 'network', ['no hero-1080']);
    if (!urls.some(u => u.includes('hero-m-720'))) check('switch', 'network', ['no hero-m-720']);
    for (const u of urls) for (const re of FORBIDDEN_OLD) if (re.test(u)) check('switch', 'network', ['forbidden ' + u]);
    if (errors.length) check('switch', 'console', errors);
    else check('switch', 'console', []);
    await ctx.close();
  }

  await browser.close();
  server.close();

  console.log(log.join('\n'));
  console.log(`\n${problems.length} problem(s)`);
  if (problems.length) console.log(problems.join('\n'));
}

main().catch(e => { console.error(e); process.exit(1); });
