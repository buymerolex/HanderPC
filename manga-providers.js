// Manga sources for Hander (runs in the Electron main process, plain Node fetch).
//
// Every source is a tiny adapter with the same four steps:
//   search(p, q)        -> list of manga found for a search term (or the popular list when q is empty)
//   details(book)       -> full info + ordered chapter list for one manga
//   pages(p, chapter)   -> ordered list of image URLs for one chapter
//   image(p, url)       -> the image itself, as a data: URL the page can show
//
// MangaDex note: its API refuses browser user agents from clients that are not browsers
// ("if this isn't a browser, don't send a browser UA"), so the API is called with an honest
// desktop reader user agent. Images work with the same header. Nothing here bypasses a check.

const { load } = require('cheerio');

const MD_API = 'https://api.mangadex.org';
const MD_SITE = 'https://mangadex.org';
const MD_UPLOADS = 'https://uploads.mangadex.org';
const MD_UA = 'Hander/3.0 (Windows desktop manga reader)';
// Ratings shown by default. "pornographic" is left out.
const MD_RATINGS = ['safe', 'suggestive', 'erotica'];
const MAX_IMAGE = 30 * 1024 * 1024;

// In the Electron app the main process swaps this for Chromium's own fetch, which shares cookies
// with the browser windows. That way a site's "verify you are human" clearance the user earned in
// the check window is reused for later searches and chapters. Outside Electron it stays Node's fetch.
let fetchImpl = (...a) => globalThis.fetch(...a);
function setFetch(fn) {
  fetchImpl = typeof fn === 'function' ? fn : (...a) => globalThis.fetch(...a);
}

const providers = {
  MangaDex: { host: 'mangadex.org', site: MD_SITE, label: 'MangaDex' },
  'Asura Scans': { host: 'asurascans.com', site: 'https://asurascans.com', label: 'Asura Scans' },
  MangaPill: { host: 'mangapill.com', site: 'https://mangapill.com', label: 'MangaPill' },
  MangaKatana: { host: 'mangakatana.com', site: 'https://mangakatana.com', label: 'MangaKatana' },
  'Manga Livre': { host: 'mangalivre.to', site: 'https://mangalivre.to', label: 'Manga Livre' },
  // MangaNato mirrors (same catalogue, slugs and chapter API): saiayanmanga.com is the current
  // home, manganato.gg is the older "legacy" layout. Both are allowed to open the check window.
  MangaNato: { host: 'saiyanmanga.com', hosts: ['saiyanmanga.com', 'manganato.gg'], site: 'https://www.saiyanmanga.com', label: 'MangaNato' }
};

function clean(s, max = 300) {
  return String(s == null ? '' : s)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function imageMime(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (buf.toString('latin1', 4, 8) === 'ftyp' && /^avi[fs]$/.test(buf.toString('latin1', 8, 12))) return 'image/avif';
  return null;
}


/* ---------------------------------------------------------------- genres + paging */

// Canonical genre list shown in the search bar. Any source that has no matching genre filter
// falls back to searching the genre name as a title keyword.
const GENRES = [
  'Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy', 'Historical', 'Horror', 'Isekai',
  'Martial Arts', 'Mecha', 'Mystery', 'Psychological', 'Romance', 'School Life', 'Sci-Fi',
  'Seinen', 'Shoujo', 'Shounen', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller'
];

const genreKey = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const GENRE_ALIASES = {
  scifi: 'Sci-Fi', 'science fiction': 'Sci-Fi', 'sci fi': 'Sci-Fi',
  sliceoflife: 'Slice of Life', 'slice of life': 'Slice of Life',
  school: 'School Life', 'school life': 'School Life',
  'martial art': 'Martial Arts', 'martial arts': 'Martial Arts',
  shonen: 'Shounen', shoujo: 'Shoujo', psychological: 'Psychological',
  romantic: 'Romance', 'rom com': 'Romance'
};
const GENRE_BY_KEY = new Map(GENRES.map((g) => [genreKey(g), g]));
for (const [k, v] of Object.entries(GENRE_ALIASES)) GENRE_BY_KEY.set(genreKey(k), v);

// Returns the canonical genre name for free text ("romance" -> "Romance"), or ''.
function genreOf(text) {
  return GENRE_BY_KEY.get(genreKey(text)) || '';
}

const slugGenre = (g) => genreKey(g).replace(/\s+/g, '-');

// Genres each HTML source actually offers as a filter. Missing ones become keyword searches.
const ASURA_GENRES = { Action: 'action', Adventure: 'adventure', Comedy: 'comedy', Drama: 'drama', Fantasy: 'fantasy', Mystery: 'mystery', Psychological: 'psychological', Romance: 'romance', 'Sci-Fi': 'sci-fi', 'Slice of Life': 'slice-of-life', 'School Life': 'school-life', Supernatural: 'supernatural', Isekai: 'isekai', 'Martial Arts': 'martial-arts', Shounen: 'shounen', Shoujo: 'shoujo' };
const NATO_GENRES = { Action: 'action', Adventure: 'adventure', Comedy: 'comedy', Drama: 'drama', Fantasy: 'fantasy', Historical: 'historical', Isekai: 'isekai', 'Martial Arts': 'martial-arts', Mecha: 'mecha', Mystery: 'mystery', Psychological: 'psychological', Romance: 'romance', 'School Life': 'school-life', Shoujo: 'shoujo', Shounen: 'shounen', 'Slice of Life': 'slice-of-life', Supernatural: 'supernatural' };
const LIVRE_GENRES = { Action: 'acao', Adventure: 'aventura', Comedy: 'comedia', Drama: 'drama', Fantasy: 'fantasia', Historical: 'historico', Isekai: 'isekai', 'Martial Arts': 'artes-marciais', Mystery: 'misterio', Psychological: 'psicologico', Romance: 'romance', 'School Life': 'escolar', 'Sci-Fi': 'ficcao-cientifica', Seinen: 'seinen', Shoujo: 'shoujo', Shounen: 'shounen', 'Slice of Life': 'slice-of-life', Sports: 'esportes', Supernatural: 'sobrenatural', Thriller: 'suspense' };

// MangaPill uses the genre names with capitals ("Slice of Life", "Sci-Fi"); unknown names are skipped.
const PILL_GENRE_NAMES = new Set(['Action', 'Adventure', 'Cars', 'Comedy', 'Dementia', 'Demons', 'Drama', 'Ecchi', 'Fantasy', 'Game', 'Gender Bender', 'Harem', 'Historical', 'Horror', 'Isekai', 'Josei', 'Kids', 'Magic', 'Martial Arts', 'Mecha', 'Military', 'Music', 'Mystery', 'Parody', 'Police', 'Psychological', 'Romance', 'Samurai', 'School Life', 'Sci-Fi', 'Seinen', 'Shoujo', 'Shoujo Ai', 'Shounen', 'Shounen Ai', 'Slice of Life', 'Space', 'Sports', 'Super Power', 'Supernatural', 'Thriller', 'Vampire', 'Yaoi', 'Yuri']);

const pg = (opts) => Math.max(1, Math.floor(Number(opts && opts.page) || 1));

/* ---------------------------------------------------------------- MangaDex */


// GET a MangaDex API path with a list of [key, value] query pairs (keys repeat, e.g. includes[]).
async function mdGet(path, pairs, timeout = 25000) {
  const url = MD_API + path + (pairs && pairs.length ? '?' + new URLSearchParams(pairs).toString() : '');
  let r;
  try {
    r = await fetchImpl(url, {
      headers: { 'User-Agent': MD_UA, 'Accept': 'application/json', 'Accept-Language': 'en-US,en;q=0.9' },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeout)
    });
  } catch (e) {
    throw Error('Could not reach MangaDex (' + ((e && e.name === 'TimeoutError') ? 'timed out' : 'network error') + '). Check your internet connection and try again.');
  }
  const text = await r.text();
  if (!r.ok) {
    let detail = '';
    try {
      const j = JSON.parse(text);
      detail = ((j && j.errors) || []).map((e) => clean(e.detail || e.title || '', 160)).filter(Boolean).join('; ');
    } catch { /* not JSON */ }
    if (r.status === 429) throw Error('MangaDex is limiting requests right now — wait a minute and try again.');
    if (r.status === 404) throw Error('Not found on MangaDex (it may have been removed).');
    throw Error('MangaDex returned HTTP ' + r.status + (detail ? ' — ' + detail : ''));
  }
  try { return JSON.parse(text); } catch { throw Error('MangaDex sent an answer Hander could not read.'); }
}

// Prefer the English title, then an English alternative title, then the romaji / first one available.
function mdTitle(attrs) {
  const t = (attrs && attrs.title) || {};
  const alt = (attrs && attrs.altTitles) || [];
  return clean(t.en) || clean((alt.find((x) => x && x.en) || {}).en) || clean(t['ja-ro']) || clean(Object.values(t).find(Boolean)) || 'Untitled';
}

function mdDescription(attrs) {
  const d = (attrs && attrs.description) || {};
  return clean(d.en || Object.values(d).find(Boolean) || '', 4000);
}

function mdCover(id, rels) {
  const rel = (rels || []).find((r) => r && r.type === 'cover_art');
  const file = rel && rel.attributes && rel.attributes.fileName;
  return file ? MD_UPLOADS + '/covers/' + id + '/' + encodeURIComponent(file) + '.512.jpg' : null;
}

function mdAuthors(rels) {
  return (rels || []).filter((r) => r && r.type === 'author' && r.attributes && r.attributes.name).map((r) => clean(r.attributes.name, 80));
}

function mdGroup(chapter) {
  const rel = (chapter.relationships || []).find((r) => r && r.type === 'scanlation_group');
  return (rel && rel.attributes && clean(rel.attributes.name, 60)) || '';
}

// The manga id is kept on the record; older/shared records only have the mangadex.org/title/<id> link.
function mdMangaId(book) {
  if (book && typeof book.id === 'string' && /^[0-9a-f-]{36}$/i.test(book.id)) return book.id;
  const m = String((book && book.path) || '').match(/\/title\/([0-9a-f-]{36})/i);
  return m ? m[1] : '';
}

function mdChapterId(chapter) {
  const path = typeof chapter === 'string' ? chapter : (chapter && chapter.path) || '';
  const m = String(path).match(/\/chapter\/([0-9a-f-]{36})/i) || String((chapter && chapter.id) || '').match(/^([0-9a-f-]{36})$/i);
  return m ? m[1] : '';
}

// MangaDex genre names -> tag ids (fetched once per session from /manga/tag).
let mdTagCache = null;
async function mdGenreId(genre) {
  if (!mdTagCache) {
    const j = await mdGet('/manga/tag');
    const map = new Map();
    for (const t of (j && j.data) || []) {
      const name = t && t.attributes && t.attributes.name && (t.attributes.name.en || Object.values(t.attributes.name)[0]);
      if (name && t.id) map.set(genreKey(name), t.id);
    }
    mdTagCache = map;
  }
  return mdTagCache.get(genreKey(genre)) || '';
}

async function searchMangaDex(q, opts = {}) {
  const page = pg(opts);
  let query = clean(q, 120);
  let genre = opts.genre || '';
  const pairs = [
    ['limit', '24'], ['offset', String((page - 1) * 24)],
    ['includes[]', 'cover_art'], ['includes[]', 'author'], ['includes[]', 'artist'],
    ['hasAvailableChapters', 'true'],
    ['availableTranslatedLanguage[]', 'en']
  ];
  for (const r of MD_RATINGS) pairs.push(['contentRating[]', r]);
  if (genre) {
    let id = '';
    try { id = await mdGenreId(genre); } catch { /* tag list unavailable */ }
    if (id) { pairs.push(['includedTags[]', id]); pairs.push(['includedTagsMode', 'AND']); }
    else { genre = ''; query = query || opts.genre; } // no such tag: search the word instead
  }
  if (query) { pairs.push(['title', query]); pairs.push(['order[relevance]', 'desc']); }
  else pairs.push(['order[followedCount]', 'desc']);
  const j = await mdGet('/manga', pairs);
  return (j.data || []).filter((m) => m && m.id && m.attributes).map((m) => {
    const a = m.attributes;
    return {
      p: 'MangaDex',
      id: m.id,
      path: MD_SITE + '/title/' + m.id,
      title: mdTitle(a),
      author: mdAuthors(m.relationships).join(', '),
      cover: mdCover(m.id, m.relationships),
      summary: '',
      status: clean(a.status || '', 20),
      tags: (a.tags || []).map((t) => clean(t && t.attributes && t.attributes.name && (t.attributes.name.en || Object.values(t.attributes.name)[0]))).filter(Boolean).slice(0, 8)
    };
  });
}

async function detailsMangaDex(book) {
  const id = mdMangaId(book);
  if (!id) throw Error('MangaDex link not recognised');
  const j = await mdGet('/manga/' + id, [['includes[]', 'cover_art'], ['includes[]', 'author'], ['includes[]', 'artist']]);
  const m = j && j.data;
  if (!m) throw Error('Manga not found on MangaDex.');
  const a = m.attributes || {};
  const rels = m.relationships || [];

  // Every chapter hosted on MangaDex in English, in reading order. Chapters that only point at an
  // official release elsewhere (externalUrl, 0 pages) have nothing Hander could show, so they are left out.
  const hosted = [];
  let offset = 0, total = Infinity;
  while (offset < total && offset < 5000) {
    const fp = [
      ['limit', '500'], ['offset', String(offset)],
      ['translatedLanguage[]', 'en'], ['includes[]', 'scanlation_group'],
      ['order[volume]', 'asc'], ['order[chapter]', 'asc'],
      ['includeFutureUpdates', '0']
    ];
    for (const r of MD_RATINGS) fp.push(['contentRating[]', r]);
    const fj = await mdGet('/manga/' + id + '/feed', fp);
    const data = (fj && fj.data) || [];
    total = fj && Number.isFinite(fj.total) ? fj.total : offset + data.length;
    for (const c of data) {
      const ca = (c && c.attributes) || {};
      if (!c || !c.id || ca.externalUrl || !(ca.pages > 0)) continue;
      hosted.push(c);
    }
    if (!data.length) break;
    offset += 500;
  }

  const asNum = (v) => {
    if (v == null || v === '') return null;
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : null;
  };
  hosted.sort((x, y) => {
    const ax = x.attributes, ay = y.attributes;
    const xv = asNum(ax.volume), yv = asNum(ay.volume);
    if (xv !== yv) return (xv == null ? -1 : xv) - (yv == null ? -1 : yv);
    const xc = asNum(ax.chapter), yc = asNum(ay.chapter);
    if (xc !== yc) return (xc == null ? -1 : xc) - (yc == null ? -1 : yc);
    return String(ax.readableAt || '').localeCompare(String(ay.readableAt || ''));
  });

  // Count repeated volume+chapter pairs (same chapter uploaded by several groups).
  const seen = new Map();
  for (const c of hosted) {
    const ca = c.attributes;
    const k = (ca.volume || '') + '|' + (ca.chapter == null ? '' : String(ca.chapter));
    seen.set(k, (seen.get(k) || 0) + 1);
  }

  const chapters = [];
  for (const c of hosted) {
    const ca = c.attributes;
    const group = mdGroup(c);
    const hasNum = ca.chapter != null && ca.chapter !== '';
    let t = ca.volume ? 'Vol. ' + ca.volume + ' ' : '';
    t += hasNum ? 'Ch. ' + ca.chapter : 'Oneshot';
    if (ca.title) t += ' · ' + clean(ca.title, 110);
    const k = (ca.volume || '') + '|' + (hasNum ? String(ca.chapter) : '');
    if ((seen.get(k) || 0) > 1 && group) t += ' (' + group + ')';
    chapters.push({
      title: t.trim(),
      path: MD_SITE + '/chapter/' + c.id,
      id: c.id,
      num: hasNum ? String(ca.chapter) : null,
      vol: ca.volume || null,
      pages: ca.pages || 0
    });
  }
  if (!chapters.length) {
    throw Error('No readable chapters on MangaDex for this title yet — its chapters may only be hosted on an official site.');
  }

  return {
    ...book,
    p: 'MangaDex',
    id,
    path: MD_SITE + '/title/' + id,
    title: mdTitle(a) || book.title || 'Untitled',
    author: mdAuthors(rels).join(', ') || book.author || '',
    summary: mdDescription(a) || book.summary || '',
    cover: mdCover(id, rels) || book.cover || null,
    status: clean(a.status || '', 20),
    year: a.year || null,
    tags: (a.tags || []).map((t) => clean(t && t.attributes && t.attributes.name && (t.attributes.name.en || Object.values(t.attributes.name)[0]))).filter(Boolean).slice(0, 8),
    chapters
  };
}

async function pagesMangaDex(chapter) {
  const id = mdChapterId(chapter);
  if (!id) throw Error('MangaDex chapter link not recognised');
  let j;
  try {
    j = await mdGet('/at-home/server/' + id, null, 20000);
  } catch (e) {
    if (/Not found on MangaDex/.test(e.message)) throw Error('This chapter is not available on MangaDex — it may have been removed or is region-locked.');
    throw e;
  }
  const ch = (j && j.chapter) || {};
  const base = String((j && j.baseUrl) || '').replace(/\/+$/, '');
  const files = Array.isArray(ch.data) ? ch.data : [];
  if (!base || !ch.hash || !files.length) throw Error('This chapter has no readable pages on MangaDex.');
  return {
    hash: ch.hash,
    pages: files.map((f) => base + '/data/' + ch.hash + '/' + f),
    saver: (Array.isArray(ch.dataSaver) ? ch.dataSaver : []).map((f) => base + '/data-saver/' + ch.hash + '/' + f)
  };
}

function mdImageHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  return h === 'mangadex.org' || h.endsWith('.mangadex.org') || h === 'mangadex.network' || h.endsWith('.mangadex.network');
}

// Returns a data: URL for one page image, or null when it could not be fetched.
async function imageMangaDex(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:' || !mdImageHost(u.hostname)) return null;
  try {
    const r = await fetchImpl(u.href, {
      redirect: 'follow',
      signal: AbortSignal.timeout(35000),
      headers: {
        'User-Agent': MD_UA,
        'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Referer': MD_SITE + '/'
      }
    });
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length || buf.length > MAX_IMAGE) return null;
    const mime = imageMime(buf);
    if (!mime) return null;
    return 'data:' + mime + ';base64,' + buf.toString('base64');
  } catch {
    return null;
  }
}

/* ---------------------------------------------------------------- helpers for the HTML sources */

// The HTML sites below are ordinary websites that expect a normal browser user agent.
// Same string as the session user agent in main.js (Electron 33 = Chromium 130), so a clearance
// earned in the check window matches the requests made afterwards.
const WEB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

const isChallengePage = (text) => /<title>\s*(?:Just a moment|Attention Required|Checking your browser)|cf-chl-|challenge-platform|cf-browser-verification/i.test(String(text || '').slice(0, 30000));

// GET a page from an HTML source. Throws a readable error on network problems, 404s and bot-check pages.
async function webGet(url, referer, opts = {}) {
  const label = opts.label || 'The source';
  let r;
  try {
    r = await fetchImpl(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(opts.timeout || 25000),
      headers: {
        'User-Agent': WEB_UA,
        'Accept': opts.accept || 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        ...(referer ? { Referer: referer } : {})
      }
    });
  } catch (e) {
    throw Error(label + ' could not be reached (' + ((e && e.name === 'TimeoutError') ? 'timed out' : 'network error') + '). Check your internet connection and try again.');
  }
  const text = await r.text();
  if (!r.ok) {
    if (isChallengePage(text)) throw Error(label + ' is asking for a "verify you are human" check right now. Try again in a minute, or pick another source.');
    if (r.status === 404) throw Error('Not found on ' + label + ' (it may have been removed).');
    if (r.status === 429 || r.status === 503) throw Error(label + ' is limiting requests right now — wait a minute and try again.');
    throw Error(label + ' returned HTTP ' + r.status + '.');
  }
  if (isChallengePage(text)) throw Error(label + ' is asking for a "verify you are human" check right now. Try again in a minute, or pick another source.');
  return text;
}

// Download one page image from `url` (only from hosts matching hostRe) as a data: URL, or null.
async function webImage(url, hostRe, referer) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:' || !hostRe.test(u.hostname)) return null;
  // Image hosts sometimes stall or briefly rate-limit mid-chapter, so a failed page is asked for
  // once more before giving up.
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 800));
    try {
      const r = await fetchImpl(u.href, {
        redirect: 'follow',
        signal: AbortSignal.timeout(40000),
        headers: {
          'User-Agent': WEB_UA,
          'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          ...(referer ? { Referer: referer } : {})
        }
      });
      if (r.ok) {
        const buf = Buffer.from(await r.arrayBuffer());
        if (!buf.length || buf.length > MAX_IMAGE) return null;
        const mime = imageMime(buf);
        if (!mime) return null;
        return 'data:' + mime + ';base64,' + buf.toString('base64');
      }
      r.body?.cancel?.().catch(() => {});
      // A plain "no" (404, 403) will not change by asking again; 408/429/5xx might.
      if (r.status !== 408 && r.status !== 425 && r.status !== 429 && r.status < 500) return null;
    } catch { /* network error or timeout — try once more */ }
  }
  return null;
}

const absJoin = (base, href) => (/^https?:\/\//i.test(href) ? href : base + (String(href).startsWith('/') ? '' : '/') + href);

/* ---------------------------------------------------------------- Asura Scans */

const ASURA = { label: 'Asura Scans', base: 'https://asurascans.com', host: 'asurascans.com' };
const ASURA_IMG = /(^|\.)asurascans\.com$/i;

function asuraBook(a) {
  const path = /^https?:\/\//i.test(a.public_url || '') ? a.public_url : ASURA.base + (a.public_url || ('/comics/' + a.slug));
  return {
    p: 'Asura Scans',
    id: a.id != null ? String(a.id) : undefined,
    path,
    title: clean(a.title) || 'Untitled',
    author: clean(a.author || '', 120),
    cover: a.cover || null,
    summary: clean(a.description || '', 1500),
    status: clean(a.status || '', 20).toLowerCase()
  };
}

async function asuraSearchApi(q) {
  const url = ASURA.base + '/api/search?q=' + encodeURIComponent(q);
  const text = await webGet(url, ASURA.base + '/', { label: ASURA.label, accept: 'application/json, text/plain, */*' });
  let j;
  try { j = JSON.parse(text); } catch { throw Error('Asura Scans sent an answer Hander could not read.'); }
  return Array.isArray(j && j.data) ? j.data : [];
}

// Cards on the /browse pages (genre, popular, paged).
function asuraBrowseCards(html) {
  const $ = load(html);
  const out = new Map();
  $('div.series-card, [data-series-id]').each((_, el) => {
    const a = $(el).find('a[href^="/comics/"]').first();
    const href = a.attr('href') || '';
    const m = href.match(/^\/comics\/([^/?#]+)/);
    if (!m) return;
    const path = ASURA.base + '/comics/' + m[1];
    if (out.has(path)) return;
    const img = $(el).find('img').first();
    const title = clean(img.attr('alt') || a.attr('title') || $(el).find('h3, .title').first().text(), 140) || m[1];
    out.set(path, {
      p: 'Asura Scans',
      id: $(el).attr('data-series-id') || undefined,
      path,
      title,
      cover: absJoin(ASURA.base, img.attr('src') || img.attr('data-src') || '') || null
    });
  });
  return [...out.values()];
}

async function searchAsura(q, opts = {}) {
  const page = pg(opts);
  let query = clean(q, 120);
  const genre = opts.genre ? ASURA_GENRES[opts.genre] || '' : '';
  if (opts.genre && !genre) query = query || opts.genre; // genre not offered here: keyword search
  if (genre || !query) {
    // Genre browsing (and the popular list when nothing is typed) uses the site's paged browse pages.
    const params = new URLSearchParams();
    params.set('page', String(page));
    if (genre) params.set('genres', genre);
    const html = await webGet(ASURA.base + '/browse?' + params.toString(), ASURA.base + '/', { label: ASURA.label });
    return asuraBrowseCards(html);
  }
  if (page > 1) return []; // the search API returns everything in one go
  const items = await asuraSearchApi(query);
  return items.map(asuraBook).filter((b) => b.path && b.title);
}

async function detailsAsura(book) {
  const path = String((book && book.path) || '').replace(/\/+$/, '');
  if (!/^https:\/\/asurascans\.com\/comics\/[^/]+$/.test(path)) throw Error('Asura Scans link not recognised');
  const html = await webGet(path, ASURA.base + '/', { label: ASURA.label });
  const $ = load(html);
  const slug = (path.match(/\/comics\/([^/]+)$/) || [])[1] || '';

  // The site's own search API carries the clean title, author, cover, status and genres.
  let meta = null;
  const name = clean($('h1').first().text(), 100) || clean(($('title').first().text() || '').replace(/\s*\|.*$/, ''), 100);
  if (name) {
    try {
      const items = await asuraSearchApi(name);
      meta = items.find((x) => (x.slug && slug.startsWith(x.slug)) || (x.public_url && path.endsWith(String(x.public_url).replace(/\/+$/, '')))) || null;
    } catch { /* the page itself is enough */ }
  }
  const title = (meta && clean(meta.title)) || name || book.title || 'Untitled';
  const cover = (meta && meta.cover) || $('meta[property="og:image"]').attr('content') || book.cover || null;
  const summary = (meta && clean(meta.description, 1500)) || clean($('meta[property="og:description"]').attr('content') || '', 1500) || book.summary || '';

  const seen = new Set(), chapters = [];
  $('a[href*="/chapter/"]').each((_, el) => {
    const href = $(el).attr('href') || '';
    const m = href.match(/\/chapter\/(\d+(?:\.\d+)?)\/?(?:[?#].*)?$/);
    if (!m) return;
    const abs = absJoin(ASURA.base, href);
    if (seen.has(abs)) return;
    seen.add(abs);
    chapters.push({ title: 'Chapter ' + m[1], path: abs, num: m[1] });
  });
  chapters.sort((a, b) => parseFloat(a.num) - parseFloat(b.num));
  if (!chapters.length) throw Error('No readable chapters on Asura Scans for this title.');
  const genres = meta && Array.isArray(meta.genres) ? meta.genres.map((g) => clean(typeof g === 'string' ? g : (g && (g.name || g.title)) || '')).filter(Boolean).slice(0, 8) : null;
  return {
    ...book,
    p: 'Asura Scans',
    id: (meta && meta.id != null ? String(meta.id) : book.id),
    path,
    title,
    author: (meta && clean(meta.author || '', 120)) || book.author || '',
    summary,
    cover,
    status: (meta && clean(meta.status || '', 20)) || book.status || '',
    tags: genres || book.tags,
    chapters
  };
}

async function pagesAsura(chapter) {
  const path = String((chapter && chapter.path) || '');
  if (!/^https:\/\/asurascans\.com\/comics\/[^/]+\/chapter\//.test(path)) throw Error('Asura Scans chapter link not recognised');
  const html = await webGet(path, ASURA.base + '/', { label: ASURA.label });
  const seen = new Set(), pages = [];
  // Chapter page images live under /asura-images/chapters/… (older chapters) or
  // /asura-images/chapters-stitched/… (newer chapters); the series cover is under /asura-images/covers/.
  const isPage = (u) => /^https:\/\/(?:[a-z0-9-]+\.)*asurascans\.com\/asura-images\/chapters[^/]*\//i.test(u);
  const add = (raw) => {
    let u = String(raw || '').trim().replace(/&amp;/g, '&').replace(/\\\//g, '/');
    if (u.startsWith('//')) u = 'https:' + u;
    if (!isPage(u) || seen.has(u)) return;
    seen.add(u);
    pages.push(u);
  };
  // 1. Older layout: reader data embedded HTML-encoded in a script:
  //    &quot;url&quot;:[0,&quot;https://cdn.asurascans.com/asura-images/chapters/…&quot;]
  const raw = html.replace(/&quot;/g, '"');
  const re = /"url":\[0,"(https:[^"]+)"/g;
  let m;
  while ((m = re.exec(raw))) add(m[1]);
  // 2. Current layout: plain <img src="https://cdn.asurascans.com/asura-images/chapters-stitched/…">
  if (!pages.length) {
    const $ = load(html);
    $('img').each((_, el) => add($(el).attr('data-src') || $(el).attr('src')));
  }
  if (!pages.length) throw Error('This chapter has no readable pages on Asura Scans.');
  return { hash: '', pages, saver: [] };
}

/* ---------------------------------------------------------------- MangaPill */

const PILL = { label: 'MangaPill', base: 'https://mangapill.com', host: 'mangapill.com' };
const PILL_IMG = /^cdn\.readdetectiveconan\.com$/i;

function pillCards(html) {
  const $ = load(html);
  const out = new Map();
  $('a[href^="/manga/"]').each((_, el) => {
    const href = $(el).attr('href') || '';
    if (!/^\/manga\/\d+\/[^/]+$/.test(href)) return;
    const item = out.get(href) || { href, title: '', alt: '', cover: null };
    const img = $(el).find('img').first();
    if (img.length) {
      const src = (img.attr('data-src') || img.attr('src') || '').trim();
      if (src && !item.cover) item.cover = src;
      const alt = clean(img.attr('alt') || '');
      if (alt && !item.alt) item.alt = alt;
    }
    // The card's second anchor holds the title in its bold heading and the alt name in a smaller line.
    const heading = clean($(el).find('div.font-black').first().text(), 140);
    const text = heading || clean($(el).text(), 140);
    if (text && !item.title) item.title = text;
    out.set(href, item);
  });
  const list = [];
  for (const [href, it] of out) {
    const id = (href.match(/^\/manga\/(\d+)\//) || [])[1];
    // The site's image alt text repeats the title ("Solo Leveling Novel Solo Leveling Novel").
    const title = (it.title || it.alt || 'Untitled').replace(/^(.{2,}?)\s+\1$/i, '$1');
    list.push({
      p: 'MangaPill',
      id,
      path: PILL.base + href,
      title,
      cover: it.cover || (id ? 'https://cdn.readdetectiveconan.com/file/mangapill/i/' + id + '.jpeg' : null)
    });
  }
  return list;
}

async function searchMangaPill(q, opts = {}) {
  const page = pg(opts);
  if (page > 1) return []; // MangaPill's search page parameter returns nothing for page 2+
  let query = clean(q, 120);
  let genre = opts.genre && PILL_GENRE_NAMES.has(opts.genre) ? opts.genre : '';
  if (opts.genre && !genre) query = query || opts.genre;
  let url;
  if (query || genre) {
    const params = new URLSearchParams();
    params.set('q', query); params.set('type', ''); params.set('status', '');
    if (genre) params.append('genre', genre);
    url = PILL.base + '/search?' + params.toString();
  } else {
    url = PILL.base + '/mangas/new';
  }
  const html = await webGet(url, PILL.base + '/', { label: PILL.label });
  return pillCards(html);
}

async function detailsMangaPill(book) {
  const path = String((book && book.path) || '');
  if (!/^https:\/\/mangapill\.com\/manga\/\d+\/[^/]+$/.test(path)) throw Error('MangaPill link not recognised');
  const html = await webGet(path, PILL.base + '/', { label: PILL.label });
  const $ = load(html);
  const title = clean($('h1').first().text()) || book.title || 'Untitled';
  let cover = null;
  $('img').each((_, img) => {
    if (cover) return;
    const src = $(img).attr('data-src') || $(img).attr('src') || '';
    if (/\/file\/mangapill\/i\//i.test(src)) cover = src;
  });
  const summary = clean($('div.mb-3 p').first().text() || $('p.text--secondary').first().text(), 4000);
  const genres = [], genreSeen = new Set();
  $('a[href*="genre="]').each((_, el) => {
    const g = clean($(el).text(), 40);
    if (!g || genreSeen.has(g.toLowerCase())) return;
    genreSeen.add(g.toLowerCase());
    genres.push(g);
  });
  const seen = new Set(), chapters = [];
  $('a[href^="/chapters/"]').each((_, el) => {
    const href = $(el).attr('href') || '';
    if (!href || seen.has(href)) return;
    seen.add(href);
    const t = clean($(el).text(), 160) || clean($(el).attr('title') || '', 160) || ('Chapter ' + (chapters.length + 1));
    chapters.push({ title: t, path: PILL.base + href });
  });
  // The page lists the newest chapter first; sort by chapter number so readers start at chapter 1.
  const num = (c) => {
    const m = String(c.title).match(/chapter\s*([\d.]+)/i) || String(c.path).match(/chapter-([\d.]+)/i);
    return m ? parseFloat(m[1]) : NaN;
  };
  chapters.sort((a, b) => {
    const x = num(a), y = num(b);
    return isFinite(x) && isFinite(y) ? x - y : 0;
  });
  if (!chapters.length) throw Error('No readable chapters on MangaPill for this title.');
  return { ...book, p: 'MangaPill', path, title, summary: summary || book.summary || '', cover: cover || book.cover || null, tags: genres.length ? genres.slice(0, 10) : book.tags, chapters };
}

async function pagesMangaPill(chapter) {
  const path = String((chapter && chapter.path) || '');
  if (!/^https:\/\/mangapill\.com\/chapters\//.test(path)) throw Error('MangaPill chapter link not recognised');
  const html = await webGet(path, PILL.base + '/', { label: PILL.label });
  const $ = load(html);
  const seen = new Set(), pages = [];
  $('img').each((_, img) => {
    let src = ($(img).attr('data-src') || $(img).attr('src') || '').trim();
    if (src.startsWith('//')) src = 'https:' + src;
    if (!/^https?:\/\/cdn\.readdetectiveconan\.com\/file\/mangap\//i.test(src)) return;
    if (seen.has(src)) return;
    seen.add(src);
    pages.push(src);
  });
  if (!pages.length) throw Error('This chapter has no readable pages on MangaPill.');
  return { hash: '', pages, saver: [] };
}

/* ---------------------------------------------------------------- MangaKatana */

const KATANA = { label: 'MangaKatana', base: 'https://mangakatana.com', host: 'mangakatana.com' };
const KATANA_IMG = /(^|\.)mangakatana\.com$/i;

function katanaCards(html) {
  const $ = load(html);
  const out = new Map();
  $('div.item').each((_, el) => {
    const a = $(el).find('h3.title a[href]').first();
    const href = a.attr('href') || '';
    if (!/\/manga\/[^/]+\.\d+\/?$/.test(href)) return;
    const abs = absJoin(KATANA.base, href);
    if (out.has(abs)) return;
    let cover = null;
    const img = $(el).find('img').first();
    if (img.length) {
      const src = img.attr('lazy-src') || img.attr('src') || img.attr('data-src') || '';
      if (src) cover = absJoin(KATANA.base, src);
    }
    out.set(abs, { p: 'MangaKatana', path: abs, title: clean(a.text(), 140) || 'Untitled', cover });
  });
  return [...out.values()];
}

async function searchMangaKatana(q, opts = {}) {
  const page = pg(opts);
  const query = clean(q, 120);
  const genre = opts.genre ? slugGenre(opts.genre) : '';
  let url;
  if (genre) {
    // /genre/<slug> and /genre/<slug>/page/N
    url = KATANA.base + '/genre/' + genre + (page > 1 ? '/page/' + page : '');
  } else if (query) {
    const params = new URLSearchParams({ search: query, search_by: 'm_name' });
    url = KATANA.base + (page > 1 ? '/page/' + page : '/') + '?' + params.toString();
  } else {
    url = KATANA.base + '/' + (page > 1 ? 'page/' + page + '/' : '');
  }
  const html = await webGet(url, KATANA.base + '/', { label: KATANA.label });
  return katanaCards(html);
}

async function detailsMangaKatana(book) {
  const path = String((book && book.path) || '');
  if (!/^https:\/\/mangakatana\.com\/manga\/[^/]+\.\d+\/?$/.test(path)) throw Error('MangaKatana link not recognised');
  const html = await webGet(path, KATANA.base + '/', { label: KATANA.label });
  const $ = load(html);
  const title = clean($('h1.heading').first().text()) || clean($('h1').first().text()) || book.title || 'Untitled';
  let cover = null;
  $('img').each((_, img) => {
    if (cover) return;
    const src = $(img).attr('lazy-src') || $(img).attr('src') || '';
    if (/\/imgs\/cover\//i.test(src)) cover = absJoin(KATANA.base, src);
  });
  const summary = clean($('div.summary p').first().text() || $('meta[name="description"]').attr('content') || '', 4000).replace(/^Summary:\s*/i, '');
  const author = $('.authors a.author').map((_, el) => clean($(el).text(), 60)).get().filter(Boolean).join(', ');
  const status = clean($('.value.status').first().text(), 20).toLowerCase();
  const tags = $('.genres a').map((_, el) => clean($(el).text(), 40)).get().filter(Boolean).slice(0, 8);
  const seen = new Set(), chapters = [];
  $('table.uk-table .chapter a[href]').each((_, el) => {
    const href = $(el).attr('href') || '';
    const m = href.match(/\/c(\d+(?:\.\d+)?)\/?$/);
    if (!m) return;
    const abs = absJoin(KATANA.base, href);
    if (seen.has(abs)) return;
    seen.add(abs);
    chapters.push({ title: clean($(el).text(), 160) || ('Chapter ' + m[1]), path: abs, num: m[1] });
  });
  // Newest chapter is first on the page.
  if (chapters.length && chapters.every((c) => /^\d+(\.\d+)?$/.test(c.num))) chapters.sort((a, b) => parseFloat(a.num) - parseFloat(b.num));
  else chapters.reverse();
  if (!chapters.length) throw Error('No readable chapters on MangaKatana for this title.');
  return {
    ...book, p: 'MangaKatana', path, title,
    author: author || book.author || '',
    summary: summary || book.summary || '',
    cover: cover || book.cover || null,
    status: status || book.status || '',
    tags: tags.length ? tags : book.tags,
    chapters
  };
}

async function pagesMangaKatana(chapter) {
  const path = String((chapter && chapter.path) || '');
  if (!/^https:\/\/mangakatana\.com\/manga\/[^/]+\/c[\d.]+\/?$/.test(path)) throw Error('MangaKatana chapter link not recognised');
  const html = await webGet(path, KATANA.base + '/', { label: KATANA.label });
  // The page image list is a JS array: thzq=['https://i1.mangakatana.com/token/.../0.jpg', ...]
  const m = html.match(/thzq\s*=\s*(\[[\s\S]*?\])/);
  const pages = [];
  if (m) {
    const re = /'(https?:\/\/[^']+)'/g;
    let x;
    while ((x = re.exec(m[1]))) pages.push(x[1].replace(/&amp;/g, '&'));
  }
  if (!pages.length) throw Error('This chapter has no readable pages on MangaKatana.');
  return { hash: '', pages, saver: [] };
}

/* ---------------------------------------------------------------- Manga Livre (Portuguese) */

const LIVRE = { label: 'Manga Livre', base: 'https://mangalivre.to', host: 'mangalivre.to' };
const LIVRE_IMG = /(^|\.)mangalivre\.to$/i;

function livreCards(html) {
  const $ = load(html);
  const out = new Map();
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href') || '';
    const m = href.match(/^https?:\/\/mangalivre\.to\/manga\/([^/?#]+)\/?$/);
    if (!m) return;
    const abs = LIVRE.base + '/manga/' + m[1] + '/';
    let item = out.get(abs);
    if (!item) { item = { path: abs, title: clean($(el).text(), 140), cover: null }; out.set(abs, item); }
    else if (!item.title) item.title = clean($(el).text(), 140);
    const img = $(el).find('img').first();
    if (img.length && !item.cover) {
      const src = img.attr('data-src') || img.attr('src') || img.attr('data-lazy-src') || '';
      if (src) item.cover = absJoin(LIVRE.base, src);
      const alt = clean(img.attr('alt') || '', 140);
      if (alt && (!item.title || item.title.length < 3)) item.title = alt;
    }
  });
  const list = [];
  for (const it of out.values()) {
    let title = it.title;
    // Anchors around covers have no text; use the image alt text or a readable version of the slug.
    if (!title || /^https?:/.test(title)) title = (it.path.match(/\/manga\/([^/]+)\/$/) || [])[1] || '';
    if (title && /^[a-z0-9-]+$/.test(title)) title = title.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    if (title) list.push({ p: 'Manga Livre', path: it.path, title, cover: it.cover });
  }
  return list;
}

async function searchMangaLivre(q, opts = {}) {
  const page = pg(opts);
  let query = clean(q, 120);
  const genre = opts.genre ? LIVRE_GENRES[opts.genre] || '' : '';
  if (opts.genre && !genre) query = query || opts.genre;
  let url;
  if (genre) {
    // /genero/<slug>/ and /genero/<slug>/page/N
    url = LIVRE.base + '/genero/' + genre + '/' + (page > 1 ? 'page/' + page + '/' : '');
  } else if (query) {
    url = LIVRE.base + (page > 1 ? '/page/' + page + '/' : '/') + '?s=' + encodeURIComponent(query) + '&post_type=wp-manga';
  } else {
    url = LIVRE.base + '/manga/' + (page > 1 ? 'page/' + page + '/' : '') + '?m_orderby=views';
  }
  const html = await webGet(url, LIVRE.base + '/', { label: LIVRE.label });
  return livreCards(html);
}

async function detailsMangaLivre(book) {
  const path = String((book && book.path) || '');
  if (!/^https:\/\/mangalivre\.to\/manga\/[^/]+\/?$/.test(path)) throw Error('Manga Livre link not recognised');
  const html = await webGet(path, LIVRE.base + '/', { label: LIVRE.label });
  const $ = load(html);
  const title = clean($('h1').first().text()) || book.title || 'Untitled';
  let cover = null;
  const cimg = $('.summary_image img').first();
  if (cimg.length) cover = cimg.attr('data-src') || cimg.attr('src') || null;
  const summary = clean($('.summary__content').first().text(), 4000);
  const base = path.replace(/\/+$/, '');
  const seen = new Set(), chapters = [];
  $('a[href*="/capitulo-"]').each((_, el) => {
    const href = $(el).attr('href') || '';
    const abs = absJoin(LIVRE.base, href).replace(/\/+$/, '') + '/';
    if (!abs.startsWith(base + '/capitulo-')) return;
    if (seen.has(abs)) return;
    const m = abs.match(/\/capitulo-(\d+(?:-\d+)?)\/?$/);
    if (!m) return;
    seen.add(abs);
    const n = m[1].replace('-', '.');
    chapters.push({ title: 'Capítulo ' + n, path: abs, num: n });
  });
  chapters.sort((a, b) => parseFloat(a.num) - parseFloat(b.num));
  if (!chapters.length) throw Error('No readable chapters on Manga Livre for this title.');
  const genres = [];
  $('.genres-content a, .manga-genres a').each((_, el) => { const g = clean($(el).text(), 40); if (g) genres.push(g); });
  return {
    ...book,
    p: 'Manga Livre',
    path: base + '/',
    title,
    summary: summary || book.summary || '',
    cover: cover || book.cover || null,
    tags: genres.length ? genres.slice(0, 8) : book.tags,
    chapters
  };
}

async function pagesMangaLivre(chapter) {
  const path = String((chapter && chapter.path) || '');
  if (!/^https:\/\/mangalivre\.to\/manga\/[^/]+\/capitulo-/.test(path)) throw Error('Manga Livre chapter link not recognised');
  const html = await webGet(path, LIVRE.base + '/', { label: LIVRE.label });
  const $ = load(html);
  const seen = new Set(), pages = [];
  $('img').each((_, img) => {
    let src = ($(img).attr('data-src') || $(img).attr('data-lazy-src') || $(img).attr('src') || '').trim();
    if (src.startsWith('//')) src = 'https:' + src;
    if (!/\/wp-content\/uploads\/WP-manga\/data\//i.test(src)) return;
    if (seen.has(src)) return;
    seen.add(src);
    pages.push(src);
  });
  if (!pages.length) throw Error('This chapter has no readable pages on Manga Livre.');
  return { hash: '', pages, saver: [] };
}

/* ---------------------------------------------------------------- MangaNato (the old MangaNelo catalogue) */
// Modelled on the keiyoushi "MangaBox" extension: saiayanmanga.com is the current home (modern
// layout), manganato.gg is the older "legacy" layout. Slugs, the chapter API and the image hosts
// are shared, so a title found on one mirror can be read on the other.

const NATO = { label: 'MangaNato', primary: 'https://www.saiyanmanga.com', legacy: 'https://www.manganato.gg' };
// Storage hosts seen so far; more are added automatically when a chapter page lists its CDNs.
const NATO_IMG = /(^|\.)(2xstorage\.com|waitst\.com)$/i;
const natoCdnHosts = new Set(['img-r1.2xstorage.com', 'img-r2.2xstorage.com', 'imgs-2.2xstorage.com', 'storage.waitst.com', 'storage4.waitst.com']);

const natoSlug = (href) => {
  const m = String(href || '').match(/^(?:https?:\/\/(?:www\.)?(?:saiyanmanga\.com|manganato\.gg))?\/manga\/([a-z0-9-]+)\/?(?:[?#].*)?$/i);
  return m ? m[1] : '';
};
// Which mirror a book/chapter URL belongs to (legacy = manganato.gg, otherwise the modern primary).
const natoBaseOf = (url, fallback) => {
  try {
    const h = new URL(url).hostname.toLowerCase();
    if (h === 'manganato.gg' || h.endsWith('.manganato.gg')) return NATO.legacy;
    if (h === 'saiyanmanga.com' || h.endsWith('.saiyanmanga.com')) return NATO.primary;
  } catch { /* ignore */ }
  return fallback || NATO.primary;
};
const natoCover = (slug) => 'https://img-r1.2xstorage.com/thumb/' + slug + '.webp';
const natoPath = (slug, base) => (base || NATO.primary) + '/manga/' + slug;
const natoTitleFromSlug = (slug) => slug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

// The legacy search path uses the same normalisation as the site's own JS: lowercase, accents and
// đ folded, everything that is not a letter/digit becomes an underscore, repeats collapsed.
function natoNormalizeQuery(q) {
  return String(q || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

// The small absolute()/hrefOf() helpers keep cheerio calls readable.
function hrefOf($, el) { return $(el).attr('href') || ''; }
function absolute(href, base) { return /^https?:\/\//i.test(href) ? href : (base || NATO.primary) + (String(href).startsWith('/') ? '' : '/') + href; }

// Read a JS array of strings from a script: cdns = ["https://…","https://…"]
function natoJsArray(script, name) {
  const m = String(script || '').match(new RegExp(name + '\\s*=\\s*\\[([^\\]]*)\\]'));
  if (!m) return [];
  return m[1].split(',')
    .map((s) => s.trim().replace(/^["']|["']$/g, '').replace(/\\\//g, '/').replace(/\/+$/, '').trim())
    .filter(Boolean);
}

function natoCards(html, base) {
  const $ = load(html);
  const out = new Map();
  const touch = (slug) => {
    if (!out.has(slug)) out.set(slug, { p: 'MangaNato', path: natoPath(slug, base), title: '', cover: null });
    return out.get(slug);
  };
  $('a[href*="/manga/"]').each((_, el) => {
    const slug = natoSlug(absolute(hrefOf($, el), base));
    if (!slug) return;
    const item = touch(slug);
    let title = clean($(el).attr('title') || '', 140) || clean($(el).text(), 140);
    // Cards also contain "Read Title" and chapter links; use a readable title either way.
    title = title.replace(/^read\s+/i, '').replace(/\s+chapter\s+[\d.]+$/i, '').trim();
    if (title && /^chapter\s/i.test(title)) title = '';
    if (title && !item.title) item.title = title;
  });
  // On the cards the cover image sits beside the title link (inside the same card), not inside
  // the anchor, and its file name is not always the slug — so read it from the card itself.
  $('img').each((_, img) => {
    let src = ($(img).attr('data-src') || $(img).attr('src') || '').trim();
    if (src.startsWith('//')) src = 'https:' + src;
    if (!/^https?:\/\//i.test(src) || /default_nato|\/logo|avatar|icon|banner/i.test(src)) return;
    let slug = '';
    const thumb = src.match(/\/thumb\/([a-z0-9-]+)\.(?:webp|jpe?g|png)/i);
    if (thumb && out.has(thumb[1])) slug = thumb[1];
    if (!slug) {
      const card = $(img).closest('div.group, div.item, li, article, .story-item, .search-story-item, [class*="item"]');
      const scope = card.length ? card : $(img).parent();
      scope.find('a[href*="/manga/"]').each((__, a) => { if (!slug) slug = natoSlug(absolute(hrefOf($, a), base)); });
    }
    if (slug && out.has(slug) && !out.get(slug).cover) out.get(slug).cover = src;
  });
  const list = [];
  for (const [slug, it] of out) {
    if (!it.title) it.title = natoTitleFromSlug(slug);
    if (!it.cover) it.cover = natoCover(slug);
    list.push(it);
  }
  return list;
}

// Run a function against one mirror, then the other if the first fails (unreachable or bot check).
async function natoTryMirrors(preferred, fn) {
  const bases = preferred === NATO.legacy ? [NATO.legacy, NATO.primary] : [NATO.primary, NATO.legacy];
  let lastErr = null;
  for (const base of bases) {
    try { return await fn(base); }
    catch (e) { lastErr = e; }
  }
  throw lastErr || Error(NATO.label + ' could not be reached.');
}

async function searchMangaNato(q, opts = {}) {
  const page = pg(opts);
  let query = clean(q, 120);
  const genre = opts.genre ? NATO_GENRES[opts.genre] || '' : '';
  if (opts.genre && !genre) query = query || opts.genre;
  if (genre) {
    // Genre pages on the current site (24 per page), falling back to the legacy mirror.
    const list = await natoTryMirrors(NATO.primary, async (base) => {
      const html = await webGet(base + '/genre/' + genre + '?page=' + page, base + '/', { label: NATO.label });
      return natoCards(html, base);
    });
    return list;
  }
  if (!query) {
    // Modern site lists "hot" titles page by page; the legacy mirror's front page is its popular list.
    const list = await natoTryMirrors(NATO.primary, async (base) => {
      const path = base === NATO.legacy
        ? (page > 1 ? '/genre/all?type=latest&state=all&page=' + page : '/')
        : '/manga-list/hot-manga?page=' + page;
      const html = await webGet(base + path, base + '/', { label: NATO.label });
      return natoCards(html, base);
    });
    return list;
  }
  const list = await natoTryMirrors(NATO.primary, async (base) => {
    const path = base === NATO.legacy
      ? '/search/story/' + encodeURIComponent(natoNormalizeQuery(query)) + (page > 1 ? '?page=' + page : '')
      : '/search?q=' + encodeURIComponent(query) + '&page=' + page;
    const html = await webGet(base + path, base + '/', { label: NATO.label });
    return natoCards(html, base);
  });
  return list;
}

async function detailsMangaNato(book) {
  const raw = String((book && book.path) || '').replace(/\/+$/, '');
  const slug = natoSlug(raw);
  if (!slug) throw Error('MangaNato link not recognised');
  const preferred = natoBaseOf(raw, NATO.primary);

  const page = await natoTryMirrors(preferred, async (base) => {
    const path = natoPath(slug, base);
    const html = await webGet(path, base + '/', { label: NATO.label });
    const $page = load(html);
    // A mirror that answers with neither a title nor a chapter list is not usable for this slug.
    if (!$page('h1').length && !$page('a[href*="/chapter-"]').length) throw Error('MangaNato mirror has no page for this title.');
    return { base, path, html };
  });
  const { base, path, html } = page;
  const $ = load(html);
  const title = clean($('h1').first().text()) || book.title || 'Untitled';
  const cover = $('meta[property="og:image"]').attr('content') || book.cover || natoCover(slug);

  // Author and status: modern layout puts them in <aside> "Author / Status" label pairs, the legacy
  // layout in a stack of "Label: value" rows.
  let author = '', status = '';
  $('aside span').each((_, el) => {
    const label = clean($(el).text(), 30).toLowerCase();
    const value = clean($(el).next().text(), 160);
    if (!value) return;
    if (/^author/.test(label) && !author) author = value;
    if (/^status/.test(label) && !status) status = value;
  });
  const info = {};
  $('.info-wrap > div').each((_, el) => {
    const label = clean($(el).find('p').first().text(), 40).replace(/:$/, '').toLowerCase();
    if (!label) return;
    const value = clean($(el).text().replace(/^\s*[^:]*:\s*/, ''), 200);
    if (value) info[label] = value;
  });
  author = author || info['author(s)'] || info['author'] || book.author || '';
  status = status || info['status'] || book.status || '';

  const desc = clean($('div.prose-summary, #noidungm, #panel-story-info-description, #contentBox, .story-description, .panel-story-info-description, [class*="story-description"], [class*="manga-description"]').first().text(), 4000);
  const summary = desc || clean($('meta[name="description"]').attr('content') || '', 1500) || book.summary || '';

  // Genres: modern pages list them beside the title, legacy pages in .genres-wrap / .genre-list.
  const genres = [], genreSeen = new Set();
  $('.genres-wrap a, .genre-list a, a[href*="/genre/"]').each((_, el) => {
    const g = clean($(el).text(), 40);
    if (!g || g.length > 30 || /^(all|completed|ongoing|latest|newest)$/i.test(g) || genreSeen.has(g.toLowerCase())) return;
    genreSeen.add(g.toLowerCase());
    genres.push(g);
  });

  let chapters = [];
  const seen = new Set();
  let chapterBase = base;
  const push = (chapterSlug, name, num) => {
    const cs = clean(chapterSlug, 80);
    if (!cs || seen.has(cs)) return;
    seen.add(cs);
    chapters.push({ title: clean(name, 160) || ('Chapter ' + cs.replace(/^chapter-/, '')), path: natoPath(slug, chapterBase) + '/' + cs, num });
  };
  // The chapter API is shared by both mirrors and ?limit=-1 returns the whole list in one call.
  try {
    const text = await natoTryMirrors(base, async (apiBase) => {
      const t = await webGet(apiBase + '/api/manga/' + slug + '/chapters?limit=-1', natoPath(slug, apiBase), { label: NATO.label, accept: 'application/json, text/plain, */*' });
      const j = JSON.parse(t);
      const list = Array.isArray(j && j.data && j.data.chapters) ? j.data.chapters : [];
      if (!list.length) throw Error('empty chapter list');
      chapterBase = apiBase;
      return list;
    });
    for (const c of text) {
      const cs = clean(c && c.chapter_slug, 80);
      const n = Number(c && c.chapter_num);
      push(cs, c && c.chapter_name, isFinite(n) ? n : NaN);
    }
  } catch { /* the chapter links in the page are the fallback */ }
  if (!chapters.length) {
    const prefix = natoPath(slug, base) + '/';
    $('a[href*="/chapter-"]').each((_, el) => {
      const href = absolute(hrefOf($, el), base).replace(/\/+$/, '');
      if (!href.startsWith(prefix)) return;
      const cs = href.slice(prefix.length);
      const m = cs.match(/^chapter-(\d+(?:\.\d+)?)$/);
      push(cs, '', m ? parseFloat(m[1]) : NaN);
    });
  }
  if (chapters.some((c) => isFinite(c.num))) chapters.sort((a, b) => (isFinite(a.num) && isFinite(b.num) ? a.num - b.num : 0));
  if (!chapters.length) throw Error('No readable chapters on MangaNato for this title.');

  return {
    ...book,
    p: 'MangaNato',
    path,
    title,
    author,
    status: status.toLowerCase(),
    summary,
    cover,
    tags: genres.length ? genres.slice(0, 10) : book.tags,
    chapters
  };
}

// Pick a CDN that actually serves the first page, so a dead mirror host does not blank the chapter.
async function natoPickCdn(bases, firstPath, referer) {
  const list = bases.map((b) => String(b).replace(/\/+$/, '')).filter((b) => /^https?:\/\//i.test(b));
  for (const b of list) {
    try { natoCdnHosts.add(new URL(b).hostname.toLowerCase()); } catch { /* ignore */ }
  }
  const first = String(firstPath || '').replace(/^\/+/, '');
  if (!first) return list[0] || '';
  for (const b of list) {
    const test = b + '/' + first;
    let ok = false;
    try {
      const r = await fetchImpl(test, {
        redirect: 'follow',
        signal: AbortSignal.timeout(12000),
        headers: { 'User-Agent': WEB_UA, 'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8', 'Referer': referer }
      });
      ok = r.ok;
      r.body?.cancel?.().catch(() => {});
    } catch { ok = false; }
    if (ok) return b;
  }
  return list[0] || '';
}

async function pagesMangaNato(chapter) {
  const path = String((chapter && chapter.path) || '').replace(/\/+$/, '');
  const link = path.match(/^https?:\/\/(?:www\.)?(?:saiyanmanga\.com|manganato\.gg)\/manga\/([a-z0-9-]+)\/(chapter-[^/?#]+)\/?$/i);
  if (!link) throw Error('MangaNato chapter link not recognised');
  const slug = link[1], chapterSlug = link[2];
  // Both mirrors use the same slug/chapter slugs, so if one is unavailable the other can serve it.
  const html = await natoTryMirrors(natoBaseOf(path, NATO.primary), async (base) => {
    const page = await webGet(natoPath(slug, base) + '/' + chapterSlug, base + '/', { label: NATO.label });
    if (!/container-chapter-reader|chapterImages|data-page|chapter-/i.test(page)) throw Error('MangaNato mirror has no page for this chapter.');
    return page;
  });
  const $ = load(html);
  const referer = NATO.primary + '/';
  const seen = new Set(), pages = [];
  const add = (raw) => {
    let src = String(raw || '').trim();
    if (src.startsWith('//')) src = 'https:' + src;
    if (!/^https?:\/\//i.test(src) || /\/thumb\//i.test(src)) return; // covers, not chapter pages
    if (seen.has(src)) return;
    seen.add(src);
    pages.push(src);
  };

  // 1. Modern layout: one <div data-page="N"> wrapper per page image.
  $('div[data-page] > img').each((_, el) => add($(el).attr('data-src') || $(el).attr('src')));
  // 2. Script layout: chapterImages = ["path/1.webp", ...] served from any of cdns = [...] (plus backupImage).
  if (!pages.length) {
    const scripts = $('script').map((_, el) => $(el).html() || '').get().join('\n');
    const cdns = natoJsArray(scripts, 'cdns');
    const backups = natoJsArray(scripts, 'backupImage');
    const images = natoJsArray(scripts, 'chapterImages');
    if (images.length && (cdns.length || backups.length)) {
      const chosen = await natoPickCdn([...cdns, ...backups], images[0], referer);
      if (chosen) for (const img of images) add(chosen + '/' + String(img).replace(/^\/+/, ''));
    }
  }
  // 3. Legacy layout: the reader container (or, as a last resort, any page-looking image on the page).
  if (!pages.length) {
    const take = (img) => {
      const src = ($(img).attr('data-src') || $(img).attr('src') || '').trim();
      const host = (() => { try { return new URL(src.startsWith('//') ? 'https:' + src : src).hostname.toLowerCase(); } catch { return ''; } })();
      if (!host || !(NATO_IMG.test(host) || [...natoCdnHosts].some((h) => host === h || host.endsWith('.' + h)))) return;
      add(src);
    };
    $('div.container-chapter-reader > img').each((_, el) => take($(el)));
    if (!pages.length) $('.container-chapter-reader img').each((_, el) => take($(el)));
  }
  if (!pages.length) throw Error('This chapter has no readable pages on MangaNato.');
  return { hash: '', pages, saver: [] };
}

// Page images are only fetched from MangaNato's storage/CDN hosts, with the primary site as Referer
// (both storage servers answer 403 without a matching Referer).
async function imageMangaNato(url) {
  let host = '';
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return null;
    host = u.hostname.toLowerCase();
  } catch { return null; }
  const ok = NATO_IMG.test(host) || [...natoCdnHosts].some((h) => host === h || host.endsWith('.' + h));
  if (!ok) return null;
  const exact = new RegExp('^' + host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$');
  // The storage servers accept either mirror as Referer, so if one is refused the other is tried.
  return (await webImage(url, exact, NATO.primary + '/')) || webImage(url, exact, NATO.legacy + '/');
}

/* ---------------------------------------------------------------- shared API */

const ADAPTERS = {
  MangaDex: { search: (q, o) => searchMangaDex(q, o), details: (b) => detailsMangaDex(b), pages: (c) => pagesMangaDex(c), image: (u) => imageMangaDex(u) },
  MangaNato: { search: (q, o) => searchMangaNato(q, o), details: (b) => detailsMangaNato(b), pages: (c) => pagesMangaNato(c), image: (u) => imageMangaNato(u) },
  'Asura Scans': { search: (q, o) => searchAsura(q, o), details: (b) => detailsAsura(b), pages: (c) => pagesAsura(c), image: (u) => webImage(u, ASURA_IMG, ASURA.base + '/') },
  MangaPill: { search: (q, o) => searchMangaPill(q, o), details: (b) => detailsMangaPill(b), pages: (c) => pagesMangaPill(c), image: (u) => webImage(u, PILL_IMG, PILL.base + '/') },
  MangaKatana: { search: (q, o) => searchMangaKatana(q, o), details: (b) => detailsMangaKatana(b), pages: (c) => pagesMangaKatana(c), image: (u) => webImage(u, KATANA_IMG, KATANA.base + '/') },
  'Manga Livre': { search: (q, o) => searchMangaLivre(q, o), details: (b) => detailsMangaLivre(b), pages: (c) => pagesMangaLivre(c), image: (u) => webImage(u, LIVRE_IMG, LIVRE.base + '/') }
};

function adapter(p) {
  const a = ADAPTERS[p];
  if (!a) throw Error('Unknown manga source: ' + p);
  return a;
}

// search(p, q, opts): q may be empty to browse the source's popular list.
// opts.page (1-based) asks for the next batch; opts.genre is a canonical genre name from GENRES.
// A query that is itself a genre word ("romance") is treated as a genre search.
async function search(p, q, opts) {
  const o = { page: pg(opts), genre: '' };
  const wanted = opts && opts.genre ? (genreOf(opts.genre) || String(opts.genre)) : '';
  if (wanted) o.genre = wanted;
  let query = q;
  if (!o.genre && q) {
    const g = genreOf(q);
    if (g) { o.genre = g; query = ''; }
  }
  return adapter(p).search(query, o);
}

async function details(book) {
  if (!book || !book.p) throw Error('Missing source');
  return adapter(book.p).details(book);
}

async function pages(p, chapter) {
  return adapter(p).pages(chapter);
}

async function image(p, url) {
  return adapter(p).image(url);
}

function providerIcon(p) {
  return Object.prototype.hasOwnProperty.call(providers, p) ? 'https://www.google.com/s2/favicons?sz=64&domain=' + providers[p].host : null;
}

// Host used as the Referer when the main process downloads a cover for this source.
function hostFor(p) {
  return (providers[p] && providers[p].host) || '';
}

// All hosts of a source that may need to open the site's own "verify you are human" window.
function verifyHosts(p) {
  const info = providers[p];
  if (!info) return [];
  return Array.isArray(info.hosts) ? info.hosts.slice() : (info.host ? [info.host] : []);
}

// Cover images for the HTML sites need the same browser user agent as their pages.
// MangaDex stays on the honest desktop reader agent.
function userAgentFor(p) {
  return p === 'MangaDex' ? MD_UA : WEB_UA;
}

function sources() {
  return Object.keys(providers);
}

module.exports = { providers, sources, GENRES, genreOf, search, details, pages, image, providerIcon, hostFor, verifyHosts, userAgentFor, setFetch, UA: MD_UA };
