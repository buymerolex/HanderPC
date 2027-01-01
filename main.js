const { app, BrowserWindow, Menu, ipcMain, dialog, nativeTheme, session, shell } = require('electron');
const path = require('path');
const fs = require('fs');

// The app is dark only, whatever Windows is set to.
nativeTheme.themeSource = 'dark';

const BG = '#080D0F';

// This build keeps its own profile folder (library, settings, logins) so it can be tried next to
// the existing Hander without touching that app's saved novels or downloads.
try { app.setPath('userData', path.join(app.getPath('appData'), 'HanderNext')); } catch { /* ignore */ }

function createWindow() {
  const win = new BrowserWindow({
    width: 1120,
    height: 780,
    minWidth: 780,
    minHeight: 560,
    backgroundColor: BG,
    title: 'Hander',
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: BG, symbolColor: '#E5DDC9', height: 52 },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false // keep reading aloud when minimised
    }
  });

  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWin = win;
  win.on('closed', () => { if (mainWin === win) mainWin = null; });
}
let mainWin = null;

Menu.setApplicationMenu(null);

// Only one window may use the profile at a time. Two instances fighting over the same
// cache/IndexedDB folder cause "Access is denied" cache errors and failed storage opens.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    // Pages, the "verify you are human" window and the Turnstile iframe inside it must all report
    // the same browser identity. Electron's own default user agent is left untouched everywhere: a
    // cross-site iframe takes its agent from app.userAgentFallback, so claiming plain Chrome on the
    // page alone makes Cloudflare's checkbox spin and come back forever. Only plain Node requests
    // (cover images, the MangaDex API) name their own agent.
    try {
      novels.setCookieReader((url, name) =>
        session.defaultSession.cookies.get({ url, name })
          .then((list) => (list[0] && list[0].value) || '')
          .catch(() => ''));
    } catch { /* ignore */ }
    novels.setFetch(providerFetch);
    // Manga pages ride the same browser session as novels, so the user's "verify you are human"
    // clearance is reused there too. Image downloads and the MangaDex API keep Node's plain fetch:
    // Chromium's fetch drops the Referer header that image CDNs expect, and those CDNs have no check.
    manga.setFetch((url, init) => {
      const h = (init && init.headers) || {};
      const accept = String(h.Accept || h.accept || '');
      if (/^image\//i.test(accept) || isMangaDexUrl(url)) return fetch(url, init);
      return providerFetch(url, init);
    });
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => app.quit());
}

// ---------------------------------------------------------------- IPC

ipcMain.handle('pick-folder', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(win, {
    title: 'Select your library folder (saved novels and manga go here)',
    properties: ['openDirectory']
  });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('list-pdfs', async (_e, folder) => {
  try {
    const names = await fs.promises.readdir(folder);
    const books = [];
    for (const n of names) {
      if (!/\.pdf$/i.test(n)) continue;
      const p = path.join(folder, n);
      const st = await fs.promises.stat(p);
      if (!st.isFile()) continue;
      books.push({
        path: p,
        title: n.replace(/\.pdf$/i, ''),
        size: st.size,
        mtime: Math.floor(st.mtimeMs)
      });
    }
    books.sort((a, b) =>
      a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' })
    );
    return {
      ok: true,
      folder: path.basename(path.normalize(folder)) || folder,
      books
    };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle('read-file', async (_e, filePath) => {
  if (typeof filePath !== 'string' || !/\.pdf$/i.test(filePath)) {
    throw new Error('Not a PDF file');
  }
  return fs.promises.readFile(filePath);
});

const novels = require('./providers')
const manga = require('./manga-providers')
const epub = require('./epub')
const discord = require('./rpc')
const { zipSync, strToU8 } = require('fflate')

// ---------------------------------------------------------------- Discord Rich Presence
// "Reading <novel> / Chapter N" with the cover, shown through the local Discord desktop app.
// The Application ID is public and comes from the renderer's Settings; no secret is involved.
let rpcClient = null;
let rpcClientId = '';

function rpcConfigure(clientId, enabled) {
  const id = String(clientId || '').trim();
  if (!enabled) {
    if (rpcClient) { rpcClient.destroy(); rpcClient = null; rpcClientId = ''; }
    return 'off';
  }
  if (!id || !/^\d{17,20}$/.test(id)) {
    if (rpcClient) { rpcClient.destroy(); rpcClient = null; rpcClientId = ''; }
    return id ? 'invalid-id' : 'none';
  }
  if (rpcClient && rpcClientId === id) return rpcClient.status;
  if (rpcClient) rpcClient.destroy();
  rpcClientId = id;
  rpcClient = discord.createRpc(id);
  rpcClient.connect(); // probe Discord now so Settings can show Connected / Waiting
  return rpcClient.status;
}

ipcMain.handle('rpc', async (_, action, ...args) => {
  try {
    if (action === 'config') return rpcConfigure(args[0], args[1]);
    if (!rpcClient) return 'off';
    if (action === 'activity') { rpcClient.setActivity(discord.buildActivity(args[0])); return rpcClient.status; }
    if (action === 'clear') { rpcClient.clear(); return rpcClient.status; }
    if (action === 'status') return rpcClient.status;
  } catch (e) {
    return 'error';
  }
  return 'off';
});

app.on('before-quit', () => { try { if (rpcClient) rpcClient.destroy(); } catch { /* ignore */ } });

// Provider and manga pages are fetched with Chromium's own network stack (the same one that loads
// a browser tab): requests carry the browser's TLS/HTTP fingerprint and share the app's cookie
// store. Sites that answer with a "verify you are human" page (Cloudflare) are not bypassed:
// when the user is searching or opening one provider (novel or manga), a small window opens on the
// exact page that was challenged so the user can pass the site's own check; the resulting clearance
// cookie in the browser session is then used for the retried request and for every later one.
// Hander never solves the check by itself.
const verifyAllowed = new Map(); // hostname -> in-flight requests allowed to open the check window
const verifying = new Map();     // origin -> Promise<boolean> (one window per site at a time)
const verifyFailed = new Map();  // origin -> time of the last unfinished check (avoid re-opening at once)
let verifyWin = null;

// host may be a single hostname or a list (sources with several mirrors, e.g. MangaNato).
function withVerify(host, fn) {
  const hosts = (Array.isArray(host) ? host : [host]).filter(Boolean);
  if (!hosts.length) return Promise.resolve().then(fn);
  for (const h of hosts) verifyAllowed.set(h, (verifyAllowed.get(h) || 0) + 1);
  return Promise.resolve().then(fn).finally(() => {
    for (const h of hosts) {
      const n = (verifyAllowed.get(h) || 1) - 1;
      if (n > 0) verifyAllowed.set(h, n); else verifyAllowed.delete(h);
    }
  });
}

// A source registered as "manganato.gg" also covers requests to "www.manganato.gg".
function verifyAllowedFor(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (!h) return false;
  for (const [host, n] of verifyAllowed) {
    if (n > 0 && (h === host || h.endsWith('.' + host) || host.endsWith('.' + h))) return true;
  }
  return false;
}

function tellRenderer(host, state) {
  try {
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('provider-check', { host, state });
  } catch { /* ignore */ }
}

function isMangaDexUrl(url) {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return h === 'mangadex.org' || h.endsWith('.mangadex.org') || h === 'mangadex.network' || h.endsWith('.mangadex.network');
  } catch { return false; }
}

// Checks run one at a time: an "All sources" search can ask several sites at once, and a single
// browser-check window at a time stays readable (each site still gets its own window when needed).
let verifyQueue = Promise.resolve();
function verifyHost(targetUrl) {
  const run = () => verifyHostNow(targetUrl);
  const p = verifyQueue.then(run, run);
  verifyQueue = p.then(() => {}, () => {});
  return p;
}

function verifyHostNow(targetUrl) {
  let origin = '', hostname = '';
  try {
    const u = new URL(targetUrl);
    origin = u.origin; hostname = u.hostname;
  } catch { return Promise.resolve(false); }
  const failedAt = verifyFailed.get(origin);
  if (failedAt && Date.now() - failedAt < 60000) return Promise.resolve(false);
  if (verifying.has(origin)) return verifying.get(origin);

  const ses = session.defaultSession;
  const hasClearance = () => ses.cookies.get({ url: origin + '/' })
    .then((list) => list.some((c) => c.name === 'cf_clearance' || /^__ddg/i.test(c.name))).catch(() => false);

  const task = new Promise((resolve) => {
    let done = false, win = null, poll = null, timer = null, reveal = null, settled = 0, shown = false;
    // The window starts hidden so a check that clears itself (most managed checks do, in a real
    // browser page) never pops up at all. If the site still wants the user after a few seconds, the
    // window appears without taking keyboard focus. Hander never ticks the box itself.
    const revealWin = () => {
      if (done || shown || !win || win.isDestroyed()) return;
      shown = true;
      try { win.showInactive(); } catch { try { win.show(); } catch { /* ignore */ } }
      tellRenderer(hostname, 'open');
    };
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(timer); clearTimeout(reveal); clearInterval(poll);
      if (ok) verifyFailed.delete(origin); else verifyFailed.set(origin, Date.now());
      const w = win;
      if (verifyWin === w) verifyWin = null;
      win = null;
      try { if (w && !w.isDestroyed()) w.close(); } catch { /* ignore */ }
      tellRenderer(hostname, ok ? 'passed' : 'failed');
      resolve(ok);
    };
    (async () => {
      // Already cleared (for example from an earlier visit): nothing to show.
      if (await hasClearance()) return finish(true);
      if (done) return;
      try {
        const w = new BrowserWindow({
          width: 920, height: 700, minWidth: 520, minHeight: 420, show: false,
          parent: mainWin || undefined,
          title: 'Hander — ' + hostname,
          backgroundColor: BG, autoHideMenuBar: true,
          webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false }
        });
        win = w; verifyWin = w;
        w.on('closed', () => finish(false));
        // Load the exact page that was challenged (not just the home page), so the clearance the
        // site hands out covers the request that was actually blocked.
        w.loadURL(targetUrl).catch(() => {});
      } catch { return finish(false); }
      tellRenderer(hostname, 'checking');
      reveal = setTimeout(revealWin, 8000);
      poll = setInterval(async () => {
        if (done || !win || win.isDestroyed()) return;
        // The check is passed when the site sets its clearance cookie, or when the window has
        // settled on the real page (some sites clear without a cookie we know by name).
        if (await hasClearance()) {
          await new Promise((r) => setTimeout(r, 700)); // let the site finish setting its cookies
          return finish(true);
        }
        try {
          if (win.webContents.isLoading() || win.webContents.getURL() === 'about:blank') { settled = 0; return; }
          const state = await win.webContents.executeJavaScript(
            "(() => { const t = (document.title || '').trim();" +
            " const busy = /^(Just a moment|Attention Required|Checking your browser|Please stand by|Verify you are human)/i.test(t)" +
            " || !!document.querySelector('iframe[src*=\"challenges.cloudflare.com\"], #challenge-stage, #challenge-running, #challenge-form, .cf-turnstile');" +
            " return document.readyState === 'complete' && !busy; })()", true);
          if (state) { settled += 1; if (settled >= 2) { await new Promise((r) => setTimeout(r, 500)); return finish(true); } }
          else settled = 0;
        } catch { settled = 0; }
      }, 900);
      timer = setTimeout(() => finish(false), 240000);
    })();
  }).finally(() => verifying.delete(origin));

  verifying.set(origin, task);
  return task;
}

function challengeResponse(r, text) {
  try {
    return new Response(text, { status: r.status, statusText: r.statusText, headers: { 'content-type': 'text/html; charset=utf-8' } });
  } catch { return r; }
}

function providerFetch(url, init = {}) {
  const fallback = () => fetch(url, init);
  let ses;
  try { ses = app.isReady() ? session.defaultSession : null; } catch { ses = null; }
  if (!ses) return fallback();
  const headers = { ...(init.headers || {}) };
  // Chromium manages cookies and the user agent itself. A manual User-Agent here would differ from
  // the native one the check window and its iframe report, which is what breaks the checkbox.
  for (const k of Object.keys(headers)) {
    const low = k.toLowerCase();
    if (low === 'cookie' || low === 'user-agent') delete headers[k];
  }
  // A manual redirect often comes back opaque from Chromium, so let Chromium follow redirects itself.
  const go = () => ses.fetch(url, { ...init, headers, redirect: 'follow', credentials: 'include' });

  const send = async (depth) => {
    const r = await go();
    if (depth < 1 && (r.status === 403 || r.status === 503)) {
      let hostname = '';
      try { hostname = new URL(url).hostname; } catch { /* ignore */ }
      if (verifyAllowedFor(hostname)) {
        let text = '';
        try { text = await r.clone().text(); } catch { /* ignore */ }
        const looks = /<title>\s*(?:Just a moment|Attention Required|Checking your browser)|cf-chl-|challenge-platform|cf-browser-verification|cf_chl_opt|__cf_chl/i
          .test(text.slice(0, 30000));
        if (looks) {
          r.body?.cancel?.().catch(() => {});
          // One check window, one automatic retry. If the retry is still challenged the caller gets
          // the challenge response (and shows its own message) instead of another popup.
          if (await verifyHost(url)) return send(depth + 1);
          return challengeResponse(r, text);
        }
      }
    }
    return r;
  };
  return send(0).catch(() => fallback());
}

// Cover images are downloaded here rather than in the renderer: the pages are loaded
// from file://, so a plain <img src> would send no usable Referer and some hosts refuse
// it. The image comes back as a data URL the renderer can cache in IndexedDB.
const COVER_UA = novels.UA;
const MAX_COVER = 2 * 1024 * 1024;
const coverCache = new Map(); // "provider|url" -> Promise<string|null>

function imageMime(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (buf.toString('latin1', 4, 8) === 'ftyp' && /^avi[fs]$/.test(buf.toString('latin1', 8, 12))) return 'image/avif';
  return null;
}

function fetchCover(url, provider) {
  let u;
  try { u = new URL(url); } catch { return Promise.resolve(null); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return Promise.resolve(null);
  const key = (provider || '') + '|' + u.href;
  if (coverCache.has(key)) return coverCache.get(key);

  const task = (async () => {
    try {
      const host = (novels.providers[provider] && novels.providers[provider][0]) || manga.hostFor(provider) || '';
      const mangaSite = (manga.providers && manga.providers[provider] && manga.providers[provider].site) || '';
      // MangaDex's hosts answer non-browser clients better when they introduce themselves honestly;
      // the HTML manga sites expect a normal browser agent. Novel providers keep COVER_UA.
      const ua = manga.hostFor(provider) ? manga.userAgentFor(provider) : COVER_UA;
      const r = await fetch(u.href, {
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
        headers: {
          'User-Agent': ua,
          'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          ...(host ? { Referer: (mangaSite || 'https://' + host) + '/' } : {})
        }
      });
      // Some hosts (readonlinefreebook) answer 500 while still sending the real image,
      // so trust the bytes rather than the status code.
      const reader = r.body && r.body.getReader();
      if (!reader) return null;
      const chunks = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > MAX_COVER) { reader.cancel().catch(() => {}); return null; }
        chunks.push(Buffer.from(value));
      }
      const buf = Buffer.concat(chunks);
      const mime = imageMime(buf);
      return mime ? `data:${mime};base64,${buf.toString('base64')}` : null;
    } catch {
      return null;
    }
  })();

  coverCache.set(key, task);
  if (coverCache.size > 400) coverCache.delete(coverCache.keys().next().value);
  // Failures are forgotten after a minute so a later retry can succeed.
  task.then((src) => { if (!src) setTimeout(() => coverCache.delete(key), 60000).unref(); });
  return task;
}

// Turn a novel title into a file name Windows accepts, e.g. "Re:Zero — Vol. 1?" -> "Re Zero — Vol. 1.epub".
function bookFileName(title) {
  let s = String(title || 'Novel')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '');
  if (!s) s = 'Novel';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s)) s += ' (novel)';
  return s.slice(0, 110).trim() + '.epub';
}

// Writes the chapters saved for an online novel as an EPUB into the folder chosen in
// Settings, replacing that novel's previous file there. Returns { ok, path } or { ok: false, error }.
async function saveBookFile(folder, book) {
  if (!folder) return { ok: false, error: 'No folder chosen — pick one in Settings → Offline library.' };
  if (!book || !Array.isArray(book.chapters) || !book.chapters.length) return { ok: false, error: 'No chapters saved yet.' };
  let dir;
  try {
    dir = path.resolve(folder);
    if (!(await fs.promises.stat(dir)).isDirectory()) return { ok: false, error: 'The chosen folder is not available.' };
  } catch {
    return { ok: false, error: 'The chosen folder is not available.' };
  }
  const file = path.join(dir, bookFileName(book.title));
  const tmp = file + '.saving';
  try {
    const bytes = epub.pack({ title: book.title || 'Novel', chapters: book.chapters });
    await fs.promises.writeFile(tmp, bytes);
    try { await fs.promises.rename(tmp, file); }
    catch { await fs.promises.writeFile(file, bytes); await fs.promises.unlink(tmp).catch(() => {}); }
    return { ok: true, path: file };
  } catch (e) {
    await fs.promises.unlink(tmp).catch(() => {});
    return { ok: false, error: e.message || 'Could not write the file.' };
  }
}

/* ---------------------------------------------------------------- manga: downloads, CBZ files */

// Turn a title into a name Windows accepts, e.g. "Re:Zero — Vol. 1?" -> "Re Zero — Vol. 1".
function safeName(title, fallback, max) {
  let s = String(title || fallback || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '');
  if (!s) s = fallback || 'Manga';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s)) s += ' (file)';
  return s.slice(0, max || 70).trim();
}

const xmlEsc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Writes one downloaded manga chapter as a .cbz comic archive into the folder chosen in Settings:
//   <folder>\<Manga title>\<Manga title> - 003 - Chapter title.cbz
// `images` are data: URLs in page order. Returns { ok, path } or { ok: false, error }.
async function saveMangaChapterFile(folder, book, index, chapter, images) {
  if (!folder) return { ok: false, error: 'No folder chosen — pick one in Settings → Offline library.' };
  if (!book || !Array.isArray(images) || !images.length) return { ok: false, error: 'No pages to save.' };
  let dir;
  try {
    dir = path.resolve(folder);
    if (!(await fs.promises.stat(dir)).isDirectory()) return { ok: false, error: 'The chosen folder is not available.' };
  } catch {
    return { ok: false, error: 'The chosen folder is not available.' };
  }
  const series = safeName(book.title, 'Manga', 70);
  const chapterName = safeName((chapter && chapter.title) || ('Chapter ' + (index + 1)), 'Chapter', 70);
  const outDir = path.join(dir, series);
  const file = path.join(outDir, series + ' - ' + String(index + 1).padStart(3, '0') + ' - ' + chapterName + '.cbz');
  const tmp = file + '.saving';
  try {
    const files = {};
    let count = 0;
    images.forEach((src, i) => {
      const m = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(String(src || ''));
      if (!m) return;
      const mime = m[1].toLowerCase();
      const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : mime === 'image/gif' ? 'gif' : 'jpg';
      files[String(i + 1).padStart(4, '0') + '.' + ext] = new Uint8Array(Buffer.from(m[2], 'base64'));
      count++;
    });
    if (!count) return { ok: false, error: 'No pages to save.' };
    files['ComicInfo.xml'] = strToU8(
      '<?xml version="1.0" encoding="utf-8"?>\n<ComicInfo><Series>' + xmlEsc(book.title) + '</Series><Title>' +
      xmlEsc((chapter && chapter.title) || ('Chapter ' + (index + 1))) + '</Title><Number>' + (index + 1) +
      '</Number><PageCount>' + count + '</PageCount></ComicInfo>'
    );
    // Images are already compressed, so the archive stores them as they are.
    const zipped = zipSync(files, { level: 0 });
    await fs.promises.mkdir(outDir, { recursive: true });
    await fs.promises.writeFile(tmp, Buffer.from(zipped));
    try { await fs.promises.rename(tmp, file); }
    catch { await fs.promises.writeFile(file, Buffer.from(zipped)); await fs.promises.unlink(tmp).catch(() => {}); }
    return { ok: true, path: file };
  } catch (e) {
    await fs.promises.unlink(tmp).catch(() => {});
    return { ok: false, error: e.message || 'Could not write the file.' };
  }
}

// Page images are cached for a while in memory so flipping back and forth in a chapter is instant.
const mangaImageCache = new Map(); // "provider|url" -> Promise<string|null>

ipcMain.handle('manga', async (_, action, ...args) => {
  switch (action) {
    case 'sources': return manga.sources()
    case 'genres': return manga.GENRES || []
    case 'icons': return Object.fromEntries(manga.sources().map((p) => [p, manga.providerIcon(p)]))
    // A single-source manga action may open the site's own "verify you are human" window once,
    // then the action is retried automatically with the session's new clearance cookie.
    case 'search': return withVerify(manga.verifyHosts(args[0]), () => manga.search(args[0], args[1], args[2]))
    case 'details': return withVerify(manga.verifyHosts(args[0] && args[0].p), () => manga.details(args[0]))
    case 'pages': return withVerify(manga.verifyHosts(args[0]), () => manga.pages(args[0], args[1]))
    case 'image': {
      const [p, url] = args;
      const key = p + '|' + String(url || '');
      if (mangaImageCache.has(key)) return mangaImageCache.get(key);
      const task = manga.image(p, url).catch(() => null);
      mangaImageCache.set(key, task);
      if (mangaImageCache.size > 80) mangaImageCache.delete(mangaImageCache.keys().next().value);
      task.then((v) => { if (!v && mangaImageCache.get(key) === task) mangaImageCache.delete(key); });
      return task;
    }
    case 'save-chapter': return saveMangaChapterFile(...args)
    case 'reveal': {
      if (typeof args[0] === 'string' && args[0]) shell.showItemInFolder(args[0]);
      return true
    }
  }
})

ipcMain.handle('novels', async (_, action, ...args) => {
  switch(action){
    case 'sources': return Object.keys(novels.providers)
    case 'icons': return Object.fromEntries(Object.keys(novels.providers).map(p=>[p,novels.providerIcon(p)]))
    case 'search': {
      // args: provider, query, opts. A single-source and an "All sources" search both may open the
      // site's own "verify you are human" window when a provider asks for it.
      const [p, q, opts] = args;
      const host = novels.providers[p] && novels.providers[p][0];
      if (opts && opts.verify === false) return novels.search(p, q);
      return withVerify(host, () => novels.search(p, q));
    }
    case 'details': return withVerify(novels.providers[args[0]] && novels.providers[args[0]][0], () => novels.details(...args))
    case 'read': return withVerify(novels.providers[args[0]] && novels.providers[args[0]][0], () => novels.read(...args))
    case 'cover': return fetchCover(...args)
    case 'save-book': return saveBookFile(...args)
    case 'reveal': {
      // Show a downloaded EPUB in File Explorer.
      if (typeof args[0] === 'string' && args[0]) shell.showItemInFolder(args[0]);
      return true
    }
    case 'import': {
      const {filePaths} = await dialog.showOpenDialog({filters:[{name:'EPUB',extensions:['epub']}]})
      if(filePaths.length) return epub.unpack(await fs.promises.readFile(filePaths[0]))
      break
    }
    case 'export': {
      const {filePath}=await dialog.showSaveDialog({defaultPath:'Novel.epub',filters:[{name:'EPUB',extensions:['epub']}]})
      if(filePath) {await fs.promises.writeFile(filePath,epub.pack(args[0]));return true}
    }
  }
})