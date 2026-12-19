<div align="center">

<img src="resources/icon.png" alt="Tankō Logo" width="112" height="112" />

# Tankō v2.0

**A lightweight, native Windows 11 manga & comic library and reader — rewritten in Rust + Tauri v2.**

[![Release](https://img.shields.io/github/v/release/rgxjapan/tanko-v2?style=flat-square&color=3B82F6)](https://github.com/rgxjapan/tanko/releases/tag/v2.0.0)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0EA5E9?style=flat-square)](https://github.com/rgxjapan/tanko/releases/tag/v2.0.0)
[![Engine](https://img.shields.io/badge/backend-Rust%20%2B%20Tauri%20v2-F97316?style=flat-square)](src-tauri/Cargo.toml)
[![License: MIT](https://img.shields.io/badge/license-MIT-10B981?style=flat-square)](LICENSE)
[![Creator](https://img.shields.io/badge/created%20by-rgxjapan%20(kawaiisenpai)-6366F1?style=flat-square)](https://github.com/rgxjapan)

[Download Windows Setup (`Tanko-2.0.0-Setup.exe`)](https://github.com/rgxjapan/tanko/releases/tag/v2.0.0) · [Report an Issue](https://github.com/rgxjapan/tanko/issues)

</div>

---

## What's New in v2.0 (Rust + Tauri v2)

- **Native Rust Backend:** Powered by `rusqlite`, `zip`, `sevenz-rust`, `unrar`, `reqwest` (`rustls-tls`), `image`, `notify`, and `tokio`.
- **Ultra-Lightweight Footprint:** `~9.0 MB` Windows installer (`Tanko-2.0.0-Setup.exe`), `~15 MB` native binary, and `~31 MB` idle RAM.
- **Native Windows 11 Mica:** Authentic Windows 11 Mica translucency (`window-vibrancy`) with custom caption controls and adaptive Dark / Light theming.

---

## Download & Install

Grab **`Tanko-2.0.0-Setup.exe`** from **[Releases](https://github.com/rgxjapan/tanko/releases/tag/v2.0.0)** and run the installer. It includes Desktop & Start Menu shortcuts, custom install folder selection, the bundled demo library, and a clean uninstaller.

> **Note on Windows SmartScreen:** Unsigned builds may show *"Windows protected your PC"* on first launch. Click **More info → Run anyway** to proceed.

---

## Features

### Local Library Mode
- **All Major Formats:** Image folders (`JPG`, `PNG`, `WebP`, `AVIF`, `GIF`, `BMP`), **CBZ/ZIP**, **CBR/RAR**, **CB7/7Z**, and **PDF** (`pdfjs-dist`).
- **Smart Organization:** Automatic `ComicInfo.xml` parsing, natural numeric chapter/page sorting, chapter boundary detection & splitting, and online metadata/synopsis lookup.
- **SQLite Persistence:** Native `rusqlite` WAL database (`tanko.sqlite`) powering Home Continue Reading, Favorites, visual Bookmarks, custom Collections, and live `notify` folder watching.
- **NSFW Controls:** Automatic content classification + one-click titlebar toggle to hide or show 18+ local titles.

### Online Discovery Mode
- **Dedicated Online Space:** Separate **Home**, **Browse**, **Favorites**, and **Bookmarks** tabs with independent reading history — Local and Online libraries stay completely separate.
- **AniList + MangaDex Integration:** Discover trending, popular, and latest series, filter by genre/language, read directly in the built-in reader, or download chapters as `.cbz` into your local library.
- **Safe by Default:** Independent Online 18+ filter (`showOnlineNsfw` off by default).

### Distraction-Free Reader
- **Reading Modes:** Single Page, Double-Page Spread (with cover offset & wide-scan detection), and Vertical Webtoon Strip.
- **Direction & Fit:** Manga **RTL** / Comic **LTR**, Fit Page / Width / Height / Original Size, smooth `Ctrl+Wheel` zoom & drag panning.
- **Image Adjustments:** Brightness, Contrast, Warm Night Tint, and Grayscale (Ink Mode).

---

## Keyboard Shortcuts

| Keys | Action |
|---|---|
| `← / →` or `A / D` | Previous / Next page (respects RTL/LTR) |
| `Space / Shift+Space` | Next / Previous page |
| `Home / End` | First / Last page |
| `[ / ]` | Previous / Next chapter |
| `1 / 2 / 3` | Single page / Double spread / Webtoon |
| `R` | Toggle Manga (RTL) / Comic (LTR) |
| `F` or `F11` | Toggle fullscreen |
| `+ / -` or `Ctrl+Wheel` | Zoom in / out (`0` resets) |
| `B` | Bookmark current page |
| `C` | Toggle chapters drawer |
| `S` | Toggle display settings drawer |
| `H` | Toggle reader HUD |
| `?` | Open shortcuts sheet |
| `Esc` | Close drawer, modal, or reader |

---

## Build From Source

Prerequisites: [Rust](https://rustup.rs/), Visual Studio 2022 C++ Build Tools, Node.js 20+, and NSIS.

```bash
git clone https://github.com/rgxjapan/tanko.git
cd tanko-v2
npm install

npm run typecheck
npm run build:renderer
cd src-tauri && cargo build --release
```

---

## Creator & License

Created by **rgxjapan** (**kawaiisenpai**) — [@rgxjapan](https://github.com/rgxjapan)

Released under the [MIT License](LICENSE).
