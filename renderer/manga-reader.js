// Manga reader: shows a chapter's pages as images.
//
//   webtoon  one long vertical strip, read top to bottom (default; manhwa / webtoon)
//   up       vertical strip that starts at the bottom and is read upward
//   ltr      one page at a time, next page to the right
//   rtl      one page at a time, manga direction (next page to the left)
//   phone    mobile-style: one continuous column, edge to edge, no margins
//
// Everything the reader does is driven by readerSettings() (localStorage "hander:manga-reader"):
// layout, scrolling, image display, progress, interface and comfort options. The toolbar, footer,
// progress pill and side controls auto-hide while reading; Cinema mode hides the whole app chrome
// until the mouse moves. Zoom works with the buttons, Ctrl +/-/0, Ctrl+wheel and touchpad pinch.
// Progress is kept per manga (chapter, page, scroll position, zoom, mode) so "Continue" resumes
// exactly where the reader stopped; bookmarks and read chapters live next to it.
import { mdata } from './manga-db.js';
import { icon } from './icons.js';

const api = (...a) => window.hander.manga(...a);
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export const MODES = [
  { id: 'webtoon', label: 'Scroll', hint: 'One long strip, read top to bottom (manhwa / webtoon).' },
  { id: 'up', label: 'Scroll up', hint: 'Starts at the bottom of the chapter and reads upward.' },
  { id: 'ltr', label: 'Paged →', hint: 'One page at a time, left to right. → next, ← previous.' },
  { id: 'rtl', label: 'Paged ←', hint: 'Manga direction. ← next, → previous.' },
  { id: 'phone', label: 'Phone', hint: 'Mobile-style strip: edge to edge, one column, no margins.' }
];
const SCROLL = new Set(['webtoon', 'up', 'phone']);
export const isScrollMode = (m) => SCROLL.has(m);
const MODE_IDS = new Set(MODES.map((m) => m.id));

/* ================================================================ preferences */

const SETTINGS_KEY = 'hander:manga-reader';
const DEFAULTS = {
  mode: 'webtoon', dir: 'ltr', auto: false, speed: 40,
  maxWidth: 860, hMargin: 0, spacing: 8, align: 'center',
  fit: 'auto', spread: false,
  wheel: 100, smooth: true, invert: false, keyStep:16, autoNext: false,
  autoHide: true, autoHideDelay: 2600,
  maxHeight: 0, quality: 'auto', zoomStep: 10,
  autosave: true, saveInterval: 800, rememberMode: true, rememberZoom: true, autoComplete: true, resumePrompt: true,
  uiFont: 0, showPill: true, showNav: true, showRuler: false, rulerPos: 50, focus: false, reducedMotion: false, comfort: 0,
  // Page Layout tab: header, progress bar, cursor hints, reader extras, background colour.
  headerMode: 'shown', progStyle: 'normal', progPos: 'bottom', progSize: 4, cursorHint: 'none',
  pinMenu: true, showPageNum: true, greyscale: false, dimPages: false, bg: 'theme'
};
const ENUMS = {
  mode: ['webtoon', 'up', 'ltr', 'rtl', 'phone'],
  dir: ['ltr', 'rtl'],
  align: ['left', 'center', 'right'], fit: ['auto', 'page', 'width', 'height', 'original'], quality: ['auto', 'high', 'smooth'],
  headerMode: ['shown', 'hidden'],
  progStyle: ['hidden', 'light', 'normal'], progPos: ['bottom', 'left', 'right'],
  cursorHint: ['none', 'overlay', 'cursor'], bg: ['theme', 'white', 'black']
};
const NUM = {
  speed: [10, 240], maxWidth: [0, 2000], hMargin: [0, 400], spacing: [0, 60], wheel: [25, 300], keyStep: [5, 60],
  autoHideDelay: [600, 10000], maxHeight: [0, 4000], zoomStep: [5, 50], saveInterval: [250, 10000], uiFont: [0, 24],
  rulerPos: [10, 90], comfort: [0, 180], progSize: [1, 20]
};

function cleanPrefs(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const out = { ...DEFAULTS };
  out.mode = MODE_IDS.has(s.mode) ? s.mode : DEFAULTS.mode;
  for (const k of Object.keys(DEFAULTS)) {
    const d = DEFAULTS[k];
    if (typeof d === 'boolean') out[k] = typeof s[k] === 'boolean' ? s[k] : d;
    else if (typeof d === 'number') {
      const n = Number(s[k]);
      const [lo, hi] = NUM[k] || [d, d];
      out[k] = Number.isFinite(n) ? Math.round(clamp(n, lo, hi)) : d;
    } else if (typeof d === 'string') out[k] = (ENUMS[k] && ENUMS[k].includes(s[k])) ? s[k] : d;
  }
  return out;
}

export function readerSettings() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') || {}; } catch { /* ignore */ }
  return cleanPrefs(s);
}

export function setReaderSettings(patch) {
  const next = cleanPrefs({ ...readerSettings(), ...patch });
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  paintMangaSettings();
  applyPrefs();
  return next;
}

// Keeps every control that shows a reader setting in sync: the Settings page section and the
// panel inside the reader.
export function paintMangaSettings() {
  const s = readerSettings();
  for (const seg of [$('#set-mr-mode-seg')]) {
    if (!seg) continue;
    for (const b of $$('button', seg)) b.classList.toggle('on', b.dataset.mode === s.mode);
  }
  for (const cb of [$('#set-mr-auto-on')]) if (cb) cb.checked = s.auto;
  for (const [r, v] of [[$('#set-mr-speed'), $('#set-mr-speed-val')]]) {
    if (r) { r.value = s.speed; paintRange(r); }
    if (v) v.textContent = s.speed + ' px/s';
  }
  const autoBtn = $('#mr-auto');
  if (autoBtn) {
    autoBtn.classList.toggle('on', s.auto);
    autoBtn.classList.toggle('on-gold', s.auto); // lit only while auto slow scroll is running
    autoBtn.innerHTML = icon(s.auto ? 'pause' : 'play', 18);
    autoBtn.title = s.auto ? 'Auto slow scroll: on' : 'Auto slow scroll: off';
  }
  paintPanel();
  applyPrefs();
}

// Pushes the settings onto the reader DOM (spacing, alignment, ruler, pill, focus, fonts…).
function applyPrefs() {
  const v = $('#view-mreader');
  if (!v) return;
  const s = readerSettings();
  v.style.setProperty('--mr-gap', (s.mode === 'phone' ? Math.min(s.spacing, 2) : s.spacing) + 'px');
  v.style.setProperty('--mr-padx', (s.mode === 'phone' ? 0 : s.hMargin) + 'px');
  v.style.setProperty('--mr-uifs', (s.uiFont || 14) + 'px');
  v.style.setProperty('--mr-progs', s.progSize + 'px');
  v.style.setProperty('--mr-padb', (isScrollMode(s.mode) ? Math.round(scroller() ? scroller().clientHeight * 0.2 : 120) : 0) + 'px');
  const strip = $('#mr-strip');
  if (strip) strip.dataset.align = s.align;
  const q = $('#mr-paged-frame');
  if (q) q.style.setProperty('--mr-mh', s.maxHeight > 0 ? s.maxHeight + 'px' : '100%');
  const img = $('#mr-paged-img'), img2 = $('#mr-paged-img2');
  for (const im of [img, img2]) if (im) im.style.imageRendering = s.quality === 'high' ? 'pixelated' : s.quality === 'smooth' ? 'auto' : '';
  // Header visibility: hidden removes the top toolbar; the pinned menu button opens settings instead.
  v.classList.toggle('mr-head-hidden', s.headerMode === 'hidden');
  $('#mr-pinmenu')?.classList.toggle('hidden', !(s.headerMode === 'hidden' && s.pinMenu));
  // Reader page filters, cursor hints and background colour.
  v.classList.toggle('mr-grey', s.greyscale);
  v.classList.toggle('mr-dim', s.dimPages);
  v.classList.toggle('mr-hint-overlay', s.cursorHint === 'overlay');
  v.classList.toggle('mr-hint-cursor', s.cursorHint === 'cursor');
  if (s.bg === 'white') v.style.setProperty('--reader-bg', '#ffffff');
  else if (s.bg === 'black') v.style.setProperty('--reader-bg', '#000000');
  else v.style.removeProperty('--reader-bg');
  // Progress bar style / position.
  v.dataset.progStyle = s.progStyle;
  v.dataset.progPos = s.progPos;
  $('#mr-progbar')?.classList.toggle('hidden', s.progStyle !== 'light');
  $('#mr-pagenum')?.classList.toggle('hidden', !(s.progStyle === 'hidden' && s.showPageNum));
  $('#mr-pill')?.classList.toggle('hidden', !(s.showPill && s.progStyle === 'normal'));
  $('#mr-foot')?.classList.toggle('hidden', !s.showNav && !isScrollMode(s.mode) ? false : !s.showNav);
  $('#mr-ruler')?.classList.toggle('hidden', !s.showRuler);
  const ruler = $('#mr-ruler'); if (ruler) ruler.style.top = s.rulerPos + '%';
  $('#mr-focus')?.classList.toggle('hidden', !s.focus);
  v.classList.toggle('mr-focus-on', s.focus);
  v.classList.toggle('mr-reduced', s.reducedMotion);
  $('#mr-auto')?.classList.toggle('hidden', !isScrollMode(s.mode));
  sizeStrip();
}

/* ================================================================ progress + marks */

export function progressKey(path) { return 'hander:manga-progress:' + path; }
// Incognito: nothing the reader does is written. Progress, read marks and bookmarks are treated as
// empty while it is on, so nothing new is stored and older saves are never shown or overwritten.
const isIncognito = () => { try { return localStorage.getItem('hander:incognito') === '1'; } catch { return false; } };
export function readProgress(book) {
  if (isIncognito()) return null;
  try {
    const p = JSON.parse(localStorage.getItem(progressKey(book.path)) || 'null');
    if (!p || typeof p !== 'object') return null;
    const chapter = Math.max(0, Math.min((book.chapters || []).length - 1, Number(p.chapter) || 0));
    return {
      chapter,
      page: Math.max(0, Number(p.page) || 0),
      frac: clamp(Number(p.frac) || 0, 0, 1),
      imgFrac: clamp(Number(p.imgFrac) || 0, 0, 1),
      zoom: Number(p.zoom) > 0 ? clamp(Number(p.zoom), 0.3, 4) : 1,
      mode: MODE_IDS.has(p.mode) ? p.mode : null,
      ts: p.ts || 0
    };
  } catch { return null; }
}

const marksKey = (path) => 'hander:manga-marks:' + path;
function readMarks(path) {
  if (isIncognito()) return { done: [], bookmarks: [] };
  try {
    const m = JSON.parse(localStorage.getItem(marksKey(path)) || 'null') || {};
    return {
      done: Array.isArray(m.done) ? [...new Set(m.done.map(Number).filter((n) => Number.isInteger(n) && n >= 0))] : [],
      bookmarks: Array.isArray(m.bookmarks) ? m.bookmarks.filter((b) => b && Number.isInteger(b.chapter)) : []
    };
  } catch { return { done: [], bookmarks: [] }; }
}
function writeMarks(path, m) { if (isIncognito()) return; try { localStorage.setItem(marksKey(path), JSON.stringify(m)); } catch { /* quota */ } }

/* ================================================================ state + context */

const ctx = { toast: () => {}, go: () => {}, rpcCall: () => Promise.resolve('off'), onOpened: () => {}, onProgress: () => {} };

const S = {
  book: null, index: 0, from: 'mlibraries',
  chapterToken: 0,
  srcs: [], srcCache: new Map(),
  totalPages: 0,
  items: [],
  paged: 0, pagedToken: 0, pagedFrac: 0, pagedZoom: 0,
  focus: 0,
  queue: [], queueRunning: 0,
  gen: 0,
  autoRaf: 0, autoLast: 0,
  presenceStart: 0, rpc: { title: '', chapter: '', cover: '' },
  saveTimer: 0, footerTimer: 0,
  drag: null,
  zoom: 1,
  loading: true,
  cinema: false, fsByCinema: false, fsByFocus: false,
  uiTimer: 0, overChrome: false, panelOpen: false,
  resumeTimer: 0, comfortTimer: 0,
  scrollTarget: null, scrollRaf: 0,
  autoNextFor: -1,
  wheelLock: 0
};

const view = () => $('#view-mreader');
const stage = () => $('#mr-stage');
const scroller = () => $('#mr-scroll');
const strip = () => $('#mr-strip');
const pagedBox = () => $('#mr-paged');
const pagedInner = () => $('#mr-paged-inner');
const pagedFrame = () => $('#mr-paged-frame');
const pagedImg = () => $('#mr-paged-img');
const pagedImg2 = () => $('#mr-paged-img2');
const panel = () => $('#mr-panel');

function paintRange(el) {
  const p = ((el.value - el.min) / (el.max - el.min || 1)) * 100;
  el.style.setProperty('--p', p + '%');
}

function currentMode() { return readerSettings().mode; }
function readerActive() { return !!$('#view-mreader')?.classList.contains('active'); }

/* ================================================================ header / footer / presence */

function chapterCount() { return (S.book && S.book.chapters && S.book.chapters.length) || 0; }

function updateHeader() {
  const b = S.book;
  if (!b) return;
  const n = chapterCount();
  const marks = readMarks(b.path);
  $('#mr-title').textContent = b.title || 'Manga';
  const readTag = marks.done.includes(S.index) ? ' · read' : '';
  $('#mr-sub').textContent = n ? `Chapter ${S.index + 1} / ${n}${readTag} · ${b.chapters[S.index].title}` : '';
  $('#mr-ch-label').textContent = 'Ch. ' + (S.index + 1);
  $('#mr-prev-ch').disabled = S.index <= 0;
  $('#mr-next-ch').disabled = S.index >= n - 1;
  const bm = $('#mr-bookmark');
  if (bm) bm.classList.toggle('on-gold', marks.bookmarks.some((x) => x.chapter === S.index));
}

function chapterFrac() {
  const mode = currentMode();
  if (isScrollMode(mode)) return scrollFrac();
  if (!S.totalPages) return 0;
  return clamp(S.paged / Math.max(1, S.totalPages - 1), 0, 1);
}

function updateFooter() {
  const mode = currentMode();
  const seek = $('#mr-seek');
  const pos = $('#mr-pos');
  const pillT = $('#mr-pill-text');
  const pillB = $('#mr-pill-bar');
  if (!seek || !pos) return;
  const pbar = $('#mr-progbar-fill');
  const pnum = $('#mr-pagenum');
  if (!S.totalPages || S.loading) {
    pos.textContent = ''; if (pillT) pillT.textContent = '';
    if (pbar) pbar.style.width = '0%';
    if (pnum) pnum.textContent = '';
    return;
  }
  const frac = chapterFrac();
  if (isScrollMode(mode)) {
    seek.value = Math.round(frac * 1000);
    pos.textContent = `Chapter ${S.index + 1} of ${chapterCount()} · ${Math.round(frac * 100)}%`;
  } else {
    seek.value = S.totalPages > 1 ? Math.round((S.paged / (S.totalPages - 1)) * 1000) : 0;
    pos.textContent = `Page ${S.paged + 1} / ${S.totalPages} · Chapter ${S.index + 1} of ${chapterCount()}`;
  }
  paintRange(seek);
  if (pillT) {
    const n = S.totalPages;
    pillT.textContent = isScrollMode(mode)
      ? `Ch. ${S.index + 1}/${chapterCount()} · page ${nearestPage() + 1}/${n} · ${Math.round(frac * 100)}%`
      : `Ch. ${S.index + 1}/${chapterCount()} · ${S.paged + 1}/${n} · ${Math.round(frac * 100)}%`;
  }
  if (pillB) pillB.style.width = Math.round(frac * 100) + '%';
  if (pbar) {
    const pos = readerSettings().progPos;
    const pct = Math.round(frac * 100) + '%';
    if (pos === 'left' || pos === 'right') { pbar.style.width = '100%'; pbar.style.height = pct; }
    else { pbar.style.width = pct; pbar.style.height = '100%'; }
  }
  if (pnum) {
    pnum.textContent = isScrollMode(mode)
      ? `Ch. ${S.index + 1}/${chapterCount()} · page ${nearestPage() + 1}/${S.totalPages} · ${Math.round(frac * 100)}%`
      : `Ch. ${S.index + 1}/${chapterCount()} · ${S.paged + 1}/${S.totalPages} · ${Math.round(frac * 100)}%`;
  }
  const prev = $('#mr-prev-page'), next = $('#mr-next-page');
  if (prev) prev.title = isScrollMode(mode) ? 'Previous chapter (PgUp)' : 'Previous page (←)';
  if (next) next.title = isScrollMode(mode) ? 'Next chapter (PgDn)' : 'Next page (→)';
  // Chapter completion: reaching the end marks it read (never on simply opening it).
  const marks = S.book ? readMarks(S.book.path) : null;
  if (marks && readerSettings().autoComplete && frac >= 0.985 && S.totalPages > 1) {
    if (!marks.done.includes(S.index)) { marks.done.push(S.index); writeMarks(S.book.path, marks); updateHeader(); }
  }
}

function updatePresence() {
  const b = S.book;
  if (!b || !view().classList.contains('active')) return;
  const ch = b.chapters[S.index];
  if (!ch) return;
  if (!S.presenceStart) S.presenceStart = Date.now();
  const cover = typeof b.cover === 'string' && /^https:\/\//i.test(b.cover) && b.cover.length <= 256 ? b.cover : '';
  const chapter = `Chapter ${S.index + 1} of ${chapterCount()} · ${ch.title}`.slice(0, 120);
  const title = b.title || 'a manga';
  if (title === S.rpc.title && chapter === S.rpc.chapter && cover === S.rpc.cover) return;
  S.rpc = { title, chapter, cover };
  ctx.rpcCall('activity', { title, chapter, cover, started: S.presenceStart, kind: 'manga' });
}

function clearReaderPresence() {
  S.presenceStart = 0;
  if (!S.rpc.title) return;
  S.rpc = { title: '', chapter: '', cover: '' };
  ctx.rpcCall('clear');
}

/* ================================================================ zoom + strip sizing */

function sizeStrip() {
  const st = stage();
  if (!st) return;
  const s = readerSettings();
  const avail = Math.max(200, (st.clientWidth || 800) - (s.mode === 'phone' ? 0 : s.hMargin * 2));
  const base = s.mode === 'phone' ? avail : (s.maxWidth > 0 ? Math.min(s.maxWidth, avail) : avail);
  st.style.setProperty('--mr-w', Math.round(base) + 'px');
  st.style.setProperty('--mr-zoom', String(S.zoom));
}

function applyZoom() {
  const v = view();
  if (v) v.style.setProperty('--mr-zoom', String(S.zoom));
  const lbl = $('#mr-zoom-val');
  if (lbl) lbl.textContent = Math.round(S.zoom * 100) + '%';
  sizeStrip();
}

// What the reader is looking at right now: page index + how far down that image the viewport top is.
function viewAnchor() {
  const sc = scroller();
  if (!sc || !S.items.length) return null;
  const top = sc.getBoundingClientRect().top;
  for (const it of S.items) {
    if (!it || !it.wrap || !it.ready) continue;
    const r = it.wrap.getBoundingClientRect();
    if (r.bottom > top + 1) return { i: it.i, frac: (top - r.top) / Math.max(1, r.height) };
  }
  return null;
}

function restoreViewAnchor(a) {
  const sc = scroller();
  const it = a && S.items[a.i];
  if (!sc || !it) return;
  const r = it.wrap.getBoundingClientRect();
  const top = sc.getBoundingClientRect().top;
  const want = (r.top - top) + r.height * a.frac;
  if (Math.abs(want) > 0.5) sc.scrollTop += want;
}

// Changes the zoom; in scroll modes the sentence being read stays where it was on screen.
function setZoom(z, opts = {}) {
  const next = Math.round(clamp(z, 0.3, 4) * 100) / 100;
  if (Math.abs(next - S.zoom) < 0.001) { applyZoom(); if (opts.notice) ctx.toast('Zoom ' + Math.round(S.zoom * 100) + '%'); return; }
  const anchor = isScrollMode(currentMode()) ? viewAnchor() : null;
  const inner = pagedInner();
  const oldZ = S.zoom;
  S.zoom = next;
  applyZoom();
  if (anchor) {
    restoreViewAnchor(anchor);
    requestAnimationFrame(() => { if (anchor) restoreViewAnchor(anchor); });
  } else if (!isScrollMode(currentMode()) && inner) {
    const k = next / (oldZ || 1);
    requestAnimationFrame(() => { inner.scrollTop *= k; inner.scrollLeft *= k; });
  }
  saveProgress();
  if (opts.notice) ctx.toast('Zoom ' + Math.round(S.zoom * 100) + '%');
}

function zoomBy(steps) {
  const s = readerSettings();
  setZoom(S.zoom + (steps * s.zoomStep) / 100, { notice: true });
}

/* ================================================================ progress */

function maxScroll() { const sc = scroller(); return Math.max(0, sc.scrollHeight - sc.clientHeight); }

// 0 at the start of the chapter, 1 at the end — in the direction the current mode is read.
function scrollFrac() {
  const m = maxScroll();
  if (m <= 0) return 0;
  const f = clamp(scroller().scrollTop / m, 0, 1);
  return currentMode() === 'up' ? 1 - f : f;
}

function scrollToFrac(frac) {
  const sc = scroller();
  const m = maxScroll();
  const f = clamp(frac, 0, 1);
  sc.scrollTop = (currentMode() === 'up' ? 1 - f : f) * m;
}

// The page nearest the middle of the visible area.
function nearestPage() {
  if (!S.items.length) return S.paged;
  const sc = scroller().getBoundingClientRect();
  const mid = sc.top + sc.height / 2;
  let best = 0, bestD = Infinity;
  for (const it of S.items) {
    if (!it || !it.wrap) continue;
    const r = it.wrap.getBoundingClientRect();
    const d = Math.abs((r.top + r.bottom) / 2 - mid);
    if (d < bestD) { bestD = d; best = it.i; }
  }
  return best;
}

// Relative position inside the image at the top of the viewport (0 = its top, 1 = its bottom).
function topImageFrac() {
  const sc = scroller();
  if (!sc || !S.items.length) return 0;
  const top = sc.getBoundingClientRect().top;
  for (const it of S.items) {
    if (!it || !it.wrap || !it.ready) continue;
    const r = it.wrap.getBoundingClientRect();
    if (r.bottom > top) return clamp((top - r.top) / Math.max(1, r.height), 0, 1);
  }
  return 0;
}

function saveProgress(now) {
  if (isIncognito()) return;
  if (!S.book || !S.totalPages || S.loading) return;
  const s = readerSettings();
  if (!s.autosave && !now) return;
  const write = () => {
    S.saveTimer = 0;
    if (!S.book || !S.totalPages) return;
    const p = { chapter: S.index, ts: Date.now() };
    if (isScrollMode(currentMode())) { p.frac = scrollFrac(); p.page = nearestPage(); p.imgFrac = topImageFrac(); }
    else { p.page = S.paged; p.frac = S.totalPages > 1 ? S.paged / (S.totalPages - 1) : 0; p.imgFrac = 0; }
    if (s.rememberZoom) p.zoom = S.zoom;
    if (s.rememberMode) p.mode = currentMode();
    try { localStorage.setItem(progressKey(S.book.path), JSON.stringify(p)); } catch { /* ignore */ }
    ctx.onProgress(S.book);
  };
  if (now) { clearTimeout(S.saveTimer); write(); return; }
  if (S.saveTimer) return;
  S.saveTimer = setTimeout(write, s.saveInterval);
}

/* ================================================================ page sources */

function pageSrc(i) {
  if (S.srcCache.has(i)) return S.srcCache.get(i);
  const src = S.srcs[i];
  if (!src) return Promise.reject(new Error('No such page'));
  let p;
  if (src.data) p = Promise.resolve(src.data);
  else {
    p = api('image', S.book.p, src.url).then((d) => {
      if (!d) throw new Error('Page ' + (i + 1) + ' could not be loaded');
      return d;
    });
  }
  S.srcCache.set(i, p);
  p.catch(() => { setTimeout(() => { if (S.srcCache.get(i) === p) S.srcCache.delete(i); }, 5000); });
  return p;
}

// Pages nearest the reader first, then outward.
function priorityOrder() {
  const n = S.totalPages;
  if (!n) return [];
  const start = clamp(S.focus, 0, n - 1);
  const out = [start];
  for (let d = 1; d < n && out.length < n; d++) {
    if (start + d < n) out.push(start + d);
    if (start - d >= 0) out.push(start - d);
  }
  return out;
}

function showRetry(it) {
  if (it.wrap.querySelector('.mr-retry')) return;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'mr-retry';
  b.textContent = `Page ${it.i + 1} could not be loaded — click to retry`;
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    it.failed = false;
    it.wrap.classList.remove('failed', 'ready');
    it.wrap.querySelector('.mr-retry')?.remove();
    S.srcCache.delete(it.i);
    enqueue([it.i]);
  });
  it.wrap.appendChild(b);
}

function enqueue(pages) {
  for (const i of pages) if (!S.queue.includes(i)) S.queue.push(i);
  pumpQueue();
}

function pumpQueue() {
  while (S.queueRunning < 3 && S.queue.length) {
    const i = S.queue.shift();
    const it = S.items[i];
    if (!it || it.ready || it.failed || it.loading) continue;
    it.loading = true;
    S.queueRunning++;
    const gen = S.gen;
    loadPageInto(i, it, gen).finally(() => { it.loading = false; S.queueRunning--; pumpQueue(); });
  }
}

// Moves the strip by delta pixels (used when a page above the viewport changes height) and keeps
// a running smooth-wheel target in step, so the wheel animation does not pull the view back.
function nudgeScroll(delta) {
  if (!delta || Math.abs(delta) < 0.5) return;
  const sc = scroller();
  if (!sc) return;
  sc.scrollTop += delta;
  if (S.scrollTarget != null) S.scrollTarget = clamp(S.scrollTarget + delta, 0, maxScroll());
}

function loadPageInto(i, it, gen) {
  return pageSrc(i).then((data) => {
    if (gen !== S.gen) return;
    const img = it.img;
    const sc0 = scroller();
    const r0 = it.wrap.getBoundingClientRect();
    // Only pressed-page growth of this one image is compensated, and only for the height change
    // measured here — never a position remembered from when the download started. That is what
    // used to snap the view up and down while scrolling (and fight auto slow scroll).
    const above = !!sc0 && r0.bottom <= sc0.getBoundingClientRect().top + 2;
    const h0 = r0.height;
    img.onload = () => {
      if (gen !== S.gen) return;
      it.ready = true;
      it.wrap.classList.add('ready');
      it.wrap.style.removeProperty('min-height');
      if (above) nudgeScroll(it.wrap.getBoundingClientRect().height - h0);
    };
    img.onerror = () => {
      if (gen !== S.gen) return;
      it.failed = true;
      it.wrap.classList.add('failed');
      showRetry(it);
    };
    img.src = data;
  }).catch(() => {
    if (gen !== S.gen || !S.items[i]) return;
    it.failed = true;
    it.wrap.classList.add('failed');
    showRetry(it);
  });
}

// Scroll-position anchoring around height changes.
function captureAnchor() {
  const sc = scroller();
  if (!sc || currentMode() === 'up') return null;
  const top = sc.getBoundingClientRect().top;
  for (const it of S.items) {
    if (!it || !it.wrap) continue;
    const r = it.wrap.getBoundingClientRect();
    if (r.bottom > top + 2) return { i: it.i, off: r.top - top };
  }
  return null;
}

function restoreAnchor(anchor) {
  if (!anchor) return;
  const sc = scroller();
  const it = S.items[anchor.i];
  if (!sc || !it) return;
  const r = it.wrap.getBoundingClientRect();
  const delta = r.top - sc.getBoundingClientRect().top - anchor.off;
  if (Math.abs(delta) > 0.5) sc.scrollTop += delta;
}

// In "scroll up" mode the strip is built bottom-to-top: when pages above the viewport grow, the
// distance from the bottom of the strip is what must stay stable.
function captureBottomAnchor() {
  const sc = scroller();
  if (!sc) return null;
  const bottom = sc.getBoundingClientRect().bottom;
  for (const it of S.items) {
    if (!it || !it.wrap) continue;
    const r = it.wrap.getBoundingClientRect();
    if (r.top < bottom - 2) return { i: it.i, gap: bottom - r.bottom };
  }
  return null;
}

function restoreBottomAnchor(anchor) {
  if (!anchor) return;
  const sc = scroller();
  const it = S.items[anchor.i];
  if (!sc || !it) return;
  const r = it.wrap.getBoundingClientRect();
  const delta = (r.bottom - sc.getBoundingClientRect().bottom) + anchor.gap;
  if (Math.abs(delta) > 0.5) sc.scrollTop += delta;
}

/* ================================================================ layout: scroll modes */

function buildStrip() {
  const gen = S.gen;
  const box = strip();
  const mode = currentMode();
  const up = mode === 'up';
  box.classList.toggle('up', up);
  box.dataset.mode = mode;
  box.dataset.align = readerSettings().align;
  const frag = document.createDocumentFragment();
  S.items = new Array(S.totalPages);
  const order = up ? [...Array(S.totalPages).keys()].reverse() : [...Array(S.totalPages).keys()];
  for (const i of order) {
    const wrap = document.createElement('div');
    wrap.className = 'mr-page';
    wrap.dataset.i = String(i);
    wrap.style.minHeight = (up ? '60vh' : '78vh');
    const img = new Image();
    img.alt = 'Page ' + (i + 1);
    img.decoding = 'async';
    img.draggable = false;
    wrap.appendChild(img);
    const it = { i, wrap, img, ready: false, failed: false, loading: false };
    S.items[i] = it;
    frag.appendChild(wrap);
  }
  box.replaceChildren(frag);

  // Pages already in memory show immediately.
  for (const i of order) {
    const cached = S.srcCache.get(i);
    if (!cached) continue;
    const it = S.items[i];
    cached.then((data) => {
      if (S.gen !== gen || !S.items[i] || S.items[i].ready) return;
      const img = it.img;
      const sc0 = scroller();
      const r0 = it.wrap.getBoundingClientRect();
      const above = !!sc0 && r0.bottom <= sc0.getBoundingClientRect().top + 2;
      const h0 = r0.height;
      img.onload = () => {
        if (S.gen !== gen) return;
        it.ready = true;
        it.wrap.classList.add('ready');
        it.wrap.style.removeProperty('min-height');
        if (above) nudgeScroll(it.wrap.getBoundingClientRect().height - h0);
      };
      img.src = data;
    }).catch(() => {});
  }
}

function placeScroll(gen, opts) {
  const sc = scroller();
  const up = currentMode() === 'up';
  const place = () => {
    if (gen !== S.gen) return;
    if (opts && opts.resume && opts.frac > 0) scrollToFrac(opts.frac);
    else if (up && !(opts && opts.startPage > 0)) sc.scrollTop = sc.scrollHeight;
    else if (opts && opts.startPage > 0) {
      const it = S.items[opts.startPage];
      if (it) sc.scrollTop = Math.max(0, it.wrap.offsetTop - sc.offsetTop - 8);
    } else sc.scrollTop = 0;
  };
  place();
  requestAnimationFrame(place);
}

// Refines the restored position once the page being read has a real height: puts the exact spot
// (page + fraction inside that image) under the top of the viewport.
function settleAt(gen, page, frac) {
  pageSrc(page).then((data) => {
    if (gen !== S.gen) return;
    const it = S.items[page];
    if (!it) return;
    return new Promise((resolve) => {
      const done = () => { if (gen === S.gen) resolve(); };
      if (it.ready && it.img.complete && it.img.naturalHeight) return done();
      const prevLoad = it.img.onload;
      it.img.onload = () => {
        if (prevLoad) try { prevLoad(); } catch { /* ignore */ }
        done();
      };
      if (!it.img.src) it.img.src = data;
    }).then(() => {
      if (gen !== S.gen) return;
      const sc = scroller();
      if (typeof frac !== 'number') return;
      const r = it.wrap.getBoundingClientRect();
      const top = sc.getBoundingClientRect().top;
      const target = r.height * clamp(frac, 0, 1);
      sc.scrollTop += (r.top - top) + target - 2;
    });
  }).catch(() => {});
}

/* ================================================================ layout: paged modes */

function resolvedFit(firstRatio) {
  const p = readerSettings();
  if (p.fit !== 'auto') return p.fit;
  return firstRatio > 1.9 ? 'width' : 'page';
}

function pagedSlots() {
  const p = readerSettings();
  const n = S.totalPages;
  if (p.spread && S.paged + 1 < n) return currentMode() === 'rtl' ? [S.paged + 1, S.paged] : [S.paged, S.paged + 1];
  return [S.paged];
}

function showPaged(index, frac = 0) {
  const n = S.totalPages;
  if (!n) return;
  const i = clamp(index, 0, n - 1);
  S.paged = i;
  const my = ++S.pagedToken;
  const inner = pagedInner(), frame = pagedFrame();
  const imgs = [pagedImg(), pagedImg2()];
  const slots = pagedSlots();
  frame.classList.toggle('spread', slots.length > 1);
  frame.dataset.fit = readerSettings().fit === 'auto' ? 'page' : readerSettings().fit;
  inner.scrollTop = 0; inner.scrollLeft = 0;
  for (const im of imgs) { if (!im) continue; im.classList.remove('on'); im.hidden = true; im.removeAttribute('src'); im.dataset.page = ''; }
  S.pagedFrac = frac;
  updateFooter();
  saveProgress();
  let firstRatio = 0, readyLeft = slots.length;
  const onLoaded = () => {
    readyLeft--;
    if (my !== S.pagedToken || readyLeft > 0) return;
    if (readerSettings().fit === 'auto') frame.dataset.fit = resolvedFit(firstRatio);
    requestAnimationFrame(() => {
      if (my !== S.pagedToken) return;
      if (frac > 0 && (inner.scrollHeight > inner.clientHeight + 2 || inner.scrollWidth > inner.clientWidth + 2)) {
        inner.scrollTop = frac * Math.max(0, inner.scrollHeight - inner.clientHeight);
      }
    });
  };
  slots.forEach((page, k) => {
    const im = imgs[k];
    if (!im) return;
    im.hidden = false;
    im.dataset.page = String(page);
    pageSrc(page).then((data) => {
      if (my !== S.pagedToken) return;
      im.onload = () => {
        if (my !== S.pagedToken) return;
        if (!k) firstRatio = im.naturalHeight / Math.max(1, im.naturalWidth);
        im.classList.add('on');
        onLoaded();
      };
      im.onerror = () => { if (my === S.pagedToken) failPaged(page); };
      im.src = data;
    }).catch(() => { if (my === S.pagedToken) failPaged(page); });
  });
  // Have the neighbours ready before they are needed.
  const step = slots.length > 1 ? 2 : 1;
  if (i - step >= 0) pageSrc(i - step).catch(() => {});
  if (i + step < n) pageSrc(i + step).catch(() => {});
}

function failPaged(i) {
  const inner = pagedInner();
  const img = pagedImg();
  img.classList.remove('on');
  let retry = inner.parentElement.querySelector('.mr-paged-error');
  if (!retry) {
    retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'mr-paged-error';
    retry.addEventListener('click', (e) => {
      e.stopPropagation();
      retry.remove();
      S.srcCache.delete(i);
      showPaged(i, 0);
    });
    inner.parentElement.appendChild(retry);
  }
  retry.textContent = `Page ${i + 1} could not be loaded — click to retry`;
  retry.hidden = false;
}

function clearPagedError() { const e = pagedBox().querySelector('.mr-paged-error'); if (e) e.remove(); }

// Is there more of the page to scroll inside the paged view (tall page, or zoomed in)?
function pagedScrollable() {
  const inner = pagedInner();
  return inner.scrollHeight > inner.clientHeight + 4 || inner.scrollWidth > inner.clientWidth + 4;
}

/* ================================================================ layout switcher */

function layout(opts = {}) {
  const gen = ++S.gen;
  S.queue = [];
  if (!S.totalPages) return;
  const mode = currentMode();
  clearPagedError();
  sizeStrip();
  if (isScrollMode(mode)) {
    pagedBox().classList.add('hidden');
    scroller().classList.remove('hidden');
    S.focus = opts.startPage != null ? opts.startPage : S.paged || 0;
    buildStrip();
    if (opts.resume && (opts.imgFrac != null || opts.frac > 0)) {
      placeScroll(gen, opts);
      if (opts.page != null) settleAt(gen, S.focus, opts.imgFrac || 0);
    } else if (opts.keep && opts.page != null) {
      S.focus = opts.page;
      if (currentMode() === 'up') scroller().scrollTop = scroller().scrollHeight;
      settleAt(gen, opts.page, typeof opts.imgFrac === 'number' ? opts.imgFrac : 0);
    } else placeScroll(gen, opts);
    enqueue(priorityOrder());
  } else {
    scroller().classList.add('hidden');
    pagedBox().classList.remove('hidden');
    showPaged(opts.startPage != null ? opts.startPage : 0, opts.resume ? opts.frac || 0 : 0);
  }
  applyPrefs();
}

/* ================================================================ messages while loading */

function renderMessage(title, detail, retry) {
  const box = strip();
  scroller().classList.remove('hidden');
  pagedBox().classList.add('hidden');
  S.items = [];
  box.classList.remove('up');
  box.replaceChildren();
  const d = document.createElement('div');
  d.className = 'mr-msg';
  const h = document.createElement('h2'); h.textContent = title; d.appendChild(h);
  if (detail) { const p = document.createElement('p'); p.textContent = detail; d.appendChild(p); }
  if (retry) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn primary'; b.textContent = 'Try again';
    b.addEventListener('click', () => openChapter(S.index, {}));
    d.appendChild(b);
  }
  box.appendChild(d);
  updateFooter();
}

/* ================================================================ auto slow scroll */

function stopAuto() {
  if (S.autoRaf) cancelAnimationFrame(S.autoRaf);
  S.autoRaf = 0; S.autoLast = 0;
}

function startAuto() {
  stopAuto();
  if (!S.book || !isScrollMode(currentMode()) || !S.totalPages) return;
  let lastSave = 0;
  const step = (t) => {
    if (!readerSettings().auto || !readerActive() || !isScrollMode(currentMode())) { S.autoRaf = 0; return; }
    if (!S.autoLast) S.autoLast = t;
    const dt = Math.min(0.1, (t - S.autoLast) / 1000);
    S.autoLast = t;
    const sc = scroller();
    const speed = readerSettings().speed;
    const up = currentMode() === 'up';
    if (S.drag) { /* the user is holding the page: wait */ }
    else if (up) {
      if (sc.scrollTop > 1) sc.scrollTop -= speed * dt;
      else if (S.index > 0) { goChapter(S.index - 1, { resume: false }); return; }
      else if (sc.scrollHeight > sc.clientHeight + 2) sc.scrollTop = Math.min(sc.scrollHeight, 1);
    } else {
      const m = maxScroll();
      if (sc.scrollTop < m - 0.5) sc.scrollTop += speed * dt;
      else if (S.index < chapterCount() - 1) { goChapter(S.index + 1, { resume: false }); return; }
    }
    if (t - lastSave > 800) { lastSave = t; saveProgress(); updateFooter(); }
    S.autoRaf = requestAnimationFrame(step);
  };
  S.autoRaf = requestAnimationFrame(step);
}

function applyAuto() {
  const s = readerSettings();
  if (s.auto && !isScrollMode(s.mode)) {
    if (S.autoRaf) stopAuto();
    paintMangaSettings();
    return;
  }
  if (s.auto) startAuto(); else stopAuto();
  paintMangaSettings();
}

/* ================================================================ chapter navigation */

async function openChapter(index, opts = {}) {
  const book = S.book;
  if (!book || !book.chapters || !book.chapters.length) return;
  const i = clamp(index, 0, book.chapters.length - 1);
  const my = ++S.chapterToken;
  stopAuto();
  cancelScrollSmooth();
  S.index = i;
  S.srcs = [];
  S.totalPages = 0;
  S.paged = 0;
  S.pagedFrac = 0;
  S.srcCache = new Map();
  S.gen++;
  S.loading = true;
  S.autoNextFor = -1;
  hideResume();
  closeChapterList();
  updateHeader();
  renderMessage('Loading chapter…', book.chapters[i].title);

  // 1) downloaded copy (works with no internet), 2) live from the source
  let srcs = null;
  const key = book.path + '|' + book.chapters[i].path;
  try {
    const rec = await mdata('pages', 'get', key);
    if (rec && Array.isArray(rec.pages) && rec.pages.length) srcs = rec.pages.map((d) => ({ data: d }));
  } catch { /* fall through to online */ }
  if (my !== S.chapterToken) return;
  if (!srcs) {
    try {
      const res = await api('pages', book.p, book.chapters[i]);
      if (my !== S.chapterToken) return;
      srcs = ((res && res.pages) || []).map((u) => ({ url: u }));
    } catch (e) {
      if (my !== S.chapterToken) return;
      S.loading = false;
      renderMessage('Could not open this chapter', (e && e.message) || String(e), true);
      return;
    }
  }
  if (my !== S.chapterToken) return;
  if (!srcs.length) {
    S.loading = false;
    renderMessage('This chapter has no pages', 'The source returned an empty chapter.', true);
    return;
  }

  S.srcs = srcs;
  S.totalPages = srcs.length;
  let startPage = 0, frac = 0, imgFrac = 0;
  if (opts.resume) {
    const pr = readProgress(book);
    if (pr && pr.chapter === i) {
      startPage = Math.min(pr.page, srcs.length - 1);
      frac = pr.frac; imgFrac = pr.imgFrac;
    }
  }
  S.focus = startPage;
  S.loading = false;
  updatePresence();
  layout({ startPage, frac, imgFrac, resume: !!opts.resume, page: startPage });
  updateFooter();
  startAutoIfWanted();
  saveProgress();
  startComfortTimer();
}

function startAutoIfWanted() {
  const s = readerSettings();
  if (s.auto && isScrollMode(s.mode)) startAuto();
}

function goChapter(i, opts = {}) {
  if (!S.book) return;
  const n = chapterCount();
  if (i < 0) { ctx.toast('This is the first chapter.'); return; }
  if (i >= n) { ctx.toast('This is the last chapter.'); return; }
  if (i === S.index && !opts.force) return;
  openChapter(i, { resume: !!opts.resume });
}

function closeReader() {
  const dest = S.from && S.from !== 'mreader' && S.from !== 'settings' ? S.from : 'mlibraries';
  ctx.go(dest);
}

function restartChapter() {
  if (!S.book || !S.totalPages) return;
  if (isScrollMode(currentMode())) scroller().scrollTop = currentMode() === 'up' ? scroller().scrollHeight : 0;
  else showPaged(0, 0);
  saveProgress();
  updateFooter();
}

function markChapter(done) {
  if (!S.book) return;
  if (isIncognito()) { ctx.toast('Incognito mode is on — read marks are not saved.'); return; }
  const m = readMarks(S.book.path);
  const has = m.done.includes(S.index);
  if (done && !has) m.done.push(S.index);
  if (!done) m.done = m.done.filter((x) => x !== S.index);
  writeMarks(S.book.path, m);
  updateHeader();
  ctx.toast(done ? 'Chapter marked as read.' : 'Chapter marked as unread.');
}

/* ================================================================ paging + scrolling actions */

function pageNext() {
  const mode = currentMode();
  if (isScrollMode(mode)) return goChapter(S.index + 1);
  const inner = pagedInner();
  if (S.zoom <= 1.001 && pagedScrollable() && inner.scrollTop + inner.clientHeight < inner.scrollHeight - 2) {
    inner.scrollBy({ top: inner.clientHeight * 0.85, behavior: readerSettings().reducedMotion ? 'auto' : 'smooth' });
    return;
  }
  const step = readerSettings().spread ? 2 : 1;
  if (S.paged < S.totalPages - 1) { clearPagedError(); showPaged(S.paged + step, 0); }
  else if (S.index < chapterCount() - 1) goChapter(S.index + 1);
  else ctx.toast('This is the last chapter.');
}

function pagePrev() {
  const mode = currentMode();
  if (isScrollMode(mode)) return goChapter(S.index - 1);
  const inner = pagedInner();
  if (S.zoom <= 1.001 && pagedScrollable() && inner.scrollTop > 2) {
    inner.scrollBy({ top: -inner.clientHeight * 0.85, behavior: readerSettings().reducedMotion ? 'auto' : 'smooth' });
    return;
  }
  const step = readerSettings().spread ? 2 : 1;
  if (S.paged > 0) { clearPagedError(); showPaged(Math.max(0, S.paged - step), 0); }
  else if (S.index > 0) goChapter(S.index - 1);
  else ctx.toast('This is the first chapter.');
}

// Left/Right arrows and the on-screen prev/next buttons follow the reading direction.
function arrowPrev() { if (currentMode() === 'rtl') pageNext(); else pagePrev(); }
function arrowNext() { if (currentMode() === 'rtl') pagePrev(); else pageNext(); }

function scrollByStep(dir, big) {
  const sc = scroller();
  const s = readerSettings();
  if (isScrollMode(currentMode())) {
    const step = big ? sc.clientHeight * 0.85 : Math.max(60, Math.round((sc.clientHeight * s.keyStep) / 100));
    sc.scrollTop += dir * step * (s.mode === 'up' ? 1 : 1);
  } else {
    const inner = pagedInner();
    if (big) { if (dir > 0) pageNext(); else pagePrev(); return; }
    inner.scrollTop += dir * Math.max(60, Math.round((inner.clientHeight * s.keyStep) / 100));
  }
}

// Smooth wheel scrolling for the strip modes (honours wheel sensitivity, invert and smooth).
function cancelScrollSmooth() {
  if (S.scrollRaf) cancelAnimationFrame(S.scrollRaf);
  S.scrollRaf = 0; S.scrollTarget = null;
}

function wheelScroll(dy) {
  const sc = scroller();
  const s = readerSettings();
  const m = maxScroll();
  let d = dy * (s.wheel / 100) * (s.invert ? -1 : 1);
  if (s.mode === 'up') d = -d;
  if (!s.smooth || s.reducedMotion) { sc.scrollTop = clamp(sc.scrollTop + d, 0, m); S.scrollTarget = null; return; }
  const from = S.scrollTarget == null ? sc.scrollTop : S.scrollTarget;
  S.scrollTarget = clamp(from + d, 0, m);
  if (S.scrollRaf) return;
  const tick = () => {
    const target = S.scrollTarget;
    if (target == null) { S.scrollRaf = 0; return; }
    const cur = sc.scrollTop;
    const diff = target - cur;
    if (Math.abs(diff) < 0.6 || S.drag) { sc.scrollTop = target; S.scrollTarget = null; S.scrollRaf = 0; return; }
    sc.scrollTop = cur + diff * 0.32;
    S.scrollRaf = requestAnimationFrame(tick);
  };
  S.scrollRaf = requestAnimationFrame(tick);
}

/* ================================================================ bookmarks */

function addBookmark() {
  if (!S.book || !S.totalPages || S.loading) return;
  const m = readMarks(S.book.path);
  const scroll = isScrollMode(currentMode());
  const page = scroll ? nearestPage() : S.paged;
  const frac = scroll ? clamp(topImageFrac(), 0, 1) : 0;
  const existing = m.bookmarks.find((b) => b.chapter === S.index && b.page === page && Math.abs((b.frac || 0) - frac) < 0.04);
  if (existing) { ctx.toast('Already bookmarked here.'); return; }
  const entry = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), chapter: S.index, page, frac, ts: Date.now() };
  m.bookmarks.unshift(entry);
  writeMarks(S.book.path, m);
  updateHeader();
  paintPanel();
  ctx.toast(`Bookmarked · Ch. ${S.index + 1}, page ${page + 1}.`);
}

function jumpToBookmark(id) {
  const m = S.book && readMarks(S.book.path);
  const bm = m && m.bookmarks.find((b) => b.id === id);
  if (!bm) return;
  closePanel();
  const go = () => {
    if (isScrollMode(currentMode())) settleAt(S.gen, bm.page, bm.frac || 0);
    else showPaged(bm.page, 0);
    ctx.toast(`Jumped to bookmark · Ch. ${bm.chapter + 1}, page ${bm.page + 1}.`);
  };
  if (bm.chapter !== S.index) { S._afterOpen = go; openChapter(bm.chapter, {}); setTimeout(go, 30); }
  else go();
}

function removeBookmark(id) {
  if (!S.book) return;
  const m = readMarks(S.book.path);
  m.bookmarks = m.bookmarks.filter((b) => b.id !== id);
  writeMarks(S.book.path, m);
  updateHeader();
  paintPanel();
}

/* ================================================================ resume prompt */

function hideResume() {
  clearTimeout(S.resumeTimer);
  const r = $('#mr-resume');
  if (r) r.classList.add('hidden');
}

function showResume(pr) {
  const r = $('#mr-resume');
  if (!r) return;
  if (!pr || !readerSettings().resumePrompt) return;
  const label = `Back at chapter ${pr.chapter + 1}${pr.frac > 0.01 ? ' · ' + Math.round(pr.frac * 100) + '%' : ''}`;
  r.textContent = '';
  const span = document.createElement('span');
  span.className = 'rs-text';
  span.textContent = label;
  const b1 = document.createElement('button'); b1.type = 'button'; b1.className = 'btn'; b1.textContent = 'Continue';
  const b2 = document.createElement('button'); b2.type = 'button'; b2.className = 'btn'; b2.textContent = 'Start over';
  const b3 = document.createElement('button'); b3.type = 'button'; b3.className = 'btn'; b3.textContent = 'Chapters';
  b1.addEventListener('click', () => hideResume());
  b2.addEventListener('click', () => {
    hideResume();
    if (pr.chapter === 0) restartChapter(); else openChapter(0, {});
  });
  b3.addEventListener('click', () => { hideResume(); openChapterList(); });
  r.append(span, b1, b2, b3);
  r.classList.remove('hidden');
  clearTimeout(S.resumeTimer);
  S.resumeTimer = setTimeout(hideResume, 14000);
}

/* ================================================================ chapter list popup */

function openChapterList() {
  if (!S.book) return;
  showUI(true);
  const modal = $('#mr-chmodal');
  const list = $('#mr-chlist');
  const label = $('#mr-chmodal-title');
  const marks = readMarks(S.book.path);
  if (label) label.textContent = S.book.title + ' · ' + chapterCount() + ' chapters';
  list.replaceChildren();
  const frag = document.createDocumentFragment();
  S.book.chapters.forEach((c, i) => {
    const row = document.createElement('div');
    row.className = 'chap-row' + (i === S.index ? ' cur' : '');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chap-item';
    const t = document.createElement('span'); t.className = 't'; t.textContent = c.title;
    const n = document.createElement('span'); n.className = 'pg'; n.textContent = (marks.done.includes(i) ? '✓ ' : '') + 'CH. ' + (i + 1);
    b.append(t, n);
    b.addEventListener('click', () => {
      closeChapterList();
      if (i === S.index) openChapter(i, { resume: false });
      else goChapter(i, { resume: false });
    });
    const mark = document.createElement('button');
    mark.type = 'button';
    mark.className = 'chap-mark' + (marks.done.includes(i) ? ' on' : '');
    mark.title = marks.done.includes(i) ? 'Mark as unread' : 'Mark as read';
    mark.setAttribute('aria-label', mark.title);
    mark.innerHTML = icon('check', 16);
    mark.addEventListener('click', (e) => {
      e.stopPropagation();
      const m = readMarks(S.book.path);
      if (m.done.includes(i)) m.done = m.done.filter((x) => x !== i); else m.done.push(i);
      writeMarks(S.book.path, m);
      openChapterList();
      updateHeader();
    });
    row.append(b, mark);
    frag.appendChild(row);
  });
  // Bookmarks for this manga, if any.
  if (marks.bookmarks.length) {
    const h = document.createElement('div'); h.className = 'chap-bookmark-head'; h.textContent = 'Bookmarks';
    frag.appendChild(h);
    marks.bookmarks.forEach((bm) => {
      const row = document.createElement('div');
      row.className = 'chap-row bm';
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'chap-item';
      const t = document.createElement('span'); t.className = 't'; t.textContent = `Chapter ${bm.chapter + 1} · page ${bm.page + 1}${bm.frac ? ' · ' + Math.round(bm.frac * 100) + '% of the page' : ''}`;
      b.append(t);
      b.addEventListener('click', () => { closeChapterList(); jumpToBookmark(bm.id); });
      const del = document.createElement('button');
      del.type = 'button'; del.className = 'chap-mark'; del.title = 'Delete bookmark'; del.innerHTML = icon('close', 15);
      del.addEventListener('click', (e) => { e.stopPropagation(); removeBookmark(bm.id); openChapterList(); });
      row.append(b, del);
      frag.appendChild(row);
    });
  }
  list.appendChild(frag);
  modal.classList.remove('hidden');
  const cur = list.querySelector('.chap-row.cur');
  if (cur) cur.scrollIntoView({ block: 'center' });
}

function closeChapterList() { const m = $('#mr-chmodal'); if (m) m.classList.add('hidden'); showUI(true); }

/* ================================================================ toolbar chrome: auto-hide, cinema, fullscreen */

function showUI(activity) {
  const v = view();
  if (!v) return;
  v.classList.remove('ui-hidden');
  window.clearTimeout(S.uiTimer);
  const s = readerSettings();
  if (!readerActive()) return;
  if (S.panelOpen || S.overChrome || !$('#mr-chmodal').classList.contains('hidden')) return;
  if (s.autoHide || S.cinema) S.uiTimer = window.setTimeout(hideUI, S.cinema ? Math.max(1600, s.autoHideDelay) : s.autoHideDelay);
}

function hideUI() {
  const v = view();
  if (!v || !readerActive()) return;
  if (S.panelOpen || S.overChrome || !$('#mr-chmodal').classList.contains('hidden')) return;
  if (!(readerSettings().autoHide || S.cinema)) return;
  v.classList.add('ui-hidden');
}

function setCinema(on, opts = {}) {
  S.cinema = !!on;
  document.body.classList.toggle('cinema', S.cinema && readerActive());
  const btn = $('#mr-cinema');
  if (btn) {
    btn.classList.toggle('on-gold', S.cinema);
    btn.innerHTML = icon(S.cinema ? 'shrink' : 'expand', 19);
    btn.title = S.cinema ? 'Leave focus mode (Esc)' : 'Focus mode — fullscreen, hide everything (Esc exits)';
  }
  // Focus mode is fullscreen: entering it asks the window for real fullscreen, so the window's own
  // minimise / close buttons no longer sit on top of the reader toolbar.
  if (S.cinema) {
    if (!opts.noFs && !isFullscreen()) { S.fsByCinema = true; toggleFullscreen(true); }
  } else if (!opts.noFs && S.fsByCinema && isFullscreen() && !S.fsByFocus) {
    S.fsByCinema = false;
    toggleFullscreen(false);
  }
  showUI(true);
  if (S.cinema) hideUI(); else view().classList.remove('ui-hidden');
}

// The "Focus mode" switch in Reader settings → Behaviors works the same way as cinema mode: the
// reader goes fullscreen and the bottom progress controls are removed (see .mr-focus-on in CSS).
function setFocusMode(on) {
  setReaderSettings({ focus: !!on });
  if (on) {
    if (!isFullscreen()) { S.fsByFocus = true; toggleFullscreen(true); }
    showUI(true);
  } else if (S.fsByFocus && !S.cinema) {
    S.fsByFocus = false;
    if (isFullscreen()) toggleFullscreen(false);
  }
}

// Leaving fullscreen (F11, Esc) also leaves focus / cinema mode, so the reader is never left with
// its toolbar underneath the window buttons.
function onFullscreenChange() {
  paintFullscreen();
  if (isFullscreen()) return;
  S.fsByCinema = false; S.fsByFocus = false;
  if (S.cinema) setCinema(false, { noFs: true });
  if (readerSettings().focus) setReaderSettings({ focus: false });
}

function isFullscreen() { return !!document.fullscreenElement; }

function toggleFullscreen(force) {
  const want = force == null ? !isFullscreen() : !!force;
  if (want === isFullscreen()) return;
  if (want) document.documentElement.requestFullscreen?.().catch(() => ctx.toast('Fullscreen is not available.'));
  else document.exitFullscreen?.().catch(() => {});
}

function paintFullscreen() {
  const btn = $('#mr-fullscreen');
  if (btn) {
    btn.innerHTML = icon(isFullscreen() ? 'shrink' : 'expand', 19);
    btn.title = isFullscreen() ? 'Leave fullscreen (F11)' : 'Fullscreen (F11)';
  }
}

/* ================================================================ reading comfort timer */

function stopComfortTimer() { clearInterval(S.comfortTimer); S.comfortTimer = 0; }

function startComfortTimer() {
  stopComfortTimer();
  const s = readerSettings();
  if (!s.comfort) return;
  S.comfortTimer = setInterval(() => {
    if (!readerActive() || !S.book) return;
    const mins = readerSettings().comfort;
    if (!mins) return;
    ctx.toast(`You have been reading for ${mins} minute${mins === 1 ? '' : 's'} — time for a short break?`);
  }, s.comfort * 60000);
}

/* ================================================================ settings panel (built here) */

const KEY_HELP = [
  ['F11', 'Fullscreen on / off'],
  ['Esc', 'Close panel, leave cinema mode, then leave the reader'],
  ['← / →', 'Previous / next page (paged) or chapter (scroll)'],
  ['↑ / ↓', 'Scroll by the arrow step'],
  ['Space / Shift+Space', 'Page down / page up'],
  ['PgDn / PgUp', 'Next / previous page or chapter'],
  ['Home / End', 'Start / end of the chapter'],
  ['Ctrl + / Ctrl −', 'Zoom in / zoom out'],
  ['Ctrl + wheel / pinch', 'Zoom with the mouse or touchpad'],
  ['Ctrl 0', 'Reset zoom to 100%'],
  ['B', 'Bookmark this spot'],
  ['C', 'Cinema mode on / off']
];

const PANEL = [
  { id: 'layout', label: 'Page Layout', rows: [
    { type: 'display' },
    { type: 'direction' },
    { type: 'togseg', key: 'headerMode', label: 'Header Visibility', opts: [['hidden', 'Header Hidden'], ['shown', 'Header Shown']] },
    { type: 'segicon', key: 'progStyle', label: 'Progress Bar Style', opts: [['hidden', 'Progress Hidden', 'barHidden'], ['light', 'Progress Lightbar', 'barLight'], ['normal', 'Normal Progress', 'barNormal']] },
    { type: 'segicon', key: 'progPos', label: 'Progress Bar Position', opts: [['bottom', 'Bottom', 'posBottom'], ['left', 'Left', 'posLeft'], ['right', 'Right', 'posRight']] },
    { type: 'range', key: 'progSize', label: 'Progress Size', inline: true, min: 1, max: 20, step: 1, unit: ' pixels' },
    { type: 'segicon', key: 'cursorHint', label: 'Cursor action hints', opts: [['none', 'None', 'close'], ['overlay', 'Overlay', 'expand'], ['cursor', 'Cursor', 'pointer']] },
    { type: 'checks', label: 'Reader extras', items: [
      { key: 'pinMenu', label: 'Show menu button when the menu is pinned and the header is hidden' },
      { key: 'showPageNum', label: 'Show page number when progress bar is hidden' },
      { key: 'greyscale', label: 'Greyscale pages' },
      { key: 'dimPages', label: 'Dim pages' }
    ] },
    { type: 'chips', key: 'bg', label: 'Reader Background Color', opts: [['theme', 'Use Theme'], ['white', 'White'], ['black', 'Black']] }
  ] },
  { id: 'fit', label: 'Image fit', rows: [
    { type: 'seg', key: 'fit', label: 'Image fit', opts: [['auto', 'Auto'], ['page', 'Page'], ['width', 'Width'], ['height', 'Height'], ['original', 'Original']] },
    { type: 'toggle', key: 'spread', label: 'Two pages side by side (paged modes)' },
    { type: 'range', key: 'maxWidth', label: 'Max reading width', min: 0, max: 1600, step: 20, unit: 'px', zero: 'Full' },
    { type: 'range', key: 'maxHeight', label: 'Max image height (paged)', min: 0, max: 3000, step: 20, unit: 'px', zero: 'Off' },
    { type: 'range', key: 'hMargin', label: 'Side margins', min: 0, max: 200, step: 4, unit: 'px' },
    { type: 'range', key: 'spacing', label: 'Space between pages', min: 0, max: 40, step: 1, unit: 'px' },
    { type: 'seg', key: 'align', label: 'Alignment', opts: [['left', 'Left'], ['center', 'Center'], ['right', 'Right']] },
    { type: 'seg', key: 'quality', label: 'Image rendering', opts: [['auto', 'Auto'], ['high', 'Sharp'], ['smooth', 'Smooth']] },
    { type: 'range', key: 'zoomStep', label: 'Zoom button step', min: 5, max: 50, step: 5, unit: '%' },
    { type: 'actions', items: [['resetDisplay', 'Reset image display to defaults']] }
  ] },
  { id: 'keys', label: 'Keybinds', rows: [{ type: 'keys' }] },
  { id: 'behav', label: 'Behaviors', rows: [
    { type: 'bookmarks' },
    { type: 'toggle', key: 'auto', label: 'Auto slow scroll (scroll modes)' },
    { type: 'range', key: 'speed', label: 'Auto scroll speed', min: 10, max: 240, step: 5, unit: ' px/s' },
    { type: 'range', key: 'wheel', label: 'Mouse wheel / touchpad speed', min: 25, max: 300, step: 5, unit: '%' },
    { type: 'toggle', key: 'smooth', label: 'Smooth wheel scrolling' },
    { type: 'toggle', key: 'invert', label: 'Invert wheel direction' },
    { type: 'range', key: 'keyStep', label: 'Arrow key scroll step', min: 5, max: 60, step: 1, unit: '%' },
    { type: 'toggle', key: 'autoNext', label: 'Load the next chapter at the end' },
    { type: 'toggle', key: 'autosave', label: 'Save my place automatically' },
    { type: 'range', key: 'saveInterval', label: 'Save every', min: 300, max: 5000, step: 100, unit: ' ms' },
    { type: 'toggle', key: 'rememberMode', label: 'Remember reading mode per manga' },
    { type: 'toggle', key: 'rememberZoom', label: 'Remember zoom level per manga' },
    { type: 'toggle', key: 'autoComplete', label: 'Mark chapter read at the end' },
    { type: 'toggle', key: 'resumePrompt', label: 'Show the Continue / Start over prompt' },
    { type: 'actions', items: [['markRead', 'Mark this chapter as read'], ['markUnread', 'Mark this chapter as unread'], ['restart', 'Restart this chapter']] },
    { type: 'toggle', key: 'autoHide', label: 'Hide controls when idle' },
    { type: 'range', key: 'autoHideDelay', label: 'Hide controls after', min: 600, max: 8000, step: 100, unit: ' ms' },
    { type: 'toggle', key: 'showPill', label: 'Floating progress indicator (Normal progress)' },
    { type: 'toggle', key: 'showNav', label: 'Footer navigation and slider' },
    { type: 'toggle', key: 'showRuler', label: 'Reading ruler' },
    { type: 'range', key: 'rulerPos', label: 'Ruler position', min: 10, max: 90, step: 5, unit: '%' },
    { type: 'toggle', key: 'focus', label: 'Focus mode (dim around the page)' },
    { type: 'toggle', key: 'reducedMotion', label: 'Reduce animations' },
    { type: 'range', key: 'uiFont', label: 'Interface text size', min: 0, max: 22, step: 1, unit: 'px', zero: 'Default' },
    { type: 'range', key: 'comfort', label: 'Reading break reminder', min: 0, max: 120, step: 5, unit: ' min', zero: 'Off' }
  ] }
];

const PANEL_ACTIONS = {
  resetDisplay() {
    setReaderSettings({ zoomStep: DEFAULTS.zoomStep, maxHeight: DEFAULTS.maxHeight, quality: DEFAULTS.quality, fit: DEFAULTS.fit, spread: DEFAULTS.spread });
    setZoom(1);
    relayoutFor(['spread', 'fit', 'maxHeight']);
    ctx.toast('Image display reset.');
  },
  markRead() { markChapter(true); },
  markUnread() { markChapter(false); },
  restart() { restartChapter(); ctx.toast('Chapter restarted.'); }
};

let panelBuilt = false;
let panelTab = 'layout';
const panelRefs = new Map(); // key -> paint(prefs)

// Page Display Style is derived from the reading mode and the spread switch.
function displayStyleOf(pr) {
  if (pr.mode === 'phone') return 'wide';
  if (isScrollMode(pr.mode)) return 'long';
  return pr.spread ? 'double' : 'single';
}

// Re-renders the paged view when a display option changes while a chapter is open.
function relayoutFor(keys) {
  if (!S.book || !S.totalPages || S.loading) return;
  if (!isScrollMode(currentMode()) && keys.some((k) => k === 'spread' || k === 'fit' || k === 'maxHeight')) {
    layout({ startPage: S.paged, frac: S.pagedFrac || 0 });
  }
}

function setDisplayStyle(style) {
  const pr = readerSettings();
  const dir = pr.dir === 'rtl' ? 'rtl' : 'ltr';
  if (style === 'long') setMode('webtoon');
  else if (style === 'wide') setMode('phone');
  else {
    const want = style === 'double';
    if (pr.spread !== want) setReaderSettings({ spread: want });
    if (!isScrollMode(currentMode())) {
      if (currentMode() !== dir) setMode(dir); else relayoutFor(['spread']);
    } else setMode(dir);
  }
  paintPanel();
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function buildPanel() {
  const p = panel();
  if (!p) return;
  p.textContent = '';
  p.onmousedown = (e) => { if (e.target === p) closePanel(); };
  const dlg = el('div', 'mr-dialog');
  const head = el('div', 'mr-dlg-head');
  const close = el('button', 'mr-panel-close');
  close.type = 'button'; close.title = 'Close (Esc)';
  close.innerHTML = icon('close', 20);
  close.addEventListener('click', () => closePanel());
  head.append(el('h2', '', 'Reader Settings'), close);
  const cols = el('div', 'mr-dlg-cols');
  const tabs = el('nav', 'mr-tabs');
  tabs.setAttribute('role', 'tablist');
  const body = el('div', 'mr-tabbody');
  cols.append(tabs, body);
  dlg.append(head, cols);
  p.append(dlg);

  const draw = () => {
    for (const b of $$('.mr-tab', tabs)) b.classList.toggle('on', b.dataset.tab === panelTab);
    body.textContent = '';
    const def = PANEL.find((x) => x.id === panelTab) || PANEL[0];
    for (const row of def.rows) body.appendChild(buildRow(row));
    paintPanel();
    body.scrollTop = 0;
  };
  for (const def of PANEL) {
    const b = el('button', 'mr-tab', def.label);
    b.type = 'button'; b.dataset.tab = def.id; b.setAttribute('role', 'tab');
    b.addEventListener('click', () => { panelTab = def.id; draw(); });
    tabs.appendChild(b);
  }

  function field(label) {
    const wrap = el('div', 'mr-field');
    const lb = el('div', 'mr-flabel');
    lb.appendChild(el('span', 'mr-plabel', label));
    wrap.appendChild(lb);
    return { wrap, lb };
  }

  function iconSeg(opts, onPick, isOn) {
    const seg = el('div', 'mr-segicon');
    for (const [val, text, ic] of opts) {
      const b = el('button', 'mr-ibtn');
      b.type = 'button'; b.dataset.v = val;
      const i = el('span', 'mr-ib');
      i.innerHTML = icon(ic || 'check', 18);
      b.append(i, el('span', 'mr-it', text));
      b.addEventListener('click', () => onPick(val));
      seg.appendChild(b);
    }
    return {
      seg,
      paint: (pr) => { const cur = isOn(pr); for (const b of $$('button', seg)) b.classList.toggle('on', b.dataset.v === cur); }
    };
  }

  function buildRow(row) {
    if (row.type === 'display') {
      const { wrap } = field('Page Display Style');
      const { seg, paint } = iconSeg(
        [['single', 'Single Page', 'pageSingle'], ['double', 'Double Page', 'pageDouble'], ['long', 'Long Strip', 'pageLong'], ['wide', 'Wide Strip', 'pageWide']],
        (v) => setDisplayStyle(v),
        (pr) => displayStyleOf(pr)
      );
      wrap.appendChild(seg);
      panelRefs.set('__display', paint);
      return wrap;
    }
    if (row.type === 'direction') {
      const { wrap } = field('Reading Direction');
      const { seg, paint } = iconSeg(
        [['ltr', 'Left To Right', 'next'], ['rtl', 'Right To Left', 'prev']],
        (v) => { setReaderSettings({ dir: v }); if (!isScrollMode(currentMode())) setMode(v); paintPanel(); },
        (pr) => (isScrollMode(pr.mode) ? pr.dir : (pr.mode === 'rtl' ? 'rtl' : 'ltr'))
      );
      wrap.appendChild(seg);
      panelRefs.set('__direction', paint);
      return wrap;
    }
    if (row.type === 'togseg') {
      const { wrap } = field(row.label);
      const seg = el('div', 'mr-segicon two');
      for (const [val, text] of row.opts) {
        const b = el('button', 'mr-cbtn');
        b.type = 'button'; b.dataset.v = val;
        b.append(el('span', 'mr-cbox'), el('span', 'mr-it', text));
        b.addEventListener('click', () => { setReaderSettings({ [row.key]: val }); paintPanel(); });
        seg.appendChild(b);
      }
      wrap.appendChild(seg);
      panelRefs.set(row.key, (pr) => { for (const b of $$('button', seg)) b.classList.toggle('on', b.dataset.v === pr[row.key]); });
      return wrap;
    }
    if (row.type === 'segicon') {
      const { wrap } = field(row.label);
      const { seg, paint } = iconSeg(row.opts, (v) => { setReaderSettings({ [row.key]: v }); paintPanel(); }, (pr) => pr[row.key]);
      wrap.appendChild(seg);
      panelRefs.set(row.key, paint);
      return wrap;
    }
    if (row.type === 'seg') {
      const { wrap } = field(row.label);
      const seg = el('div', 'mr-segicon');
      for (const [val, text] of row.opts) {
        const b = el('button', 'mr-sbtn', text);
        b.type = 'button'; b.dataset.v = val;
        b.addEventListener('click', () => {
          setReaderSettings({ [row.key]: val });
          relayoutFor([row.key]);
          paintPanel();
        });
        seg.appendChild(b);
      }
      wrap.appendChild(seg);
      panelRefs.set(row.key, (pr) => { for (const b of $$('button', seg)) b.classList.toggle('on', b.dataset.v === pr[row.key]); });
      return wrap;
    }
    if (row.type === 'chips') {
      const { wrap } = field(row.label);
      const box = el('div', 'mr-chips');
      for (const [val, text] of row.opts) {
        const b = el('button', 'mr-chip');
        b.type = 'button'; b.dataset.v = val;
        b.append(el('i', 'mr-chip-dot'), el('span', '', text));
        b.addEventListener('click', () => { setReaderSettings({ [row.key]: val }); paintPanel(); });
        box.appendChild(b);
      }
      wrap.appendChild(box);
      panelRefs.set(row.key, (pr) => { for (const b of $$('button', box)) b.classList.toggle('on', b.dataset.v === pr[row.key]); });
      return wrap;
    }
    if (row.type === 'checks') {
      const wrap = el('div', 'mr-field');
      wrap.appendChild(el('div', 'mr-flabel', row.label));
      const list = el('div', 'mr-checks');
      for (const it of row.items) {
        const l = el('label', 'mr-check');
        const cb = el('input', 'mr-ptoggle');
        cb.type = 'checkbox';
        l.append(cb, el('span', '', it.label));
        cb.addEventListener('change', () => { setReaderSettings({ [it.key]: cb.checked }); showUI(true); });
        panelRefs.set(it.key, (pr) => { cb.checked = !!pr[it.key]; });
        list.appendChild(l);
      }
      wrap.appendChild(list);
      return wrap;
    }
    if (row.type === 'bookmarks') {
      const wrap = el('div', 'mr-field');
      wrap.appendChild(el('div', 'mr-flabel', 'Bookmarks in this manga'));
      const listEl = el('div', 'mr-bmlist');
      wrap.appendChild(listEl);
      wrap.appendChild(el('p', 'note', 'Press B (or the bookmark button in the toolbar) while reading to save the exact spot. A bookmark remembers the chapter, the page and the position inside the page.'));
      panelRefs.set('__bookmarks', () => {
        listEl.textContent = '';
        const m = S.book ? readMarks(S.book.path) : { bookmarks: [] };
        if (!m.bookmarks.length) {
          listEl.appendChild(el('div', 'col-empty', 'No bookmarks yet.'));
          return;
        }
        for (const bm of m.bookmarks) {
          const item = el('div', 'mr-bm');
          const label = el('button', 'mr-bm-go', `Chapter ${bm.chapter + 1} · page ${bm.page + 1}${bm.frac ? ' · ' + Math.round(bm.frac * 100) + '%' : ''}`);
          label.type = 'button';
          label.addEventListener('click', () => jumpToBookmark(bm.id));
          const del = el('button', 'icon-btn');
          del.type = 'button'; del.title = 'Delete bookmark';
          del.innerHTML = icon('trash', 16);
          del.addEventListener('click', () => removeBookmark(bm.id));
          item.append(label, del);
          listEl.appendChild(item);
        }
      });
      return wrap;
    }
    if (row.type === 'keys') {
      const wrap = el('div', 'mr-field');
      wrap.appendChild(el('div', 'mr-flabel', 'Keyboard and mouse'));
      const box = el('div', 'mr-keys');
      wrap.appendChild(box);
      wrap.appendChild(el('p', 'note', 'Shortcuts are ignored while you are typing in a text field.'));
      for (const [k, what] of KEY_HELP) {
        const line = el('div', 'mr-key');
        line.append(el('kbd', '', k), el('span', '', what));
        box.appendChild(line);
      }
      return wrap;
    }
    if (row.type === 'actions') {
      const wrap = el('div', 'mr-field');
      const rowEl = el('div', 'mr-actionrow');
      for (const [action, label] of row.items) {
        const b = el('button', 'btn mr-paction', label);
        b.type = 'button';
        b.addEventListener('click', () => { PANEL_ACTIONS[action]?.(); paintPanel(); });
        rowEl.appendChild(b);
      }
      wrap.appendChild(rowEl);
      return wrap;
    }
    if (row.type === 'range') {
      const wrap = el('div', 'mr-field');
      const lb = el('div', 'mr-flabel');
      const nameEl = el('span', 'mr-plabel', row.inline ? row.label + ':' : row.label);
      const v = el('span', 'mr-pval');
      lb.append(nameEl, v);
      const r = el('input', 'mr-prange');
      r.type = 'range'; r.min = row.min; r.max = row.max; r.step = row.step;
      r.setAttribute('aria-label', row.label);
      r.addEventListener('input', () => { setReaderSettings({ [row.key]: Number(r.value) }); });
      r.addEventListener('change', () => relayoutFor([row.key]));
      wrap.append(lb, r);
      panelRefs.set(row.key, (pr) => {
        r.value = pr[row.key];
        paintRange(r);
        const txt = (row.zero && Number(pr[row.key]) === 0) ? row.zero : pr[row.key] + row.unit;
        v.textContent = txt;
      });
      return wrap;
    }
    // toggle: label on the left, switch on the right.
    const wrap = el('div', 'mr-field mr-togglerow');
    const lb = el('label', 'mr-flabel');
    lb.appendChild(el('span', 'mr-plabel', row.label));
    const cb = el('input', 'mr-ptoggle');
    cb.type = 'checkbox';
    lb.appendChild(cb);
    lb.addEventListener('click', (e) => e.stopPropagation());
    cb.addEventListener('change', () => {
      if (row.key === 'focus') { setFocusMode(cb.checked); return; }
      setReaderSettings({ [row.key]: cb.checked });
      if (row.key === 'auto') applyAuto();
      relayoutFor([row.key]);
      showUI(true);
    });
    wrap.appendChild(lb);
    panelRefs.set(row.key, (pr) => { cb.checked = !!pr[row.key]; });
    return wrap;
  }

  panelRefs.set('__draw', draw);
  panelBuilt = true;
  draw();
}

function paintPanel() {
  if (!panelBuilt) return;
  const pr = readerSettings();
  for (const [k, fn] of panelRefs) {
    if (k.startsWith('__') && k !== '__display' && k !== '__direction' && k !== '__bookmarks') continue;
    fn(pr);
  }
}

function refreshModeRows() {
  const pr = readerSettings();
  panelRefs.get('__display')?.(pr);
  panelRefs.get('__direction')?.(pr);
  panelRefs.get('__bookmarks')?.(pr);
}

function openPanel() {
  S.panelOpen = true;
  buildPanel();
  panel().classList.remove('hidden');
  refreshModeRows();
  showUI(true);
  window.clearTimeout(S.uiTimer);
}

function closePanel() {
  S.panelOpen = false;
  panel()?.classList.add('hidden');
  showUI(true);
}

function togglePanel() { if (S.panelOpen) closePanel(); else openPanel(); }

/* ================================================================ input: mouse drag, wheel, keys */

function bindPointer() {
  const st = stage();
  st.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (e.target.closest('.mr-panel, .mr-resume, .mr-retry, .mr-paged-error, .mr-pinmenu')) return;
    showUI(true);
    if (!S.book || S.loading) return;
    const mode = currentMode();
    const sc = scroller();
    S.drag = isScrollMode(mode)
      ? { kind: 'scroll', y: e.clientY, top: sc.scrollTop, moved: 0, id: e.pointerId }
      : { kind: 'swipe', x: e.clientX, dx: 0, moved: 0, id: e.pointerId, w: pagedInner().clientWidth || 1 };
    cancelScrollSmooth();
    try { st.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  });

  st.addEventListener('pointermove', (e) => {
    showUI(true);
    const d = S.drag;
    if (!d || d.id !== e.pointerId) return;
    if (d.kind === 'scroll') {
      const dy = e.clientY - d.y;
      d.moved = Math.max(d.moved, Math.abs(dy));
      if (d.moved > 4) scroller().scrollTop = d.top - dy;
    } else {
      const dx = e.clientX - d.x;
      d.dx = dx;
      d.moved = Math.max(d.moved, Math.abs(dx));
      if (Math.abs(dx) > 6) {
        const img = pagedImg();
        const frame = pagedFrame();
        if (S.zoom <= 1.001) {
          frame.style.transition = 'none';
          frame.style.transform = `translateX(${dx * 0.45}px)`;
        }
      }
    }
  });

  const end = (e) => {
    const d = S.drag;
    if (!d || d.id !== e.pointerId) return;
    S.drag = null;
    try { st.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (d.kind === 'swipe') {
      const frame = pagedFrame();
      frame.style.transition = 'transform .16s ease';
      frame.style.transform = '';
      const th = Math.max(60, Math.min(140, d.w * 0.18));
      if (Math.abs(d.dx) >= th) {
        const nextBySwipe = currentMode() === 'rtl' ? d.dx > 0 : d.dx < 0;
        if (nextBySwipe) pageNext(); else pagePrev();
        return;
      }
      // A short tap on the left or right edge also flips the page (not when zoomed in and panning).
      if (d.moved < 8 && S.zoom <= 1.001) {
        const r = st.getBoundingClientRect();
        const x = (e.clientX - r.left) / Math.max(1, r.width);
        if (x >= 0.75) { if (currentMode() === 'rtl') pagePrev(); else pageNext(); }
        else if (x <= 0.25) { if (currentMode() === 'rtl') pageNext(); else pagePrev(); }
      }
    }
  };
  st.addEventListener('pointerup', end);
  st.addEventListener('pointercancel', end);

  // Touchpad pinch / Ctrl+wheel / plain wheel.
  st.addEventListener('wheel', (e) => {
    showUI(true);
    if (e.target.closest('.mr-panel, .mr-resume, .mr-pinmenu')) return;
    if (e.ctrlKey || e.metaKey) {
      // Touchpad pinch arrives as a wheel event with ctrlKey; Ctrl+wheel on a mouse does too.
      e.preventDefault();
      const k = Math.exp(-e.deltaY * 0.0022);
      setZoom(S.zoom * k);
      return;
    }
    if (!S.book || S.loading) return;
    const mode = currentMode();
    if (isScrollMode(mode)) {
      e.preventDefault();
      // Horizontal touchpad gestures scroll the strip vertically as well.
      const dy = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      wheelScroll(dy);
      return;
    }
    // Paged mode: wheel scrolls inside a tall or zoomed page first, then turns the page.
    const inner = pagedInner();
    const hasX = Math.abs(e.deltaX) > Math.abs(e.deltaY);
    if (hasX && inner.scrollWidth > inner.clientWidth + 2) {
      e.preventDefault();
      inner.scrollLeft += e.deltaX;
      return;
    }
    const dy = e.deltaY;
    if (pagedScrollable()) {
      const tall = inner.scrollHeight > inner.clientHeight + 2;
      const atEnd = !tall || inner.scrollTop + inner.clientHeight >= inner.scrollHeight - 2;
      const atStart = !tall || inner.scrollTop <= 2;
      if (dy > 0 && !atEnd) { e.preventDefault(); inner.scrollTop += Math.min(inner.clientHeight * 0.5, dy); return; }
      if (dy < 0 && !atStart) { e.preventDefault(); inner.scrollTop += Math.max(-inner.clientHeight * 0.5, dy); return; }
    }
    e.preventDefault();
    if (S.wheelLock && Date.now() < S.wheelLock) return;
    S.wheelLock = Date.now() + 240;
    if (dy > 0) pageNext(); else if (dy < 0) pagePrev();
  }, { passive: false });
}

function isTyping(target) {
  const tag = target && target.tagName;
  return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || (target && target.isContentEditable);
}

function onKey(e) {
  if (!readerActive()) return;
  if (!$('#mr-chmodal').classList.contains('hidden')) {
    if (e.key === 'Escape') { e.preventDefault(); closeChapterList(); }
    return;
  }
  const tag = e.target && e.target.tagName;
  if (isTyping(e.target)) { if (e.key !== 'Escape') return; }
  else if (tag === 'BUTTON') {
    if (e.key === ' ' || e.key === 'Enter') return;
    if (e.key !== 'Escape') { try { e.target.blur(); } catch { /* ignore */ } }
  }
  const mod = e.ctrlKey || e.metaKey;
  if (mod && (e.key === '+' || e.key === '=' || e.code === 'Equal' || e.code === 'NumpadAdd')) { e.preventDefault(); zoomBy(1); return; }
  if (mod && (e.key === '-' || e.key === '_' || e.code === 'Minus' || e.code === 'NumpadSubtract')) { e.preventDefault(); zoomBy(-1); return; }
  if (mod && (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0')) { e.preventDefault(); setZoom(1, { notice: true }); return; }
  if (mod) return;
  if (e.key === 'F11') { e.preventDefault(); toggleFullscreen(); return; }
  if (!S.book) return;
  switch (e.key) {
    case 'Escape':
      if (S.panelOpen) { e.preventDefault(); closePanel(); return; }
      if (!$('#mr-resume').classList.contains('hidden')) { e.preventDefault(); hideResume(); return; }
      if (S.cinema) { e.preventDefault(); setCinema(false); return; }
      e.preventDefault(); closeReader(); return;
    case 'ArrowDown': e.preventDefault(); scrollByStep(1, false); return;
    case 'ArrowUp': e.preventDefault(); scrollByStep(-1, false); return;
    case 'PageDown': e.preventDefault(); scrollByStep(1, true); return;
    case 'PageUp': e.preventDefault(); scrollByStep(-1, true); return;
    case 'ArrowRight': e.preventDefault(); arrowNext(); return;
    case 'ArrowLeft': e.preventDefault(); arrowPrev(); return;
    case ' ':
      e.preventDefault();
      if (e.shiftKey) { if (isScrollMode(currentMode())) scrollByStep(-1, true); else pagePrev(); return; }
      if (isScrollMode(currentMode())) scrollByStep(1, true); else pageNext();
      return;
    case 'Home':
      e.preventDefault();
      if (isScrollMode(currentMode())) { scroller().scrollTop = currentMode() === 'up' ? scroller().scrollHeight : 0; }
      else if (S.totalPages) showPaged(0, 0);
      return;
    case 'End':
      e.preventDefault();
      if (isScrollMode(currentMode())) scroller().scrollTop = currentMode() === 'up' ? 0 : scroller().scrollHeight;
      else if (S.totalPages) showPaged(S.totalPages - 1, 0);
      return;
    case 'b': case 'B': e.preventDefault(); addBookmark(); return;
    case 'c': case 'C': e.preventDefault(); setCinema(!S.cinema); return;
  }
}

/* ================================================================ mode switching */

function setMode(mode) {
  const prev = currentMode();
  if (mode === prev || !MODE_IDS.has(mode)) return;
  // Remember where the reader is so the same place is shown in the new mode.
  let page = 0, frac = 0, imgFrac = 0;
  if (S.book && S.totalPages) {
    if (isScrollMode(prev)) { page = nearestPage(); frac = scrollFrac(); imgFrac = topImageFrac(); }
    else {
      page = S.paged;
      frac = S.pagedFrac || 0;
      const inner = pagedInner();
      if (inner && pagedScrollable()) {
        const m = inner.scrollHeight - inner.clientHeight;
        frac = m > 0 ? inner.scrollTop / m : 0;
      }
    }
  }
  const patch = { mode };
  if (mode === 'ltr' || mode === 'rtl') patch.dir = mode === 'rtl' ? 'rtl' : 'ltr';
  setReaderSettings(patch);
  if (!S.book || !S.totalPages || S.loading) { updateFooter(); return; }
  const wasScroll = isScrollMode(prev), nowScroll = isScrollMode(mode);
  if (wasScroll && nowScroll) {
    S.paged = page;
    const up = mode === 'up';
    if (up) scroller().scrollTop = scroller().scrollHeight; else scroller().scrollTop = 0;
    const gen = ++S.gen; S.queue = [];
    S.focus = page;
    sizeStrip();
    buildStrip();
    settleAt(gen, page, imgFrac);
    enqueue(priorityOrder());
  } else if (!wasScroll && !nowScroll) {
    // ltr <-> rtl: same page, mirrored controls.
    showPaged(S.paged, 0);
  } else if (nowScroll) {
    layout({ keep: true, page, imgFrac });
  } else {
    layout({ startPage: page, frac });
  }
  updateFooter();
  applyAuto();
  showUI(true);
}

/* ================================================================ wiring */

export function initMangaReader(c) {
  Object.assign(ctx, c || {});
  paintMangaSettings();

  $('#mr-back')?.addEventListener('click', closeReader);
  $('#mr-prev-ch')?.addEventListener('click', () => goChapter(S.index - 1));
  $('#mr-next-ch')?.addEventListener('click', () => goChapter(S.index + 1));
  $('#mr-ch-list')?.addEventListener('click', openChapterList);
  $('#mr-chmodal-close')?.addEventListener('click', closeChapterList);
  $('#mr-chmodal')?.addEventListener('mousedown', (e) => { if (e.target.id === 'mr-chmodal') closeChapterList(); });
  $('#mr-settings')?.addEventListener('click', (e) => { e.stopPropagation(); togglePanel(); });
  $('#mr-pinmenu')?.addEventListener('click', (e) => { e.stopPropagation(); togglePanel(); });
  stage()?.addEventListener('pointerdown', (e) => {
    if (S.panelOpen && e.target.id === 'mr-panel') closePanel();
  }, true);

  // Keep the toolbar / footer on screen while the pointer rests on them.
  for (const id of ['#mr-head', '#mr-foot']) {
    $(id)?.addEventListener('pointerenter', () => { S.overChrome = true; showUI(true); });
    $(id)?.addEventListener('pointerleave', () => { S.overChrome = false; showUI(true); });
  }
  stage()?.addEventListener('pointerenter', () => { if (S.overChrome) { S.overChrome = false; showUI(true); } });

  $('#mr-zoom-in')?.addEventListener('click', () => zoomBy(1));
  $('#mr-zoom-out')?.addEventListener('click', () => zoomBy(-1));
  $('#mr-zoom-val')?.addEventListener('click', () => setZoom(1, { notice: true }));
  $('#mr-bookmark')?.addEventListener('click', addBookmark);
  $('#mr-cinema')?.addEventListener('click', () => setCinema(!S.cinema));
  $('#mr-fullscreen')?.addEventListener('click', () => toggleFullscreen());
  document.addEventListener('fullscreenchange', onFullscreenChange);
  paintFullscreen();

  $('#mr-auto')?.addEventListener('click', () => {
    const s = readerSettings();
    if (!s.auto && !isScrollMode(s.mode)) { ctx.toast('Auto slow scroll works in the scroll modes.'); return; }
    setReaderSettings({ auto: !s.auto });
    applyAuto();
    if (S.book && readerSettings().auto) ctx.toast('Auto slow scroll on — speed ' + readerSettings().speed + ' px/s (change it in the reader settings).');
  });
  for (const seg of [$('#set-mr-mode-seg')]) {
    seg?.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-mode]');
      if (b) setMode(b.dataset.mode);
    });
  }
  for (const cb of [$('#set-mr-auto-on')]) {
    cb?.addEventListener('change', () => {
      setReaderSettings({ auto: cb.checked });
      if (S.book) applyAuto(); else paintMangaSettings();
    });
  }
  for (const r of [$('#set-mr-speed')]) {
    r?.addEventListener('input', () => { setReaderSettings({ speed: Number(r.value) }); });
  }

  $('#mr-prev-page')?.addEventListener('click', arrowPrev);
  $('#mr-next-page')?.addEventListener('click', arrowNext);
  $('#mr-seek')?.addEventListener('input', (e) => {
    if (!S.book || !S.totalPages) return;
    if (isScrollMode(currentMode())) { scrollToFrac(Number(e.target.value) / 1000); paintRange(e.target); }
  });
  $('#mr-seek')?.addEventListener('change', (e) => {
    if (!S.book || !S.totalPages) return;
    if (isScrollMode(currentMode())) { scrollToFrac(Number(e.target.value) / 1000); saveProgress(); updateFooter(); }
    else {
      const v = Number(e.target.value);
      const idx = Math.round((v / 1000) * (S.totalPages - 1));
      showPaged(idx, 0);
    }
  });

  scroller()?.addEventListener('scroll', () => {
    if (!S.book || S.loading) return;
    if (!S.footerTimer) {
      S.footerTimer = setTimeout(() => {
        S.footerTimer = 0;
        if (S.book && !S.loading) {
          updateFooter();
          maybeAutoNext();
        }
      }, 90);
    }
    saveProgress();
  }, { passive: true });

  window.addEventListener('resize', () => {
    sizeStrip();
    if (!S.book || !readerActive()) return;
    if (isScrollMode(currentMode()) && S.totalPages) { const f = scrollFrac(); requestAnimationFrame(() => scrollToFrac(f)); }
  });

  bindPointer();
  document.addEventListener('keydown', onKey);
  window.addEventListener('mousemove', () => { if (readerActive()) showUI(true); }, { passive: true });
  window.addEventListener('beforeunload', () => { saveProgress(true); });
}

function maybeAutoNext() {
  const s = readerSettings();
  if (!s.autoNext || !isScrollMode(currentMode()) || !S.book || S.loading) return;
  if (scrollFrac() < 0.995) return;
  if (S.autoNextFor === S.index) return;
  if (S.index >= chapterCount() - 1) return;
  S.autoNextFor = S.index;
  saveProgress(true);
  goChapter(S.index + 1, { resume: false });
}

/* ================================================================ public: open / leave */

export async function openMangaReader(book, chapterIndex) {
  if (!book || !Array.isArray(book.chapters) || !book.chapters.length) { ctx.toast('No chapters to read.'); return; }
  S.book = book;
  const active = document.querySelector('.view.active');
  if (active && active.id !== 'view-mreader') S.from = active.id.replace('view-', '');
  S.presenceStart = 0;
  S.rpc = { title: '', chapter: '', cover: '' };
  S.items = [];
  S.totalPages = 0;
  S.index = 0;
  S.autoNextFor = -1;
  ctx.onOpened(book);
  ctx.go('mreader');
  closePanel();
  closeChapterList();
  hideResume();
  let i;
  let resume = false;
  const pr = readProgress(book);
  if (chapterIndex == null) {
    i = pr ? pr.chapter : 0;
    resume = !!pr;
  } else i = Number(chapterIndex) || 0;
  // Per-manga mode and zoom are restored before the chapter is laid out.
  const s = readerSettings();
  if (resume && pr) {
    const patch = {};
    if (s.rememberMode && pr.mode && pr.mode !== s.mode) patch.mode = pr.mode;
    if (s.rememberZoom) S.zoom = pr.zoom || 1;
    if (Object.keys(patch).length) { const next = cleanPrefs({ ...s, ...patch }); try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(next)); } catch { /* ignore */ } }
  } else S.zoom = 1;
  applyZoom();
  paintMangaSettings();
  applyPrefs();
  setCinema(false);
  showUI(true);
  if (readerSettings().focus) { S.fsByFocus = true; toggleFullscreen(true); }
  await openChapter(i, { resume });
  if (resume && pr && chapterIndex == null && (pr.chapter > 0 || pr.frac > 0.02 || pr.page > 0)) showResume(pr);
}

// Called by the app when the reader view becomes active again (for example after visiting Settings).
export function resumeMangaReader() {
  if (!S.book) return;
  updatePresence();
  updateFooter();
  startAutoIfWanted();
  sizeStrip();
  showUI(true);
  startComfortTimer();
}

// Called by the app whenever the reader view is left (back button, Esc, another nav button).
export function leaveMangaReader() {
  stopAuto();
  cancelScrollSmooth();
  stopComfortTimer();
  S.chapterToken++;
  S.gen++;
  clearReaderPresence();
  saveProgress(true);
  closeChapterList();
  hideResume();
  S.panelOpen = false;
  panel()?.classList.add('hidden');
  S.cinema = false;
  document.body.classList.remove('cinema');
  window.clearTimeout(S.uiTimer);
  view()?.classList.remove('ui-hidden');
  if ((S.fsByCinema || S.fsByFocus) && isFullscreen()) { S.fsByCinema = false; S.fsByFocus = false; toggleFullscreen(false); }
  S.fsByCinema = false; S.fsByFocus = false;
  S.scrollTarget = null;
}

export function jumpToChapter(book, index) {
  if (S.book && S.book.path === book.path) return goChapter(index, { resume: false, force: true });
  return openMangaReader(book, index);
}
