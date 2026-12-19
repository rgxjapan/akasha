<div align="center">

<img src="resources/icon.png" alt="Tankō Logo" width="112" height="112" />

# Tankō v5.0

**Literal pixel-for-pixel `v1.0` Fluent UI hosted in a lightweight native Windows host (Rust + Tauri v2 + Windows WebView2).**

[![Release](https://img.shields.io/github/v/release/rgxjapan/tanko?style=flat-square&color=3B82F6)](https://github.com/rgxjapan/tanko/releases/tag/v5.0.0)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0EA5E9?style=flat-square)](https://github.com/rgxjapan/tanko/releases/tag/v5.0.0)
[![Host](https://img.shields.io/badge/host-Rust%20%2B%20Tauri%20v2%20(WebView2)-F97316?style=flat-square)](src-tauri/Cargo.toml)
[![License: MIT](https://img.shields.io/badge/license-MIT-10B981?style=flat-square)](LICENSE)
[![Creator](https://img.shields.io/badge/created%20by-rgxjapan%20(kawaiisenpai)-6366F1?style=flat-square)](https://github.com/rgxjapan)

[Download Windows Setup (`Tanko-5.0.0-Setup.exe`)](https://github.com/rgxjapan/tanko/releases/tag/v5.0.0) · [Report an Issue](https://github.com/rgxjapan/tanko/issues)

</div>

---

## What's in v5.0

- **Pixel-for-Pixel `v1.0` UI:** Preserves the exact `v1.0` React + Fluent CSS UI, animations, layouts, and reader HUD unchanged.
- **Native Rust + Tauri v2 Host:** Uses Windows' built-in OS WebView2 (`~5.8 MB` installer, `~28 MB` RAM, zero Electron/Chromium bundle), native `rusqlite` SQLite WAL, `zip`/`sevenz-rust`/`unrar`, and `reqwest` (`rustls-tls`).
- **Automatic WebView2 Check:** `Tanko-5.0.0-Setup.exe` automatically checks and installs Microsoft Edge WebView2 Runtime if missing.

---

## Download & Install

Grab **`Tanko-5.0.0-Setup.exe`** from **[Releases](https://github.com/rgxjapan/tanko/releases/tag/v5.0.0)** and run the installer.

> **Note on Windows SmartScreen:** Unsigned builds may show *"Windows protected your PC"* on first launch. Click **More info → Run anyway** to proceed.

---

## Creator & License

Created by **rgxjapan** (**kawaiisenpai**) — [@rgxjapan](https://github.com/rgxjapan)

Released under the [MIT License](LICENSE).
