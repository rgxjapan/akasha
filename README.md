<div align="center">

<img src="resources/icon.png" alt="Akasha Logo" width="112" height="112" />

# Akasha

**A Windows 10 manga & comic library and reader — native Rust (Tauri v2) core with local + multi-source online reading.**

Version 6.4 (Windows 10 Edition) · formerly known as Tankō

</div>

---

## Architecture

| | v1.0 (Electron) | v6.4 (Tauri v2 + Rust) |
|---|---|---|
| Interface | React + Fluent styling | React 19 + TypeScript + Vite |
| Backend | Node.js / TypeScript | Native Rust (`akasha_lib`) |
| Window & webview | Bundled Chromium | Tauri v2 + Windows WebView2 |
| Database | sql.js (SQLite in WASM) | `rusqlite` (bundled SQLite, WAL) |
| Archives | node-stream-zip, unrar WASM, 7za.exe | `zip`, `unrar`, `sevenz-rust`, `pdfjs-dist` |

A database left by an earlier Tankō install (`tanko.sqlite`) is automatically migrated on first launch.

## Features

- **Local library:** Image folders, **CBZ/ZIP**, **CBR/RAR**, **CB7/7Z**, and **PDF**; `ComicInfo.xml` import, natural sorting, improved chapter/volume parsing and in-archive chapter separation, multi-source metadata matching (AniList, MangaDex, ComicK, nhentai codes), live folder watching, drag-and-drop import, right-click actions to remove from Recently Read or delete from Local Library.
- **External Google Drive Libraries:** Add read-only shared Google Drive folders (*"Anyone with the link – Viewer"*) via **Settings → Library & Drive → Add External Library**; streams chapter images on demand with local disk caching, **Sync Now**, and configurable background auto-sync intervals.
- **Reader:** Single page, double-page spread (with smart wide-page detection in both local and online readers), and vertical webtoon modes; RTL / LTR; per-series remembered reading mode & direction; background next-chapter preloading + **"Continue to Next Chapter"** banner; fit modes, zoom and pan; brightness, contrast, warm tint, and grayscale; bookmarks with thumbnails; fullscreen.
- **Auto-Slide / Auto-Scroll:** Press `P` (or the Auto button) in either reader to advance pages or scroll the webtoon strip on a 1–60 second timer, continuing into the next chapter.
- **Library tools:** Continue reading, favourites, collections, metadata editor, custom covers, online metadata lookup, and offline NSFW detection.
- **In-App Auto-Updater:** Automatically checks GitHub Releases on startup (and via **Settings → About Akasha → Check for Updates**) and installs signed updates with a single click.
- **Context-Aware NSFW Panic Key:** Configurable hotkey (default `` ` ``):
  - Reading NSFW → hides 18+ content immediately and jumps to your most recently read SFW title (with an optional **Panic Key Switch-Back Mode** in Settings to jump straight back to your exact NSFW page when re-enabled).
  - Browsing or reading SFW → toggles NSFW visibility cleanly without interrupting what you're doing.
- **Multi-Source Online Mode:**
  - **Discovery & Catalogs:** **AniList**, **MangaDex**, **ComicK**, **WeebCentral**, **nhentai** (including direct gallery code lookup like `706958`), and **MangaPill** fallback.
  - **Smart Chapter Switcher, Batch Download Queue & Auto-Download:** Automatically selects the source with the most English chapters across MangaDex, WeebCentral, and MangaPill, lets you switch chapter providers in one click, and includes a background **Download Queue** (**Download Next 10** / **Download All**, Pause/Resume) for saving `.cbz` chapters to `Downloads\Akasha Downloads`.
  - **Follow Update Checker & Source Health:** Check your Online Favorites for newly released chapters from **Online → Home** (or automatically on startup) and inspect live reachability/latency across all 6 sources.
  - **Detail Discovery:** **Prequel & Sequel**, **Read Similar to This**, and **From the Same Creator** sections underneath the chapter list.
  - **Follow List Import / Export:** Import CSV (MangaFire, MangaDex, etc.) or MyAnimeList (MAL) XML follow lists with automatic title matching and deduplication, or export your follow list to CSV / MAL XML under **Settings → Online & Sources**.
  - **Tabbed Settings & Cache Breakdown:** Clean 6-tab Settings UI with per-scope cache disk usage (**Covers**, **Google Drive Cache**, **Bookmark Thumbnails**).

See [USER_GUIDE.md](USER_GUIDE.md) for a complete walkthrough of all features and shortcuts.

## Build

Prerequisites: [Node.js](https://nodejs.org/) 20+ and [Rust](https://rustup.rs/).

```bash
npm install
npm run tauri:dev      # run the app with hot reload
npm run tauri:build    # on Windows: builds the app and the NSIS installer
```

Cross-building the Windows installer from macOS or Linux:

```bash
brew install mingw-w64 makensis          # Debian / Ubuntu: apt install mingw-w64 nsis
rustup target add x86_64-pc-windows-gnu
./scripts/build-windows.sh
```

The installer is written to `src-tauri/target/<target>/release/bundle/nsis/`.

Backend & frontend checks:

```bash
npm run typecheck
npm run build:renderer
cd src-tauri && cargo test
```

## Where data lives

| | Location |
|---|---|
| Database | `%APPDATA%\com.akasha.reader\akasha.sqlite` |
| Cover / thumbnail cache | `%APPDATA%\com.akasha.reader\cache` |
| Downloaded chapters | `%USERPROFILE%\Downloads\Akasha Downloads` |

## Creator & License

Created by **rgxjapan** (**kawaiisenpai**) — [@rgxjapan](https://github.com/rgxjapan)

Released under the [MIT License](LICENSE).
