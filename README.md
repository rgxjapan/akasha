<div align="center">

<img src="resources/icon.png" alt="Tankō Logo" width="112" height="112" />

# Tankō v2.0

**A 100% native, standalone Windows 10/11 manga & comic library and reader — built purely in Rust (`eframe`/`egui`) with zero browser or WebView dependencies.**

[![Release](https://img.shields.io/github/v/release/rgxjapan/tanko?style=flat-square&color=3B82F6)](https://github.com/rgxjapan/tanko/releases/tag/v2.0.0)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0EA5E9?style=flat-square)](https://github.com/rgxjapan/tanko/releases/tag/v2.0.0)
[![Engine](https://img.shields.io/badge/pure%20rust-eframe%20%2B%20hayro%20%2B%20rusqlite-F97316?style=flat-square)](Cargo.toml)
[![License: MIT](https://img.shields.io/badge/license-MIT-10B981?style=flat-square)](LICENSE)
[![Creator](https://img.shields.io/badge/created%20by-rgxjapan%20(kawaiisenpai)-6366F1?style=flat-square)](https://github.com/rgxjapan)

[Download Windows Setup (`Tanko-2.0.0-Setup.exe`)](https://github.com/rgxjapan/tanko/releases/tag/v2.0.0) · [Report an Issue](https://github.com/rgxjapan/tanko/issues)

</div>

---

## Why v2.0?

- **100% Standalone Native Windows App:** Compiled directly to native machine code (`tanko.exe`) using **Rust + `eframe`/`egui`**. **No Electron, no Chromium, no WebView2, no Node.js** — runs reliably out of the box on every Windows 10/11 PC.
- **Native Rust Media & PDF Engine:** Powered by `rusqlite` (bundled SQLite WAL), `zip`, `sevenz-rust`, `unrar`, `hayro` (pure-Rust PDF rasterizer), `image`, `reqwest` (`rustls-tls`), `notify`, and `tokio`.

---

## Download & Install

Grab **`Tanko-2.0.0-Setup.exe`** from **[Releases](https://github.com/rgxjapan/tanko/releases/tag/v2.0.0)** and run the installer. Includes Desktop & Start Menu shortcuts, custom install folder selection, the bundled demo library, and a clean uninstaller.

> **Note on Windows SmartScreen:** Unsigned builds may show *"Windows protected your PC"* on first launch. Click **More info → Run anyway** to proceed.

---

## Features

### Local Library Mode
- **All Major Formats:** Image folders (`JPG`, `PNG`, `WebP`, `AVIF`, `GIF`, `BMP`), **CBZ/ZIP**, **CBR/RAR**, **CB7/7Z**, and **PDF** (`hayro`).
- **Smart Organization:** Automatic `ComicInfo.xml` parsing, natural numeric sorting, online metadata/synopsis lookup, and live `notify` folder watching.
- **SQLite Persistence:** Home Continue Reading, Favorites, Bookmarks, Collections, and automatic NSFW detection + hide/show toggle.

### Online Discovery Mode
- **Dedicated Online Space:** Separate **Home**, **Browse**, **Favorites**, and **Bookmarks** tabs with independent reading history — Local and Online never mix.
- **AniList + MangaDex Integration:** Discover trending, popular, and latest series, filter by genre/language, read directly in the native reader, or download chapters as `.cbz`.
- **Safe by Default:** Independent Online 18+ filter (`showOnlineNsfw` off by default).

### Hardware-Accelerated Native Reader
- **Reading Modes:** Single Page, Double-Page Spread, and Vertical Webtoon Strip.
- **Controls:** Manga **RTL** / Comic **LTR**, Fit Page/Width/Height, `Ctrl+Wheel` zoom & drag pan, Brightness & Warm Tint filters, Bookmark (`B`), Fullscreen (`F`/`F11`), and full keyboard navigation.

---

## Build From Source

Prerequisites: [Rust](https://rustup.rs/) (MSVC toolchain) and Visual Studio C++ Build Tools.

```bash
git clone https://github.com/rgxjapan/tanko.git
cd tanko
cargo test
cargo build --release
```

---

## Creator & License

Created by **rgxjapan** (**kawaiisenpai**) — [@rgxjapan](https://github.com/rgxjapan)

Released under the [MIT License](LICENSE).
