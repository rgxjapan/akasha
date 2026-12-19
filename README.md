<div align="center">

<img src="resources/icon.png" alt="Tankō Logo" width="112" height="112" />

# Tankō

**A native Windows 11 manga & comic library and reader — crafted for both offline local archives and online discovery.**

[![Release](https://img.shields.io/github/v/release/rgxjapan/tanko?style=flat-square&color=3B82F6)](https://github.com/rgxjapan/tanko/releases/tag/v1.0.0)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0EA5E9?style=flat-square)](https://github.com/rgxjapan/tanko/releases/tag/v1.0.0)
[![License: MIT](https://img.shields.io/badge/license-MIT-10B981?style=flat-square)](LICENSE)
[![Creator](https://img.shields.io/badge/created%20by-rgxjapan%20(kawaiisenpai)-6366F1?style=flat-square)](https://github.com/rgxjapan)

[Download Installer (`Setup.exe`)](https://github.com/rgxjapan/tanko/releases/tag/v1.0.0) · [Download Portable (`Portable.exe`)](https://github.com/rgxjapan/tanko/releases/tag/v1.0.0) · [Report an Issue](https://github.com/rgxjapan/tanko/issues)

</div>

---

## Download & Install

Grab the latest Windows (`x64`) release from **[Releases](https://github.com/rgxjapan/tanko/releases/tag/v1.0.0)**:

| Build | File | Best For |
|---|---|---|
| **Windows Installer** | `Tanko-1.0.0-Setup.exe` | Standard install with Desktop & Start Menu shortcuts, custom directory, and uninstaller |
| **Portable App** | `Tanko-1.0.0-Portable.exe` | Running directly from any folder or USB drive without installation |

> **Note on Windows SmartScreen:** Unsigned builds may show *"Windows protected your PC"* on first launch. Click **More info → Run anyway** to proceed.

---

## Features

### Native Windows 11 Design
- Frameless Mica window with native snap controls, Segoe UI Variable typography, adaptive Dark / Light / System themes, and Windows 11 accent color syncing.

### Local Library Mode
- **All Major Formats:** Image folders (`JPG`, `PNG`, `WebP`, `AVIF`, `GIF`, `BMP`), **CBZ/ZIP** (random-access streaming), **CBR/RAR** (WASM + `7za.exe`), **CB7/7Z**, and **PDF** (`pdfjs-dist`).
- **Smart Organization:** Automatic `ComicInfo.xml` parsing, natural numeric chapter/page sorting, chapter boundary detection & splitting, and online metadata/synopsis lookup.
- **SQLite Persistence:** Fast local database (`tanko.sqlite`) powering Home Continue Reading, Favorites, visual Bookmarks, custom Collections, and live folder watching.
- **NSFW Controls:** Automatic content classification + one-click titlebar toggle to hide or show 18+ local titles.

### Online Discovery Mode
- **Dedicated Online Space:** Separate **Home**, **Browse**, **Favorites**, and **Bookmarks** tabs with independent reading history — switching between Local and Online never mixes libraries.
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

```bash
git clone https://github.com/rgxjapan/tanko.git
cd tanko
npm install

npm run typecheck          # Type-check Electron & Renderer
npm run build              # Compile Electron main + Vite bundle
npm run dist:win:setup     # Build release/Tanko-1.0.0-Setup.exe (NSIS)
npm run dist:win:portable  # Build release/Tanko-1.0.0-Portable.exe
```

---

## Tech Stack

- **Desktop & Backend:** Electron, TypeScript, SQLite (`sql.js`), `node-stream-zip`, `node-unrar-js`, `7zip-bin`, `pdfjs-dist`
- **Frontend:** React 19, Vite, Lucide Icons, Fluent-inspired CSS

---

## Creator & License

Created by **rgxjapan** (**kawaiisenpai**) — [@rgxjapan](https://github.com/rgxjapan)

Released under the [MIT License](LICENSE).
