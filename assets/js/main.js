/* =============================================================================
   Page orchestration: loading screen, scroll measurement, the timeline schedule
   that turns scroll into walking, and every DOM-side reveal.

   The 3D stage is imported dynamically. If three.js, WebGL or the model fail
   for any reason, the page still works: the timeline cards and project cinema
   are driven by the same scroll schedule, just without the avatar.
   ========================================================================== */

const YEARS   = [2026, 2025, 2023, 2022, 2020, 2019, 2017];   // newest first
const WALK_U  = 1;        // scroll units per gait cycle (two steps)
const DWELL_U = 1.35;     // scroll units spent standing at each stop
const UNIT_VH = 26;       // viewport-heights of scroll per unit
const TAU_S   = 0.09;     // spring time constant for scroll-driven transitions (s)
const TAU_WALK = 0.16;    // spring time constant for the walk itself (s)
const WALK_VMAX = 1.2;    // top walking speed, gait cycles (two steps) per second
const RAMP    = 0.25;     // share of each walk spent speeding up / slowing down
const PREP_U  = 1.1;      // scroll units at the start: he puts the headset on, then sets off

const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clamp  = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp   = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

const root   = document.documentElement;
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const mobile = matchMedia('(pointer: coarse)').matches || innerWidth < 720;

/* ------------------------------------------------------------------ DOM */
const el = {
  canvas: $('#stage'), boot: $('#boot'), bar: $('#bootBar'),
  intro: $('#intro'), timeline: $('#experience'), projects: $('#projects'), contact: $('#contact'),
  contactHero: $('#contact .contact-hero'),
  stops: $$('#stops .stop'), year: $('#yearNow'), fill: $('#trackFill'), nodes: $$('#trackNodes li'),
  films: $$('#screen .film'), reel: $$('#reel button'), prNow: $('#prNow'),
  navLinks: $$('.hud-nav a'), hudProgress: $('#hudProgress'),
};
$('#footYear').textContent = new Date().getFullYear();

/* Colours: every stop, project and section has a tone (data-tone in the HTML).
   The 3D scene uses the same colours for holograms, floor labels and his rim light. */
const TONE_HEX = { blue: 0x5b9bff, cyan: 0x22d3ee, teal: 0x2dd4bf, violet: 0xa78bfa,
  emerald: 0x34d399, amber: 0xf5b544, coral: 0xfb7185, pink: 0xf472b6 };
const toneHex = (t) => TONE_HEX[t] ?? TONE_HEX.blue;
const STOP_TONES = el.stops.map((s) => s.dataset.tone || 'blue');
let nearStop = 0;

// the experience heading names the chapter he is walking through
const chapterEl = $('#chapter');
let chapterNow = '';
function setChapter(text) {
  if (!text || text === chapterNow || !chapterEl) return;
  const first = !chapterNow;
  chapterNow = text;
  if (first || reduce) { chapterEl.textContent = text; return; }
  chapterEl.classList.add('is-swap');
  setTimeout(() => { chapterEl.textContent = chapterNow; chapterEl.classList.remove('is-swap'); }, 220);
}

/* ============================================================ schedule
   The timeline is a list of segments in scroll "units": walk from stop to
   stop (2 gait cycles), then stand for a while. Stops sit at gait cycle
   h + 1 + 2k, where h is the cycle fraction at which the walk reaches phase
   π — so he always arrives with the same foot planted and can stop cleanly. */
let h = 0.5;
let sched = buildSchedule(h);

function buildSchedule(h) {
  const segs = []; let u = 0;
  // k on a walk: the stop it sets off from (-1 for the walk in from the intro)
  const walk  = (c0, c1, k) => { segs.push({ walk: true, u0: u, u1: u + (c1 - c0) * WALK_U, c0, c1, k }); u += (c1 - c0) * WALK_U; };
  const dwell = (k, c)   => { segs.push({ walk: false, u0: u, u1: u + DWELL_U, k, c }); u += DWELL_U; };
  const stopC = YEARS.map((_, k) => h + 1 + 2 * k);
  segs.push({ walk: false, prep: true, u0: u, u1: u + PREP_U, k: -1, c: 0 }); u += PREP_U;
  walk(0, stopC[0], -1);
  stopC.forEach((c, k) => { dwell(k, c); if (k < stopC.length - 1) walk(c, stopC[k + 1], k); });
  const end = stopC[stopC.length - 1] + 2;
  walk(stopC[stopC.length - 1], end, stopC.length - 1);
  return { segs, total: u, stopC, end };
}

/* Within each walk he speeds up from the stop and slows into the next one:
   speed ramps linearly over the first and last RAMP of the segment and is
   constant in between, so he never starts or halts at full pace. */
const VTOP = 1 / (1 - RAMP);
function stepEase(t) {
  if (t <= RAMP) return VTOP * t * t / (2 * RAMP);
  if (t >= 1 - RAMP) return 1 - VTOP * (1 - t) * (1 - t) / (2 * RAMP);
  return VTOP * (t - RAMP / 2);
}
function stepEaseInv(y) {
  const a = VTOP * RAMP / 2;
  if (y <= a) return Math.sqrt(2 * RAMP * y / VTOP);
  if (y >= 1 - a) return 1 - Math.sqrt(2 * RAMP * (1 - y) / VTOP);
  return y / VTOP + RAMP / 2;
}

function segAt(u) {
  for (const seg of sched.segs) if (u <= seg.u1) return seg;
  return sched.segs[sched.segs.length - 1];
}

function sampleTimeline(p) {
  const u = clamp(p) * sched.total;
  const s = segAt(u);
  const t = clamp((u - s.u0) / (s.u1 - s.u0 || 1));
  if (s.prep) return { u, cycles: 0, dwell: -1, from: -1, dwellT: 0, prep: t, walkW: 0 };
  if (!s.walk) {
    // settle into the stop, hold, then step off again
    const settle = smooth(0, 0.26, t) * (1 - smooth(0.74, 1, t));
    return { u, cycles: s.c, dwell: s.k, from: s.k, dwellT: t, prep: -1, walkW: 1 - settle };
  }
  let c = lerp(s.c0, s.c1, stepEase(t));
  if (reduce) {                                     // no walk cycle: hop between stops
    c = t < 0.5 ? s.c0 : s.c1;
    return { u, cycles: c, dwell: -1, from: s.k, dwellT: 0, prep: -1, walkW: 0 };
  }
  let walkW = 1;
  walkW *= smooth(0, 0.3, c);                       // first step out of the intro pose
  walkW *= 1 - smooth(sched.end - 0.35, sched.end, c); // settle at the end of the road
  return { u, cycles: c, dwell: -1, from: s.k, dwellT: 0, prep: -1, walkW };
}

/* When scrolling stops mid-walk, he finishes the step he is taking: head for
   the next point where his feet pass each other (every half cycle), where he
   can come to rest without a foot hanging in the air. Stops already sit on
   such a point. `dir` is the direction he was last walking. */
function settleU(u, dir) {
  const s = segAt(u);
  if (!s.walk || reduce) return u;
  const t = clamp((u - s.u0) / (s.u1 - s.u0 || 1));
  const c = lerp(s.c0, s.c1, stepEase(t));
  const base = Math.floor(c);
  let best = c, cost = Infinity;
  for (const q of [base - 1 + h, base, base + h, base + 1, base + 1 + h]) {
    if (q < s.c0 - 1e-6 || q > s.c1 + 1e-6) continue;
    const d = q - c;
    const k = Math.abs(d) * (d * dir >= 0 ? 1 : 2.5);   // stepping back only if it's a shuffle
    if (k < cost) { cost = k; best = q; }
  }
  return s.u0 + stepEaseInv(clamp((best - s.c0) / (s.c1 - s.c0))) * (s.u1 - s.u0);
}

function sizeTimeline() {
  el.timeline.style.height = `${(sched.total * UNIT_VH + 100).toFixed(1)}vh`;
}
sizeTimeline();

/* ============================================================== stage */
let stage = null;
let stageFailed = false;

const stageReady = (async () => {
  try {
    // probe on a detached canvas: claiming the real one would lock in context
    // attributes before three.js gets to choose them
    const probe = document.createElement('canvas');
    if (!(probe.getContext('webgl2') || probe.getContext('webgl'))) throw new Error('no WebGL');
    if (document.fonts) await Promise.race([document.fonts.load('600 120px "JetBrains Mono"'), wait(1500)]);
    const { createStage } = await import('./stage.js');
    stage = await createStage({ canvas: el.canvas, years: YEARS, tones: STOP_TONES.map(toneHex), reduceMotion: reduce, mobile });
    h = stage.layout.h;
    sched = buildSchedule(h);
    sizeTimeline();
    resize();
    el.canvas.classList.add('is-live');
    return stage;
  } catch (err) {
    stageFailed = true;
    root.classList.add('no-3d');
    root.dataset.stage = 'off: ' + ((err && err.message) || err);
    console.info('3D stage unavailable, continuing without it:', err && err.message);
    return null;
  }
})();

function wait(ms) { return new Promise((r) => setTimeout(r, ms)); }

/* ============================================================ loading screen */
const booted = root.classList.contains('booted');
let bootDone = booted;

function setBar(p) { el.bar.style.width = `${Math.min(100, p)}%`; }

async function runBoot() {
  if (booted) { finishBoot(); return; }
  const skip = () => finishBoot();
  ['keydown', 'pointerdown', 'wheel', 'touchstart'].forEach((ev) => addEventListener(ev, skip, { once: true, passive: true }));
  const deadline = wait(8000);                          // never hold the page hostage

  // the bar creeps toward 90% while the avatar loads, then fills when it is ready
  let p = 8; setBar(p);
  const tick = setInterval(() => { p += (90 - p) * 0.06; setBar(p); }, 80);
  await Promise.race([stageReady, deadline]);
  clearInterval(tick);
  if (bootDone) return;
  setBar(100);
  await wait(reduce ? 0 : 450);
  finishBoot();
}

let greeted = false;
function finishBoot() {
  bootDone = true;
  el.boot.classList.add('is-done');
  try { sessionStorage.setItem('am-booted', '1'); } catch (e) {}
  // he waves hello once the curtain lifts (or as soon as he has loaded)
  if (!greeted) {
    greeted = true;
    stageReady.then((s) => s && s.wave(clock()));
    countUp($$('.stats dd'));
  }
}
runBoot();

/* ======================================================= scroll state */
const damped = { hero: 0, tl: 0, prE: 0, pr: 0, ct: 0 };
let primed = false;
let vw = innerWidth, vh = innerHeight;

/* Every layout read for the frame happens here, before anything is written,
   so the browser never has to recompute layout halfway through a frame. */
function progress() {
  const ri = el.intro.getBoundingClientRect();
  const rt = el.timeline.getBoundingClientRect();
  const rp = el.projects.getBoundingClientRect();
  const rc = el.contact.getBoundingClientRect();
  const rch = el.contactHero.getBoundingClientRect();
  let navOn = -1;
  navTargets.forEach((t, i) => { if (t && t.getBoundingClientRect().top <= vh * 0.45) navOn = i; });
  const max = document.documentElement.scrollHeight - vh;
  return {
    hero: clamp(-ri.top / Math.max(1, ri.height)),
    tl:   clamp(-rt.top / Math.max(1, rt.height - vh)),
    prE:  clamp(1 - rp.top / vh),
    pr:   clamp(-rp.top / Math.max(1, rp.height - vh)),
    prVisible: rp.top < vh && rp.bottom > 0,
    ct:   clamp(1 - rc.top / vh),
    // the stage is hidden while an opaque section fills the screen
    stageNeeded: ri.bottom > 0 || (rt.top < vh && rp.bottom > 0) || (rc.top < vh && rch.bottom > 0),
    navOn, page: clamp(scrollY / Math.max(1, max)),
  };
}

/* =========================================================== timeline UI */
function renderTimeline(tl) {
  const { u, cycles: c } = tl;
  // one card per stop, visible from just before he arrives until just after he leaves
  sched.segs.forEach((s) => {
    if (s.walk || s.prep) return;
    const card = el.stops[s.k];
    const mid = (s.u0 + s.u1) / 2, half = DWELL_U / 2 + 0.45, fade = 0.35;
    const a = smooth(mid - half - fade, mid - half, u) * (1 - smooth(mid + half, mid + half + fade, u));
    const dir = u < mid ? 1 : -1;
    card.style.opacity = a.toFixed(3);
    card.style.visibility = a > 0.002 ? 'visible' : 'hidden';
    card.style.setProperty('--dy', `${((1 - a) * 14 * dir).toFixed(1)}px`);
  });

  // the big year rolls with distance walked
  const S = sched.stopC;
  let y = YEARS[0];
  if (c >= S[S.length - 1]) y = YEARS[YEARS.length - 1];
  else for (let k = 0; k < S.length - 1; k++) {
    if (c >= S[k] && c < S[k + 1]) { y = Math.round(lerp(YEARS[k], YEARS[k + 1], (c - S[k]) / (S[k + 1] - S[k]))); break; }
  }
  if (el.year.textContent !== String(y)) el.year.textContent = y;

  const f = clamp((c - S[0]) / (S[S.length - 1] - S[0]));
  el.fill.style.transform = `scaleX(${f.toFixed(4)})`;
  el.nodes.forEach((n, k) => {
    n.classList.toggle('is-past', c >= S[k] - 0.02);
    n.classList.toggle('is-now', tl.dwell === k);
  });

  // the section takes on the colour of the stop he is nearest
  let near = 0;
  for (let k = 1; k < S.length; k++) if (Math.abs(c - S[k]) < Math.abs(c - S[near])) near = k;
  if (near !== nearStop || !chapterNow) {
    nearStop = near;
    el.timeline.dataset.tone = STOP_TONES[near];
    setChapter(el.stops[near].dataset.chapter);
  }
}

/* ================================================================ cinema
   Each project gets an equal share of the pinned scroll; the active one is
   "on screen" and lit on the reel. Picking a reel frame scrolls to it. */
let activeFilm = -1;
function renderCinema(p) {
  const n = el.films.length;
  if (!n) return;
  const on = Math.min(n - 1, Math.floor(clamp(p) * n));
  if (on === activeFilm) return;
  activeFilm = on;
  el.films.forEach((f, i) => f.classList.toggle('is-on', i === on));
  el.reel.forEach((b, i) => {
    b.classList.toggle('is-on', i === on);
    if (i === on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
  });
  el.prNow.textContent = String(on + 1).padStart(2, '0');
}
function showFilm(i) {
  const rp = el.projects.getBoundingClientRect();
  const span = Math.max(1, rp.height - vh);
  const top = scrollY + rp.top + ((i + 0.5) / el.films.length) * span;
  scrollTo({ top, behavior: reduce ? 'auto' : 'smooth' });
}
el.reel.forEach((b, i) => b.addEventListener('click', () => showFilm(i)));

/* The live heart (Holographic Heart) is a separate page in an iframe. It
   loads once its turn is near and only runs while it is the project on
   screen; until it reports ready, its poster artwork stays in place. */
const heart = { frame: $('#heartFrame'), poster: $('#heartPoster'), ready: false, on: false };
heart.idx = el.films.findIndex((f) => heart.frame && f.contains(heart.frame));
function updateHeart(prVisible) {
  if (heart.idx < 0) return;
  if (!heart.frame.src && prVisible && activeFilm >= heart.idx - 1) heart.frame.src = heart.frame.dataset.src;
  const want = prVisible && activeFilm === heart.idx;
  if (want === heart.on) return;
  heart.on = want;
  if (heart.ready) heart.frame.contentWindow.postMessage({ type: want ? 'play' : 'pause' }, '*');
}
addEventListener('message', (e) => {
  if (heart.idx < 0 || e.source !== heart.frame.contentWindow || !e.data || e.data.type !== 'heart-ready') return;
  heart.ready = true;
  heart.poster.classList.add('is-live');
  heart.frame.contentWindow.postMessage({ type: heart.on ? 'play' : 'pause' }, '*');
});
addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
  const rp = el.projects.getBoundingClientRect();
  if (rp.top > 1 || rp.bottom < vh - 1) return;          // only while the cinema is pinned
  showFilm(clamp(activeFilm + (e.key === 'ArrowRight' ? 1 : -1), 0, el.films.length - 1));
  e.preventDefault();
});

/* ============================================================ HUD */
const navTargets = el.navLinks.map((a) => $(a.getAttribute('href')));
let navShown = -1;
function renderHud(raw) {
  el.hudProgress.style.transform = `scaleX(${raw.page.toFixed(4)})`;
  if (raw.navOn !== navShown) {
    navShown = raw.navOn;
    el.navLinks.forEach((a, i) => a.classList.toggle('is-on', i === navShown));
  }
}

/* ======================================================= reveal-on-view */
function revealOnce(target, fn, threshold = 0.25) {
  if (!target) return;
  if (!('IntersectionObserver' in window)) { fn(); return; }
  const io = new IntersectionObserver((es) => es.forEach((e) => {
    if (e.isIntersecting) { fn(); io.disconnect(); }
  }), { threshold });
  io.observe(target);
}

// solid sections fade in as they arrive, siblings slightly staggered
(() => {
  const items = $$('[data-reveal]');
  if (!('IntersectionObserver' in window) || reduce) { items.forEach((n) => n.classList.add('is-in')); return; }
  items.forEach((n) => {
    const sibs = [...n.parentElement.children].filter((c) => c.hasAttribute('data-reveal'));
    n.style.transitionDelay = `${Math.min(5, sibs.indexOf(n)) * 80}ms`;
  });
  const io = new IntersectionObserver((es) => es.forEach((e) => {
    if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); }
  }), { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });
  items.forEach((n) => io.observe(n));
})();

function countUp(nodes) {
  nodes.forEach((dd) => {
    const to = parseFloat(dd.dataset.count), dec = +(dd.dataset.dec || 0), suf = dd.dataset.suffix || '';
    if (reduce || !isFinite(to)) return;
    const t0 = performance.now(), dur = 1400;
    const step = (now) => {
      const k = clamp((now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      dd.textContent = (to * e).toFixed(dec) + suf;
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

// the hero tagline rotates through its lines
(() => {
  const tags = $$('#taglines span');
  if (tags.length < 2 || reduce) return;
  let i = 0;
  setInterval(() => {
    if (document.hidden) return;
    const a = tags[i]; i = (i + 1) % tags.length; const b = tags[i];
    b.classList.remove('is-out'); a.classList.remove('is-on'); a.classList.add('is-out'); b.classList.add('is-on');
  }, 3800);
})();

revealOnce($('#contactList'), () => $('#contactList').classList.add('is-run'), 0.3);

/* ============================================================ main loop */
const t0 = performance.now();
const clock = () => (performance.now() - t0) / 1000;
let last = performance.now();
let contactWaved = false;
let lastSig = NaN, domDirty = true;

/* Fitting: on shorter screens a timeline card or film page can need more
   height than it has. Rather than being cut off or spilling over the heading
   and the reel, it is tightened one step at a time (.fit-1 to .fit-3 in the
   CSS); only if that is still not enough are bullet points dropped from the
   end, never below two. The most important point comes first in the HTML. */
const FIT_STEPS = 3;
function fitBox(box, over, points) {
  for (let s = 1; s <= FIT_STEPS; s++) box.classList.remove(`fit-${s}`);
  points.forEach((p) => p.classList.remove('is-cut'));
  for (let s = 1; s <= FIT_STEPS && over(); s++) box.classList.add(`fit-${s}`);
  const shown = points.filter((p) => getComputedStyle(p).display !== 'none');
  for (let i = shown.length - 1; i >= 2 && over(); i--) shown[i].classList.add('is-cut');
}
function fitCards() {
  el.stops.forEach((s) => fitBox(s, () => s.scrollHeight > s.clientHeight + 1, $$('.stop-points li', s)));
  el.films.forEach((f) => {
    const info = $('.film-info', f);
    fitBox(f, () => info.offsetHeight > f.clientHeight + 1, $$('.film-plot li', info));
  });
}
let fitQueued = false;
const queueFit = () => {
  if (fitQueued) return;
  fitQueued = true;
  requestAnimationFrame(() => { fitQueued = false; fitCards(); });
};
fitCards();
if (document.fonts) document.fonts.ready.then(queueFit);

function resize() {
  vw = innerWidth; vh = innerHeight;
  domDirty = true;
  if (stage) stage.resize(vw, vh);
  queueFit();
}
addEventListener('resize', resize);
resize();

/* Critically damped spring: x chases the target with continuous velocity, so
   each wheel notch eases in and out instead of lurching. One exact step for
   the frame's dt; optional speed cap; lands exactly so "> 0" tests settle. */
function spring(s, target, dt, tau, vmax = Infinity) {
  const w = 1 / tau, x0 = s.x - target, j = s.v + w * x0, e = Math.exp(-w * dt);
  let x = target + (x0 + j * dt) * e;
  let v = (s.v - w * j * dt) * e;
  if (Math.abs(v) > vmax) {
    v = Math.sign(v) * vmax;
    x = s.x + v * dt;
    if ((x - target) * x0 < 0) { x = target; v = 0; }
  }
  if (Math.abs(x - target) < 1e-5 && Math.abs(v) < 1e-4) { x = target; v = 0; }
  s.x = x; s.v = v;
}

const springs = { hero: { x: 0, v: 0 }, prE: { x: 0, v: 0 }, pr: { x: 0, v: 0 }, ct: { x: 0, v: 0 } };
const walker = { x: 0, v: 0 };          // where he is along the timeline, in scroll units
let goalU = 0, lastRawU = 0, walkDir = 1, idleFor = 0, settled = true, restW = 0;

function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)); last = now;
  const raw = progress();

  // window.__amSnap (set only by automated capture tools) disables smoothing
  const snap = reduce || window.__amSnap === true;
  for (const key in springs) {
    const s = springs[key];
    if (snap || !primed) { s.x = raw[key]; s.v = 0; } else spring(s, raw[key], dt, TAU_S);
    damped[key] = clamp(s.x);
  }

  // the walk: he follows the scroll position the way a person would, easing
  // in and out of motion at a believable pace rather than copying each notch
  const rawU = raw.tl * sched.total;
  if (snap || !primed) {
    walker.x = goalU = rawU; walker.v = 0; restW = 0; idleFor = 0; settled = true;
  } else {
    const du = rawU - lastRawU;
    if (Math.abs(du) > 1e-6) {
      idleFor = 0; settled = false; walkDir = du > 0 ? 1 : -1;
      // follow, unless he already finished a step past this point: then wait
      if ((du > 0 && rawU > goalU) || (du < 0 && rawU < goalU)) goalU = rawU;
    } else if ((idleFor += dt) > 0.15 && !settled) {
      settled = true;
      if (Math.abs(goalU - rawU) < 1e-6) goalU = settleU(rawU, walkDir);
    }
    const gap = Math.abs(goalU - walker.x);
    spring(walker, goalU, dt, TAU_WALK, WALK_VMAX + 4 * Math.max(0, gap - 1));
    // at rest mid-walk: ease into a relaxed stance rather than freeze mid-stride
    const resting = Math.abs(walker.v) < 0.03 && gap < 0.004;
    restW += ((resting ? 1 : 0) - restW) * (1 - Math.exp(-dt / (resting ? 0.25 : 0.08)));
  }
  lastRawU = rawU;
  damped.tl = clamp(walker.x / sched.total);
  primed = true;

  const tl = sampleTimeline(damped.tl);
  tl.walkW *= 1 - restW;
  // the DOM only changes with scroll; the avatar still animates every frame
  const sig = damped.tl * 1e3 + damped.pr * 1e6 + scrollY;
  if (Math.abs(sig - lastSig) > 1e-4 || domDirty) {
    lastSig = sig; domDirty = false;
    renderTimeline(tl);
    renderCinema(damped.pr);
    renderHud(raw);
    updateHeart(raw.prVisible);
  }

  if (stage && raw.stageNeeded) {
    const portrait = vw / vh < 0.8;
    el.canvas.classList.toggle('is-dim', portrait && damped.prE > 0.5 && damped.ct === 0);
    // wave once each time the contact section comes into view
    if (damped.ct > 0.6 && !contactWaved) { contactWaved = true; stage.wave((now - t0) / 1000); }
    if (damped.ct < 0.15) contactWaved = false;
    const tone = damped.ct > 0 ? el.contact.dataset.tone
      : damped.prE > 0 ? (el.films[Math.max(0, activeFilm)] || el.projects).dataset.tone
      : STOP_TONES[nearStop];
    stage.frame({
      heroExit: damped.hero, tl, prEnter: damped.prE, ctEnter: damped.ct, tint: toneHex(tone),
      // the frame's own timestamp: evenly spaced, unlike reading the clock here
      portrait, t: reduce ? 0 : (now - t0) / 1000, dt, snap,
    });
  }
}
requestAnimationFrame(loop);
