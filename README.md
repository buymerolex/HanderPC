# Hander PC

Open dist\Hander.exe on Windows x64. The portable executable is unsigned.
To rebuild the source ZIP, extract it, install Node.js 22 or 24 with npm, and double-click build.bat.
The first build requires internet access. The Android project is separate.

## Reading

* Open Online and enter a title or leave the field empty to browse. Select All sources for combined results. A provider can be unavailable even if other providers work.
* Opening a book adds its chapter index to Online > My novels. Choose a chapter to stream it, or save a numbered range or the entire book. Saved rows have a checkmark. Only saved chapters are available offline. Gutenberg text and imported EPUBs are saved automatically.
* Pause after the current request. Repeat the same download to skip saved chapters. One download runs at a time. Check updates appends unseen links for supported serials.
* Use My novels to filter by download or reading status. Home remembers favorites and recent progress. Remove deletes the local book and its saved chapters.
* Export saved EPUB writes only downloaded chapters. EPUB import and export support text, without DRM, illustrations or original typography.
* Library data lives in the current Windows user's Electron profile. Moving the EXE alone does not transfer downloads. Export books before changing machines.

## Provider coverage

Live title search and chapter retrieval passed for NovelBin (NovelPing), NoBadNovel, ReadNovelFull, SonicMTL and Project Gutenberg. Hiraeth returned catalog, search and readable chapters for a catalog title. Some listings have no readable chapters. Gutenberg divides full text into sections. LibRead uses groups of chapters and some requests returned HTTP 403.
RoyalRoad, ScribbleHub, FreeWebNovel, MeioNovels and SakuraNovel returned HTTP 403 during availability testing. The app does not bypass site restrictions. Only download works you have permission to save.

This desktop implementation uses built-in JavaScript providers. It does not load Android Kotlin plugins. It covers part of QuickNovel's functionality. Missing features include the remaining providers, provider reviews, recommendations, automatic background update checks and Android-specific integrations.

## Tests

After npm install, run node_modules\electron\dist\electron.exe smoke.cjs from a terminal to exercise public search, a one-chapter download, resume and offline reload in an isolated temporary profile. This depends on live NovelBin availability.
