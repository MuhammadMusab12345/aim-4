AIM WAREHOUSING - SCROLL HERO
=============================

HOW TO RUN
1. Unzip the folder.
2. Open index.html in Chrome / Edge / Safari.
   There is no loading screen: the poster (first frame) is painted from the
   first moment, the headline animates in straight away, and the video loads
   quietly in the background and takes over the picture as soon as it has a
   decoded frame. Scrolling works from the first scroll either way.
   Best result: run it through a local server (VS Code "Live Server" extension,
   or `npx serve` in this folder) - over http(s) the video file is fetched into
   a blob, which scrubs more smoothly than a plain progressive load.
3. Scroll. The video plays forward as you scroll, and the text changes with it.
4. Keep scrolling past the hero: a light "Warehousing built around your cargo."
   section (id="services") follows it.
5. Uploading: copy index.html, README.txt, css/, js/ and assets/ to the server
   and leave _dev/ behind - the website never reads anything from it.
   Everything is referenced with relative paths, so the folder also works in a
   subfolder of a domain or straight from a USB stick.

FOLDER
  index.html            page structure: hero (4 text stages) + services section;
                        the poster <picture> and the two image preloads live here
  css/style.css         colors, fonts, layout, mobile styles, reveal animation
  js/main.js            intro + scroll animation + silent background video
                        loading + mode choice (no libraries)
  assets/video/         hero-1080.mp4/.webm   (desktop, 1920x1080, full 15.17 s)
                        hero-m-720.mp4/.webm  (compact: phones/tablets,
                                                1280x720, cut at 3.6 s)
                        Both are keyframe-every-frame encodes for smooth scrubbing.
  assets/img/           poster.jpg (first frame at 1920x1080),
                        poster-mobile.jpg (first frame of the cut video,
                                                i.e. the rear doors - the truck never flashes)
  _dev/                 NOT needed to run the website and NOT for the server.
                        Upload everything except _dev/ when hosting.
      source.mp4        original 1280x720 clip the videos are encoded from
      scripts/          package.json, package-lock.json, node_modules and the
                        Playwright test scripts (tests/) used while building
      test-shots/       screenshots produced by those tests
      old/              replaced and unused files: logo.png (reference only),
                        the old crf-23 hero.mp4 / hero.webm, and the duplicate
                        of source.mp4 (VN20261205_154117.mp4)

MODES (js/main.js, MODE_MQ)
  COMPACT = (orientation: portrait and max-width: 1100px)
            or (orientation: landscape and max-height: 520px)
    -> hero-m-720, TIMELINE_COMPACT, stage windows in seconds,
       --scroll-length 460vh, portrait = split layout (video on top,
       navy text panel below), landscape = overlay with no paragraph.
  DESKTOP = everything else
    -> hero-1080, TIMELINE/STAGES untouched, --scroll-length 600vh.
  Rotating or resizing across that line destroys the scrub instance and
  re-creates it with the other config (blob URL revoked, inline styles and
  --p/--scrim reset, new source). No page reload, and no overlay while the
  other file loads - the poster of the new mode shows until it is ready.
  With JavaScript off the page shows the poster and the opening headline.

VIDEO FILE CHOICE (js/main.js)
- COMPACT mode  ->  assets/video/hero-m-720.*  + poster-mobile.jpg
- DESKTOP mode  ->  assets/video/hero-1080.*   + poster.jpg
- mp4 is used when the browser says it can play it (canPlayType), else webm.
- The poster is a <picture> in index.html (same media query as MODE_MQ), so it
  is on screen from the first paint, before any JavaScript or video data.
- Over http(s) the chosen file is fetched into a blob in the background; over
  file:// the video element loads it directly. Nothing is shown while it loads:
  if it fails or is very late, the poster simply stays and the text keeps
  working. As soon as it has data (loadeddata) the frame that matches the
  current scroll position is applied - no extra scrolling needed.

HOW TO RE-ENCODE THE VIDEO
Needs ffmpeg. Source is _dev/source.mp4 (1280x720, 24 fps,
364 frames, 15.1667 s). Keep every frame a keyframe so scrubbing stays smooth
and strip audio.

  MOBILE_START = 3.6
  -------------
  Second of _dev/source.mp4 where the COMPACT video begins. Everything from 3.6 s
  on is the rear-doors shot, so phones/tablets open on the doors instead of
  the truck driving by. MOBILE_START is the only number you need to change to
  try a different opening; it is also the value of the MOBILE_START constant
  at the top of js/main.js (keep the two the same).

  Desktop 1080p (upscale + light sharpen, full length, unchanged):
    ffmpeg -y -i _dev/source.mp4 -an -vf "scale=1920:1080:flags=lanczos,unsharp=5:5:0.5:5:5:0.0" -c:v libx264 -preset slow -crf 19 -g 1 -bf 0 -pix_fmt yuv420p -movflags +faststart assets/video/hero-1080.mp4
    ffmpeg -y -i _dev/source.mp4 -an -vf "scale=1920:1080:flags=lanczos,unsharp=5:5:0.5:5:5:0.0" -c:v libvpx-vp9 -b:v 0 -crf 30 -g 2 -row-mt 1 -pix_fmt yuv420p assets/video/hero-1080.webm

  Compact 720p, cut at MOBILE_START (video only, no scaling):
    ffmpeg -y -ss 3.6 -i _dev/source.mp4 -an -c:v libx264 -preset slow -crf 20 -g 1 -bf 0 -pix_fmt yuv420p -movflags +faststart assets/video/hero-m-720.mp4
    ffmpeg -y -ss 3.6 -i _dev/source.mp4 -an -c:v libvpx-vp9 -b:v 0 -crf 32 -g 2 -row-mt 1 -pix_fmt yuv420p assets/video/hero-m-720.webm

  Mobile poster = first frame of the cut video (rear doors, so the truck
  never flashes before the video loads):
    ffmpeg -y -ss 3.6 -i _dev/source.mp4 -frames:v 1 -q:v 2 assets/img/poster-mobile.jpg

  Desktop poster (first frame of the source, 1920x1080):
    ffmpeg -y -i _dev/source.mp4 -frames:v 1 -vf scale=1920:1080 -q:v 2 assets/img/poster.jpg

  Expected result of the cut: 277 frames, 11.54 s (mp4) / 11.58 s (webm).
  If a file is over budget (1080 ~40 MB, m-720 ~12 MB) raise its crf by 1-2
  and re-run - crf 20 gives 11.6 MB for hero-m-720.mp4, crf 32 gives
  10.8 MB for hero-m-720.webm. Verify with ffprobe:
    ffprobe -v error -count_frames -select_streams v:0 -show_entries stream=nb_read_frames -of csv=p=0 FILE
    ffprobe -v error -show_entries format=duration -of csv=p=0 FILE
  Every output must be 1280x720, 24 fps, 277 frames for the cut files and
  364 frames / 15.166667 s for the desktop files.

COMMON EDITS
- Hero text: edit the <article class="stage"> blocks in index.html (4 stages).
- Services section: the <section class="section services" id="services"> block
  in index.html (heading, intro, 4 items, quote button).
- Quote button: every href="#quote" is a placeholder. Replace it with your contact
  page, WhatsApp link (https://wa.me/92XXXXXXXXXX) or mailto: address.
- Scroll speed: in css/style.css change --scroll-length (600vh desktop,
  460vh compact). Bigger = slower video.
- Which part of the video shows with which text: in js/main.js edit
  TIMELINE/STAGES (desktop) and TIMELINE_COMPACT/STAGES_COMPACT (compact).
  STAGES_COMPACT is written in SECONDS inside the trimmed file and converted
  to scroll progress with progressAt(), so re-cutting the video or retiming
  the timeline never breaks the text sync.
- Bottom scrim darkness per stage: SCRIM array in js/main.js (0 = none,
  ~.3 = desktop default; mobile multiplies by 1.5 via --scrim-k).
- Smoothness: SMOOTHING in js/main.js (lower = floatier, higher = snappier).
- Colors: --blue and --green at the top of css/style.css (from the AIM logo).
- Logo: _dev/old/logo.png is only a reference file now (the page opens on
  the video poster, there is no logo splash screen).

NOTES
- No loading screen. The poster (<picture class="hero__poster">) is preloaded
  and painted before any JavaScript runs; the intro animation starts on
  DOMContentLoaded (after two animation frames, waiting at most 500 ms for the
  web font) and the video loads silently in the background.
- Fonts (Bricolage Grotesque, Instrument Sans) load from Google Fonts and need
  internet. Offline, the page uses system fonts.
- Respects "reduce motion" system setting: intro animation, scroll cue and the
  services reveal are all disabled, everything is shown immediately. The hero
  still scrubs with scroll - only the smoothing is switched off.
- The old crf-23 hero.mp4 / hero.webm were replaced by the four files above
  (they now sit in _dev/old/); there is no navbar anymore (it may come back
  later).

