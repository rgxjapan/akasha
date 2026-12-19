<div align="center">

<img src="resources/icon.png" alt="Tankō Logo" width="112" height="112" />

# Tankō v4.0

**A 100% native Windows 11 manga & comic library and reader — built with C# / .NET 8 WPF & Fluent Design (Mica).**

[![Release](https://img.shields.io/github/v/release/rgxjapan/tanko?style=flat-square&color=3B82F6)](https://github.com/rgxjapan/tanko/releases/tag/v4.0.0)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0EA5E9?style=flat-square)](https://github.com/rgxjapan/tanko/releases/tag/v4.0.0)
[![Stack](https://img.shields.io/badge/native-.NET%208%20WPF%20%2B%20Mica-6366F1?style=flat-square)](Tanko.csproj)
[![License: MIT](https://img.shields.io/badge/license-MIT-10B981?style=flat-square)](LICENSE)
[![Creator](https://img.shields.io/badge/created%20by-rgxjapan%20(kawaiisenpai)-6366F1?style=flat-square)](https://github.com/rgxjapan)

[Download Windows Setup (`Tanko-4.0.0-Setup.exe`)](https://github.com/rgxjapan/tanko/releases/tag/v4.0.0) · [Report an Issue](https://github.com/rgxjapan/tanko/issues)

</div>

---

## What's in v4.0 (Native Windows 11 WPF)

- **100% Native Windows Desktop App:** Built with **C# / .NET 8 WPF + `WPF-UI` (Windows 11 Mica)** — **zero WebView2, zero Electron, zero Chromium, zero browser dependencies**.
- **Self-Contained Installer:** `Tanko-4.0.0-Setup.exe` (`58.24 MB`) bundles the entire .NET 8 runtime, native SQLite (`Microsoft.Data.Sqlite`), `SharpCompress` (`CBZ`/`CBR`/`CB7`), `PDFtoImage` (`PDFium`), and the demo library.

---

## Download & Install

Grab **`Tanko-4.0.0-Setup.exe`** from **[Releases](https://github.com/rgxjapan/tanko/releases/tag/v4.0.0)** and run the installer. Includes Desktop & Start Menu shortcuts, custom install path, demo library, and uninstaller.

> **Note on Windows SmartScreen:** Unsigned builds may show *"Windows protected your PC"* on first launch. Click **More info → Run anyway** to proceed.

---

## Features

- **Native Windows 11 Fluent + Mica Design:** Frameless Mica window, custom TitleBar, Dark / Light theme switching, and smooth poster grid cards.
- **Local Library Mode:** Image folders (`JPG`, `PNG`, `WebP`, `AVIF`, `GIF`, `BMP`), **CBZ/ZIP**, **CBR/RAR**, **CB7/7Z**, and **PDF**, `ComicInfo.xml` parsing, SQLite WAL persistence, Collections, Favorites, Bookmarks, and NSFW controls.
- **Online Discovery Mode:** Separate **Home**, **Browse**, **Favorites**, and **Bookmarks** with **AniList** + **MangaDex**, `.cbz` chapter downloader, and independent 18+ filter.
- **Native Hardware Reader:** Single Page, Double-Page Spread (`RTL`/`LTR`), Vertical Webtoon Scroll, `Ctrl+Wheel` zoom, Bookmark (`B`), Chapters Drawer (`C`), and Fullscreen (`F`/`F11`).

---

## Build From Source

Prerequisites: [.NET 8 SDK](https://dotnet.microsoft.com/download/dotnet/8.0) on Windows.

```bash
git clone https://github.com/rgxjapan/tanko.git
cd tanko
dotnet build -c Release
dotnet publish -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -o publish-win
```

---

## Creator & License

Created by **rgxjapan** (**kawaiisenpai**) — [@rgxjapan](https://github.com/rgxjapan)

Released under the [MIT License](LICENSE).
