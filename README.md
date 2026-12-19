# Tankō

A native Windows 11 manga & comic library and reader crafted with **Fluent Design**, **Mica translucency**, adaptive Dark/Light theming, and a local **SQLite** database.

## Features

- **Native Windows 11 Aesthetic** — Frameless Mica window with native `titleBarOverlay` snap controls, Segoe UI Variable typography, adaptive Dark / Light / System themes, and Windows 11 accent color syncing.
- **All Local Formats Supported**
  - Image folders (`Series/Chapter/*.jpg, .png, .webp, .avif, .gif, .bmp`) including flat oneshots and `Volume/Chapter` hierarchies
  - **CBZ / ZIP** archives (random-access streaming without extracting to disk)
  - **CBR / RAR** archives (in-process WASM extractor + bundled `7za.exe` fallback)
  - **CB7 / 7Z** archives (bundled `7za.exe`)
  - **PDF** manga & graphic novels (rendered cleanly via `pdfjs-dist`)
  - Automatic **`ComicInfo.xml`** metadata import and natural numeric chapter/page sorting
- **Multi-Mode Distraction-Free Reader**
  - Single Page, Double-Page Spread (cover offset + automatic wide-scan detection), and Vertical Webtoon Strip
  - Manga **RTL** & Comic **LTR** reading directions
  - Fit Entire Page, Fit Width, Fit Height, Original Size
  - Smooth zoom & drag panning (`Ctrl+Wheel`, double-click, `+/-`, `0`)
  - Image filters: Brightness, Contrast, Warm Night Tint, Grayscale (Ink Mode)
  - Fullscreen (`F` / `F11`), auto-hiding Fluent HUD, chapter drawer, click zones, and page scrubber
- **Library Management**
  - Local SQLite database (`tanko.sqlite`) with atomic persistence
  - Continue Reading hero banner & shelf with auto-saved exact page progress
  - Favorites, visual Bookmarks gallery (jump straight back to any saved panel), and custom Collections
  - Search, filter by status / format / folder / genre / tag, sort options, and Poster Grid / Compact List views
  - Full metadata editor & custom cover picker
  - Live folder watching & drag-and-drop folder import
  - Included optional **Demo Showcase** library (removable in one click from Settings)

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

## Build Commands

```bash
npm install
npm run generate:icon   # Generates resources/icon.png & resources/icon.ico
npm run generate:demo   # Generates demo-library/ (IMG, CBZ, CB7, PDF)
npm run build           # Compiles Electron main + Vite renderer
npm run dist:win        # Packages release/Tanko-1.0.0-Portable.exe + win-unpacked/
```
