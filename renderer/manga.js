// Manga side of Hander: search MangaDex, save titles to "My manga", download chapters (kept in
// IndexedDB for offline reading and, when a library folder is chosen, written as .cbz files),
// plus the manga Home screen and the downloaded-manga shelf.
import { mdata } from './manga-db.js';
import { setCover } from './covers.js';
import { icon } from './icons.js';
import { openMangaReader, readProgress, progressKey } from './manga-reader.js';

const api = window.hander.manga;
const $ = (s, r = document) => r.querySelector(s);

const STATUSES = ['Reading', 'Plan to read', 'Completed', 'On hold', 'Dropped'];

/* ================================================================ shared helpers */

// Filled in by setupManga(): toast, go(view), getFolder(), getView().
const T = { toast: () => {}, go: () => {}, getFolder: () => null, getView: () => '' };
let infoOpener = null; // opens the info page inside the Online manga view (set by setupManga)
let readerOpener = null; // opens the reader at a chapter / resumes (set by setupManga)
let resetAll = null;     // set by setupManga(): puts the source picker back on "All sources"
export function resetToAllProviders() { if (resetAll) return resetAll(); }

// Manga keeps its own Recents / Favorites lists so the novel Home screen is untouched.
const mread = (k, d) => {
  try { const v = localStorage.getItem('hander:manga-' + k); return v === null ? d : JSON.parse(v); } catch { return d; }
};
const mwrite = (k, v) => { try { localStorage.setItem('hander:manga-' + k, JSON.stringify(v)); } catch { /* quota */ } };

const pageKey = (b, c) => b.path + '|' + c.path;
// Incognito: set in the title bar or Settings → History. While on, nothing opened is recorded.
const isIncognito = () => { try { return localStorage.getItem('hander:incognito') === '1'; } catch { return false; } };
const offlineChanged = () => { try { window.dispatchEvent(new Event('hander:manga-offline-changed')); } catch { /* ignore */ } };

function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

function iconImg(src, cls) {
  const img = new Image();
  img.alt = '';
  img.referrerPolicy = 'no-referrer';
  if (cls) img.className = cls;
  img.src = src;
  return img;
}

const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
const errText = (e) => (e && e.message) || String(e || 'Something went wrong');

async function savedPageKeys() {
  try { return new Set(await mdata('pages', 'getAllKeys')); } catch { return new Set(); }
}

// What the Home screen and Recents keep about a manga (no chapter list, so the lists stay small).
function snap(b) {
  const old = [...mread('recents', []), ...mread('favorites', [])].find((e) => e.path === b.path);
  return {
    kind: 'manga',
    path: b.path,
    p: b.p || (old && old.p) || 'MangaDex',
    title: b.title || (old && old.title) || 'Manga',
    author: b.author || (old && old.author) || '',
    chapters: (b.chapters && b.chapters.length) || (old && old.chapters) || 0,
    cover: b.cover || (old && old.cover) || null
  };
}

function entryProgress(e) {
  const n = Math.max(1, e.chapters || 1);
  const pr = readProgress({ path: e.path, chapters: { length: n } });
  return pr ? { chapter: pr.chapter, chapters: n, frac: pr.frac } : { chapter: 0, chapters: n, frac: 0 };
}

function entrySub(p) {
  const started = p.chapter > 0 || p.frac > 0;
  if (!started) return `${p.chapters} ${p.chapters === 1 ? 'chapter' : 'chapters'}`;
  return `Chapter ${p.chapter + 1} of ${p.chapters} · ${Math.round(p.frac * 100)}%`;
}

/* ================================================================ Recents / favorites (Home screen) */

// Called by the reader when a manga is opened: newest first in Recents, and make sure the title is
// stored in My manga so "Continue" can always find it.
export function mangaOpened(book) {
  if (!book || !book.path) return;
  if (isIncognito()) return; // incognito: not added to Recents, not auto-saved to My manga
  const list = mread('recents', []).filter((e) => e.path !== book.path);
  list.unshift({ ...snap(book), ts: Date.now() });
  mwrite('recents', list.slice(0, 24));
  mdata('books', 'get', book.path).then((saved) => {
    if (!saved && book.chapters && book.chapters.length) return mdata('books', 'put', book, book.path);
  }).catch(() => {});
}

// Called by the reader as pages are read, so Recents shows the current chapter and percentage.
export function mangaProgressed(book) {
  if (!book || !book.path) return;
  if (isIncognito()) return;
  const list = mread('recents', []);
  const i = list.findIndex((e) => e.path === book.path);
  if (i < 0) return;
  list[i] = { ...list[i], ...snap(book) };
  mwrite('recents', list);
}

function removeFavorite(path) {
  mwrite('favorites', mread('favorites', []).filter((x) => x.path !== path));
  if (T.getView() === 'mhome') renderMangaHome();
}

async function continueEntry(e) {
  let book = null;
  try { book = await mdata('books', 'get', e.path); } catch { /* storage unavailable */ }
  if (!book || !Array.isArray(book.chapters) || !book.chapters.length) {
    throw Error('This manga is no longer in My manga — search for it again.');
  }
  return openMangaReader(book);
}

// Opens a Recents entry from outside this module (the history list in Settings).
export function openMangaEntry(e) {
  return continueEntry(e).catch((err) => T.toast(errText(err)));
}

// Drops one entry from the manga history (used by the Settings → History list).
export function removeMangaRecent(path) {
  mwrite('recents', mread('recents', []).filter((x) => x.path !== path));
}

function homeItem(e, kind) {
  const p = entryProgress(e);
  const item = document.createElement('div');
  item.className = 'item';
  item.tabIndex = 0;
  item.innerHTML =
    '<div class="thumb"></div><div class="item-body"><div class="item-title"></div>' +
    '<div class="item-sub"></div><div class="bar"><i></i></div></div>' +
    '<button type="button" class="item-act"></button>';
  setCover($('.thumb', item), e.cover, e.p || 'MangaDex', 22);
  $('.item-title', item).textContent = e.title;
  $('.item-sub', item).textContent = entrySub(p);
  const started = p.chapter > 0 || p.frac > 0;
  $('.bar', item).classList.toggle('on', started);
  $('.bar i', item).style.width = Math.round(p.frac * 100) + '%';
  const act = $('.item-act', item);
  if (kind === 'fav') {
    act.title = 'Remove from manga favorites';
    act.classList.add('on');
    act.innerHTML = icon('heartFill', 18);
    act.addEventListener('click', (ev) => {
      ev.stopPropagation();
      removeFavorite(e.path);
      if (T.getView() === 'mhome') renderMangaHome();
    });
  } else {
    act.title = 'Remove from recent manga';
    act.innerHTML = icon('close', 16);
    act.addEventListener('click', (ev) => {
      ev.stopPropagation();
      mwrite('recents', mread('recents', []).filter((x) => x.path !== e.path));
      renderMangaHome();
    });
  }
  const open = () => continueEntry(e).catch((err) => T.toast(errText(err)));
  item.addEventListener('click', open);
  item.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') open(); });
  return item;
}

function fillHomeList(box, entries, kind, emptyText) {
  if (!box) return;
  box.textContent = '';
  if (!entries.length) {
    box.appendChild(el('div', emptyText, 'col-empty'));
    return;
  }
  entries.forEach((e) => box.appendChild(homeItem(e, kind)));
}

// Paints the manga Home screen: Continue hero + Recent manga + Manga favorites.
export function renderMangaHome() {
  const hero = $('#mcontinue');
  if (!hero) return;
  const recents = mread('recents', []);
  const favs = mread('favorites', []);
  if (recents.length) {
    const e = recents[0];
    const p = entryProgress(e);
    hero.className = 'continue';
    hero.innerHTML =
      '<div class="hero-cover"></div><div class="hero-body"><div class="eyebrow">Continue reading manga</div>' +
      '<div class="hero-title"></div><div class="hero-sub"></div><div class="bar on"><i></i></div>' +
      '<button class="btn primary" type="button">Continue</button></div>';
    setCover($('.hero-cover', hero), e.cover, e.p || 'MangaDex', 40);
    $('.hero-title', hero).textContent = e.title;
    $('.hero-sub', hero).textContent = [e.author ? 'by ' + e.author : '', entrySub(p)].filter(Boolean).join(' · ');
    $('.bar i', hero).style.width = Math.round(p.frac * 100) + '%';
    $('.btn', hero).addEventListener('click', () => continueEntry(e).catch((err) => T.toast(errText(err))));
    // Remove the hero manga from history without opening it.
    const hx = document.createElement('button');
    hx.type = 'button'; hx.className = 'hero-x'; hx.title = 'Remove from history';
    hx.setAttribute('aria-label', 'Remove from history');
    hx.innerHTML = icon('close', 16);
    hx.addEventListener('click', (ev) => {
      ev.stopPropagation();
      removeMangaRecent(e.path);
      renderMangaHome();
    });
    hero.appendChild(hx);
  } else {
    hero.className = 'continue empty-hero';
    hero.innerHTML =
      '<span class="empty-ico">' + icon('manga', 60) + '</span><div><h2>Pick up a manga.</h2>' +
      '<p>Search in Online manga or open a title from your shelf and it will show up here.</p>' +
      '<button class="btn primary" type="button">Browse manga</button></div>';
    $('.btn', hero).addEventListener('click', () => T.go('mlibraries'));
  }
  fillHomeList($('#mrecents'), recents.slice(1), 'recent', 'Manga you open appear here.');
  fillHomeList($('#mfavorites'), favs, 'fav', 'Tap the heart on a manga to keep it here.');
}

/* ================================================================ Offline shelf (downloaded manga) */

// Opens the info page of a manga in the Online manga view (used by shelf cards and Home).
export function openMangaDetail(book) {
  if (!book || !infoOpener) return Promise.resolve();
  T.go('mlibraries');
  return infoOpener(book);
}

function offlineCard(b, total, savedCount) {
  const card = el('div', '', 'card offline-manga');
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  const cover = el('div', '', 'cover');
  setCover(cover, b.cover, b.p || 'MangaDex', 34);
  const body = el('div', '', 'card-body');
  const pr = readProgress(b);
  const started = !!pr && (pr.chapter > 0 || pr.frac > 0);
  const sub = started ? `Continue · Ch. ${pr.chapter + 1} · ${Math.round(pr.frac * 100)}%` : 'Not started yet';
  const meta = el('div', '', 'card-meta');
  meta.append(el('span', `${savedCount} / ${total} chapters offline`, 'cont'));
  const read = el('button', started ? 'Continue' : 'Start reading', 'btn primary m-read');
  read.type = 'button';
  read.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (readerOpener) readerOpener(b).catch((err) => T.toast(errText(err)));
  });
  body.append(el('div', b.title, 'card-title'), el('div', sub, 'card-author'), meta, read);
  card.append(cover, body);
  card.addEventListener('click', () => openMangaDetail(b));
  card.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target === card) openMangaDetail(b); });
  return card;
}

// Paints the Manga shelf: every manga with at least one downloaded chapter, filtered by #msearch.
export async function renderMangaOffline() {
  const empty = $('#moffline-empty'), scroll = $('#moffline-scroll'), grid = $('#moffline-grid');
  if (!empty || !grid || !scroll) return;
  const token = (renderMangaOffline.token = (renderMangaOffline.token || 0) + 1);
  let books = [], keys = new Set();
  try { [books, keys] = await Promise.all([mdata('books', 'getAll'), savedPageKeys()]); } catch { /* treat as empty */ }
  if (token !== renderMangaOffline.token) return;

  const q = (($('#msearch') && $('#msearch').value) || '').trim().toLowerCase();
  const items = [];
  for (const b of books) {
    if (!Array.isArray(b.chapters) || !b.chapters.length) continue;
    let savedCount = 0;
    for (const c of b.chapters) if (keys.has(pageKey(b, c))) savedCount++;
    if (!savedCount) continue;
    if (q && !`${b.title || ''} ${b.author || ''}`.toLowerCase().includes(q)) continue;
    items.push({ b, total: b.chapters.length, savedCount });
  }
  items.sort((x, y) => ((y.b.updated || 0) - (x.b.updated || 0)) || String(x.b.title).localeCompare(String(y.b.title)));

  const showEmpty = (title, text, withButton) => {
    $('h2', empty).textContent = title;
    $('p', empty).innerHTML = '';
    $('p', empty).append(text);
    const btn = $('#m-browse-empty');
    if (btn) btn.classList.toggle('hidden', !withButton);
    empty.classList.remove('hidden');
    scroll.classList.add('hidden');
  };

  if (!items.length) {
    if (q) showEmpty('No matches.', `None of your downloaded manga match “${q}”.`, false);
    else {
      showEmpty('No manga downloaded yet.',
        'Open a manga in Online manga and choose Download all or a chapter range. Downloaded chapters are also saved as .cbz files in your library folder.',
        true);
    }
    return;
  }
  empty.classList.add('hidden');
  scroll.classList.remove('hidden');
  grid.replaceChildren(...items.map(({ b, total, savedCount }) => offlineCard(b, total, savedCount)));
}

/* ================================================================ Online manga view */

export async function setupManga(ctx = {}) {
  Object.assign(T, ctx);
  const root = $('#view-mlibraries');
  if (!root) return;

  const folderNow = () => (typeof T.getFolder === 'function' ? T.getFolder() : null);

  const tools = el('div', '', 'online-tools');
  const panel = el('div', '', 'online-list');
  const queue = el('div', '', 'online-status');
  const input = el('input');
  const select = el('select');
  input.type = 'search';
  input.placeholder = 'Search manga by title';
  input.setAttribute('aria-label', 'Search manga');
  select.setAttribute('aria-label', 'Manga source');

  const safe = (fn) => async () => { try { await fn(); } catch (e) { T.toast(errText(e)); } };
  function button(label, fn, cls) {
    const b = el('button', label, cls);
    b.type = 'button';
    if (fn) b.onclick = safe(fn);
    return b;
  }

  const sources = await api('sources');
  const icons = await api('icons');
  const genres = await api('genres').catch(() => []);
  const gsel = el('select');
  gsel.className = 'genre-select';
  gsel.title = 'Filter the search by genre — works with All sources too';
  gsel.setAttribute('aria-label', 'Filter by genre');
  gsel.add(new Option('All genres', ''));
  for (const g of genres) gsel.add(new Option(g, g));
  gsel.onchange = () => safe(search)();
  for (const p of ['All sources', ...sources]) select.add(new Option(p, p));
  const savedSource = localStorage.getItem('hander:manga-provider') || 'All sources';
  select.value = ['All sources', ...sources].includes(savedSource) ? savedSource : 'All sources';
  select.onchange = () => { localStorage.setItem('hander:manga-provider', select.value); safe(search)(); };
  input.onkeydown = (e) => { if (e.key === 'Enter') safe(search)(); };

  // Download manager button: lives in the top bar of the manga view, shows live progress and
  // opens the downloads list (same behaviour as the novel download manager).
  const dlBtn = el('button', '', 'dl-btn');
  dlBtn.type = 'button';
  dlBtn.title = 'Downloads';
  dlBtn.setAttribute('aria-label', 'Downloads');
  dlBtn.innerHTML = icon('download', 20) + '<span class="dl-badge" hidden></span>';
  dlBtn.onclick = safe(() => downloads());

  tools.append(
    select,
    input,
    gsel,
    button('Search', search, 'primary'),
    button('My manga', shelf),
    dlBtn
  );

  const strip = el('div', '', 'provider-strip');
  strip.title = 'Pick one source, or All sources. Click the active source again to search every source.';
  // Source tiles: a small icon square; on hover it widens to show the source's name.
  const tile = (p) => {
    const all = p === 'All sources';
    const b = el('button', '', 'prov-btn' + (all ? ' all' : ''));
    b.type = 'button';
    b.dataset.p = p;
    b.title = all ? 'Search every source' : 'Search ' + p;
    b.setAttribute('aria-label', p);
    b.style.setProperty('--w', Math.round(52 + p.length * 7.6) + 'px');
    const ico = el('span', '', 'prov-ico');
    if (all) ico.textContent = 'ALL';
    else if (icons[p]) ico.append(iconImg(icons[p], ''));
    else ico.textContent = (p.split(/[\s-]+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2) || '?').toUpperCase();
    b.append(ico, el('span', p, 'prov-label'));
    return b;
  };
  const paintStrip = () => { strip.querySelectorAll('.prov-btn').forEach((b) => b.classList.toggle('on', b.dataset.p === select.value)); };
  // Clicking the active source again deselects it: the search then covers every source.
  const pick = (p) => {
    const next = select.value === p ? 'All sources' : p;
    select.value = next;
    localStorage.setItem('hander:manga-provider', next);
    paintStrip();
    return search();
  };
  const allTile = tile('All sources');
  allTile.onclick = safe(() => pick('All sources'));
  strip.append(allTile);
  for (const p of sources) {
    const b = tile(p);
    b.onclick = safe(() => pick(p));
    strip.append(b);
  }
  select.addEventListener('change', paintStrip);
  paintStrip();
  root.replaceChildren(tools, strip, queue, panel);

  // Used when the Manga side is clicked again in the top bar: back to "All sources".
  resetAll = () => {
    if (select.value === 'All sources') return;
    select.value = 'All sources';
    localStorage.setItem('hander:manga-provider', 'All sources');
    paintStrip();
    return search();
  };
  // Settings → History changed the manga list while Home may be showing.
  window.addEventListener('hander:manga-history-changed', () => {
    if (T.getView() === 'mhome') renderMangaHome();
  });

  // Shelf search box + "Browse manga" buttons live in the Manga shelf view.
  const shelfSearch = $('#msearch');
  if (shelfSearch) shelfSearch.addEventListener('input', () => { renderMangaOffline(); });
  for (const id of ['#m-browse', '#m-browse-empty']) {
    const b = $(id);
    if (b) b.addEventListener('click', () => T.go('mlibraries'));
  }

  let back = shelf;
  let version = 0;
  let current = null;
  let detailPaint = null; // repaints the open info page (facts line, saved marks, status select)
  let detailKeys = null;  // Set of saved page keys belonging to the open info page

  /* ---------------------------------------------------------------- download manager state */
  const dlJobs = [];      // every job from this session, newest first
  let activeSearch = null; // the results view on screen (for infinite scroll)
  const dlQueue = [];     // jobs waiting their turn
  let dlRunning = null;   // job currently downloading
  let dlSeq = 0;
  let dlViewId = 0;       // panel version showing the Downloads list (0 = not showing)
  let dlViewRows = null;  // Map<jobId, {row, update}> while the Downloads list is open
  let dlDestPaint = null; // repaints the "saving to <folder>" line while the Downloads list is open
  let dlLastMsg = '';

  // Start a fresh view in the panel. `back` is set by each top-level view.
  function reset(...nodes) {
    current = null;
    detailPaint = null;
    detailKeys = null;
    activeSearch = null;
    back = shelf;
    dlDestPaint = null;
    panel.replaceChildren(...nodes);
    panel.scrollTop = 0;
    return ++version;
  }

  /* ---------------------------------------------------------------- discover / search */

  function resultCard(a, saved) {
    const card = button('', () => openResult(a), 'novel-card');
    const cover = el('div', '', 'cover');
    const body = el('div', '', 'card-body');
    const meta = el('div', '', 'card-meta');
    if (icons[a.p]) meta.append(iconImg(icons[a.p], 'prov-icon'));
    meta.append(el('span', a.p, 'prov-name'));
    if (saved) meta.append(el('span', 'In library', 'badge saved-badge'));
    body.append(el('strong', a.title, 'card-title'), meta);
    if (a.author) body.append(el('div', a.author, 'card-author'));
    card.append(cover, body);
    setCover(cover, a.cover, a.p, 34);
    return card;
  }

  async function search() {
    const q = input.value.trim();
    const g = gsel.value;
    const list = select.selectedIndex ? [select.value] : sources;
    const saved = new Set(await mdata('books', 'getAllKeys').catch(() => []));
    const st = {
      title: q ? `Results for “${q}”${g ? ' · ' + g : ''}` : g ? `${g} manga` : 'Discover manga',
      note: q || g ? '' : 'Popular titles from the selected source' + (list.length > 1 ? 's' : '') + '. Type a title above or pick a genre to browse.',
      results: [], errors: [], saved,
      pending: list.length, total: list.length, loadingMore: false,
      nextPage: new Map(list.map((p) => [p, 2])),
      done: new Set(),
      loadMore: null,
      fill: () => {}
    };
    // (Re)draws the results view from state; also used by the Back button of an opened title.
    const render = () => {
      const id = reset(el('h2', st.title), el('small', st.note, 'search-note'), el('div', '', 'online-grid'), el('div', '', 'search-more'));
      back = () => { render(); };
      activeSearch = st;
      const note = panel.querySelector('.search-note');
      const grid = panel.querySelector('.online-grid');
      const more = panel.querySelector('.search-more');
      st.fill = () => {
        if (version !== id) return;
        const bits = [];
        if (st.pending) bits.push(`Searching ${st.total} ${st.total === 1 ? 'source' : 'sources'}…`);
        else bits.push(plural(st.results.length, 'title') + (st.loadingMore ? ' · loading more…' : ''));
        bits.push(...st.errors);
        note.textContent = [st.note, bits.join(' · ')].filter(Boolean).join(' — ');
        grid.replaceChildren(...st.results.map((a) => resultCard(a, st.saved.has(a.path))));
        if (!st.pending && !st.results.length) grid.append(el('p', 'No titles found. Try another search term or genre.'));
        const end = !st.pending && !st.loadingMore && st.done.size >= st.total;
        more.textContent = st.loadingMore ? 'Loading more…' : (end && st.results.length ? 'End of results.' : '');
      };
      st.fill();
    };
    render();
    const seen = new Set();
    const add = (found) => {
      let fresh = 0;
      for (const a of found) {
        const k = a.p + '|' + a.path;
        if (seen.has(k)) continue;
        seen.add(k); st.results.push(a); fresh++;
      }
      return fresh;
    };
    await Promise.all(list.map(async (p) => {
      try {
        add(await api('search', p, q, { genre: g, page: 1 }));
      } catch (e) {
        st.errors.push(p + ': ' + errText(e));
        st.done.add(p);
      }
      st.pending--;
      st.fill();
    }));
    // Infinite scroll: near the bottom, every source that still has pages gets asked for its next one.
    st.loadMore = async () => {
      if (st.loadingMore || activeSearch !== st) return;
      const open = list.filter((p) => !st.done.has(p));
      if (!open.length) return;
      st.loadingMore = true;
      st.fill();
      await Promise.all(open.map(async (p) => {
        const page = st.nextPage.get(p) || 2;
        try {
          const found = await api('search', p, q, { genre: g, page });
          st.nextPage.set(p, page + 1);
          // No results, or only titles already shown (source ignores paging): stop asking this source.
          if (!found.length || !add(found)) st.done.add(p);
        } catch (e) {
          st.done.add(p);
          if (!st.errors.some((x) => x.startsWith(p + ': '))) st.errors.push(p + ': ' + errText(e));
        }
      }));
      st.loadingMore = false;
      st.fill();
    };
  }

  /* ---------------------------------------------------------------- My manga (shelf) */

  function shelfRow(b, savedCount) {
    const row = button('', () => openSaved(b), 'shelf-row');
    const thumb = el('div', '', 'thumb');
    const body = el('div', '', 'shelf-body');
    const pub = b.status ? b.status[0].toUpperCase() + b.status.slice(1) : '';
    body.append(
      el('div', b.title, 'shelf-title'),
      el('div', [b.p, plural(b.chapters.length, 'chapter'), savedCount ? savedCount + ' saved' : '', b.myStatus || '', pub].filter(Boolean).join(' · '), 'shelf-sub')
    );
    if (b.author) body.append(el('div', b.author, 'shelf-author'));
    row.append(thumb, body);
    setCover(thumb, b.cover, b.p, 26);
    row.dataset.saved = savedCount;
    row.dataset.status = b.myStatus || '';
    return withRemove(row, b, savedCount, b.myStatus || '');
  }

  // Shelf rows are buttons, so the remove control lives in a wrapper beside the row.
  function withRemove(row, b, savedCount, status) {
    const wrap = el('div', '', 'shelf-item');
    wrap.dataset.saved = savedCount;
    wrap.dataset.status = status;
    const del = el('button', '', 'shelf-del');
    del.type = 'button';
    del.title = 'Remove from My manga';
    del.setAttribute('aria-label', 'Remove ' + b.title + ' from My manga');
    del.innerHTML = icon('close', 16);
    del.addEventListener('click', safe(async () => {
      if (dlJobs.some((j) => j.b.path === b.path && (j.status === 'running' || j.status === 'queued'))) {
        throw Error('Cancel its download in Downloads first.');
      }
      await mdata('books', 'delete', b.path).catch(() => {});
      for (const c of (b.chapters || [])) await mdata('pages', 'delete', pageKey(b, c)).catch(() => {});
      mwrite('favorites', mread('favorites', []).filter((e) => e.path !== b.path));
      mwrite('recents', mread('recents', []).filter((e) => e.path !== b.path));
      try { localStorage.removeItem(progressKey(b.path)); } catch { /* ignore */ }
      offlineChanged();
      T.toast('Removed “' + b.title + '” from My manga. CBZ files already in your folder are kept.');
      await shelf();
    }));
    wrap.append(row, del);
    return wrap;
  }

  async function shelf() {
    const id = reset(el('h2', 'My manga'));
    back = () => { shelf(); };
    const [books, keys] = await Promise.all([
      mdata('books', 'getAll').catch(() => []),
      savedPageKeys()
    ]);
    if (id !== version) return;
    const list0 = books.filter((b) => Array.isArray(b.chapters) && b.chapters.length);
    if (!list0.length) {
      panel.append(el('p', 'Search a source or browse its popular titles to start your manga library.'));
      return;
    }
    const bar = el('div', '', 'shelf-tools');
    const filter = el('select');
    for (const name of ['All manga', 'Downloaded', ...STATUSES]) filter.add(new Option(name, name));
    filter.setAttribute('aria-label', 'Filter manga library');
    const count = el('span', plural(list0.length, 'manga'), 'shelf-count');
    bar.append(filter, count);
    const list = el('div', '', 'shelf-list');
    const rows = list0.sort((a, b) => (b.updated || 0) - (a.updated || 0)).map((b) => {
      const n = b.chapters.filter((c) => keys.has(pageKey(b, c))).length;
      return shelfRow(b, n);
    });
    filter.onchange = () => {
      let shown = 0;
      for (const row of rows) {
        const saved = Number(row.dataset.saved);
        row.hidden = filter.selectedIndex === 1 ? !saved : filter.selectedIndex > 1 && row.dataset.status !== filter.value;
        if (!row.hidden) shown++;
      }
      count.textContent = filter.selectedIndex ? shown + ' of ' + plural(list0.length, 'manga') : plural(list0.length, 'manga');
    };
    list.append(...rows);
    panel.append(bar, list);
  }

  /* ---------------------------------------------------------------- info page */

  // `b` is a manga record. `pending` (optional) resolves to the full details (chapter list etc.).
  async function detail(b, pending, fromOverride) {
    const from = fromOverride || back;
    const cover = el('div', '', 'hero-cover');
    setCover(cover, b.cover, b.p, 40);
    const title = el('div', b.title, 'info-title');
    const author = el('div', b.author ? 'by ' + b.author : '', 'info-author');
    const facts = el('div', '', 'info-facts');
    const genres = el('div', '', 'info-genres');
    const actions = el('div', '', 'info-actions');
    const infoBody = el('div', '', 'info-body');
    infoBody.append(el('div', b.p, 'eyebrow'), title, author, facts, genres, actions);
    const hero = el('section', '', 'info-card');
    hero.append(cover, infoBody);
    const summary = el('p', b.summary || '', 'info-summary');
    if (!b.summary) summary.hidden = true;
    hero.append(summary);
    const top = el('div', '', 'info-top');
    top.append(button('← Back', () => from(), 'ghost back-btn'));
    const id = reset(top, hero, el('p', 'Loading chapters…', 'info-loading'));
    current = b.path;

    const keys = await savedPageKeys();
    if (id !== version) return;
    detailKeys = keys;
    const savedCount = () => (b.chapters || []).filter((c) => keys.has(pageKey(b, c))).length;

    // Reading status is the reader's own ("Reading", "On hold"…); the source's publication status
    // (ongoing / completed) is shown in the facts line instead.
    const status = el('select');
    status.setAttribute('aria-label', 'Reading status');
    for (const name of ['Set status', ...STATUSES]) status.add(new Option(name, name));

    const paintStatus = () => {
      status.value = 'Set status';
      if (b.myStatus && STATUSES.includes(b.myStatus)) status.value = b.myStatus;
    };
    const paintFacts = () => {
      const n = (b.chapters || []).length;
      const bits = [];
      bits.push(n ? plural(n, 'chapter') : 'Loading chapters…');
      if (savedCount()) bits.push(savedCount() + ' saved offline');
      if (b.myStatus) bits.push(b.myStatus);
      const pub = b.status ? b.status[0].toUpperCase() + b.status.slice(1) : '';
      if (pub) bits.push(pub + (b.year ? ' ' + b.year : ''));
      if ((b.tags || []).length) bits.push(b.tags.slice(0, 4).join(', '));
      facts.textContent = bits.join(' · ');
    };
    // Genres get their own row (the facts line only had room for a few of them).
    const paintGenres = () => {
      const tags = (b.tags || []).map((t) => String(t || '').trim()).filter(Boolean);
      genres.textContent = '';
      genres.hidden = !tags.length;
      if (!tags.length) return;
      genres.append(el('span', 'Genres', 'info-genres-cap'));
      for (const t of tags) genres.append(el('span', t, 'genre-chip'));
    };
    detailPaint = () => { paintFacts(); paintStatus(); paintGenres(); };
    paintFacts();
    paintStatus();
    paintGenres();
    status.onchange = safe(async () => {
      b.myStatus = status.selectedIndex ? status.value : '';
      const saved = await mdata('books', 'get', b.path).catch(() => null);
      if (saved) await mdata('books', 'put', { ...saved, myStatus: b.myStatus }, b.path);
      paintFacts();
    });

    const fav = button('', () => {
      toggleFavorite(b);
      paintFav();
    }, 'fav-btn');
    function paintFav() {
      const on = isFav(b.path);
      fav.classList.toggle('on', on);
      fav.innerHTML = icon(on ? 'heartFill' : 'heart', 18);
      fav.append(el('span', on ? 'Favorited' : 'Favorite'));
    }
    paintFav();
    fav.title = 'Show on the manga Home screen';

    actions.append(
      button('Read / resume', () => openReader(b), 'primary'),
      fav,
      button('Download all', () => download(b, 0, b.chapters.length - 1))
    );
    // Write every chapter already saved in Hander into the Settings folder as .cbz files.
    if (folderNow()) {
      actions.append(button('Save chapters as CBZ', async () => {
        const folder = folderNow();
        if (!folder) throw Error('Pick a library folder in Settings → Offline library first.');
        let ok = 0, firstErr = '';
        for (let i = 0; i < b.chapters.length; i++) {
          const c = b.chapters[i];
          const rec = await mdata('pages', 'get', pageKey(b, c)).catch(() => null);
          if (!rec || !Array.isArray(rec.pages) || !rec.pages.length) continue;
          const res = await api('save-chapter', folder, { title: b.title }, i, c, rec.pages);
          if (res && res.ok) ok++;
          else if (!firstErr) firstErr = (res && res.error) || 'could not write the file';
        }
        if (!ok) throw Error(firstErr || 'No downloaded chapters to save yet — download first, then the files are written as CBZ automatically.');
        toastSaved(ok, folder, firstErr);
      }));
    }
    actions.append(button('Check updates', async () => {
      const fresh = await api('details', b);
      const known = new Set(b.chapters.map((c) => c.path));
      const added = fresh.chapters.filter((c) => !known.has(c.path));
      b.chapters = fresh.chapters;
      b.tags = fresh.tags || b.tags;
      b.status = fresh.status || b.status;
      b.year = fresh.year || b.year;
      b.summary = fresh.summary || b.summary;
      b.cover = b.cover || fresh.cover;
      b.author = b.author || fresh.author;
      await saveBook(b, from);
      T.toast(added.length ? plural(added.length, 'new chapter') + ' added' : 'Already up to date');
    }));
    actions.append(status);

    const remove = button('Remove', async () => {
      if (dlJobs.some((j) => j.b.path === b.path && (j.status === 'running' || j.status === 'queued'))) {
        throw Error('Cancel its download in Downloads first.');
      }
      if (remove.textContent === 'Remove') { remove.textContent = 'Confirm removal'; return; }
      await mdata('books', 'delete', b.path).catch(() => {});
      for (const c of b.chapters) await mdata('pages', 'delete', pageKey(b, c)).catch(() => {});
      mwrite('favorites', mread('favorites', []).filter((e) => e.path !== b.path));
      mwrite('recents', mread('recents', []).filter((e) => e.path !== b.path));
      try { localStorage.removeItem(progressKey(b.path)); } catch { /* ignore */ }
      offlineChanged();
      T.toast('Removed “' + b.title + '” from My manga. CBZ files already in your folder are kept.');
      from();
    }, 'danger');
    actions.append(remove);

    if (pending) {
      // The header is already visible; fill in the chapter list when the source answers.
      try {
        const full = await pending;
        if (id !== version) return;
        // Opening an info page only shows it. The title joins My manga when you read it or press
        // Download, and never while incognito is on.
        const stored = await mdata('books', 'get', full.path).catch(() => null);
        if (stored) await saveBook(full, from);
        else await detail(full, null, from);
      } catch (e) {
        if (id === version) {
          const load = panel.querySelector('.info-loading');
          if (load) { load.className = 'info-error'; load.textContent = errText(e); }
        }
      }
      return;
    }

    const filter = el('input');
    filter.type = 'search';
    filter.placeholder = 'Filter chapters';
    filter.setAttribute('aria-label', 'Filter chapters');
    const fromN = el('input'), toN = el('input');
    for (const f of [fromN, toN]) { f.type = 'number'; f.min = 1; f.max = b.chapters.length; f.inputMode = 'numeric'; }
    fromN.value = 1;
    toN.value = Math.min(10, b.chapters.length);
    fromN.setAttribute('aria-label', 'Download from chapter');
    toN.setAttribute('aria-label', 'Download to chapter');
    fromN.title = 'First chapter to download';
    toN.title = 'Last chapter to download';
    const range = el('div', '', 'online-tools chapter-tools');
    range.append(
      filter,
      el('span', 'From chapter', 'range-label'), fromN,
      el('span', 'to chapter', 'range-label'), toN,
      button('Download range', () => {
        if (!fromN.value || !toN.value || !fromN.checkValidity() || !toN.checkValidity() || +fromN.value > +toN.value) throw Error('Invalid chapter range');
        return download(b, +fromN.value - 1, +toN.value - 1);
      }, 'primary')
    );
    const rows = el('div', '', 'chapter-list');
    const rowEls = b.chapters.map((c, i) => {
      const row = button('', () => openReader(b, i), 'chapter-row');
      row.dataset.index = i;
      row.title = c.title;
      row.append(el('span', String(i + 1), 'ch-num'), el('span', c.title, 'ch-title'));
      if (keys.has(pageKey(b, c))) row.classList.add('saved');
      return row;
    });
    rows.append(...rowEls);
    filter.oninput = () => {
      const q = filter.value.trim().toLowerCase();
      for (const row of rows.children) row.hidden = !!q && !row.textContent.toLowerCase().includes(q);
    };
    panel.replaceChildren(top, hero, range, rows);
    panel.scrollTop = 0;
    if (!b.chapters.length) rows.append(el('p', 'No chapters listed.'));
  }

  function toastSaved(ok, folder, firstErr) {
    T.toast(ok + ' ' + (ok === 1 ? 'chapter' : 'chapters') + ' saved as CBZ · ' + folder + (firstErr ? ' · some failed: ' + firstErr : ''));
  }

  async function openResult(a) {
    let saved = null;
    try { saved = await mdata('books', 'get', a.path); } catch { /* storage unavailable: treat as unsaved */ }
    if (saved) return detail(saved);
    // Show the info header straight away from search data, then fill in the chapters.
    const pending = api('details', a);
    pending.catch(() => {}); // the error is shown inside detail()
    return detail({ ...a, summary: a.summary || '', chapters: [], tags: [], myStatus: '' }, pending);
  }

  const openSaved = (b) => detail(b);

  async function saveBook(b, from) {
    b.updated = Date.now();
    const old = await mdata('books', 'get', b.path).catch(() => null);
    if (old) b = { ...b, myStatus: old.myStatus || b.myStatus || '' };
    await mdata('books', 'put', b, b.path).catch(() => {});
    if (from) back = from;
    await detail(b);
  }

  /* ---------------------------------------------------------------- favoriting */

  const isFav = (path) => mread('favorites', []).some((e) => e.path === path);
  function toggleFavorite(b) {
    let list = mread('favorites', []);
    if (list.some((e) => e.path === b.path)) list = list.filter((e) => e.path !== b.path);
    else list.unshift({ ...snap(b), ts: Date.now() });
    mwrite('favorites', list);
    if (T.getView() === 'mhome') renderMangaHome();
  }

  /* ---------------------------------------------------------------- opening the reader */

  // Opens the reader at a chapter, or resumes where the reader left off when no chapter is given.
  async function openReader(b, index) {
    if (!b.chapters || !b.chapters.length) throw Error('No chapters to read yet — the chapter list is still loading.');
    // Reading a manga moves it to "Reading" unless it is already completed.
    if (b.myStatus !== 'Reading' && b.myStatus !== 'Completed') {
      b.myStatus = 'Reading';
      const saved = await mdata('books', 'get', b.path).catch(() => null);
      if (saved) await mdata('books', 'put', { ...saved, myStatus: 'Reading' }, b.path).catch(() => {});
      if (detailPaint) detailPaint();
    }
    return openMangaReader(b, index);
  }
  readerOpener = openReader;

  /* ---------------------------------------------------------------- download manager */

  const dlActive = () => dlJobs.filter((j) => j.status === 'running' || j.status === 'queued');
  const dlUnfinished = (j) => j.status === 'running' || j.status === 'queued' || j.status === 'paused';
  const dlProgress = (j) => Math.max(0, Math.min(dlTotal(j), j.pos - j.start));
  const dlTotal = (j) => j.to - j.start + 1;
  const baseName = (p) => String(p || '').split(/[\\/]/).pop();
  const stopErr = () => { const e = new Error('stopped'); e.stopped = true; return e; };

  function dlStatusText(j) {
    const done = dlProgress(j), total = dlTotal(j);
    const where = j.file ? ' · ' + baseName(j.file) : '';
    const detail = j.status === 'running' && j.detail ? ' · ' + j.detail : '';
    const fileNote = j.fileError ? ' · CBZ file: ' + j.fileError : '';
    switch (j.status) {
      case 'queued': return 'Queued · ' + total + (total === 1 ? ' chapter' : ' chapters');
      case 'running': return 'Downloading · ' + done + ' / ' + total + ' chapters' + detail;
      case 'paused': return 'Paused · ' + done + ' / ' + total + ' chapters saved' + where;
      case 'done': return 'Saved' + (where || ' for offline reading') + ' · ' + total + (total === 1 ? ' chapter' : ' chapters') + fileNote;
      case 'cancelled': return 'Cancelled · ' + done + ' / ' + total + ' chapters saved' + where + fileNote;
      default: return 'Stopped: ' + (j.message || 'error') + ' · ' + done + ' / ' + total + ' chapters saved' + where + fileNote;
    }
  }

  // Update the download button, the status line under the toolbar and the open Downloads list.
  function paintDownloads() {
    const active = dlActive();
    const counted = dlJobs.filter(dlUnfinished);
    const badge = dlBtn.querySelector('.dl-badge');
    if (counted.length) {
      const done = counted.reduce((n, j) => n + dlProgress(j), 0);
      const total = counted.reduce((n, j) => n + dlTotal(j), 0);
      badge.textContent = done + '/' + total;
      badge.hidden = false;
      dlBtn.classList.toggle('busy', active.some((j) => j.status === 'running'));
      dlBtn.classList.toggle('paused', !active.length);
      dlBtn.title = active.length
        ? 'Downloads — ' + active.map((j) => j.title).join(', ')
        : 'Downloads — ' + counted.filter((j) => j.status === 'paused').length + ' paused';
    } else {
      badge.hidden = true;
      dlBtn.classList.remove('busy', 'paused');
      dlBtn.title = 'Downloads';
    }
    if (dlRunning) {
      const j = dlRunning;
      const pause = el('button', 'Pause', 'small dl-ctrl');
      pause.type = 'button';
      pause.onclick = () => pauseJob(j);
      const cancel = el('button', 'Cancel', 'small dl-ctrl');
      cancel.type = 'button';
      cancel.onclick = () => cancelJob(j);
      queue.replaceChildren(
        el('span', j.title + ' · Saved ' + dlProgress(j) + ' / ' + dlTotal(j) + (j.detail ? ' · ' + j.detail : '') + (j.file ? ' · ' + baseName(j.file) : '')),
        pause, cancel
      );
    } else if (dlQueue.length) {
      queue.textContent = dlQueue.length + (dlQueue.length === 1 ? ' download queued' : ' downloads queued');
    } else {
      queue.textContent = dlLastMsg;
    }
    if (dlViewId && dlViewId === version && dlViewRows) {
      if (dlDestPaint) dlDestPaint();
      for (const j of dlJobs) {
        const r = dlViewRows.get(j.id);
        if (r) r.update(j);
      }
    }
  }

  function dlRow(job) {
    const row = el('div', '', 'dl-row');
    row.dataset.job = job.id;
    const thumb = el('div', '', 'thumb');
    setCover(thumb, job.b.cover, job.b.p, 24);
    const body = el('div', '', 'dl-body');
    const title = el('div', job.b.title, 'dl-title');
    const state = el('div', '', 'dl-state');
    const bar = el('div', '', 'bar on');
    const fill = el('i');
    bar.append(fill);
    body.append(title, state, bar);
    const acts = el('div', '', 'dl-acts');
    row.append(thumb, body, acts);
    const update = (j) => {
      state.textContent = dlStatusText(j);
      fill.style.width = Math.round((dlProgress(j) / Math.max(1, dlTotal(j))) * 100) + '%';
      row.dataset.status = j.status;
      const buttons = [];
      if (j.status === 'running' || j.status === 'queued') {
        buttons.push(button('Pause', () => pauseJob(j), 'small'));
        buttons.push(button('Cancel', () => cancelJob(j), 'small'));
      } else if (j.status === 'paused') {
        buttons.push(button('Resume', () => resumeJob(j), 'small primary'));
        buttons.push(button('Cancel', () => cancelJob(j), 'small'));
      } else if (j.status === 'cancelled' || j.status === 'failed') {
        buttons.push(button('Resume', () => resumeJob(j), 'small primary'));
        if (dlProgress(j) > 0) buttons.push(button('Open', () => openSaved(j.b), 'small'));
      } else if (j.status === 'done') {
        buttons.push(button('Open', () => openSaved(j.b), 'small primary'));
        if (j.file) buttons.push(button('Show file', () => api('reveal', j.file), 'small'));
      }
      acts.replaceChildren(...buttons);
    };
    return { row, update };
  }

  function downloads() {
    const prev = back; // whatever the download button was opened from
    const head = el('div', '', 'dl-head');
    head.append(
      el('h2', 'Downloads'),
      button('Clear finished', () => {
        for (let i = dlJobs.length - 1; i >= 0; i--) {
          if (!dlUnfinished(dlJobs[i])) dlJobs.splice(i, 1);
        }
        dlViewId = 0;
        downloads();
      }, 'ghost small')
    );
    const dest = el('div', '', 'dl-dest');
    const list = el('div', '', 'dl-list');
    const id = reset(button('← Back', () => { dlViewId = 0; prev(); }, 'ghost back-btn'), head, dest, list);
    back = () => { dlViewId = 0; downloads(); };
    dlViewId = id;
    dlViewRows = new Map();
    dlDestPaint = () => {
      const folder = folderNow();
      dest.textContent = folder
        ? 'Downloaded chapters are saved as CBZ files in: ' + folder
        : 'No folder chosen yet. Pick one in Settings → Offline library so downloads are also saved as CBZ files; until then they stay inside Hander only.';
      dest.classList.toggle('warn', !folder);
    };
    dlDestPaint();
    if (!dlJobs.length) {
      list.append(el('p', 'No downloads yet. Open a manga and choose Download all, or set a chapter range (From chapter … to chapter …).'));
      return;
    }
    for (const j of dlJobs) {
      const r = dlRow(j);
      dlViewRows.set(j.id, r);
      list.append(r.row);
      r.update(j);
    }
  }

  function pauseJob(job) {
    if (job.status !== 'running' && job.status !== 'queued') return;
    job.stop = true;
    job.status = 'paused';
    dlLastMsg = job.b.title + ' · paused at ' + dlProgress(job) + ' / ' + dlTotal(job);
    const qi = dlQueue.indexOf(job);
    if (qi >= 0) dlQueue.splice(qi, 1);
    paintDownloads();
  }

  function cancelJob(job) {
    if (!dlUnfinished(job)) return;
    job.stop = true;
    job.status = 'cancelled';
    dlLastMsg = job.b.title + ' · download cancelled (' + dlProgress(job) + ' / ' + dlTotal(job) + ' saved)';
    const qi = dlQueue.indexOf(job);
    if (qi >= 0) dlQueue.splice(qi, 1);
    paintDownloads();
    if (job !== dlRunning) pumpDownloads();
  }

  function resumeJob(job) {
    if (dlUnfinished(job)) return;
    (async () => {
      const keys = await savedPageKeys();
      let start = job.start;
      while (start <= job.to && keys.has(pageKey(job.b, job.b.chapters[start]))) start++;
      if (start > job.to) {
        job.pos = job.to + 1;
        job.stop = false;
        job.status = 'done';
        job.message = '';
        job.b.updated = Date.now();
        try { await mdata('books', 'put', job.b, job.b.path); } catch { /* storage unavailable */ }
        dlLastMsg = job.b.title + ' · all ' + dlTotal(job) + ' chapters already saved';
        offlineChanged();
        paintDownloads();
        if (detailPaint) detailPaint();
        return;
      }
      job.pos = start;
      job.stop = false;
      job.message = '';
      job.status = 'queued';
      dlQueue.push(job);
      paintDownloads();
      pumpDownloads();
    })().catch((e) => T.toast(errText(e)));
  }

  function pumpDownloads() {
    if (dlRunning || !dlQueue.length) return;
    const job = dlQueue.shift();
    if (job.status !== 'queued') { pumpDownloads(); return; }
    dlRunning = job;
    dlLastMsg = '';
    runJob(job);
  }

  function markSavedRow(b, i) {
    if (current !== b.path) return;
    const row = panel.querySelector('.chapter-row[data-index="' + i + '"]');
    if (row) row.classList.add('saved');
    if (detailKeys && b.chapters[i]) detailKeys.add(pageKey(b, b.chapters[i]));
    if (detailPaint) detailPaint();
  }

  // Downloads every page image of one chapter (three at a time) and returns them as data URLs.
  // Image hosts sometimes stall or briefly rate-limit in the middle of a long chapter, so each page
  // is retried with growing pauses, and pages that still failed get one slower, one-at-a-time pass
  // before the chapter is given up on.
  async function fetchChapterImages(job, i) {
    const c = job.b.chapters[i];
    const res = await api('pages', job.b.p, c);
    const urls = (res && Array.isArray(res.pages) && res.pages) || [];
    if (!urls.length) throw Error('chapter with no readable pages');
    const out = new Array(urls.length);
    const failed = new Set();
    let next = 0, done = 0;
    const note = () => {
      job.detail = 'chapter ' + (i - job.start + 1) + ': page ' + done + ' / ' + urls.length +
        (failed.size ? ' · retrying ' + failed.size : '');
      paintDownloads();
    };
    const grab = async (k, attempts, pause) => {
      for (let a = 0; a < attempts; a++) {
        if (job.stop) throw stopErr();
        let data = null;
        try { data = await api('image', job.b.p, urls[k]); } catch { data = null; }
        if (data) return data;
        if (a < attempts - 1) await new Promise((r) => setTimeout(r, pause * (a + 1)));
      }
      return null;
    };
    const worker = async () => {
      while (next < urls.length) {
        const k = next++;
        const data = await grab(k, 3, 700);
        if (job.stop) throw stopErr();
        if (data) { out[k] = data; done++; note(); }
        else { failed.add(k); note(); }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    for (const k of [...failed]) {
      if (job.stop) throw stopErr();
      await new Promise((r) => setTimeout(r, 1800));
      const data = await grab(k, 2, 2000);
      if (data) { out[k] = data; failed.delete(k); done++; note(); }
    }
    if (job.stop) throw stopErr();
    if (failed.size) {
      const first = Math.min(...failed) + 1;
      throw Error('page ' + first + ' of ' + urls.length + ' could not be downloaded' +
        (failed.size > 1 ? ' (' + failed.size + ' pages failed)' : '') + ' — use Resume to try again');
    }
    return out;
  }

  // Writes the just-downloaded chapter into the Settings folder as a .cbz file (when a folder is set).
  async function writeChapterFile(job, i, pages) {
    const folder = folderNow();
    if (!folder) return;
    try {
      const res = await api('save-chapter', folder, { title: job.b.title }, i, job.b.chapters[i], pages);
      if (res && res.ok) { job.file = res.path; job.fileError = ''; }
      else job.fileError = (res && res.error) || 'could not write the CBZ file';
    } catch (e) {
      job.fileError = errText(e);
    }
  }

  async function runJob(job) {
    job.status = 'running';
    job.detail = '';
    paintDownloads();
    const keys = await savedPageKeys();
    try {
      for (let i = job.pos; i <= job.to; i++) {
        if (job.stop) break;
        job.pos = i;
        const c = job.b.chapters[i];
        const k = pageKey(job.b, c);
        if (!keys.has(k)) {
          const pages = await fetchChapterImages(job, i);
          if (job.stop) throw stopErr();
          await mdata('pages', 'put', { pages, ts: Date.now() }, k);
          keys.add(k);
          await writeChapterFile(job, i, pages);
          markSavedRow(job.b, i);
          offlineChanged();
        }
        job.pos = i + 1;
        job.detail = '';
        paintDownloads();
      }
      if (job.status === 'running') job.status = 'done';
    } catch (e) {
      if (e && e.stopped) { /* Pause/Cancel already set the status */ }
      else { job.status = 'failed'; job.message = errText(e); }
    }
    // A Pause/Cancel click already set the status; only a loop that ran out on its own is done.
    if (job.stop && job.status === 'running') job.status = 'paused';
    dlRunning = null;
    job.detail = '';
    const total = dlTotal(job);
    if (job.status === 'done') {
      job.b.updated = Date.now();
      try { await mdata('books', 'put', job.b, job.b.path); } catch { /* storage unavailable */ }
      const files = dlJobs.filter((j) => j.b.path === job.b.path).map((j) => j.file).filter(Boolean);
      dlLastMsg = job.b.title + ' · saved ' + total + (total === 1 ? ' chapter' : ' chapters') +
        (job.file ? ' → ' + baseName(job.file) : (folderNow() ? (job.fileError ? ' (CBZ file failed: ' + job.fileError + ')' : '') : ' (inside Hander only)')) +
        (files.length > 1 ? ' · ' + files.length + ' CBZ files so far' : '');
    } else if (job.status !== 'queued') {
      dlLastMsg = job.b.title + ' · ' + (job.status === 'paused' ? 'download paused at ' + dlProgress(job) + ' / ' + total
        : job.status === 'cancelled' ? 'download cancelled (' + dlProgress(job) + ' / ' + total + ' saved)'
        : 'download stopped: ' + (job.message || 'error'));
    }
    offlineChanged();
    if (detailPaint) detailPaint();
    paintDownloads();
    pumpDownloads();
  }

  // Queue a chapter range for download. Returns as soon as the job is queued; progress is shown on
  // the download button and in the Downloads list.
  async function download(b, start, end) {
    if (!b.chapters || !b.chapters.length) throw Error('No chapters to download');
    if (dlJobs.some((j) => j.b.path === b.path && (j.status === 'running' || j.status === 'queued'))) {
      throw Error('This manga is already downloading — pause or cancel it in Downloads first.');
    }
    const from0 = Math.max(0, start), to = Math.min(b.chapters.length - 1, end);
    if (!(to >= from0)) throw Error('Invalid chapter range');
    const stored = await mdata('books', 'get', b.path).catch(() => null);
    if (!stored) await mdata('books', 'put', b, b.path).catch(() => {});
    const job = {
      id: ++dlSeq, b, start: from0, to, pos: from0,
      status: 'queued', stop: false, message: '', detail: '', file: '', fileError: ''
    };
    dlJobs.unshift(job);
    dlQueue.push(job);
    T.toast('Added to downloads — follow progress on the download button at the top.');
    paintDownloads();
    pumpDownloads();
    return job;
  }

  /* ---------------------------------------------------------------- first screen + exported opener */

  infoOpener = (b) => { back = shelf; return detail(b); };

  reset(el('h2', 'Discover manga'),
    el('p', 'Search by title, or pick a source tile to see its popular titles. Pick a title to see its chapters, then read online or download it for offline reading.'),
    button('Browse popular', search, 'primary'));

  // Infinite scroll on the results list (the list itself is the scroll container).
  panel.addEventListener('scroll', () => {
    const st = activeSearch;
    if (!st || !st.loadMore || st.loadingMore) return;
    if (panel.scrollTop + panel.clientHeight >= panel.scrollHeight - 500) st.loadMore();
  }, { passive: true });
}
