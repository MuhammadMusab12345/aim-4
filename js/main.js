/* ==========================================================
   AIM Warehousing: scroll-driven hero
   - The video is pinned and "scrubbed" by scroll position.
   - Scroll position is smoothed so the video glides instead of jumping.
   - Four text stages fade in and out in sync with the video.
   - Two modes, picked with one media query:
       COMPACT = (portrait and width <= 1100px)
                 or (landscape and height <= 520px)
                 -> trimmed hero-m-720 that starts at the rear doors,
                    TIMELINE_COMPACT + stage seconds, 460vh of scroll,
                    split panel in portrait / overlay in landscape.
       DESKTOP = everything else (unchanged: hero-1080, TIMELINE, 600vh).
     Rotating or resizing across that line tears the scrub code down and
     re-initialises it with the new config (no page reload needed).
   No libraries needed.
   ========================================================== */
(() => {
  'use strict';

  /* ---------------------------------------------------------
     0) INTRO - starts at the first paint, never waits for the video
     is-ready drives the headline animation. The only thing it waits
     for is the web font, capped at 500 ms so the text does not jump
     when the font swaps in.
     --------------------------------------------------------- */
  function startIntro() {
    const fonts = (document.fonts && document.fonts.ready) || Promise.resolve();
    Promise.race([fonts, new Promise((r) => setTimeout(r, 500))]).then(() => {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        document.documentElement.classList.add('is-ready');
      }));
    });
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startIntro, { once: true });
  } else {
    startIntro();
  }

  /* ---------------------------------------------------------
     1) SETTINGS YOU CAN EDIT
     --------------------------------------------------------- */

  // MOBILE_START: second of the original 1280x720 source clip (see README,
  // "HOW TO RE-ENCODE THE VIDEO") where the compact video begins.
  // The hero-m-720 files are cut with `-ss 3.6`; if you re-encode with
  // another value (3.5 ... 3.8), change this number too (see README.txt).
  const MOBILE_START = 3.6;

  // DESKTOP: scroll progress (0 = top, 1 = end of hero) -> video seconds.
  // To slow a part of the video down, give it more progress for the same seconds.
  const TIMELINE = [
    [0.00, 0.0],
    [0.03, 0.0],    // short hold on the first frame
    [0.88, 13.9],   // main journey: truck, container, box, conveyor, warehouse
    [1.00, 15.1]    // slow landing, then hold on the aerial shot
  ];

  // DESKTOP: text stages, where each one is visible (scroll progress).
  const STAGES = [
    { start: 0.00, end: 0.24 },  // truck on the road
    { start: 0.24, end: 0.63 },  // inside the container, box, label
    { start: 0.63, end: 0.83 },  // conveyor and warehouse floor
    { start: 0.83, end: 1.00 }   // aerial view
  ];

  // COMPACT: same two ideas, but the times are SECONDS INSIDE THE TRIMMED
  // file (hero-m-720 starts at MOBILE_START of the source), so the text
  // windows stay in sync with the picture no matter how the timeline is
  // retimed. They are converted to scroll progress with progressAt()
  // below - never type progress numbers here.
  const TIMELINE_COMPACT = [
    [0.00, 0.0],    // hold on the rear doors
    [0.04, 0.0],
    [0.88, 10.3],   // the journey
    [1.00, 11.5]    // landing, then hold on the aerial view
  ];
  const STAGES_COMPACT = [ // [start second, end second] of each text stage
    [0.0, 1.4],     // brand headline + buttons over the doors frame
    [1.4, 6.2],
    [6.2, 9.5],
    [9.5, 11.5]     // to the end of the trimmed file
  ];

  // Bottom scrim alpha per stage (light overall; text-shadow does the rest).
  const SCRIM = [0.32, 0.10, 0.20, 0.30];

  const FADE = 0.025;         // length of each fade (in scroll progress)
  const SMOOTHING = 6.5;      // higher = snappier, lower = floatier
  const MAX_SEEK_GAP = 0.012; // ignore tiny video-time changes (seconds)

  // COMPACT = phones and tablets, portrait or landscape.
  const MODE_MQ = '(orientation: portrait) and (max-width: 1100px), ' +
                  '(orientation: landscape) and (max-height: 520px)';
  // The half of COMPACT that uses the split layout (video on top, panel below).
  const SPLIT_MQ = '(orientation: portrait) and (max-width: 1100px)';

  /* ---------------------------------------------------------
     2) ELEMENTS
     --------------------------------------------------------- */
  const root = document.documentElement;
  const hero = document.querySelector('[data-hero]');
  const sticky = document.querySelector('[data-sticky]');
  const video = document.querySelector('[data-video]');
  const copy = document.querySelector('.hero__copy');
  const stageEls = [...document.querySelectorAll('[data-stage]')];
  const rail = document.querySelector('[data-rail]');
  const dots = rail ? [...rail.querySelectorAll('.rail__dot')] : [];
  const cue = document.querySelector('[data-cue]');
  const gotoLinks = [...document.querySelectorAll('[data-goto]')];

  if (!hero || !video) return;

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  // Always start from the top so the intro plays
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

  /* ---------------------------------------------------------
     3) HELPERS
     --------------------------------------------------------- */
  function scrollRange() {
    return Math.max(1, hero.offsetHeight - sticky.offsetHeight);
  }

  function readProgress() {
    const y = -hero.getBoundingClientRect().top;
    return clamp(y / scrollRange(), 0, 1);
  }

  // scroll progress -> video time (piecewise linear through the timeline)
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

  // video time -> scroll progress: the exact inverse of timeAt(), so the
  // compact stage windows can be written in seconds and still line up with
  // whatever the timeline says.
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

  /* ---------------------------------------------------------
     3b) MODE CONFIGS (single source of truth per mode)
     --------------------------------------------------------- */
  const MODES = {
    desktop: {
      timeline: TIMELINE,
      stages: STAGES.map(s => ({ start: s.start, end: s.end })),
      file: 'hero-1080',
      objEase: true      // 35% -> 50% (the AIM mark sits on the truck)
    },
    compact: {
      timeline: TIMELINE_COMPACT,
      stages: STAGES_COMPACT.map(([a, b]) => ({
        start: progressAt(a, TIMELINE_COMPACT),
        end: progressAt(b, TIMELINE_COMPACT)
      })),
      file: 'hero-m-720',
      objEase: false     // no logo in this crop: always 50% 50%
    }
  };

  /* ---------------------------------------------------------
     3c) PORTRAIT COMPACT: measure the copy panel
     Split layout: video box = 100svh - --copy-h, panel = --copy-h
     (tallest stage + 20px top padding + 24px + safe-area bottom padding).
     If the video box would end up under 40svh we hide the paragraphs
     (.is-compact) and measure again.
     --------------------------------------------------------- */
  const splitMQ = window.matchMedia(SPLIT_MQ);

  // reads 100svh in exactly the unit CSS uses
  const svhProbe = document.createElement('div');
  svhProbe.setAttribute('aria-hidden', 'true');
  svhProbe.style.cssText = 'position:absolute;top:0;left:0;width:0;height:100svh;visibility:hidden;pointer-events:none';
  document.body.appendChild(svhProbe);

  function tallestStage() {
    let max = 0;
    for (const el of stageEls) max = Math.max(max, el.offsetHeight);
    return max;
  }

  function measureCopy() {
    if (!copy) return;
    if (!splitMQ.matches) {
      hero.classList.remove('is-compact');
      hero.style.removeProperty('--copy-h');
      return;
    }

    const cs = getComputedStyle(copy);
    const padTop = parseFloat(cs.paddingTop) || 0;
    const padBottom = parseFloat(cs.paddingBottom) || 0;
    const svh = svhProbe.offsetHeight || window.innerHeight;
    const fit = () => Math.round(padTop + tallestStage() + padBottom);

    hero.classList.remove('is-compact');
    let panel = fit();
    if (svh - panel < svh * 0.4) {        // video box would be under 40svh
      hero.classList.add('is-compact');
      panel = fit();
    }
    hero.style.setProperty('--copy-h', panel + 'px');
  }

  measureCopy();
  window.addEventListener('load', measureCopy);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(measureCopy);
  // the web font arrives after the first paint (it is not render blocking):
  // re-measure the copy panel whenever a batch of fonts finishes
  if (document.fonts && document.fonts.addEventListener) {
    document.fonts.addEventListener('loadingdone', measureCopy);
  }
  window.addEventListener('resize', measureCopy);
  window.addEventListener('orientationchange', measureCopy);
  if (splitMQ.addEventListener) splitMQ.addEventListener('change', measureCopy);
  else if (splitMQ.addListener) splitMQ.addListener(measureCopy);

  /* ---------------------------------------------------------
     4) THE SCRUB APP - one instance per mode, destroyed on switch
     --------------------------------------------------------- */
  function createApp(modeKey) {
    const cfg = MODES[modeKey];
    const T = cfg.timeline;
    const stages = cfg.stages;

    // rail dots sit at each stage's start
    dots.forEach((d, i) => { d.style.top = (stages[i].start * 100) + '%'; });

    let target = 0;
    let current = 0;
    let running = false;
    let raf = 0;
    let lastFrame = 0;
    let pendingTime = null;
    let lastTime = -1;
    let hasFrame = false;   // the video has data: seeks can reach it

    /* ---- seeking: only one at a time, newest target wins ----
       Before the video is ready the target is only remembered (pending);
       videoReady() applies it the moment loadeddata fires, so the frame
       matches the scroll position without any extra scrolling. */
    function applySeek() {
      if (pendingTime === null) return;
      const t = pendingTime;
      pendingTime = null;
      try { video.currentTime = t; } catch (e) { /* not seekable yet */ }
    }

    function seekTo(t) {
      const maxT = isFinite(video.duration) ? video.duration - 0.04 : t;
      t = clamp(t, 0, maxT);
      if (Math.abs(t - lastTime) < MAX_SEEK_GAP) return;
      lastTime = t;
      pendingTime = t;
      if (hasFrame && !video.seeking) applySeek();
    }

    const onSeeked = () => { if (hasFrame && pendingTime !== null) applySeek(); };
    video.addEventListener('seeked', onSeeked);

    /* the video has a decoded frame now: show the one the scroll asks for */
    function videoReady() {
      hasFrame = true;
      lastTime = -1;
      if (pendingTime === null) pendingTime = timeAt(current, T);
      if (isFinite(video.duration)) pendingTime = clamp(pendingTime, 0, video.duration - 0.04);
      applySeek();
    }

    /* ---- render ---- */
    function renderStages(p) {
      let idx = 0;
      const fades = [];

      stageEls.forEach((el, i) => {
        const s = stages[i];
        const first = i === 0;
        const last = i === stages.length - 1;

        const fadeIn = first ? 1 : smooth(s.start, s.start + FADE, p);
        const fadeOut = last ? 0 : smooth(s.end - FADE, s.end, p);
        const opacity = fadeIn * (1 - fadeOut);
        fades.push({ in: fadeIn, out: fadeOut });

        const rise = reduceMotion ? 0 : (1 - fadeIn) * 30 - fadeOut * 22;
        el.style.opacity = opacity.toFixed(3);
        el.style.transform = rise ? `translate3d(0, ${rise.toFixed(1)}px, 0)` : 'none';
        el.style.visibility = opacity < 0.01 ? 'hidden' : 'visible';

        if (p >= s.start) idx = i;
      });

      // Adaptive bottom scrim: blend stage alphas with the same fade values
      let scrim = SCRIM[0];
      for (let i = 1; i < SCRIM.length; i++) {
        const t = Math.max(fades[i - 1].out, fades[i].in);
        scrim += (SCRIM[i] - scrim) * t;
      }
      root.style.setProperty('--scrim', scrim.toFixed(3));

      // Crop (desktop only): start on the logo end of the container and ease
      // to centered. The compact crop has no logo, so it stays at 50% 50%.
      if (cfg.objEase) {
        const obj0 = 35;
        root.style.setProperty('--obj-x',
          (obj0 + (50 - obj0) * smooth(0, stages[1].start, p)).toFixed(1) + '%');
      }

      // rail dots
      dots.forEach((d, i) => {
        d.classList.toggle('is-on', p >= stages[i].start);
        d.classList.toggle('is-current', i === idx);
      });
    }

    function render(p) {
      seekTo(timeAt(p, T));
      renderStages(p);
      root.style.setProperty('--p', p.toFixed(4));
      if (cue) cue.style.opacity = p > 0.015 ? '0' : '1';
    }

    /* ---- smoothed scroll loop ---- */
    function tick(now) {
      const dt = Math.min((now - lastFrame) / 1000, 0.05);
      lastFrame = now;

      const k = reduceMotion ? 1 : 1 - Math.exp(-SMOOTHING * dt);
      current += (target - current) * k;
      if (Math.abs(target - current) < 0.00005) current = target;

      render(current);

      if (current !== target) {
        raf = requestAnimationFrame(tick);
      } else {
        running = false;
        raf = 0;
      }
    }

    function onScroll() {
      target = readProgress();
      if (!running) {
        running = true;
        lastFrame = performance.now();
        raf = requestAnimationFrame(tick);
      }
    }

    function onResize() { onScroll(); }

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);

    /* ---- navigation (jump to a stage) ---- */
    function gotoStage(i) {
      const s = stages[i];
      const p = i === 0 ? 0 : Math.min(s.start + FADE + 0.015, 0.985);
      const y = hero.offsetTop + scrollRange() * p;
      window.scrollTo({ top: y, behavior: reduceMotion ? 'auto' : 'smooth' });
    }

    /* ---- first paint: the page is already live, only the numbers are set.
       Nothing here waits for the video - it is loaded in the background. ---- */
    function start() {
      target = current = readProgress();
      measureCopy();
      render(current);
    }

    /* ---- tear everything down so the next mode starts clean ---- */
    function destroy() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      running = false;
      pendingTime = null;
      lastTime = -1;
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      video.removeEventListener('seeked', onSeeked);

      stageEls.forEach((el) => {
        el.style.opacity = '';
        el.style.transform = '';
        el.style.visibility = '';
      });
      dots.forEach((d) => {
        d.style.top = '';
        d.classList.remove('is-on', 'is-current');
      });
      root.style.removeProperty('--p');
      root.style.removeProperty('--scrim');
      root.style.removeProperty('--obj-x');
      if (cue) cue.style.opacity = '';
      hero.classList.remove('is-compact');
      hero.style.removeProperty('--copy-h');
    }

    return { start, destroy, gotoStage, videoReady, mode: modeKey };
  }

  /* ---------------------------------------------------------
     5) VIDEO LOADING (silent, in the background) + MODE SWITCHING
     Each mode has its own file. Over http(s) it is fetched into a blob
     first and the blob URL is revoked when the mode goes away; over
     file:// the video element loads it directly. Nothing waits for it
     and nothing is shown for it: the poster, the headline, the scroll,
     the rail and the progress bar all work from the first paint, and the
     app applies its pending time the moment loadeddata fires.
     --------------------------------------------------------- */
  let app = null;
  let token = 0;      // only the newest activate() may finish
  let blobUrl = null;
  let waiting = null; // the one set of listeners waiting for video data

  const canMp4 = !!video.canPlayType('video/mp4; codecs="avc1.42E01E"');
  const modeMQ = window.matchMedia(MODE_MQ);
  const currentMode = () => (modeMQ.matches ? 'compact' : 'desktop');

  /* the video element is shared, so only one waiter may exist at a time */
  function stopWaiting(w, gotData) {
    if (!w || waiting !== w) return;
    waiting = null;
    video.removeEventListener('loadeddata', w.ok);
    video.removeEventListener('error', w.bad);
    video.removeEventListener('emptied', w.bad);
    video.removeEventListener('loadstart', w.begin);
    w.resolve(!!gotData);
  }

  function waitData() {
    stopWaiting(waiting, false);
    return new Promise((resolve) => {
      let began = false;   // the resource we just asked for has begun loading
      const w = {
        ok: () => stopWaiting(w, true),
        // an emptied before loadstart is the one teardownVideo() left behind
        bad: () => { if (!began) return; stopWaiting(w, false); },
        begin: () => { began = true; },
        resolve
      };
      waiting = w;
      video.addEventListener('loadeddata', w.ok);
      video.addEventListener('error', w.bad);
      video.addEventListener('emptied', w.bad);
      video.addEventListener('loadstart', w.begin);
    });
  }

  // drop the current resource: no src, empty element, blob URL released
  function teardownVideo() {
    stopWaiting(waiting, false);
    try {
      video.removeAttribute('src');
      video.load();
    } catch (e) { /* ignore */ }
    if (blobUrl) {
      URL.revokeObjectURL(blobUrl);
      blobUrl = null;
    }
  }

  async function fetchFile(url, my, type) {
    const res = await fetch(url);
    if (!res.ok || !res.body) throw new Error('fetch failed');

    const reader = res.body.getReader();
    const chunks = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (my !== token) { try { reader.cancel(); } catch (e) {} return null; }
      chunks.push(value);
    }
    if (my !== token) return null;
    return URL.createObjectURL(new Blob(chunks, { type }));
  }

  /* Starts the load and never blocks anything: the poster stays on screen
     until the video has data, and a failure simply leaves it there. */
  async function loadVideo(cfg, my) {
    const ext = canMp4 ? 'mp4' : 'webm';
    const type = canMp4 ? 'video/mp4' : 'video/webm';
    const fileUrl = `assets/video/${cfg.file}.${ext}`;

    let url = fileUrl;
    if (location.protocol === 'http:' || location.protocol === 'https:') {
      try {
        const blob = await fetchFile(fileUrl, my, type);
        if (my !== token) return;
        if (blob === null) return;      // a newer mode took over
        url = blob;
        blobUrl = blob;
      } catch (e) {
        if (my !== token) return;
        url = fileUrl;                 // fall back to a plain <video> load
      }
    }

    if (my !== token) return;
    video.src = url;

    const gotData = await waitData();
    if (!gotData || my !== token) return;   // failed, superseded or emptied

    // Some browsers (iOS) only show frames after a first play(); do a
    // silent play/pause, then show the frame the scroll asks for.
    try { await video.play(); } catch (e) { /* refused: not fatal */ }
    if (my !== token) return;
    try { video.pause(); } catch (e) { /* ignore */ }
    if (app) app.videoReady();
  }

  function activate(modeKey) {
    const my = ++token;
    const cfg = MODES[modeKey];

    root.dataset.mode = modeKey;
    root.dataset.videoFile = cfg.file;
    if (app) { app.destroy(); app = null; }
    teardownVideo();

    // The page is live right away: scroll, text, rail, progress bar.
    app = createApp(modeKey);
    app.start();

    // The video is only a picture that arrives later - no UI for it.
    loadVideo(cfg, my).catch(() => {});
  }

  gotoLinks.forEach((a) => {
    a.addEventListener('click', (e) => {
      e.preventDefault();
      if (app) app.gotoStage(Number(a.dataset.goto));
    });
  });

  /* ---------------------------------------------------------
     6) SERVICES SECTION REVEAL
     Fade + rise once when the section scrolls into view.
     --------------------------------------------------------- */
  const revealEls = [...document.querySelectorAll('[data-reveal]')];
  if (revealEls.length) {
    if (reduceMotion || !('IntersectionObserver' in window)) {
      revealEls.forEach((el) => el.classList.add('is-in'));
    } else {
      const io = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-in');
            io.unobserve(entry.target);
          }
        });
      }, { threshold: 0.18 });
      revealEls.forEach((el) => io.observe(el));
    }
  }

  /* ---------------------------------------------------------
     7) START + LIVE MODE SWITCHING
     --------------------------------------------------------- */
  const onModeChange = () => { activate(currentMode()); };
  if (modeMQ.addEventListener) modeMQ.addEventListener('change', onModeChange);
  else if (modeMQ.addListener) modeMQ.addListener(onModeChange);

  activate(currentMode());
})();
