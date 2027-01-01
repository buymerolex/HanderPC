import {setup,lookup,chapter,downloadedBooks,resetToAllProviders as resetNovelSources} from './online.js';
import {setupManga,renderMangaHome,renderMangaOffline,mangaOpened,mangaProgressed,resetToAllProviders as resetMangaSources,openMangaEntry,removeMangaRecent} from './manga.js';
import {initMangaReader,leaveMangaReader,resumeMangaReader,paintMangaSettings} from './manga-reader.js';
import {initThemeUI,onThemeToast} from './theme.js';
import * as pdfjsLib from '../node_modules/pdfjs-dist/legacy/build/pdf.mjs';
import { icon } from './icons.js';
import { setCover } from './covers.js';

/* ================================================================ setup */

const rel = (p) => new URL(p, import.meta.url).href;
pdfjsLib.GlobalWorkerOptions.workerSrc = rel('../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs');
const PDF_OPTS = {
  cMapUrl: rel('../node_modules/pdfjs-dist/cmaps/'),
  cMapPacked: true,
  standardFontDataUrl: rel('../node_modules/pdfjs-dist/standard_fonts/')
};

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const store = {
  get(k, d) {
    try {
      const v = localStorage.getItem('hander:' + k);
      return v === null ? d : JSON.parse(v);
    } catch { return d; }
  },
  set(k, v) {
    try { localStorage.setItem('hander:' + k, JSON.stringify(v)); } catch { /* quota */ }
  }
};

const FONTS = {
  garamond: "'EB Garamond', Constantia, 'Palatino Linotype', Georgia, serif",
  georgia: "Georgia, 'Times New Roman', serif",
  clean: "'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif",
  nunito: "'Nunito', 'Segoe UI', sans-serif",
  cambria: "Cambria, 'Palatino Linotype', Georgia, serif",
  palatino: "'Palatino Linotype', 'Book Antiqua', Palatino, Georgia, serif",
  verdana: "Verdana, Tahoma, sans-serif",
  trebuchet: "'Trebuchet MS', 'Segoe UI', sans-serif",
  candara: "Candara, 'Segoe UI', sans-serif"
};

const settings = Object.assign(
  { speed: 1, fontSize: 22, font: 'garamond', voiceURI: null },
  store.get('settings', {})
);
const saveSettings = () => store.set('settings', settings);

// Incognito mode: when on, nothing opened is written to the novel or manga history (Recents),
// and manga is not auto-saved to "My manga" either. Saved on its own so other modules can read it.
const incognito = {
  get() { try { return localStorage.getItem('hander:incognito') === '1'; } catch { return false; } },
  set(on) {
    try { localStorage.setItem('hander:incognito', on ? '1' : '0'); } catch { /* ignore */ }
    paintIncognito();
    try { window.dispatchEvent(new CustomEvent('hander:incognito-changed', { detail: { on: !!on } })); } catch { /* ignore */ }
  }
};

function paintIncognito() {
  const on = incognito.get();
  const btn = $('#incognito-btn');
  if (btn) {
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.title = on
      ? 'Incognito mode is ON — nothing you open is added to history. Click to turn off.'
      : 'Incognito mode: nothing you open is added to history or Recents';
  }
  const cb = $('#set-incognito');
  if (cb) cb.checked = on;
  document.body.classList.toggle('incognito', on);
}

function toggleIncognito(force) {
  const on = force == null ? !incognito.get() : !!force;
  if (on === incognito.get()) return;
  incognito.set(on);
  toast(on ? 'Incognito mode on — reading stays out of your history.' : 'Incognito mode off — reading is saved to history again.');
}

function toggleFullscreen(force) {
  const isFs = !!document.fullscreenElement;
  const want = force == null ? !isFs : !!force;
  if (want === isFs) return;
  if (want) {
    const p = document.documentElement.requestFullscreen?.();
    if (p && p.catch) p.catch(() => toast('Fullscreen is not available.'));
  } else {
    document.exitFullscreen?.()?.catch?.(() => {});
  }
}

// Inject icons
$$('[data-icon]').forEach((el) => {
  el.innerHTML = icon(el.dataset.icon, Number(el.dataset.size) || 22);
});

function paintRange(el) {
  const p = ((el.value - el.min) / (el.max - el.min || 1)) * 100;
  el.style.setProperty('--p', p + '%');
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 4500);
}

function applySettings() {
  const r = document.documentElement.style;
  r.setProperty('--fs', settings.fontSize + 'px');
  r.setProperty('--read', FONTS[settings.font] || FONTS.garamond);
  $('#fs-range').value = settings.fontSize;
  paintRange($('#fs-range'));
  $('#fs-val').textContent = settings.fontSize;
  $$('#font-seg button').forEach((b) => b.classList.toggle('on', b.dataset.font === settings.font));
  $('#speed').value = Math.round(settings.speed * 100);
  paintRange($('#speed'));
  $('#speed-val').textContent = settings.speed.toFixed(1) + '×';
  // Lets the theme picker's Typography tab mirror the same controls.
  try { window.dispatchEvent(new CustomEvent('hander:settings-applied')); } catch { /* ignore */ }
}

let currentView = 'home';
let backView = 'home';
let appMode = 'novel'; // 'novel' or 'manga' — which side of Hander is showing

// Which top-bar nav button belongs to a view. Novel views: home / offline / libraries / reader /
// settings. Manga views: mhome / moffline / mlibraries / mreader / settings.
function navKey(name) {
  if (appMode === 'manga') {
    if (name === 'mlibraries' || name === 'mreader') return 'libraries';
    if (name === 'moffline') return 'offline';
    return '';
  }
  const n = name === 'reader' ? R.from || 'offline' : name;
  return n === 'libraries' || n === 'offline' || n === 'home' ? n : '';
}

function go(name) {
  if (name === 'settings' && currentView !== 'settings') backView = currentView;
  if (currentView === 'reader' && name !== 'reader') clearPresence();
  if (currentView === 'mreader' && name !== 'mreader') leaveMangaReader();
  currentView = name;
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + name));
  $$('.nav-btn').forEach((b) => b.classList.toggle('on', b.dataset.nav === navKey(name)));
  if (name === 'home') renderHome();
  if (name === 'offline') renderLibrary();
  if (name === 'mhome') renderMangaHome();
  if (name === 'moffline') renderMangaOffline();
  if (name === 'settings') refreshSettingsView();
  if (name === 'mreader') resumeMangaReader();
}

// Switches the whole app between the Novel side and the Manga side (title-bar switch, chooser).
// `silent` only repaints the switch without navigating (used at start-up, before the chooser is answered).
function setAppMode(next, opts = {}) {
  appMode = next === 'manga' ? 'manga' : 'novel';
  document.body.dataset.mode = appMode;
  $$('#mode-switch button').forEach((b) => b.classList.toggle('on', b.dataset.mode === appMode));
  const lib = $('#nav .nav-btn[data-nav="libraries"]');
  const off = $('#nav .nav-btn[data-nav="offline"]');
  if (lib) { lib.textContent = appMode === 'manga' ? 'Manga' : 'Online'; lib.title = appMode === 'manga' ? 'Online manga' : 'Online novels'; }
  if (off) off.title = appMode === 'manga' ? 'Manga shelf (downloaded manga)' : 'Offline library';
  $('#nav-home').title = appMode === 'manga' ? 'Manga home' : 'Home';
  if (!opts.silent) go(appMode === 'manga' ? 'mhome' : 'home');
}

// The chooser shows on every launch: "What would you like to read today?" — Novel or Manga.
function pickStart(side) {
  $('#choose')?.classList.add('hidden');
  store.set('mode', side);
  setAppMode(side);
}

/* ================================================================ library */

const cards = new Map();
const metaCache = new Map();
const metaPending = new Set();
const metaKey = (b) => `meta:${b.path}|${b.size}|${b.mtime}`;
let folder = store.get('folder', null);
let books = [];

function getMeta(b) {
  if (metaCache.has(b.path)) return metaCache.get(b.path);
  const m = store.get(metaKey(b), null);
  if (m) metaCache.set(b.path, m);
  return m;
}

async function chooseFolder() {
  const p = await window.hander.pickFolder();
  if (p) await loadFolder(p);
}

async function loadFolder(p) {
  const res = await window.hander.listPdfs(p);
  if (!res.ok) {
    toast('Could not open that folder.');
    return false;
  }
  folder = p;
  store.set('folder', p);
  books = res.books;
  $('#folder-name').textContent = res.folder;
  renderLibrary();
  return true;
}

let libToken = 0;
function renderLibrary() {
  const token = ++libToken;
  const q = $('#search').value.trim().toLowerCase();
  const hasFolder = !!folder;
  // Downloaded online novels are listed next to PDFs, even without a PDF folder chosen.
  downloadedBooks().then((novels) => {
    if (token !== libToken) return;
    const grid = $('#lib-grid');
    const hasContent = hasFolder || novels.length > 0;
    $('#lib-empty').classList.toggle('hidden', hasContent);
    $('#lib-scroll').classList.toggle('hidden', !hasContent);
    if (!hasContent) return;

    grid.textContent = '';
    cards.clear();

    const list = books.filter((b) => b.title.toLowerCase().includes(q));
    const nlist = novels.filter((n) => n.book.title.toLowerCase().includes(q));
    if (!list.length && !nlist.length) {
      const d = document.createElement('div');
      d.className = 'no-results';
      d.textContent = (books.length || novels.length) ? 'No novel matches your search.' : 'No PDF files found in this folder.';
      grid.appendChild(d);
      return;
    }
    const frag = document.createDocumentFragment();
    for (const n of nlist) frag.appendChild(novelCard(n));
    for (const b of list) {
      frag.appendChild(buildCard(b));
      if (!getMeta(b)) queueMeta(b);
    }
    grid.appendChild(frag);
  }).catch(() => {});
}

// Card for a downloaded online novel in the Offline grid: cover, saved/total chapters, progress.
function novelCard(n) {
  const b = n.book;
  const el = document.createElement('div');
  el.className = 'card offline-novel';
  el.tabIndex = 0;
  el.innerHTML =
    `<div class="cover"><div class="cover-ph">${icon('book', 34)}</div></div>` +
    `<button type="button" class="heart" title="Favorite"></button>` +
    `<div class="card-body"><div class="card-title"></div>` +
    `<div class="card-meta"><span class="pages"></span><span class="cont"></span></div>` +
    `<div class="bar on"><i></i></div></div>`;
  el.title = `${b.title} · ${n.saved} / ${n.total} chapters saved offline`;
  $('.card-title', el).textContent = b.title;
  setCover($('.cover', el), b.cover, b.p, 34);
  const pct = n.total ? Math.round((n.saved / n.total) * 100) : 0;
  $('.pages', el).textContent = `${n.saved} / ${n.total} ${n.total === 1 ? 'chapter' : 'chapters'}`;
  $('.cont', el).textContent = pct >= 100 ? 'Offline' : pct + '%';
  $('.bar i', el).style.width = pct + '%';

  const heart = $('.heart', el);
  const paintHeart = () => {
    const fav = isFav(b.path);
    heart.classList.toggle('on', fav);
    heart.innerHTML = icon(fav ? 'heartFill' : 'heart', 18);
  };
  paintHeart();
  heart.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleFavorite(b);
    paintHeart();
  });
  el.addEventListener('click', () => openBook(b));
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') openBook(b);
  });
  return el;
}

function buildCard(b) {
  const el = document.createElement('div');
  el.className = 'card';
  el.tabIndex = 0;
  el.innerHTML =
    `<div class="cover"><div class="cover-ph">${icon('book', 34)}</div><button type="button" class="heart" title="Favorite"></button></div>` +
    `<div class="card-body"><div class="card-title"></div>` +
    `<div class="card-meta"><span class="pages"></span><span class="cont"></span></div>` +
    `<div class="bar"><i></i></div></div>`;
  $('.card-title', el).textContent = b.title;
  el.title = b.title;
  el.addEventListener('click', () => openBook(b));
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') openBook(b);
  });
  $('.heart', el).addEventListener('click', (e) => {
    e.stopPropagation();
    toggleFavorite(b);
    paintCard(b);
  });
  cards.set(b.path, el);
  paintCard(b);
  return el;
}

function paintCard(b) {
  const el = cards.get(b.path);
  if (!el) return;
  const heart = $('.heart', el);
  const fav = isFav(b.path);
  heart.classList.toggle('on', fav);
  heart.innerHTML = icon(fav ? 'heartFill' : 'heart', 18);
  const meta = getMeta(b);
  if (meta && meta.cover) {
    let img = $('img', el);
    if (!img) {
      img = new Image();
      img.alt = '';
      $('.cover', el).appendChild(img);
    }
    img.src = meta.cover;
    const ph = $('.cover-ph', el);
    if (ph) ph.remove();
  }
  $('.pages', el).textContent = meta && meta.pages ? `${meta.pages} pages` : meta && meta.failed ? 'Unreadable PDF' : '';
  const page = incognito.get() ? 0 : store.get('page:' + b.path, 0);
  const frac = meta && meta.pages ? clamp((page + 1) / meta.pages, 0, 1) : 0;
  $('.bar', el).classList.toggle('on', page > 0);
  $('.bar i', el).style.width = frac * 100 + '%';
  $('.cont', el).textContent = page > 0 ? `p. ${page + 1}` : '';
}

const metaQueue = [];
let metaRunning = 0;

function queueMeta(b) {
  if (metaPending.has(b.path)) return;
  metaPending.add(b.path);
  metaQueue.push(b);
  pumpMeta();
}

function pumpMeta() {
  while (metaRunning < 2 && metaQueue.length) {
    const b = metaQueue.shift();
    metaRunning++;
    loadMeta(b).finally(() => {
      metaRunning--;
      metaPending.delete(b.path);
      pumpMeta();
    });
  }
}

async function loadMeta(b) {
  const meta = { pages: 0, cover: null };
  try {
    const data = await window.hander.readFile(b.path);
    const doc = await pdfjsLib.getDocument({ data, ...PDF_OPTS }).promise;
    meta.pages = doc.numPages;
    const page = await doc.getPage(1);
    const v0 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: 260 / v0.width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    meta.cover = canvas.toDataURL('image/jpeg', 0.72);
    await doc.destroy();
  } catch (e) {
    console.warn('meta failed', b.path, e);
    meta.failed = true;
  }
  metaCache.set(b.path, meta);
  if (!meta.failed) store.set(metaKey(b), meta);
  paintCard(b);
  scheduleHome();
}

/* ================================================================ reader state */

const R = {
  book: null,
  from: 'offline',
  doc: null,
  count: 0,
  index: 0,
  words: [],
  spans: [],
  sel: -1,
  now: -1,
  playing: false,
  session: 0,       // bumps every time speech is (re)started or stopped
  openToken: 0,
  pageToken: 0,
  cache: new Map(),
  chapters: new Map(),
  scanning: false,
  scanPct: 0,
  presenceStart: 0 // when the current reading session started (for Discord's elapsed timer)
};

/* ---------------------------------------------------------------- text extraction */

async function extractParagraphs(doc, i) {
  const page = await doc.getPage(i + 1);
  const tc = await page.getTextContent();

  // 1. items -> lines
  const lines = [];
  let cur = null;
  for (const it of tc.items) {
    if (!('str' in it)) continue;
    const y = it.transform[5];
    const h = Math.abs(it.height) || Math.abs(it.transform[3]) || 10;
    if (cur && Math.abs(y - cur.y) > h * 0.6) {
      lines.push(cur);
      cur = null;
    }
    if (!cur) cur = { text: '', y, h };
    cur.text += it.str;
    if (it.hasEOL) {
      lines.push(cur);
      cur = null;
    }
  }
  if (cur) lines.push(cur);

  // 2. lines -> paragraphs (a bigger vertical gap starts a new paragraph)
  const clean = lines
    .map((l) => ({ ...l, text: l.text.replace(/\s+/g, ' ').trim() }))
    .filter((l) => l.text);

  const paras = [];
  let buf = null;
  let prev = null;
  for (const l of clean) {
    const gap = prev ? prev.y - l.y : 0;
    const typical = prev ? Math.max(prev.h, l.h) : l.h;
    if (!buf || gap > typical * 1.75 || gap < -typical) {
      if (buf) paras.push(buf);
      buf = l.text;
    } else if (/[A-Za-z]-$/.test(buf) && /^[a-z]/.test(l.text)) {
      buf = buf.slice(0, -1) + l.text; // re-join hyphenated word
    } else {
      buf += ' ' + l.text;
    }
    prev = l;
  }
  if (buf) paras.push(buf);
  return paras;
}

async function getPageParas(index) {
  if (R.cache.has(index)) return R.cache.get(index);
  const doc=R.doc;
  const paras = doc.online ? await chapter(R.book,index) : await extractParagraphs(doc, index);
  if(doc!==R.doc)return paras;
  R.cache.set(index, paras);
  if (R.cache.size > 8) R.cache.delete(R.cache.keys().next().value);
  return paras;
}

/* ---------------------------------------------------------------- open / pages */

async function openBook(b, requested) {
  stopSpeech();
  const token = ++R.openToken;
  R.book = b;
  R.from = currentView === 'reader' ? R.from : currentView;
  if(b.chapters) metaCache.set(b.path,{pages:b.chapters.length});
  addRecent(b);
  syncFav();
  R.count = 0;
  R.index = 0;
  R.presenceStart = 0;
  R.words = [];
  R.spans = [];
  R.cache.clear();
  R.chapters = new Map();
  R.scanning = false;
  $('#scan').classList.remove('on');
  if (R.doc) {
    try { R.doc.destroy(); } catch { /* ignore */ }
    R.doc = null;
  }
  $('#rd-title').textContent = b.title;
  $('#rd-sub').textContent = '';
  $('#page').innerHTML = '<p class="loading">Opening…</p>';
  $('#page-chip').textContent = 'Page – / –';
  go('reader');
  if(b.chapters){
    R.doc={online:true,destroy(){}};
    R.chapters=new Map(b.chapters.map((c,i)=>[i,c.title]));
    R.count=b.chapters.length;
    return showPage(clamp(requested ?? (incognito.get() ? 0 : store.get('page:'+b.path,0)),0,R.count-1));
  }

  try {
    const data = await window.hander.readFile(b.path);
    const doc = await pdfjsLib.getDocument({ data, ...PDF_OPTS }).promise;
    if (token !== R.openToken) {
      doc.destroy();
      return;
    }
    R.doc = doc;
    R.count = doc.numPages;
    const start = clamp(incognito.get() ? 0 : store.get('page:' + b.path, 0), 0, R.count - 1);
    await showPage(start);
    loadChapters(b, doc, token);
  } catch (e) {
    console.error(e);
    if (token === R.openToken) {
      $('#page').innerHTML = '<p class="muted">Could not open this PDF.</p>';
    }
  }
}

async function showPage(index) {
  const doc = R.doc;
  const my = ++R.pageToken;
  let paras;
  try {
    paras = await getPageParas(index);
  } catch (e) {
    if(doc?.online){
      if(my===R.pageToken&&doc===R.doc){
        stopSpeech();
        R.index=index;
        renderPage([]);
        updateChrome();
        $('#page').textContent=e.message+' · Download chapters for offline use or try again later.';
      }
      return false;
    }
    console.warn('page failed', e);
    paras = [];
  }
  if (my !== R.pageToken || doc !== R.doc) return false;
  R.index = index;
  renderPage(paras);
  updateChrome();
  if (!incognito.get()) store.set('page:' + R.book.path, index);
  return true;
}

function renderPage(paras) {
  const page = $('#page');
  page.textContent = '';
  R.words = [];
  R.spans = [];
  R.sel = -1;
  R.now = -1;
  hideBubble();

  if (!paras.length) {
    page.innerHTML = '<p class="muted">No text on this page. It may be a scanned image.</p>';
    $('#scroller').scrollTop = 0;
    return;
  }
  const frag = document.createDocumentFragment();
  paras.forEach((t, pi) => {
    const p = document.createElement('p');
    if (/^\s*(chapter|prologue|epilogue)\b/i.test(t) && t.length < 80) p.className = 'chap';
    const parts = t.split(/\s+/);
    parts.forEach((w, wi) => {
      const span = document.createElement('span');
      span.className = 'w';
      span.textContent = w;
      span.dataset.i = R.words.length;
      R.words.push({ text: w, para: pi });
      R.spans.push(span);
      p.appendChild(span);
      if (wi < parts.length - 1) p.appendChild(document.createTextNode(' '));
    });
    frag.appendChild(p);
  });
  page.appendChild(frag);
  $('#scroller').scrollTop = 0;
}

function updateChrome() {
  $('#page-chip').textContent = `${R.doc?.online?'Chapter':'Page'} ${R.index + 1} / ${R.count}`;
  const s = $('#seek');
  s.max = R.count;
  s.value = R.index + 1;
  paintRange(s);
  $('#btn-prev').disabled = R.index <= 0;
  $('#btn-next').disabled = R.index >= R.count - 1;
  updateSub();
}

function currentChapter(index) {
  let best = null;
  let bestIdx = -1;
  for (const [i, label] of R.chapters) {
    if (i <= index && i > bestIdx) {
      bestIdx = i;
      best = label;
    }
  }
  return best;
}

function updateSub() {
  const ch = currentChapter(R.index);
  $('#rd-sub').textContent = ch || (R.scanning ? `Indexing chapters… ${R.scanPct}%` : '');
  updatePresence();
}

/* ---------------------------------------------------------------- Discord Rich Presence */

// What the reader is showing, as sent to the main process: "Reading <title>" + chapter/page.
// The main process forwards it to the local Discord app when Discord status is set up.
const rpcCall = (action, ...args) => window.hander.rpc(action, ...args).catch(() => 'off');
let rpcLast = { title: '', chapter: '', cover: '' };

// Second line in Discord: always "Chapter N" for novels, plus the chapter's own title when it
// adds something ("Chapter 12 · Ambush"). PDFs show the detected chapter and page.
function presenceChapter(online) {
  const n = R.index + 1;
  const raw = String(currentChapter(R.index) || '').replace(/\s+/g, ' ').trim();
  if (!online) return raw ? `${raw} · Page ${n}` : `Page ${n} / ${R.count}`;
  if (!raw) return `Chapter ${n}`;
  if (/^part\b/i.test(raw)) return raw; // Gutenberg books are split into parts
  // Drop a leading "Chapter 12" / "12." from the provider's title so the number isn't repeated.
  const esc = String(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rest = raw
    .replace(new RegExp('^ch(?:apter)?\\.?\\s*' + esc + '(?!\\d)[\\s:.,–—-]*', 'i'), '')
    .replace(new RegExp('^' + esc + '\\s*[.:)–—-]\\s*'), '')
    .trim();
  return rest ? `Chapter ${n} · ${rest}` : `Chapter ${n}`;
}

function updatePresence() {
  if (currentView !== 'reader' || !R.book || !R.doc) return;
  const online = !!R.doc.online;
  const chapter = presenceChapter(online);
  if (!R.presenceStart) R.presenceStart = Date.now();
  // Discord shows the cover from an https URL directly (large_image). Data URLs (PDF thumbnails) can't be used.
  const cover = typeof R.book.cover === 'string' && /^https:\/\//i.test(R.book.cover) && R.book.cover.length <= 256 ? R.book.cover : '';
  const title = R.book.title || 'a novel';
  if (title === rpcLast.title && chapter === rpcLast.chapter && cover === rpcLast.cover) return;
  rpcLast = { title, chapter, cover };
  rpcCall('activity', { title, chapter, cover, started: R.presenceStart, kind: online ? 'novel' : 'pdf' });
}

// Clear the Discord activity when the reader is closed or another view is opened.
function clearPresence() {
  R.presenceStart = 0;
  if (!rpcLast.title) return;
  rpcLast = { title: '', chapter: '', cover: '' };
  rpcCall('clear');
}

function changePage(index) {
  if (!R.doc || index < 0 || index >= R.count) return;
  stopSpeech();
  showPage(index);
}

function closeBook() {
  stopSpeech();
  R.openToken++;
  go(R.from && R.from !== 'reader' && R.from !== 'settings' ? R.from : 'offline');
  books.forEach(paintCard);
}

/* ---------------------------------------------------------------- chapters */

async function outlineChapters(doc) {
  const outline = await doc.getOutline();
  if (!outline) return [];
  const out = [];
  async function walk(items, depth) {
    for (const it of items) {
      try {
        let dest = it.dest;
        if (typeof dest === 'string') dest = await doc.getDestination(dest);
        if (Array.isArray(dest)) {
          const ref = dest[0];
          const idx = typeof ref === 'object' ? await doc.getPageIndex(ref) : ref;
          if (Number.isInteger(idx) && it.title && it.title.trim()) out.push([idx, it.title.trim()]);
        }
      } catch { /* skip broken entry */ }
      if (it.items && it.items.length && depth < 1) await walk(it.items, depth + 1);
    }
  }
  await walk(outline, 0);
  const seen = new Set();
  return out
    .filter(([i]) => (seen.has(i) ? false : seen.add(i)))
    .sort((a, b) => a[0] - b[0]);
}

async function loadChapters(b, doc, token) {
  const key = 'chapters:' + b.path;
  const cached = store.get(key, null);
  if (cached) {
    R.chapters = new Map(cached);
    updateSub();
    return;
  }

  // 1. the PDF's own table of contents, when it has one
  try {
    const list = await outlineChapters(doc);
    if (token !== R.openToken) return;
    if (list.length >= 3) {
      R.chapters = new Map(list);
      store.set(key, list);
      updateSub();
      return;
    }
  } catch { /* fall through to the scan */ }

  // 2. otherwise scan page heads for "Chapter N" / Prologue / Epilogue
  R.scanning = true;
  R.scanPct = 0;
  $('#scan').classList.add('on');
  const found = [];
  let last = '';
  const re = /^(chapter\s+(?:\d+|[ivxlc]+\b)|prologue|epilogue)/i;
  for (let i = 0; i < R.count; i++) {
    if (token !== R.openToken) return;
    try {
      const page = await doc.getPage(i + 1);
      const tc = await page.getTextContent();
      const head = tc.items.slice(0, 12).map((t) => t.str || '').join(' ').replace(/\s+/g, ' ').trim();
      const m = head.match(re);
      if (m) {
        const raw = m[1].replace(/\s+/g, ' ');
        const label = raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
        if (label !== last) {
          found.push([i, label]);
          R.chapters.set(i, label);
          last = label;
        }
      }
    } catch { /* skip page */ }
    if (i % 5 === 0 || i === R.count - 1) {
      R.scanPct = Math.round(((i + 1) * 100) / R.count);
      $('#scan-fill').style.width = R.scanPct + '%';
      updateSub();
    }
    if (i % 20 === 0) await new Promise((r) => setTimeout(r, 0)); // keep the UI responsive
  }
  R.scanning = false;
  $('#scan').classList.remove('on');
  store.set(key, found);
  updateSub();
}

/* ---------------------------------------------------------------- bubble / selection */

function hideBubble() {
  $('#bubble').classList.add('hidden');
}

function clearSel() {
  if (R.sel >= 0 && R.spans[R.sel]) R.spans[R.sel].classList.remove('sel');
  R.sel = -1;
}

function selectWord(i, el) {
  clearSel();
  R.sel = i;
  el.classList.add('sel');
  const bubble = $('#bubble');
  bubble.classList.remove('hidden');
  const view = $('#view-reader').getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const bw = bubble.offsetWidth;
  const bh = bubble.offsetHeight;
  const left = clamp(r.left - view.left + r.width / 2 - bw / 2, 8, view.width - bw - 8);
  let top = r.top - view.top - bh - 10;
  if (top < 66) top = r.bottom - view.top + 10;
  bubble.style.left = left + 'px';
  bubble.style.top = top + 'px';
}

$('#scroller').addEventListener('click', (e) => {
  const w = e.target.closest('.w');
  if (w) {
    selectWord(Number(w.dataset.i), w);
  } else {
    clearSel();
    hideBubble();
  }
});
$('#scroller').addEventListener('scroll', hideBubble, { passive: true });
window.addEventListener('resize', hideBubble);
$('#bubble').addEventListener('click', (e) => e.stopPropagation());
$('#bubble-btn').addEventListener('click', () => {
  if (R.sel >= 0) play(R.sel);
});

/* ================================================================ speech */

let voices = [];
let activeUtterance = null; // keep a reference, Chromium can garbage-collect live utterances

function loadVoices() {
  const all = speechSynthesis.getVoices();
  const local = all.filter((v) => v.localService);
  voices = local.length ? local : all;
  renderVoiceList();
}

function currentVoice() {
  return (
    voices.find((v) => v.voiceURI === settings.voiceURI) ||
    voices.find((v) => /^en/i.test(v.lang)) ||
    voices[0] ||
    null
  );
}

function renderVoiceList() {
  const list = $('#voice-list');
  list.textContent = '';
  if (!voices.length) {
    const p = document.createElement('p');
    p.className = 'note';
    p.textContent = 'No voices found. Install one in Windows Settings → Time & Language → Speech.';
    list.appendChild(p);
    return;
  }
  const cur = currentVoice();
  for (const v of voices) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'voice' + (cur && v.voiceURI === cur.voiceURI ? ' on' : '');
    b.innerHTML = `<span class="v-name"></span><span class="v-lang"></span><span class="v-check">${
      cur && v.voiceURI === cur.voiceURI ? icon('check', 18) : ''
    }</span>`;
    $('.v-name', b).textContent = v.name.replace(/^Microsoft\s+/i, '');
    $('.v-lang', b).textContent = v.lang;
    b.addEventListener('click', () => {
      settings.voiceURI = v.voiceURI;
      saveSettings();
      renderVoiceList();
      previewVoice(v);
      if (R.playing) restartFromHere();
    });
    list.appendChild(b);
  }
}

function previewVoice(v) {
  stopSpeech();
  const u = new SpeechSynthesisUtterance('Every story begins with a single word.');
  u.voice = v;
  u.lang = v.lang;
  u.rate = settings.speed;
  activeUtterance = u;
  setTimeout(() => speechSynthesis.speak(u), 60);
}

function buildChunk(start) {
  let text = '';
  const offsets = [];
  let k = start;
  for (; k < R.words.length; k++) {
    const w = R.words[k];
    if (k > start && w.para !== R.words[k - 1].para) break; // never cross a paragraph
    if (text) text += ' ';
    offsets.push(text.length);
    text += w.text;
    if ((text.length >= 220 && /[.!?…]["”')\]]*$/.test(w.text)) || text.length >= 900) {
      k++;
      break;
    }
  }
  return { text, offsets, first: start, end: k };
}

function play(from) {
  if (!R.words.length) {
    toast('Nothing to read on this page.');
    return;
  }
  if (!voices.length) toast('No voices found. Install one in Windows Settings → Time & Language → Speech.');
  stopSpeech();
  R.playing = true;
  updatePlayBtn();
  hideBubble();
  clearSel();
  const my = R.session;
  setTimeout(() => speakChunk(from, my), 40);
  if (R.index < R.count - 1) getPageParas(R.index + 1).catch(() => {}); // warm up the next page
}

function speakChunk(start, my) {
  if (my !== R.session) return;
  if (start >= R.words.length) {
    continueToNextPage(my);
    return;
  }
  const ch = buildChunk(start);
  const u = new SpeechSynthesisUtterance(ch.text);
  const v = currentVoice();
  if (v) {
    u.voice = v;
    u.lang = v.lang;
  }
  u.rate = settings.speed;
  u.onboundary = (e) => {
    if (my !== R.session) return;
    if (e.name && e.name !== 'word') return;
    let j = 0;
    for (let n = 0; n < ch.offsets.length; n++) {
      if (ch.offsets[n] <= e.charIndex) j = n;
      else break;
    }
    setNow(ch.first + j);
  };
  u.onend = () => {
    if (my !== R.session) return;
    speakChunk(ch.end, my);
  };
  u.onerror = (e) => {
    if (my !== R.session) return;
    if (e.error === 'interrupted' || e.error === 'canceled') return;
    R.playing = false;
    updatePlayBtn();
    toast('The speech engine reported an error (' + e.error + ').');
  };
  activeUtterance = u;
  setNow(ch.first);
  speechSynthesis.speak(u);
}

async function continueToNextPage(my) {
  if (R.index >= R.count - 1) {
    R.playing = false;
    updatePlayBtn();
    return;
  }
  const ok = await showPage(R.index + 1);
  if (my !== R.session) return;
  if (!ok) {
    R.playing = false;
    updatePlayBtn();
    return;
  }
  speakChunk(0, my);
}

function stopSpeech() {
  R.session++;
  R.playing = false;
  speechSynthesis.cancel();
  updatePlayBtn();
}

function restartFromHere() {
  play(R.now >= 0 ? R.now : 0);
}

function togglePlay() {
  if (!R.doc) return;
  if (R.playing) stopSpeech();
  else play(R.sel >= 0 ? R.sel : R.now >= 0 ? R.now : 0);
}

function updatePlayBtn() {
  $('#btn-play').innerHTML = icon(R.playing ? 'pause' : 'play', 24);
}

function setNow(i) {
  if (R.now >= 0 && R.spans[R.now]) R.spans[R.now].classList.remove('now');
  R.now = i;
  const el = R.spans[i];
  if (!el) return;
  el.classList.add('now');
  const sc = $('#scroller');
  const sr = sc.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const top = r.top - sr.top;
  if (top < sr.height * 0.12 || top > sr.height * 0.6) {
    sc.scrollTo({ top: sc.scrollTop + top - sr.height * 0.3, behavior: 'smooth' });
  }
}

/* ================================================================ settings / dialogs */

function refreshSettingsView() {
  $('#set-folder').textContent = folder || 'No folder chosen yet';
  paintMangaSettings(); // manga mode / auto scroll / speed controls
  refreshRpcState();
  renderHistory(); // novel + manga history lists and the incognito checkbox
}

/* ================================================================ settings: history lists */

// Novel history lives in hander:recents (store), manga history in hander:manga-recents.
function histList(kind) {
  if (kind === 'novel') return store.get('recents', []);
  try {
    const v = JSON.parse(localStorage.getItem('hander:manga-recents') || '[]');
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}

function histSet(kind, list) {
  if (kind === 'novel') { store.set('recents', list); return; }
  try { localStorage.setItem('hander:manga-recents', JSON.stringify(list)); } catch { /* quota */ }
  // Tells manga.js to repaint its Home screen if it is showing.
  try { window.dispatchEvent(new Event('hander:manga-history-changed')); } catch { /* ignore */ }
}

// Repaints whatever is showing after history changed (Home hero/list, manga Home, Settings lists).
function historyChanged() {
  if (currentView === 'home') renderHome();
  if (currentView === 'mhome') renderMangaHome();
  if (currentView === 'settings') renderHistory();
}

function removeNovelRecent(path) {
  histSet('novel', histList('novel').filter((x) => x.path !== path));
}

function histSub(kind, e) {
  if (kind === 'manga') {
    let pr = null;
    try { pr = JSON.parse(localStorage.getItem('hander:manga-progress:' + e.path) || 'null'); } catch { /* ignore */ }
    const n = e.chapters || 0;
    if (pr && typeof pr.chapter === 'number') {
      return `Chapter ${pr.chapter + 1}${n ? ' of ' + n : ''} · ${Math.round((pr.frac || 0) * 100)}%`;
    }
    return n ? `${n} ${n === 1 ? 'chapter' : 'chapters'}` : 'Manga';
  }
  const pages = e.pages || 0;
  if (pages) return `${pages} ${pages === 1 ? 'chapter' : 'chapters'}`;
  return e.kind === 'pdf' ? 'PDF' : 'Novel';
}

function histItem(kind, e) {
  const row = document.createElement('div');
  row.className = 'item';
  row.tabIndex = 0;
  row.title = e.title || '';
  row.innerHTML =
    '<div class="thumb"></div><div class="item-body"><div class="hist-title"></div><div class="hist-sub"></div></div>' +
    '<button type="button" class="item-act hist-x" title="Remove from history" aria-label="Remove from history"></button>';
  const thumb = $('.thumb', row);
  if (kind === 'novel' && e.kind === 'novel') thumb.classList.add('nthumb');
  const cover = kind === 'novel' ? ((metaCache.get(e.path) || {}).cover || e.cover || null) : (e.cover || null);
  setCover(thumb, cover, e.p, 22);
  $('.hist-title', row).textContent = e.title || 'Untitled';
  $('.hist-sub', row).textContent = histSub(kind, e);
  const x = $('.hist-x', row);
  x.innerHTML = icon('close', 15);
  const remove = (ev) => {
    ev.stopPropagation();
    if (kind === 'novel') removeNovelRecent(e.path); else removeMangaRecent(e.path);
    historyChanged();
    toast('Removed from history.');
  };
  x.addEventListener('click', remove);
  const open = () => {
    if (kind === 'novel') openEntry(e);
    else openMangaEntry(e);
  };
  row.addEventListener('click', open);
  row.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') open(); });
  return row;
}

function renderHistory() {
  const novels = histList('novel');
  const manga = histList('manga');
  const nc = $('#hist-novel-count'), mc = $('#hist-manga-count');
  if (nc) nc.textContent = novels.length ? String(novels.length) : '';
  if (mc) mc.textContent = manga.length ? String(manga.length) : '';
  const fill = (sel, list, kind, empty) => {
    const box = $(sel);
    if (!box) return;
    box.textContent = '';
    if (!list.length) {
      const d = document.createElement('div');
      d.className = 'col-empty';
      d.textContent = empty;
      box.appendChild(d);
      return;
    }
    list.forEach((e) => box.appendChild(histItem(kind, e)));
  };
  fill('#hist-novels', novels, 'novel', 'No novels in history.');
  fill('#hist-manga', manga, 'manga', 'No manga in history.');
  const inc = $('#set-incognito');
  if (inc) inc.checked = incognito.get();
}

/* ================================================================ settings: Discord status */

const RPC_TEXT = {
  off: 'Off',
  none: 'Paste your Discord Application ID above, then tick the box',
  waiting: 'Waiting for Discord — is the desktop app running?',
  connected: 'Connected to Discord',
  error: 'Discord returned an error',
  'invalid-id': 'That does not look like a Discord Application ID (17–20 digits)'
};

function showRpcState(state) {
  const el = $('#rpc-state');
  if (!el) return;
  el.textContent = RPC_TEXT[state] || RPC_TEXT.off;
  el.classList.toggle('ok', state === 'connected');
}

// Send the Settings values (Application ID + on/off) to the main process, which owns the
// connection to the local Discord app. The ID is public; nothing secret is stored.
function applyRpcConfig() {
  const id = String(store.get('discord-id', '') || '').trim();
  const on = !!store.get('discord-on', false);
  return rpcCall('config', id, on).then(showRpcState, showRpcState);
}

function refreshRpcState() {
  const id = String(store.get('discord-id', '') || '').trim();
  const on = !!store.get('discord-on', false);
  const idEl = $('#rpc-id'), onEl = $('#rpc-on');
  if (idEl && document.activeElement !== idEl) idEl.value = id;
  if (onEl) onEl.checked = on;
  if (on && !id) { showRpcState('none'); return; }
  rpcCall('status').then(showRpcState);
}

function openGoTo() {
  if (!R.doc) return;
  $('#goto-page').max = R.count;
  $('#goto-page').value = R.index + 1;
  $('#goto-total').textContent = `of ${R.count}`;
  const list = $('#chap-list');
  list.textContent = '';
  const entries = [...R.chapters.entries()].sort((a, b) => a[0] - b[0]);
  const cur = currentChapter(R.index);
  if (!entries.length) {
    const p = document.createElement('div');
    p.className = 'chap-empty';
    p.textContent = R.scanning ? 'Still indexing chapters…' : 'No chapters detected in this book.';
    list.appendChild(p);
  }
  for (const [i, label] of entries) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chap-item' + (label === cur ? ' cur' : '');
    b.innerHTML = '<span class="t"></span><span class="pg"></span>';
    $('.t', b).textContent = label;
    $('.pg', b).textContent = 'PAGE ' + (i + 1);
    b.addEventListener('click', () => {
      closeModal();
      changePage(i);
    });
    list.appendChild(b);
  }
  $('#modal').classList.remove('hidden');
  $('#goto-page').focus();
  $('#goto-page').select();
}
function closeModal() {
  $('#modal').classList.add('hidden');
}
function submitGoTo() {
  const v = parseInt($('#goto-page').value, 10);
  if (Number.isNaN(v)) return;
  closeModal();
  changePage(clamp(v, 1, R.count) - 1);
}

/* ================================================================ wiring */

$('#btn-choose').addEventListener('click', chooseFolder);
$('#btn-folder').addEventListener('click', chooseFolder);
$('#search').addEventListener('input', renderLibrary);
// Downloads finishing or books being removed refresh the Offline grid while it is open.
window.addEventListener('hander:offline-changed', () => {
  if (currentView === 'offline') renderLibrary();
  else scheduleHome();
});
// Downloads finishing or manga changing refresh the Manga shelf while it is open.
window.addEventListener('hander:manga-offline-changed', () => {
  if (currentView === 'moffline') renderMangaOffline();
});
// Online / Manga in the top bar. Clicking the one you are already on again drops the chosen
// source and searches "All sources" instead.
$$('.nav-btn').forEach((b) => b.addEventListener('click', () => {
  const k = b.dataset.nav;
  if (!k) return; // the incognito ghost button has its own handler below
  const target = appMode === 'manga' && (k === 'offline' || k === 'libraries')
    ? (k === 'offline' ? 'moffline' : 'mlibraries')
    : k;
  if (k === 'libraries' && currentView === target) {
    if (appMode === 'manga') resetMangaSources(); else resetNovelSources();
    return;
  }
  go(target);
}));
$('#nav-home').addEventListener('click', () => go(appMode === 'manga' ? 'mhome' : 'home'));
$$('#mode-switch button').forEach((b) => b.addEventListener('click', () => {
  if (b.dataset.mode !== appMode) { setAppMode(b.dataset.mode); return; }
  // Clicking the active side again: open its Online view with every source selected.
  if (appMode === 'manga') { go('mlibraries'); resetMangaSources(); }
  else { go('libraries'); resetNovelSources(); }
}));
// Incognito: title-bar ghost button + the checkbox in Settings → History stay in sync.
$('#incognito-btn').addEventListener('click', () => toggleIncognito());
$('#set-incognito').addEventListener('change', (e) => toggleIncognito(e.target.checked));
window.addEventListener('hander:incognito-changed', paintIncognito);
// F11 toggles fullscreen anywhere in the app (the manga reader handles its own F11 first).
document.addEventListener('keydown', (e) => {
  if (e.key !== 'F11' || e.defaultPrevented) return;
  e.preventDefault();
  toggleFullscreen();
});
document.addEventListener('fullscreenchange', () => {
  document.body.classList.toggle('is-fullscreen', !!document.fullscreenElement);
});
$$('#choose .choose-card').forEach((b) => b.addEventListener('click', () => pickStart(b.dataset.pick)));
$('#btn-settings-rd').addEventListener('click', () => go('settings'));
$('#settings-back').addEventListener('click', () => go(backView));
$('#set-folder-btn').addEventListener('click', async () => {
  await chooseFolder();
  refreshSettingsView();
});
// Settings → History: per-list and "clear all" (novels AND manga, both Home screens repainted).
$('#clear-novel-recents').addEventListener('click', () => {
  histSet('novel', []);
  historyChanged();
  toast('Novel history cleared.');
});
$('#clear-manga-recents').addEventListener('click', () => {
  histSet('manga', []);
  historyChanged();
  toast('Manga history cleared.');
});
$('#clear-recents').addEventListener('click', () => {
  histSet('novel', []);
  histSet('manga', []);
  historyChanged();
  toast('All history cleared.');
});
$('#rpc-on').addEventListener('change', () => {
  store.set('discord-on', $('#rpc-on').checked);
  applyRpcConfig();
});
$('#rpc-id').addEventListener('change', () => {
  store.set('discord-id', $('#rpc-id').value.trim());
  applyRpcConfig();
});
$('#rpc-refresh').addEventListener('click', () => {
  store.set('discord-id', $('#rpc-id').value.trim());
  applyRpcConfig();
});
// Refresh the connection status text while the Settings page is open.
setInterval(() => { if (currentView === 'settings') rpcCall('status').then(showRpcState); }, 3000);
$('#btn-fav').addEventListener('click', () => {
  if (R.book) toggleFavorite(R.book);
});
$('#btn-back').addEventListener('click', closeBook);
$('#btn-goto').addEventListener('click', openGoTo);
$('#page-chip').addEventListener('click', openGoTo);
$('#modal-close').addEventListener('click', closeModal);
$('#modal').addEventListener('mousedown', (e) => {
  if (e.target.id === 'modal') closeModal();
});
$('#goto-go').addEventListener('click', submitGoTo);
$('#goto-page').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') submitGoTo();
});

$('#btn-prev').addEventListener('click', () => changePage(R.index - 1));
$('#btn-next').addEventListener('click', () => changePage(R.index + 1));
$('#btn-play').addEventListener('click', togglePlay);

$('#seek').addEventListener('input', (e) => {
  paintRange(e.target);
  $('#page-chip').textContent = `Page ${e.target.value} / ${R.count}`;
});
$('#seek').addEventListener('change', (e) => changePage(Number(e.target.value) - 1));

let speedTimer;
$('#speed').addEventListener('input', (e) => {
  settings.speed = Number(e.target.value) / 100;
  paintRange(e.target);
  $('#speed-val').textContent = settings.speed.toFixed(1) + '×';
  saveSettings();
  clearTimeout(speedTimer);
  if (R.playing) speedTimer = setTimeout(restartFromHere, 300);
});

$('#fs-range').addEventListener('input', (e) => {
  settings.fontSize = Number(e.target.value);
  saveSettings();
  applySettings();
});
$$('#font-seg button').forEach((b) =>
  b.addEventListener('click', () => {
    settings.font = b.dataset.font;
    saveSettings();
    applySettings();
  })
);

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!$('#modal').classList.contains('hidden')) return closeModal();
    if (currentView === 'settings') return go(backView);
    if (currentView === 'reader') return closeBook();
    return;
  }
  if (!$('#view-reader').classList.contains('active')) return;
  if (!$('#modal').classList.contains('hidden')) return;
  const tag = e.target.tagName;
  if (tag === 'INPUT' && e.target.type !== 'range') return;
  if (e.code === 'Space') {
    e.preventDefault();
    togglePlay();
  } else if (e.key === 'ArrowRight' && tag !== 'INPUT') {
    changePage(R.index + 1);
  } else if (e.key === 'ArrowLeft' && tag !== 'INPUT') {
    changePage(R.index - 1);
  }
});
document.addEventListener('keyup', (e) => {
  if (e.code === 'Space' && $('#view-reader').classList.contains('active')) e.preventDefault();
});

window.addEventListener('beforeunload', () => speechSynthesis.cancel());

/* ================================================================ favorites, recents, home */

const isFav = (path) => store.get('favorites', []).some((e) => e.path === path);

function snapshot(b) {
  const meta = metaCache.get(b.path);
  const old = [...store.get('recents', []), ...store.get('favorites', [])].find((e) => e.path === b.path);
  return {
    kind: b.chapters?'novel':'pdf',
    path: b.path,
    title: b.title,
    p: b.p || (old && old.p) || null,
    author: b.author || (old && old.author) || '',
    pages: (meta && meta.pages) || (b.chapters && b.chapters.length) || (old && old.pages) || 0,
    cover: (meta && meta.cover) || b.cover || (old && old.cover) || null
  };
}

function addRecent(b) {
  if (incognito.get()) return; // incognito: browsing a book leaves no trace in Recents
  const list = store.get('recents', []).filter((e) => e.path !== b.path);
  list.unshift({ ...snapshot(b), ts: Date.now() });
  store.set('recents', list.slice(0, 24));
}

function toggleFavorite(b) {
  let list = store.get('favorites', []);
  if (list.some((e) => e.path === b.path)) list = list.filter((e) => e.path !== b.path);
  else list.unshift({ ...snapshot(b), ts: Date.now() });
  store.set('favorites', list);
  syncFav();
  if (currentView === 'home') renderHome();
}

function syncFav() {
  const btn = $('#btn-fav');
  const fav = !!R.book && isFav(R.book.path);
  btn.classList.toggle('on', fav);
  btn.innerHTML = icon(fav ? 'heartFill' : 'heart', 22);
}

let homeTimer = null;
function scheduleHome() {
  if (currentView !== 'home' || homeTimer) return;
  homeTimer = setTimeout(() => {
    homeTimer = null;
    if (currentView === 'home') renderHome();
  }, 250);
}

function progressOf(e) {
  const meta = metaCache.get(e.path);
  const pages = (meta && meta.pages) || e.pages || 0;
  const page = store.get('page:' + e.path, 0);
  return { pages, page, frac: pages ? clamp((page + 1) / pages, 0, 1) : 0 };
}

function coverOf(e) {
  const m = metaCache.get(e.path);
  return (m && m.cover) || e.cover || null;
}

async function openEntry(e){
  if(e.kind!=='novel') return openBook({path:e.path,title:e.title});
  const book=await lookup(e.path);
  if(book)return openBook(book);
  toast('Novel missing from My novels');
}

function subText(p, kind) {
  const unit = kind === 'novel' ? 'chapter' : 'page';
  const unitN = kind === 'novel' ? (p.pages === 1 ? 'chapter' : 'chapters') : 'pages';
  if (p.page > 0) return `Continue · ${unit} ${p.page + 1}${p.pages ? ' of ' + p.pages : ''}`;
  return p.pages ? `${p.pages} ${unitN}` : '';
}

function itemEl(e, kind) {
  const p = progressOf(e);
  const el = document.createElement('div');
  el.className = 'item';
  el.tabIndex = 0;
  el.innerHTML =
    '<div class="thumb"></div><div class="item-body"><div class="item-title"></div>' +
    '<div class="item-sub"></div><div class="bar"><i></i></div></div>' +
    '<button type="button" class="item-act"></button>';
  const cover = coverOf(e);
  const thumb = $('.thumb', el);
  if (e.kind === 'novel') thumb.classList.add('nthumb');
  setCover(thumb, cover, e.p, 22);
  $('.item-title', el).textContent = e.title;
  $('.item-sub', el).textContent = subText(p, e.kind);
  $('.bar', el).classList.toggle('on', p.page > 0);
  $('.bar i', el).style.width = p.frac * 100 + '%';
  const act = $('.item-act', el);
  if (kind === 'fav') {
    act.title = 'Remove from favorites';
    act.classList.add('on');
    act.innerHTML = icon('heartFill', 18);
    act.addEventListener('click', (ev) => {
      ev.stopPropagation();
      toggleFavorite(e);
    });
  } else {
    act.title = 'Remove from recents';
    act.innerHTML = icon('close', 16);
    act.addEventListener('click', (ev) => {
      ev.stopPropagation();
      removeNovelRecent(e.path);
      renderHome();
    });
  }
  el.addEventListener('click', () => openEntry(e));
  el.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') openEntry(e);
  });
  return el;
}

function fillList(sel, entries, kind, emptyText) {
  const box = $(sel);
  box.textContent = '';
  if (!entries.length) {
    const d = document.createElement('div');
    d.className = 'col-empty';
    d.textContent = emptyText;
    box.appendChild(d);
    return;
  }
  entries.forEach((e) => box.appendChild(itemEl(e, kind)));
}

function renderHome() {
  const recents = store.get('recents', []);
  const favs = store.get('favorites', []);
  const hero = $('#continue');
  if (recents.length) {
    const e = recents[0];
    const p = progressOf(e);
    const cover = coverOf(e);
    hero.className = 'continue';
    hero.innerHTML =
      '<div class="hero-cover"></div><div class="hero-body"><div class="eyebrow">Continue reading</div>' +
      '<div class="hero-title"></div><div class="hero-sub"></div><div class="bar on"><i></i></div>' +
      '<button class="btn primary" type="button">Continue</button></div>';
    const hc = $('.hero-cover', hero);
    if (e.kind === 'novel') hc.classList.add('ncover');
    setCover(hc, cover, e.p, 40);
    $('.hero-title', hero).textContent = e.title;
    $('.hero-sub', hero).textContent = [e.kind === 'novel' && e.author ? 'by ' + e.author : '', subText(p, e.kind)].filter(Boolean).join(' · ') || 'Start reading';
    $('.bar i', hero).style.width = p.frac * 100 + '%';
    $('.btn', hero).addEventListener('click', () => openEntry(e));
    // Remove the hero book from history without opening it.
    const hx = document.createElement('button');
    hx.type = 'button'; hx.className = 'hero-x'; hx.title = 'Remove from history';
    hx.setAttribute('aria-label', 'Remove from history');
    hx.innerHTML = icon('close', 16);
    hx.addEventListener('click', (ev) => {
      ev.stopPropagation();
      removeNovelRecent(e.path);
      renderHome();
    });
    hero.appendChild(hx);
  } else {
    hero.className = 'continue empty-hero';
    hero.innerHTML =
      '<img src="../assets/logo.png" alt=""><div><h2>Your reading starts here.</h2>' +
      '<p>Open a novel from your offline library and it will show up here.</p>' +
      '<button class="btn primary" type="button">Open offline library</button></div>';
    $('.btn', hero).addEventListener('click', () => go('offline'));
  }
  fillList('#recents', recents.slice(1), 'recent', 'Novels you open appear here.');
  fillList('#favorites', favs, 'fav', 'Tap the heart on a novel to keep it here.');
}

/* ================================================================ boot */

onThemeToast(toast);
initThemeUI();   // paints the saved theme and builds Settings → Themes
paintIncognito(); // ghost button + Settings checkbox
applySettings();
updatePlayBtn();
syncFav();
// The last side used is shown behind the chooser, so the switch already points at it.
setAppMode(store.get('mode', 'novel') === 'manga' ? 'manga' : 'novel', { silent: true });
go(appMode === 'manga' ? 'mhome' : 'home');
$('#choose')?.classList.remove('hidden'); // ask "Novel or Manga today?" on every launch

// Manga side: the reader (webtoon / scroll up / paged), the MangaDex browser, downloads and shelf.
initMangaReader({ toast, go, rpcCall, onOpened: mangaOpened, onProgress: mangaProgressed });
setupManga({ toast, go, getFolder: () => folder, getView: () => currentView }).catch((e) => toast(e.message));

speechSynthesis.addEventListener('voiceschanged', loadVoices);
loadVoices();
setTimeout(loadVoices, 800); // Windows sometimes reports its voices late

if (folder) {
  loadFolder(folder).then((ok) => {
    if (!ok) {
      folder = null;
      renderLibrary();
    }
  });
} else {
  renderLibrary();
}

applyRpcConfig(); // connect to Discord if it was set up in Settings
// Sites that ask "verify you are human" open a small window on their own page so you can finish
// the check once. Hander only tells you what is happening; the site does the checking.
if (window.hander.onProviderCheck) window.hander.onProviderCheck((d) => {
  if (!d || !d.host) return;
  if (d.state === 'checking') toast(d.host + ' is checking your browser in the background — nothing to do unless a window opens.');
  else if (d.state === 'open') toast(d.host + ' needs a quick check — finish it in the Hander window that just appeared.');
  else if (d.state === 'failed') toast(d.host + ': the browser check was not completed.');
});
setup(openBook,toast,toggleFavorite,isFav,b=>{
  for(const k of ['favorites','recents'])store.set(k,store.get(k,[]).filter(x=>x.path!==b.path));
  localStorage.removeItem('hander:page:'+b.path);
  metaCache.delete(b.path);
},()=>folder).catch(e=>toast(e.message));
