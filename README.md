# Hander 4.0 — novel + manga reader (Windows desktop)

Hander is a desktop Electron app that reads **novels** and **manga**. On launch it asks
"What would you like to read today?" — pick **Novel** or **Manga**; you can switch any
time from the top bar. Each side keeps its own library, reader and settings.

## Run / build

- `run.bat` — starts Hander straight from the folder (needs Node installed).
- `build.bat` — installs dependencies and builds `dist\win-unpacked\Hander.exe`, plus a
  shareable ZIP next to it.
- `build-portable.bat` — single-file portable build.

## Novel side

- Sources: see `providers.js` (WebNovel, SakuraNovel, ScribbleHub and others).
- Source buttons are square tiles with a favicon/monogram. Hovering (or tabbing to) one
  widens it into a pill that shows the site's name while the other tiles slide aside; the
  selected tile stays open.
- Sites that show a "verify you are human" page are opened in a real window so you can
  pass the site's own check; Hander never solves it for you.
- Browser pages, the check window and Cloudflare's Turnstile iframe all use Electron's own
  default user agent. Claiming plain Chrome on the page alone made the checkbox loop, because
  the iframe still reported Electron.
- Reader modes, dark/gold theme, library, settings.

## Manga side

- Sources in `manga-providers.js`:
  | Source | Host | Notes |
  | --- | --- | --- |
  | MangaDex | mangadex.org | Official public API |
  | Asura Scans | asurascans.com | Search API + comic pages (`chapters/` and `chapters-stitched/` image layouts) |
  | MangaPill | mangapill.com | Search + chapter pages |
  | MangaKatana | mangakatana.com | Search + chapter pages |
  | Manga Livre | mangalivre.to | Portuguese translations |
  | MangaNato | saiyanmanga.com (fallback: manganato.gg) | Old MangaNelo catalogue; follows the keiyoushi "MangaBox" extension (search, chapter API `?limit=-1`, modern + legacy layouts, CDN fallback for page images) |

- Requests to manga sites go through Electron's browser session (same cookies and user agent as
  the app's windows). If a site answers with Cloudflare's "verify you are human" page (MangaNato's
  search sometimes does), Hander opens a small window on that exact page so you can pass the site's
  own check; the clearance cookie is then reused for the automatic retry and later searches and
  chapters, until the site expires it. Hander never solves the check itself. Sources with more than
  one mirror (MangaNato: saiyanmanga.com and manganato.gg) may open the window for either host.
- That check window now loads hidden first: if the site clears the check by itself (as managed
  checks usually do in a real browser page) nothing appears at all. Only when the site still wants
  the user after ~8 seconds does the window show, without taking keyboard focus. It closes by
  itself once the check passes.
- MangaNato details: saiyanmanga.com is the current home (modern layout, `/search?q=`), manganato.gg
  the older layout (`/search/story/<words_with_underscores>`). The chapter list comes from the shared
  `/api/manga/<slug>/chapters?limit=-1` endpoint, falling back to the other mirror or the page links.
  Chapter pages are read from `div[data-page] > img` (modern), the `cdns` / `backupImage` /
  `chapterImages` script arrays (the first CDN that actually serves page 1 is picked), or
  `div.container-chapter-reader > img` (legacy). Page images are only fetched from 2xstorage.com /
  waitst.com (plus any CDN a chapter page lists) and require `Referer: https://www.saiyanmanga.com/`.
- Each source supports: search by title, browse popular titles (empty search), title page
  (summary, cover, chapter list, tags/author/status where the site provides them), chapter
  pages, and page images (only from the source's own image hosts).
- Page images are retried by themselves: each page is asked for twice inside the main process
  (on stalls, timeouts, 429/5xx), the downloader makes three tries with growing pauses, and pages
  that still failed get a slower one-at-a-time pass before a chapter is reported as stopped, so a
  single slow or briefly rate-limited page no longer ends the whole download. MangaNato images
  also fall back from the saiyanmanga.com Referer to the manganato.gg one.
- Downloads save as `.cbz` into the folder chosen in Settings. Pause/cancel/resume works
  through the download manager; finished titles appear on the Offline / Manga shelf.
- Reader: webtoon (continuous), scroll up, paged →, paged ←, phone (edge-to-edge mobile strip),
  plus auto slow scroll, keyboard / wheel / drag / swipe control and the options below.
- Cover and page images are cached in the main process (LRU, 80 entries).

### Manga domains that were checked but not added

Tested 2026-12-28 from a plain HTTP client (no browser check can be solved from there):

- Cloudflare "Just a moment" / WAF block: comix.ws, mangafire.to, mangapark.cc,
  mangavault.lat, toonily.com, ravenscans.org, sushiscan.net, mangas-origines.fr,
  flamecomics.xyz, mangtto.com.
- DDoS-Guard: mangalib.me.
- Did not resolve: mangazin.org, toonz.to, crunchyscan.st.
- anime-sama.to redirects to a French anime-streaming site (not a manga reader).
- MangaNato's other listed mirrors (natomanga.com, nelomanga.net, mangakakalot.gg) share the same
  catalogue and chapter API, but their title and chapter pages answered with Cloudflare's check
  from the test machine, so only saiyanmanga.com and manganato.gg are added. From the test
  machine saiyanmanga.com answered for search, browse lists and the chapter API; its title and
  chapter pages are Cloudflare-protected, so those go through the check window and fall back to
  manganato.gg when it is unavailable.

Adapters for these can be added later if they start answering normally; the page layout
would need re-checking first.

### Reader (Hander 4.0 redesign)

- The toolbar and footer float over the page and hide themselves while you read (they come back
  on mouse move, wheel, key press or when the pointer rests on them). The gear button opens the
  Reader Settings dialog: tabs **Page Layout**, **Image fit**, **Keybinds** and **Behaviors** on
  the left, options on the right.
- Page Layout: Page Display Style (Single Page, Double Page, Long Strip, Wide Strip), Reading
  Direction (Left To Right / Right To Left), Header Visibility (Header Hidden / Header Shown),
  Progress Bar Style (Progress Hidden / Progress Lightbar / Normal Progress), Progress Bar Position
  (Bottom / Left / Right), Progress Size (1–20 pixels), Cursor action hints (None / Overlay /
  Cursor), Reader extras (menu button when the header is hidden, page number when progress is
  hidden, Greyscale pages, Dim pages) and Reader Background Color (Use Theme / White / Black).
  Wide Strip is the edge-to-edge mobile layout; Long Strip is the classic webtoon column.
- Image fit: Auto / Page / Width / Height / Original, two pages side by side, max reading width,
  max image height, side margins, page spacing, alignment, image rendering and zoom button step.
- Behaviors: auto slow scroll and speed, wheel speed, smooth / inverted wheel, arrow-key step,
  load next chapter at the end, autosave and interval, remember mode / zoom, mark read at the end,
  continue prompt, mark read / unread, restart chapter, auto-hide and delay, progress pill, footer
  navigation, reading ruler and position, focus mode, reduced motion, reader text size, reading
  break reminder and this manga's bookmarks (press B while reading to add one).
- Zoom (manga only): toolbar − / + and the percentage (click it to reset to 100%), Ctrl + / − / 0,
  Ctrl + mouse wheel or touchpad pinch. Range 30 %–400 %; the reading position is kept.
- Progress is saved as chapter + page + position inside the page + zoom + mode + time, written
  periodically while reading (interval can be changed, or autosave turned off). A chapter is only
  marked read when you reach its end. A small Continue / Start over / Chapters prompt appears on
  resume and fades on its own. The chapter list has read marks (click the ✓ to toggle), bookmarks
  and restart.
- Cinema mode (C or the cinema button) hides everything, including the app's title bar; Esc or
  moving to the top edge brings the controls back. F11 toggles fullscreen anywhere in the app.
- Keys (fixed defaults, shown in the Keybinds tab): F11, Esc, ←/→, ↑/↓, Space / Shift+Space,
  PgUp/PgDn, Home/End, Ctrl +/−/0, Ctrl+wheel/pinch, B, C.
- Records live in `localStorage`: `hander:manga-reader` (preferences), `hander:manga-progress:<manga>`
  (position), `hander:manga-marks:<manga>` (read chapters + bookmarks).

### History and incognito

- Home screens list what you opened. Settings → History shows the novel history and the manga
  history side by side with a remove button on every row, "Clear novel history", "Clear manga
  history" and "Clear all history"; the Continue card on both Home screens has its own × button.
  Favorites, saved manga and reading progress are not touched by clearing history.
- Incognito mode (ghost button in the title bar or Settings → History) stops anything you open
  from being added to either history; manga read incognito is also not auto-saved to My manga.
  The mode is remembered across restarts and shown by the lit ghost button.

### Themes

- Settings → Themes shows the current theme and an **Open themes** button. The theme picker has
  three tabs: **Theme**, **Typography** and **Layout**.
- Theme tab: a DARK MODE switch (every theme has a dark and a light palette), a grid of 13 theme
  colours — Default, Gray, Sepia, Crimson, Meadow, Rosewood, Azure, Dawnlight, Ember, Aurora,
  Ocean, Mist, AMOLED — each with a two-colour preview (background + accent) and the active card
  outlined, and the Annotation highlighter row (5 colours; the chosen one is the text selection
  colour while reading). Under the grid: Customise colours, New theme, Export, Import, Restore
  presets. Click a card to apply it, double-click to edit all 20 colours (9 app + 11 reader,
  including the page background behind the manga images) with live preview; Save & apply, Save as
  a copy, Delete theme (custom themes). Preset edits are kept as an override of the dark or light
  palette and "Restore presets" undoes them. Everything is stored in `hander:themes` and applied
  through CSS variables. Export / Import uses a small JSON file.
- Typography tab: novel reading font (Garamond / Georgia / Clean) and novel text size — shared
  with Settings → Text size and Typeface, so both stay in sync.
- Layout tab: app content width (700–1400 px), Reduce motion and Hide scrollbars, stored in
  `hander:layout`.
- Source strip (novels and manga): an "All sources" tile comes first and is the novel default.
  Clicking the active source tile again (or clicking Online / Manga again in the top bar or
  re-clicking the active Novel / Manga switch) goes back to "All sources" so one search covers
  every source.

## Files

- `main.js` — Electron main process: windows, IPC (`novels`, `manga`, covers, CBZ writer,
  settings), the verify window for novel sources, Discord RPC.
- `preload.js` — `window.hander` bridge.
- `providers.js` — novel source adapters.
- `manga-providers.js` — manga source adapters (MangaDex + HTML sources).
- `epub.js` — EPUB export for novels.
- `rpc.js` — Discord Rich Presence.
- `renderer/` — UI (`index.html`, `styles.css`, `app.js`, `online.js`, `manga.js`,
  `manga-reader.js`, `theme.js`, `db.js`, `manga-db.js`, `icons.js`, `covers.js`).
- `assets/` — app icon.

## Settings keys

Stored in `settings.json` in the user data folder (`%APPDATA%\HanderNext`):
theme, novel/manga source, download folder, reader mode, auto-scroll speed, font size,
line width, and library/offline preferences.

In the renderer's `localStorage` (profile `HanderNext`): `hander:themes` (themes), `hander:recents`
and `hander:manga-recents` (history), `hander:incognito` (`1` when on), `hander:provider` /
`hander:manga-provider` (chosen source), `hander:manga-reader` (reader preferences),
`hander:manga-progress:<manga>`, `hander:manga-marks:<manga>`, `hander:layout` (layout tab).

## 4.1 — reader fixes, mockup settings dialog, search and library updates

- **Reader scrolling / auto scroll**: pages no longer jump back to where they were when a download started; only the measured height change of an image above the viewport is compensated.
- **Focus mode = fullscreen**: focus and cinema mode ask the window for real fullscreen, leave it again when turned off or when fullscreen is exited (F11/Esc), and hide the bottom progress bar, page pill and page number. With no fullscreen the reader toolbar keeps clear of the window buttons.
- **Reader Settings dialog** rebuilt to match the reference mockup (418 x 458 dark panel, left tab column Page Layout / Image fit / Keybinds / Behaviors, segmented rows, orange accents). All previous options (zoom, scroll speed, bookmarks, ruler, focus…) are still there.
- **Font**: Nunito (bundled in `assets/fonts/Nunito.ttf`, SIL OFL) is now the interface font for the whole app. The reading font list grew to nine choices (Garamond, Georgia, Clean, Nunito, Cambria, Palatino, Verdana, Trebuchet, Candara) in Settings and the Theme picker.
- **Incognito**: while incognito is on, the manga reader saves no progress, read marks or bookmarks, novels do not save the reading position, and opening an info page no longer files the title into My manga / My novels. Titles join the library only when you read, favorite or download them.
- **Delete from the library**: every row in My manga and My novels has a remove (×) button; it deletes the saved chapters, favorites, recents and progress of that title.
- **Genres on info pages**: manga (including MangaNato and MangaPill, whose detail pages now extract genres) and novels (where the source lists genres/tags) show a genre chips row.
- **Genre search and paging**: new genre picker in the manga search bar; typing a genre word (“romance”) searches that genre too. MangaDex (tags + offset), MangaNato, MangaPill, MangaKatana, Manga Livre and Asura Scans each map the genre to their own filter, and the result list scrolls infinitely (next page requested from every source that has more). Sources without a matching genre filter fall back to a title search for the genre word.
- **All Sources + verification**: “verify you are human” windows now also open during All Sources searches (manga and novels), one check window at a time, and the search carries on afterwards.

Known limits: MangaPill has no working page parameter (one batch per search); Manga Livre's catalogue is Portuguese (genre slugs are the Portuguese ones); the Electron GUI could not be launched in the build environment, so these changes were checked by syntax checks and live provider probes rather than a visual run.
