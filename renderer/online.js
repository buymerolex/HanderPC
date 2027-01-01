import { data, db } from './db.js';
import { setCover } from './covers.js';
import { icon } from './icons.js';

const api = window.hander.novels;

export const lookup = (path) => data('books', 'get', path);
const key = (b, c) => b.path + '|' + c.path;

export async function chapter(b, i, save = false) {
  const c = b.chapters[i], id = key(b, c);
  const cached = await data('text', 'get', id);
  if (cached) return cached;
  const text = await api('read', b.p, c);
  if (save) await data('text', 'put', text, id);
  return text;
}

// Books that have at least one chapter saved offline — shown in the Offline view next to PDFs.
export async function downloadedBooks() {
  let books = [], keys = new Set();
  try {
    books = await data('books', 'getAll');
    keys = new Set(await data('text', 'getAllKeys'));
  } catch { return []; }
  const out = [];
  for (const b of books) {
    if (!Array.isArray(b.chapters) || !b.chapters.length) continue;
    if (b.chapters[0].range) continue; // multi-novel range stubs are not real books
    let saved = 0;
    for (const c of b.chapters) if (keys.has(key(b, c))) saved++;
    if (saved > 0) out.push({ book: b, saved, total: b.chapters.length });
  }
  return out.sort((a, b) => (b.book.updated || 0) - (a.book.updated || 0));
}

// Tells the rest of the app (Offline view, Home) that saved books/chapters changed.
export const offlineChanged = () => { try { window.dispatchEvent(new Event('hander:offline-changed')); } catch { /* ignore */ } };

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

function plural(n, word) {
  return n + ' ' + word + (n === 1 ? '' : 's');
}

function chapterLabel(b, n) {
  if (String(b.p).startsWith('Gutenberg')) return plural(n, 'part');
  return plural(n, 'chapter');
}

const STATUSES = ['Reading', 'Plan to read', 'Completed', 'On hold', 'Dropped'];

// Set by setup(): puts the source picker back on "All sources" (clicked Online again in the top bar).
let resetAll = null;
export function resetToAllProviders() { if (resetAll) return resetAll(); }

export async function setup(open, toast, favorite, isFav, forget, getFolder) {
  // The folder chosen in Settings → Offline library (downloaded novels are also written there as EPUB files).
  const folderNow = () => (typeof getFolder === 'function' ? getFolder() : null);
  const root = document.querySelector('#view-libraries');
  const tools = el('div', '', 'online-tools');
  const panel = el('div', '', 'online-list');
  const queue = el('div', '', 'online-status');
  const input = el('input');
  const select = el('select');
  input.type = 'search';
  input.placeholder = 'Search novels by title';
  input.setAttribute('aria-label', 'Search novels');
  select.setAttribute('aria-label', 'Provider');

  const safe = (fn) => async () => { try { await fn(); } catch (e) { toast(e.message); } };
  function button(label, fn, cls) {
    const b = el('button', label, cls);
    b.type = 'button';
    if (fn) b.onclick = safe(fn);
    return b;
  }

  const sources = await api('sources');
  const icons = await api('icons');
  for (const p of ['All sources', ...sources]) select.add(new Option(p, p));
  select.value = localStorage.getItem('provider') || 'All sources';
  if (!['All sources', ...sources].includes(select.value)) select.value = 'All sources';
  select.onchange = () => { localStorage.setItem('provider', select.value); safe(search)(); };
  input.onkeydown = (e) => { if (e.key === 'Enter') safe(search)(); };
  tools.append(
    select,
    input,
    button('Search', search, 'primary'),
    button('My novels', shelf),
    button('Import EPUB', async () => {
      const b = await api('import');
      if (b) await saveBook(b);
    })
  );
  // Download manager button: sits in the top bar, shows live progress and opens the downloads list.
  const dlBtn = el('button', '', 'dl-btn');
  dlBtn.type = 'button';
  dlBtn.title = 'Downloads';
  dlBtn.setAttribute('aria-label', 'Downloads');
  dlBtn.innerHTML = icon('download', 20) + '<span class="dl-badge" hidden></span>';
  dlBtn.onclick = safe(() => downloads());
  tools.append(dlBtn);

  const strip = el('div', '', 'provider-strip');
  strip.title = 'Pick one source, or All sources. Click the active source again to search every source.';
  // Source tiles: a small icon square; on hover it widens to show the provider's name.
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
  // Clicking the active source again deselects it: search falls back to every source.
  const pick = (p) => {
    const next = select.value === p ? 'All sources' : p;
    select.value = next;
    localStorage.setItem('provider', next);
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
  root.append(tools, strip, queue, panel);

  // Used when Online is clicked again in the top bar: back to "All sources".
  resetAll = () => {
    if (select.value === 'All sources') return;
    select.value = 'All sources';
    localStorage.setItem('provider', 'All sources');
    paintStrip();
    return search();
  };

  let back = shelf;
  let version = 0;
  let current = null;

  /* ---------------------------------------------------------------- download manager state */
  const dlJobs = [];      // every job from this session, newest first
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

  function paintResults(state) {
    const id = reset(el('h2', state.title), el('small', '', 'search-note'), el('div', '', 'online-grid'));
    back = () => { paintResults(state); };
    const note = panel.querySelector('.search-note');
    const grid = panel.querySelector('.online-grid');
    state.fill = () => {
      if (version !== id) return;
      const bits = [];
      if (state.pending) bits.push(`Searching ${state.total - state.pending} / ${state.total} sources…`);
      else bits.push(plural(state.results.length, 'title'));
      bits.push(...state.errors);
      note.textContent = bits.join(' · ');
      grid.replaceChildren(...state.results.map((a) => resultCard(a, state.saved.has(a.path))));
      if (!state.pending && !state.results.length) {
        grid.append(el('p', 'No titles found. Try another source or search term.'));
      }
    };
    state.fill();
  }

  async function search() {
    const q = input.value.trim();
    const list = select.selectedIndex ? [select.value] : sources;
    const saved = new Set(await data('books', 'getAllKeys').catch(() => []));
    const state = {
      title: q ? `Results for “${q}”` : 'Discover',
      results: [],
      errors: [],
      saved,
      pending: list.length,
      total: list.length,
      fill: () => {}
    };
    const seen = new Set();
    paintResults(state);
    await Promise.all(list.map(async (p) => {
      try {
        // Sources that ask for "verify you are human" are part of every search, All sources included:
        // each opens its own check window (one at a time) and the search carries on afterwards.
        const found = await api('search', p, q, { verify: true });
        for (const a of found) {
          const k = a.p + '|' + a.path;
          if (!seen.has(k)) { seen.add(k); state.results.push(a); }
        }
      } catch (e) { state.errors.push(p + ': ' + e.message); }
      state.pending--;
      state.fill();
    }));
  }

  /* ---------------------------------------------------------------- shelf */

  function bookRow(b, savedCount) {
    const row = button('', () => openSaved(b), 'shelf-row');
    const thumb = el('div', '', 'thumb');
    const body = el('div', '', 'shelf-body');
    const state = (b.status || '') + (savedCount ? '' : '');
    body.append(
      el('div', b.title, 'shelf-title'),
      el('div', [b.p, chapterLabel(b, b.chapters.length), savedCount ? savedCount + ' saved' : '', state].filter(Boolean).join(' · '), 'shelf-sub')
    );
    if (b.author) body.append(el('div', b.author, 'shelf-author'));
    row.append(thumb, body);
    setCover(thumb, b.cover, b.p, 26);
    row.dataset.saved = savedCount;
    row.dataset.status = b.status || '';
    const wrap = el('div', '', 'shelf-item');
    wrap.dataset.saved = savedCount;
    wrap.dataset.status = b.status || '';
    const del = el('button', '', 'shelf-del');
    del.type = 'button';
    del.title = 'Remove from My novels';
    del.setAttribute('aria-label', 'Remove ' + b.title + ' from My novels');
    del.innerHTML = icon('close', 16);
    del.addEventListener('click', safe(async () => {
      if (dlJobs.some((j) => j.b.path === b.path && (j.status === 'running' || j.status === 'queued'))) {
        throw Error('Cancel its download in Downloads first.');
      }
      const tx = (await db).transaction(['books', 'text'], 'readwrite');
      tx.objectStore('books').delete(b.path);
      for (const c of (b.chapters || [])) tx.objectStore('text').delete(key(b, c));
      await new Promise((res, rej) => { tx.oncomplete = res; tx.onabort = () => rej(tx.error); });
      forget(b);
      offlineChanged();
      toast('Removed “' + b.title + '” from My novels.');
      await shelf();
    }));
    wrap.append(row, del);
    return wrap;
  }

  async function shelf() {
    const id = reset(el('h2', 'My novels'));
    back = () => { shelf(); };
    const books = await data('books', 'getAll').catch(() => []);
    const keys = new Set(await data('text', 'getAllKeys').catch(() => []));
    if (id !== version) return;
    if (!books.length) {
      panel.append(el('p', 'Open a title in Discover or import an EPUB to start your library.'));
      return;
    }
    const bar = el('div', '', 'shelf-tools');
    const filter = el('select');
    for (const name of ['All novels', 'Downloaded', ...STATUSES]) filter.add(new Option(name, name));
    filter.setAttribute('aria-label', 'Filter library');
    const count = el('span', plural(books.length, 'novel'), 'shelf-count');
    bar.append(filter, count);
    const list = el('div', '', 'shelf-list');
    const rows = books.sort((a, b) => (b.updated || 0) - (a.updated || 0)).map((b) => {
      const n = b.chapters.filter((c) => keys.has(key(b, c))).length;
      return bookRow(b, n);
    });
    filter.onchange = () => {
      let shown = 0;
      for (const row of rows) {
        const s = Number(row.dataset.saved);
        row.hidden = filter.selectedIndex === 1 ? !s : filter.selectedIndex > 1 && row.dataset.status !== filter.value;
        if (!row.hidden) shown++;
      }
      count.textContent = filter.selectedIndex ? shown + ' of ' + plural(books.length, 'novel') : plural(books.length, 'novel');
    };
    list.append(...rows);
    panel.append(bar, list);
  }

  /* ---------------------------------------------------------------- info page */

  // `b` is a book record. `pending` (optional) resolves to full details still being fetched.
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

    const keys = new Set(await data('text', 'getAllKeys').catch(() => []));
    if (id !== version) return;
    const savedCount = b.chapters.filter((c) => keys.has(key(b, c))).length;
    const paintFacts = () => {
      facts.textContent = pending && !b.chapters.length
        ? 'Loading chapters…'
        : [chapterLabel(b, b.chapters.length), savedCount ? savedCount + ' saved offline' : '', b.status || ''].filter(Boolean).join(' · ');
    };
    paintFacts();
    // Genres / tags get their own row of chips when the provider supplies them.
    const paintGenres = () => {
      const tags = (b.tags || b.genres || []).map((t) => String(t || '').trim()).filter(Boolean);
      genres.textContent = '';
      genres.hidden = !tags.length;
      if (!tags.length) return;
      genres.append(el('span', 'Genres', 'info-genres-cap'));
      for (const t of tags) genres.append(el('span', t, 'genre-chip'));
    };
    paintGenres();

    const fav = button('', () => {
      favorite(b);
      paintFav();
    }, 'fav-btn');
    function paintFav() {
      const on = isFav(b.path);
      fav.classList.toggle('on', on);
      fav.innerHTML = icon(on ? 'heartFill' : 'heart', 18);
      fav.append(el('span', on ? 'Favorited' : 'Favorite'));
    }
    paintFav();
    fav.title = 'Show on Home';

    const status = el('select');
    status.setAttribute('aria-label', 'Reading status');
    for (const name of ['Set status', ...STATUSES]) status.add(new Option(name, name));
    status.value = b.status || 'Set status';
    if (!b.status) status.selectedIndex = 0;
    status.onchange = safe(async () => {
      b.status = status.selectedIndex ? status.value : '';
      await data('books', 'put', b, b.path);
      paintFacts();
    });

    actions.append(
      button('Read / resume', () => open(b), 'primary'),
      fav,
      button('Download all', () => download(b, 0, b.chapters.length - 1)),
      button('Export EPUB', async () => {
        const chapters = [];
        for (const c of b.chapters) {
          const text = await data('text', 'get', key(b, c));
          if (text) chapters.push({ title: c.title, text });
        }
        if (!chapters.length) throw Error('Download chapters before exporting.');
        if (await api('export', { title: b.title, chapters })) toast('EPUB saved');
      })
    );
    // Write the saved chapters straight into the Settings folder as <Title>.epub (no dialog).
    if (folderNow()) {
      actions.append(button('Save to folder', async () => {
        const res = await writeBookFile(b);
        if (!res || !res.ok) throw Error((res && res.error) || 'Could not write the file.');
        toast('Saved to ' + res.path);
      }));
    }
    if (!['LibRead', 'EPUB', 'Gutenberg'].includes(b.p)) {
      actions.append(button('Check updates', async () => {
        const fresh = await api('details', { p: b.p, title: b.title, path: b.path, summary: b.summary, author: b.author, cover: b.cover });
        const known = new Set(b.chapters.map((c) => c.path));
        const added = fresh.chapters.filter((c) => !known.has(c.path));
        b.chapters.push(...added);
        await saveBook(b, from);
        toast(added.length ? plural(added.length, 'new chapter') : 'Already up to date');
      }));
    }
    actions.append(status);
    const remove = button('Remove', async () => {
      if (dlJobs.some((j) => j.b.path === b.path && (j.status === 'running' || j.status === 'queued'))) throw Error('Cancel its download in Downloads first.');
      if (remove.textContent === 'Remove') { remove.textContent = 'Confirm removal'; return; }
      const tx = (await db).transaction(['books', 'text'], 'readwrite');
      tx.objectStore('books').delete(b.path);
      for (const c of b.chapters) tx.objectStore('text').delete(key(b, c));
      await new Promise((res, rej) => { tx.oncomplete = res; tx.onabort = () => rej(tx.error); });
      forget(b);
      offlineChanged();
      from();
    }, 'danger');
    actions.append(remove);

    if (pending) {
      // Chapters are still being fetched: the header is already visible.
      try {
        const full = await pending;
        if (id !== version) return;
        // Browsing an info page only shows it — the novel joins My novels when you read, favorite
        // or download it (and never by accident while incognito is on).
        const stored = await data('books', 'get', full.path).catch(() => null);
        if (stored) await saveBook(full, from);
        else await detail(full, null, from);
      } catch (e) {
        if (id === version) {
          const load = panel.querySelector('.info-loading');
          if (load) { load.className = 'info-error'; load.textContent = e.message; }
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
      const row = button('', () => open(b, i), 'chapter-row');
      row.dataset.index = i;
      row.title = c.title;
      row.append(el('span', String(i + 1), 'ch-num'), el('span', c.title, 'ch-title'));
      if (keys.has(key(b, c))) row.classList.add('saved');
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

  async function openResult(a) {
    let saved = null;
    try { saved = await lookup(a.path); } catch { /* storage unavailable: treat as unsaved */ }
    if (saved) return detail(saved);
    // Show the info header straight away from search data, then fill in chapters.
    const pending = api('details', a);
    pending.catch(() => {}); // handled inside detail()
    return detail({ ...a, summary: a.summary || '', chapters: [] }, pending);
  }

  const openSaved = (b) => detail(b);

  function rangeView(b) {
    const from = back;
    const id = reset(button('← Back', () => from(), 'ghost back-btn'), el('h2', b.title));
    back = () => { rangeView(b); };
    for (const range of b.chapters) {
      panel.append(button(range.title, async () => {
        const chapters = (await api('read', b.p, range)).filter((c) => {
          const n = Number(c.title.match(/\d+/)?.[0]);
          const [lo, hi] = range.title.match(/\d+/g).map(Number);
          return n >= lo && n <= hi;
        });
        if (!chapters.length) throw Error('No chapters available');
        await saveBook({ ...b, title: b.title + ' · ' + range.title, path: range.path + '#range', chapters });
      }, 'chapter-row'));
    }
  }

  async function saveBook(b, from) {
    if (b.chapters[0] && b.chapters[0].range) return rangeView(b, from);
    b.updated = Date.now();
    const embedded = b.chapters.filter((c) => c.text);
    if (embedded.length) {
      const tx = (await db).transaction('text', 'readwrite');
      for (const c of embedded) { tx.objectStore('text').put(c.text, key(b, c)); delete c.text; }
      await new Promise((res, rej) => { tx.oncomplete = res; tx.onabort = () => rej(tx.error); });
    }
    const old = await lookup(b.path);
    if (old) b = { ...b, status: old.status || '', cover: b.cover || old.cover || null };
    await data('books', 'put', b, b.path);
    if (from) back = from;
    await detail(b);
  }

  /* ---------------------------------------------------------------- download manager */

  const dlActive = () => dlJobs.filter((j) => j.status === 'running' || j.status === 'queued');
  const dlUnfinished = (j) => j.status === 'running' || j.status === 'queued' || j.status === 'paused';
  const dlProgress = (j) => Math.max(0, Math.min(j.to - j.start + 1, j.pos - j.start));
  const dlTotal = (j) => j.to - j.start + 1;
  const baseName = (p) => String(p || '').split(/[\\/]/).pop();

  function dlStatusText(j) {
    const done = dlProgress(j), total = dlTotal(j);
    const where = j.file ? ' · ' + baseName(j.file) : '';
    switch (j.status) {
      case 'queued': return 'Queued · ' + total + (total === 1 ? ' chapter' : ' chapters');
      case 'running': return 'Downloading · ' + done + ' / ' + total + ' chapters' + where;
      case 'paused': return 'Paused · ' + done + ' / ' + total + ' saved' + where;
      case 'done': return 'Saved' + (where || ' for offline reading') + ' · ' + total + (total === 1 ? ' chapter' : ' chapters');
      case 'cancelled': return 'Cancelled · ' + done + ' / ' + total + ' saved' + where;
      default: return 'Stopped: ' + (j.message || 'error') + ' · ' + done + ' / ' + total + ' saved' + where;
    }
  }

  // Collect every chapter saved so far for a novel and write it as an EPUB into the Settings folder.
  // Returns { ok: true, path } or { ok: false, error } ('no-folder' when no folder is chosen yet).
  async function writeBookFile(b) {
    const folder = folderNow();
    if (!folder) return { ok: false, error: 'no-folder' };
    const chapters = [];
    for (const c of b.chapters) {
      const text = await data('text', 'get', key(b, c)).catch(() => null);
      if (Array.isArray(text) && text.length) chapters.push({ title: c.title, text });
    }
    if (!chapters.length) return { ok: false, error: 'No chapters saved yet.' };
    try {
      return await api('save-book', folder, { title: b.title, chapters });
    } catch (e) {
      return { ok: false, error: e.message || 'Could not write the file.' };
    }
  }

  // Write the novel's EPUB now (after a pause/cancel/finish) and remember where it went on the job.
  async function flushFile(job) {
    if (dlProgress(job) <= 0 && job.status !== 'done') return;
    const res = await writeBookFile(job.b);
    if (res && res.ok) { job.file = res.path; job.fileError = ''; }
    else { job.fileError = (res && res.error) || 'Could not write the file.'; if (job.fileError === 'no-folder') job.fileError = ''; }
    paintDownloads();
  }
  // Update the top-bar download button, the status line under the toolbar and the open Downloads list.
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
        el('span', j.title + ' · Saved ' + dlProgress(j) + ' / ' + dlTotal(j) + (j.file ? ' · ' + baseName(j.file) : '')),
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
      state.textContent = dlStatusText(j) + (j.fileError ? ' · file: ' + j.fileError : '');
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
        if (dlProgress(j) > 0) buttons.push(button('Open', () => detail(j.b), 'small'));
      } else if (j.status === 'done') {
        buttons.push(button('Open', () => detail(j.b), 'small primary'));
        if (j.file) buttons.push(button('Show file', () => api('reveal', j.file), 'small'));
      }
      acts.replaceChildren(...buttons);
    };
    return { row, update };
  }

  function downloads() {
    const from = back;
    const head = el('div', '', 'dl-head');
    head.append(
      el('h2', 'Downloads'),
      button('Clear finished', () => {
        for (let i = dlJobs.length - 1; i >= 0; i--) {
          if (!dlUnfinished(dlJobs[i])) dlJobs.splice(i, 1);
        }
        downloads();
      }, 'ghost small')
    );
    const dest = el('div', '', 'dl-dest');
    const list = el('div', '', 'dl-list');
    const id = reset(button('← Back', () => from(), 'ghost back-btn'), head, dest, list);
    back = () => { downloads(); };
    dlViewId = id;
    dlViewRows = new Map();
    dlDestPaint = () => {
      const folder = folderNow();
      dest.textContent = folder
        ? 'EPUB files are saved to: ' + folder
        : 'No folder chosen yet. Pick one in Settings → Offline library so downloads are also saved as EPUB files; until then they stay inside Hander only.';
      dest.classList.toggle('warn', !folder);
    };
    dlDestPaint();
    if (!dlJobs.length) {
      list.append(el('p', 'No downloads yet. Open a novel and choose Download all, or set a chapter range (From chapter … to chapter …).'));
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
    const wasRunning = job.status === 'running';
    job.stop = true;
    job.status = 'paused';
    dlLastMsg = job.b.title + ' · paused at ' + dlProgress(job) + ' / ' + dlTotal(job);
    const qi = dlQueue.indexOf(job);
    if (qi >= 0) dlQueue.splice(qi, 1);
    paintDownloads();
    // A running job writes its file when its loop notices the stop; a queued one has nothing more to do.
    if (!wasRunning) { flushFile(job); pumpDownloads(); }
  }

  function cancelJob(job) {
    if (!dlUnfinished(job)) return;
    const wasRunning = job.status === 'running';
    job.stop = true;
    job.status = 'cancelled';
    dlLastMsg = job.b.title + ' · download cancelled (' + dlProgress(job) + ' / ' + dlTotal(job) + ' saved)';
    const qi = dlQueue.indexOf(job);
    if (qi >= 0) dlQueue.splice(qi, 1);
    paintDownloads();
    if (!wasRunning) flushFile(job);
    pumpDownloads();
  }

  function resumeJob(job) {
    if (dlUnfinished(job)) return;
    (async () => {
      const keys = new Set(await data('text', 'getAllKeys').catch(() => []));
      let start = job.start;
      while (start <= job.to && keys.has(key(job.b, job.b.chapters[start]))) start++;
      if (start > job.to) {
        job.pos = job.to + 1;
        job.status = 'done';
        job.b.updated = Date.now();
        try { await data('books', 'put', job.b, job.b.path); } catch { /* storage unavailable */ }
        await flushFile(job);
        dlLastMsg = job.b.title + ' · all ' + dlTotal(job) + ' chapters already saved';
        offlineChanged();
        paintDownloads();
        return;
      }
      job.pos = start;
      job.stop = false;
      job.message = '';
      job.status = 'queued';
      dlQueue.push(job);
      paintDownloads();
      pumpDownloads();
    })().catch((e) => toast(e.message));
  }

  function pumpDownloads() {
    if (dlRunning || !dlQueue.length) return;
    const job = dlQueue.shift();
    dlRunning = job;
    dlLastMsg = '';
    runJob(job);
  }

  function markSavedRow(b, i) {
    if (current !== b.path) return;
    const row = panel.querySelector('.chapter-row[data-index="' + i + '"]');
    if (row) row.classList.add('saved');
  }

  async function runJob(job) {
    job.status = 'running';
    paintDownloads();
    const keys = new Set(await data('text', 'getAllKeys').catch(() => []));
    let added = 0;
    try {
      for (let i = job.pos; i <= job.to; i++) {
        if (job.stop) break;
        job.pos = i;
        const c = job.b.chapters[i];
        if (!keys.has(key(job.b, c))) {
          const text = await api('read', job.b.p, c);
          await data('text', 'put', text, key(job.b, c));
          keys.add(key(job.b, c));
          added++;
          markSavedRow(job.b, i);
          offlineChanged();
        }
        job.pos = i + 1;
        paintDownloads();
        if (job.stop || i === job.to) break;
        // Keep the EPUB on disk current while a long download runs.
        if (added > 0 && added % 20 === 0) await flushFile(job);
        await new Promise((r) => setTimeout(r, 700));
      }
      if (job.status === 'running') job.status = 'done';
    } catch (e) {
      job.status = 'failed';
      job.message = e.message;
    }
    // A Pause/Cancel click already set the status; only a loop that ran out on its own is done.
    if (job.stop && job.status === 'running') job.status = 'paused';
    dlRunning = null;
    const total = dlTotal(job);
    if (job.status === 'done') {
      job.b.updated = Date.now();
      try { await data('books', 'put', job.b, job.b.path); } catch { /* storage unavailable */ }
      await flushFile(job);
      dlLastMsg = job.b.title + ' · saved ' + total + (total === 1 ? ' chapter' : ' chapters') +
        (job.file ? ' → ' + baseName(job.file) : (folderNow() ? '' : ' (inside Hander only)'));
    } else if (job.status !== 'queued') {
      // Paused, cancelled or failed: write whatever was saved so far so the file matches progress.
      if (dlProgress(job) > 0) await flushFile(job);
      dlLastMsg = job.b.title + ' · ' + (job.status === 'paused' ? 'download paused at ' + dlProgress(job) + ' / ' + total
        : job.status === 'cancelled' ? 'download cancelled (' + dlProgress(job) + ' / ' + total + ' saved)'
        : 'download stopped: ' + (job.message || 'error'));
    }
    offlineChanged();
    paintDownloads();
    pumpDownloads();
  }

  // Queue a chapter range for download. Returns as soon as the job is queued; progress is
  // shown on the top-bar download button and in the Downloads list.
  async function download(b, start, end) {
    if (!b.chapters || !b.chapters.length) throw Error('No chapters to download');
    if (dlJobs.some((j) => j.b.path === b.path && (j.status === 'running' || j.status === 'queued')))
      throw Error('This novel is already downloading — pause or cancel it in Downloads first.');
    const from = Math.max(0, start), to = Math.min(b.chapters.length - 1, end);
    if (!(to >= from)) throw Error('Invalid chapter range');
    try {
      if (!(await lookup(b.path))) await data('books', 'put', b, b.path);
    } catch { /* storage unavailable: chapters still download into memory */ }
    const job = {
      id: ++dlSeq, b, start: from, to, pos: from,
      status: 'queued', stop: false, message: '', file: '', fileError: ''
    };
    dlJobs.unshift(job);
    dlQueue.push(job);
    toast('Added to downloads — follow progress on the download button at the top.');
    paintDownloads();
    pumpDownloads();
    return job;
  }

  reset(el('h2', 'Discover'), el('p', 'Choose a provider and search, or browse its catalog.'),
    button('Browse catalog', search, 'primary'));
}
