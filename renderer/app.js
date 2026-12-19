import {setup,lookup,chapter} from './online.js';
import * as pdfjsLib from '../node_modules/pdfjs-dist/legacy/build/pdf.mjs';
import { icon } from './icons.js';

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
  clean: "'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif"
};

const settings = Object.assign(
  { speed: 1, fontSize: 22, font: 'garamond', voiceURI: null },
  store.get('settings', {})
);
const saveSettings = () => store.set('settings', settings);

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
}

let currentView = 'home';
let backView = 'home';

function go(name) {
  if (name === 'settings' && currentView !== 'settings') backView = currentView;
  currentView = name;
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + name));
  const navName = name === 'reader' ? R.from || 'offline' : name;
  $$('.nav-btn').forEach((b) => b.classList.toggle('on', b.dataset.nav === navName));
  if (name === 'home') renderHome();
  if (name === 'settings') refreshSettingsView();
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

function renderLibrary() {
  const hasFolder = !!folder;
  $('#lib-empty').classList.toggle('hidden', hasFolder);
  $('#lib-scroll').classList.toggle('hidden', !hasFolder);
  if (!hasFolder) return;

  const q = $('#search').value.trim().toLowerCase();
  const grid = $('#lib-grid');
  grid.textContent = '';
  cards.clear();

  const list = books.filter((b) => b.title.toLowerCase().includes(q));
  if (!list.length) {
    const d = document.createElement('div');
    d.className = 'no-results';
    d.textContent = books.length ? 'No novel matches your search.' : 'No PDF files found in this folder.';
    grid.appendChild(d);
    return;
  }
  const frag = document.createDocumentFragment();
  for (const b of list) {
    frag.appendChild(buildCard(b));
    if (!getMeta(b)) queueMeta(b);
  }
  grid.appendChild(frag);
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
  const page = store.get('page:' + b.path, 0);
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
  scanPct: 0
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
    return showPage(clamp(requested ?? store.get('page:'+b.path,0),0,R.count-1));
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
    const start = clamp(store.get('page:' + b.path, 0), 0, R.count - 1);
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
  store.set('page:' + R.book.path, index);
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
$$('.nav-btn').forEach((b) => b.addEventListener('click', () => go(b.dataset.nav)));
$('#nav-home').addEventListener('click', () => go('home'));
$('#btn-settings-rd').addEventListener('click', () => go('settings'));
$('#settings-back').addEventListener('click', () => go(backView));
$('#set-folder-btn').addEventListener('click', async () => {
  await chooseFolder();
  refreshSettingsView();
});
$('#clear-recents').addEventListener('click', () => {
  store.set('recents', []);
  toast('Recents cleared.');
});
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
    pages: (meta && meta.pages) || (old && old.pages) || 0,
    cover: (meta && meta.cover) || (old && old.cover) || null
  };
}

function addRecent(b) {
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

function subText(p) {
  if (p.page > 0) return `Continue · page ${p.page + 1}${p.pages ? ' of ' + p.pages : ''}`;
  return p.pages ? `${p.pages} pages` : '';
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
  if (cover) {
    const img = new Image();
    img.alt = '';
    img.src = cover;
    thumb.appendChild(img);
  } else {
    thumb.innerHTML = icon('book', 22);
  }
  $('.item-title', el).textContent = e.title;
  $('.item-sub', el).textContent = subText(p);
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
      store.set('recents', store.get('recents', []).filter((x) => x.path !== e.path));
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
    if (cover) {
      const img = new Image();
      img.alt = '';
      img.src = cover;
      hc.appendChild(img);
    } else {
      hc.innerHTML = icon('book', 40);
    }
    $('.hero-title', hero).textContent = e.title;
    $('.hero-sub', hero).textContent = subText(p) || 'Start reading';
    $('.bar i', hero).style.width = p.frac * 100 + '%';
    $('.btn', hero).addEventListener('click', () => openEntry(e));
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

applySettings();
updatePlayBtn();
syncFav();
go('home');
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

setup(openBook,toast,toggleFavorite,isFav,b=>{
  for(const k of ['favorites','recents'])store.set(k,store.get(k,[]).filter(x=>x.path!==b.path));
  localStorage.removeItem('hander:page:'+b.path);
  metaCache.delete(b.path);
}).catch(e=>toast(e.message));
