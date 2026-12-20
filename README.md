<div align="center">

<img src="resources/icon.png" alt="Akasha Logo" width="112" height="112" />

# Akasha

**A Windows 10/11 manga & comic library and reader — the original v1 interface on a native Rust core.**

Version 5.3 · formerly known as Tankō

</div>

---

## What this branch is

Version 1 (then called Tankō) was an Electron app: a React interface on top of a Node.js backend. This branch keeps that
interface as it was and replaces everything underneath it with Rust:

| | v1.0 (Electron) | v5.3 (this branch) |
|---|---|---|
| Interface | React + Fluent styling | the same React code |
| Backend | Node.js / TypeScript | Rust |
| Window & webview | bundled Chromium | Tauri v2 + the system WebView2 |
| Database | sql.js (SQLite in WASM) | `rusqlite` (bundled SQLite, WAL) |
| Archives | node-stream-zip, unrar WASM, 7za.exe | `zip`, `unrar`, `sevenz-rust` |

The Rust backend is a behaviour-for-behaviour port of the v1 `electron/*.ts` sources (scanner, chapter
detection, NSFW rules, metadata lookup, AniList / MangaDex, database schema). A database left by an
earlier Tankō install (`tanko.sqlite`) is copied over on first launch.

## Features

- **Local library:** image folders, **CBZ/ZIP**, **CBR/RAR**, **CB7/7Z** and **PDF**; `ComicInfo.xml` import,
  natural sorting, automatic chapter detection inside volume archives, live folder watching,
  drag-and-drop import.
- **Reader:** single page, double-page spread and vertical webtoon modes; RTL / LTR; fit modes, zoom
  and pan; brightness, contrast, warm tint and grayscale; bookmarks with thumbnails; fullscreen.
- **Auto-Slide / Auto-Scroll:** press `P` (or the Auto button) in either reader to advance pages or
  scroll the webtoon strip on a timer of 1–60 seconds, continuing into the next chapter. Pages turn
  with a sliding animation.
- **Library tools:** continue reading, favourites, collections, metadata editor, custom covers,
  online metadata lookup, NSFW detection with a hide / show switch.
- **NSFW panic key:** one configurable hotkey (default `` ` ``) hides all 18+ content at once and
  switches to your most recently read SFW title; pressing it again brings NSFW reading back.
- **Online mode:** AniList discovery and MangaDex reading with separate favourites, bookmarks and
  history; chapters can be saved as `.cbz` into `Downloads\Akasha Downloads`.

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

Backend tests (they scan the bundled `demo-library`):

```bash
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
