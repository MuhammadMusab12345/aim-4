/* Playwright harness for the AIM hero.
   Serves the site folder over http, screenshots the hero at 4 stages for every
   phone viewport and runs the layout checks. Screenshots land in ./_dev/test-shots. */

const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const OUT = path.resolve(__dirname, '..', '..', 'test-shots');
const PORT = 8777;

const VIEWPORTS = [
  [320, 568], [360, 640], [360, 740], [375, 667],
  [390, 844], [412, 915], [430, 932], [768, 1024],
  [320, 420],                    // extra: short portrait, forces compact mode
  [1440, 900], [740, 360]        // extra: desktop + landscape phone (regression)
];
const MOBILE = new Set([[320, 568], [360, 640], [360, 740], [375, 667],
  [390, 844], [412, 915], [430, 932], [768, 1024]].map(v => v.join('x')));

const STAGES = [[0, 0.24], [0.24, 0.63], [0.63, 0.83], [0.83, 1.00]];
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

// waits until the hero's smoothed scroll progress stops moving
async function waitSettle(page) {
  let prev = null;
  for (let i = 0; i < 25; i++) {
    const p = await page.evaluate(() =>
      parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--p')) || 0);
    if (prev !== null && Math.abs(p - prev) < 0.0004) { await sleep(120); return p; }
    prev = p;
    await sleep(150);
  }
  return prev;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const server = await serve();
  const browser = await chromium.launch();
  const report = [];

  for (const [w, h] of VIEWPORTS) {
    const key = `${w}x${h}`;
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errors = [];
    page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));

    await page.goto(`http://localhost:${PORT}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('html.is-ready', { timeout: 60000 });
    await sleep(2200);                       // let the intro animation finish

    const copyHAtReady = await page.evaluate(() =>
      getComputedStyle(document.querySelector('[data-hero]')).getPropertyValue('--copy-h').trim());

    for (let s = 0; s < STAGES.length; s++) {
      const [a, b] = STAGES[s];
      const p = (a + b) / 2;
      const y = await page.evaluate(([p]) => {
        const hero = document.querySelector('[data-hero]');
        const sticky = document.querySelector('[data-sticky]');
        const range = Math.max(1, hero.offsetHeight - sticky.offsetHeight);
        return hero.offsetTop + range * p;
      }, [p]);
      await page.evaluate(y => window.scrollTo(0, y), y);
      await waitSettle(page);                // let the smoothed progress settle
      await sleep(250);                      // and the video catch up

      const shot = path.join(OUT, `m${key}_stage${s}.png`);
      await page.screenshot({ path: shot });

      const r = await page.evaluate(([p, s]) => {
        const out = {};
        const hero = document.querySelector('[data-hero]');
        const sticky = document.querySelector('[data-sticky]');
        const video = document.querySelector('[data-video]');
        const copy = document.querySelector('.hero__copy');
        const cs = getComputedStyle(hero);
        out.copyH = cs.getPropertyValue('--copy-h').trim();
        out.compact = hero.classList.contains('is-compact');
        out.split = matchMedia('(max-width: 760px) and (orientation: portrait)').matches;
        out.pNow = parseFloat(cs.getPropertyValue('--p')) || 0;
        out.videoTime = video.currentTime;

        const vr = video.getBoundingClientRect();
        const cr = copy.getBoundingClientRect();
        const vh = sticky.getBoundingClientRect().height;
        out.vh = vh;
        out.vTop = vr.top; out.vBottom = vr.bottom; out.vLeft = vr.left; out.vRight = vr.right;
        out.cTop = cr.top;
        out.videoBoxH = vr.height;
        out.minVideoOk = out.split ? vr.height >= 0.4 * vh : true;
        out.objX = cs.getPropertyValue('--obj-x').trim();
        out.panelBg = getComputedStyle(copy).backgroundColor;
        out.barVisible = getComputedStyle(document.querySelector('.hero__bar')).display !== 'none';
        const padBottom = parseFloat(getComputedStyle(copy).paddingBottom) || 0;
        const stageFloor = out.split ? cr.bottom - padBottom : Infinity;   // stages sit on this line
        const btnFloor = out.split ? cr.top : 0;
        const tyOf = (el) => {
          const t = getComputedStyle(el).transform;
          if (!t || t === 'none') return 0;
          if (t.startsWith('matrix(')) return parseFloat(t.slice(7).split(',')[5]) || 0;
          if (t.startsWith('matrix3d(')) return parseFloat(t.slice(9).split(',')[13]) || 0;
          return 0;
        };

        // the stage(s) currently on screen
        const stages = [...document.querySelectorAll('.stage')].map((el, i) => {
          const rr = el.getBoundingClientRect();
          const op = parseFloat(getComputedStyle(el).opacity);
          const visible = op > 0.05 && getComputedStyle(el).visibility !== 'hidden';
          const title = el.querySelector('.stage__title');
          const para = el.querySelector('.stage__text');
          const btns = [...el.querySelectorAll('.btn')].map(b => {
            const br = b.getBoundingClientRect();
            return {
              text: b.textContent.trim(),
              top: Math.round(br.top), bottom: Math.round(br.bottom),
              left: Math.round(br.left), right: Math.round(br.right),
              w: Math.round(br.width), h: Math.round(br.height),
              inside: br.left >= -1 && br.right <= innerWidth + 1 &&
                      br.top >= btnFloor - 1 && br.bottom <= innerHeight + 1
            };
          });
          let paraInfo = null;
          if (para && getComputedStyle(para).display !== 'none') {
            const pr = para.getBoundingClientRect();
            const lh = parseFloat(getComputedStyle(para).lineHeight) || 24;
            paraInfo = {
              top: Math.round(pr.top), lines: +(pr.height / lh).toFixed(2),
              fs: getComputedStyle(para).fontSize,
              color: getComputedStyle(para).color,
              clipped: para.scrollHeight > para.clientHeight + 1,
              text: para.textContent.trim().slice(-14)
            };
          }
          const tr = title ? title.getBoundingClientRect() : null;
          return {
            i, op, visible,
            top: Math.round(rr.top), bottom: Math.round(rr.bottom),
            titleTop: tr ? Math.round(tr.top) : null,
            titleH: tr ? Math.round(tr.height) : null,
            titleFs: title ? getComputedStyle(title).fontSize : null,
            para: paraInfo, btns,
            fitsPanel: out.split
              ? rr.top >= cr.top - 1 && rr.bottom <= cr.bottom + 1
              : rr.top >= -1 && rr.bottom <= innerHeight + 1,
            bottomOK: out.split ? Math.abs(rr.bottom - tyOf(el) - stageFloor) <= 2 : true,
            sameRow: btns.length > 1 ? Math.abs(btns[0].top - btns[1].top) < 2 : true,
            widthOverflow: rr.width > sticky.getBoundingClientRect().width + 1
          };
        });
        out.stageFloor = Math.round(stageFloor);
        out.stages = stages;

        out.hScroll = document.documentElement.scrollWidth - document.documentElement.clientWidth;
        out.docScrollW = document.documentElement.scrollWidth;
        out.innerW = innerWidth;

        // sharpest video edge for this layout
        const sharpEdge = out.split ? vr.bottom - 0.14 * vr.height : vr.bottom - 0.55 * vr.height;
        out.sharpEdge = Math.round(sharpEdge);
        out.textOk = stages.every(st => !st.visible || st.top >= sharpEdge - 0.5);
        out.paraLinesOk = stages.every(st => !st.visible || !st.para || st.para.lines <= 3.05);
        out.btnsOk = stages.every(st => !st.visible || st.btns.every(b => b.inside));
        out.stageFits = stages.every(st => !st.visible || st.fitsPanel);
        out.bottomOk = stages.every(st => !st.visible || st.bottomOK);
        out.paraClipOk = stages.every(st => !st.visible || !st.para || !st.para.clipped);
        out.videoBoxOk = out.split
          ? Math.abs(vr.bottom - cr.top) <= 1 && vr.left <= 0.5 && vr.right >= innerWidth - 0.5
          : true;
        return out;
      }, [p, s]);

      const fails = [];
      if (!r.textOk) fails.push(`text over sharp video (top ${Math.min(...r.stages.filter(x => x.visible).map(x => x.top))} < ${r.sharpEdge})`);
      if (r.hScroll > 0) fails.push(`horizontal scroll +${r.hScroll}px`);
      if (!r.minVideoOk) fails.push(`video box ${Math.round(r.videoBoxH)} < 40svh`);
      if (!r.btnsOk) fails.push('button clipped/outside viewport');
      if (!r.stageFits) fails.push('stage overflows the copy panel');
      if (!r.bottomOk) fails.push('stage not aligned to the panel bottom');
      if (!r.videoBoxOk) fails.push('video box not flush with the panel');
      if (!r.paraLinesOk) fails.push('paragraph over 3 lines');
      if (!r.paraClipOk) fails.push('paragraph text truncated');
      const vis = r.stages.filter(x => x.visible);
      if (vis.length) {
        const rows = vis.map(x => x.sameRow);
        if (rows.some(v => !v)) fails.push('action buttons wrapped to 2 rows');
        if (r.split && r.panelBg !== 'rgb(7, 18, 48)') fails.push('panel bg ' + r.panelBg);
        if (r.split && r.barVisible !== true) fails.push('mobile progress bar missing');
      }

      report.push({
        vp: key, stage: s, p: +p.toFixed(3), fails,
        compact: r.compact, split: r.split, copyH: r.copyH, floor: r.stageFloor,
        videoH: Math.round(r.videoBoxH), videoHsvh: +(r.videoBoxH / r.vh * 100).toFixed(1),
        objX: r.objX, sharpEdge: r.sharpEdge,
        visible: vis.map(x => ({ i: x.i, top: x.top, bottom: x.bottom, titleFs: x.titleFs,
          para: x.para, btns: x.btns, sameRow: x.sameRow })),
        bar: r.barVisible, t: +r.videoTime.toFixed(2), pNow: +r.pNow.toFixed(3)
      });
    }

    // rotation / resize: the panel must be re-measured and nothing may scroll sideways
    const flip = await page.evaluate(() => {
      const hero = document.querySelector('[data-hero]');
      const v = document.querySelector('[data-video]').getBoundingClientRect();
      return {
        copyH: getComputedStyle(hero).getPropertyValue('--copy-h').trim(),
        split: matchMedia('(max-width: 760px) and (orientation: portrait)').matches,
        videoH: Math.round(v.height),
        vh: Math.round(document.querySelector('[data-sticky]').getBoundingClientRect().height),
        hScroll: document.documentElement.scrollWidth - document.documentElement.clientWidth
      };
    });
    await page.setViewportSize({ width: h, height: w });      // rotate to landscape
    await sleep(500);
    const landscape = await page.evaluate(() => ({
      copyH: getComputedStyle(document.querySelector('[data-hero]')).getPropertyValue('--copy-h').trim(),
      split: matchMedia('(max-width: 760px) and (orientation: portrait)').matches,
      hScroll: document.documentElement.scrollWidth - document.documentElement.clientWidth
    }));
    await page.setViewportSize({ width: w, height: h });      // back to portrait
    await waitSettle(page);
    await sleep(200);
    const back = await page.evaluate(() => {
      const tyOf = (el) => {
        const t = getComputedStyle(el).transform;
        if (!t || t === 'none') return 0;
        if (t.startsWith('matrix(')) return parseFloat(t.slice(7).split(',')[5]) || 0;
        if (t.startsWith('matrix3d(')) return parseFloat(t.slice(9).split(',')[13]) || 0;
        return 0;
      };
      const hero = document.querySelector('[data-hero]');
      const v = document.querySelector('[data-video]').getBoundingClientRect();
      const copy = document.querySelector('.hero__copy');
      const c = copy.getBoundingClientRect();
      const floor = c.bottom - (parseFloat(getComputedStyle(copy).paddingBottom) || 0);
      const all = [...document.querySelectorAll('.stage')].filter(el =>
        parseFloat(getComputedStyle(el).opacity) > 0.05);
      const split = matchMedia('(max-width: 760px) and (orientation: portrait)').matches;
      const sharp = split ? v.bottom - 0.14 * v.height : v.bottom - 0.55 * v.height;
      return {
        copyH: getComputedStyle(hero).getPropertyValue('--copy-h').trim(),
        split,
        videoH: Math.round(v.height),
        vh: Math.round(document.querySelector('[data-sticky]').getBoundingClientRect().height),
        hScroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        textOk: all.every(el => el.getBoundingClientRect().top >= sharp - 0.5),
        flush: Math.abs(v.bottom - c.top) <= 1,
        bottomOk: all.length > 0 && all.every(el =>
          Math.abs(el.getBoundingClientRect().bottom - tyOf(el) - floor) <= 2)
      };
    });
    const rotFails = [];
    if (flip.hScroll > 0) rotFails.push('h-scroll before rotation +' + flip.hScroll);
    if (landscape.hScroll > 0) rotFails.push('h-scroll in landscape +' + landscape.hScroll);
    if (back.hScroll > 0) rotFails.push('h-scroll after rotation +' + back.hScroll);
    if (back.split !== flip.split) rotFails.push('layout mode changed after rotating back');
    if (flip.split) {
      if (!flip.copyH) rotFails.push('--copy-h missing before rotation');
      if (back.copyH !== flip.copyH) rotFails.push(`--copy-h changed: ${flip.copyH} -> ${back.copyH}`);
      if (!back.split) rotFails.push('portrait layout lost after rotating back');
      if (back.videoH < 0.4 * back.vh) rotFails.push('video box under 40svh after rotation');
      if (!back.textOk) rotFails.push('text over sharp video after rotation');
      if (!back.flush) rotFails.push('video box not flush with the panel after rotation');
      if (!back.bottomOk) rotFails.push('stage not aligned to the panel bottom after rotation');
    }
    report.push({ vp: key, stage: 'rotate', fails: rotFails, flip, landscape, back });

    // scrub smoothness: jump from stage 0 to stage 2, sample the video clock
    await page.evaluate(() => {
      const hero = document.querySelector('[data-hero]');
      const sticky = document.querySelector('[data-sticky]');
      const range = Math.max(1, hero.offsetHeight - sticky.offsetHeight);
      window.scrollTo(0, hero.offsetTop + range * 0.05);
    });
    await sleep(900);
    await page.evaluate(() => {
      const hero = document.querySelector('[data-hero]');
      const sticky = document.querySelector('[data-sticky]');
      const range = Math.max(1, hero.offsetHeight - sticky.offsetHeight);
      window.scrollTo(0, hero.offsetTop + range * 0.7);
    });
    const samples = [];
    for (let i = 0; i < 22; i++) { samples.push(await page.evaluate(() => document.querySelector('[data-video]').currentTime)); await sleep(60); }
    let reg = 0, maxJump = 0;
    for (let i = 1; i < samples.length; i++) {
      const d = samples[i] - samples[i - 1];
      if (d < -0.08) reg = Math.max(reg, -d);
      maxJump = Math.max(maxJump, Math.abs(d));
    }
    const distinct = new Set(samples.map(v => +v.toFixed(2))).size;
    const settled = await page.evaluate(() => {
      const hero = document.querySelector('[data-hero]');
      const sticky = document.querySelector('[data-sticky]');
      const range = Math.max(1, hero.offsetHeight - sticky.offsetHeight);
      return { p: -hero.getBoundingClientRect().top / range, t: document.querySelector('[data-video]').currentTime };
    });
    const expected = (() => {
      const T = [[0, 0], [0.03, 0], [0.88, 13.9], [1, 15.1]];
      for (let i = 1; i < T.length; i++) if (settled.p <= T[i][0]) {
        const [p0, t0] = T[i - 1], [p1, t1] = T[i];
        return t0 + (t1 - t0) * ((settled.p - p0) / (p1 - p0 || 1));
      }
      return 15.1;
    })();
    const scrub = { distinct, maxRegression: +reg.toFixed(3), maxJump: +maxJump.toFixed(2),
      err: +(settled.t - expected).toFixed(3), ok: reg < 0.1 && Math.abs(settled.t - expected) < 0.25 && distinct >= 5 };
    if (!scrub.ok) errors.push('scrub: ' + JSON.stringify(scrub));

    const copyHFinal = await page.evaluate(() =>
      getComputedStyle(document.querySelector('[data-hero]')).getPropertyValue('--copy-h').trim());
    if (copyHAtReady !== copyHFinal) errors.push(`--copy-h changed after reveal: ${copyHAtReady} -> ${copyHFinal}`);

    report.push({ vp: key, stage: 'scrub', fails: errors.length ? errors : [], scrub });
    await ctx.close();
  }

  await browser.close();
  server.close();

  for (const r of report) {
    const tag = r.stage === 'scrub' ? 'scrub ' : r.stage === 'rotate' ? 'rot   ' : `stage${r.stage}`;
    const mark = r.fails.length ? 'FAIL' : 'ok  ';
    console.log(`${mark} ${r.vp.padEnd(9)} ${tag.padEnd(7)} ` +
      (r.stage === 'scrub'
        ? `scrub=${JSON.stringify(r.scrub)}${r.fails.length ? ' ' + r.fails.join(' | ') : ' errors=0'}`
        : r.stage === 'rotate'
          ? `copyH ${r.flip.copyH || '-'} -> landscape ${r.landscape.split ? 'portrait!' : 'overlay'} -> ${r.back.copyH}` +
            ` videoH=${r.back.videoH}/${r.back.vh} hScroll=${r.back.hScroll}` +
            (r.fails.length ? ' ' + r.fails.join(' | ') : '')
          : `videoH=${r.videoH}px(${r.videoHsvh}%) copyH=${r.copyH} floor=${r.floor} objX=${r.objX} sharp=${r.sharpEdge}` +
          (r.compact ? ' COMPACT' : '') + (r.split ? '' : ' [overlay]') +
          (r.visible.length ? ' | ' + r.visible.map(v => `s${v.i} ${v.top}->${v.bottom} ${v.titleFs} p=${v.para ? v.para.lines + 'L@' + v.para.fs + (v.para.clipped ? '!' : '') : 'hidden'} btn[${v.btns.map(b => b.text + ':' + b.w + 'x' + b.h).join(' / ')}]${v.sameRow ? '' : ' WRAP'}`).join(' | ') : '')));
    if (r.fails.length && r.stage !== 'scrub' && r.stage !== 'rotate') console.log('      -> ' + r.fails.join(' | '));
  }
  console.log(`\n${report.filter(r => r.fails.length).length} problem rows of ${report.length}`);
}

main().catch(e => { console.error(e); process.exit(1); });
