# Akasha User Guide (v6.5 · Windows 10 Edition)

Welcome to **Akasha**, a native Windows 10 manga & comic library and reader powered by Rust and Tauri v2.

---

## 1. Installation & First Launch

- Download and run `Akasha_6.5.0_win10_x64-setup.exe` from the [GitHub Releases](https://github.com/rgxjapan/akasha/releases) page.
- Future updates can be installed directly inside Akasha via the startup update popup or **Settings → About Akasha → Check for Updates**.
- Akasha starts with a clean library. Add your manga folders via **Add Library** (or the `+` folder icon in the title bar), or drag and drop folders/archives directly into the window.

### Supported Local Formats
- Folders of images (`.jpg`, `.jpeg`, `.png`, `.webp`, `.gif`, `.bmp`)
- Archives: `.cbz` / `.zip`, `.cbr` / `.rar`, `.cb7` / `.7z`
- Documents: `.pdf` (rendered locally via `pdfjs-dist`)
- Metadata: `ComicInfo.xml` inside archives is imported automatically.

---

## 2. Managing Your Local Library

Right-click any series card to open its context menu:
- **Continue / Start Reading**: Opens the reader at your saved page.
- **Mark as NSFW / Remove NSFW mark**: Controls whether the title is hidden when NSFW is turned off.
- **Add to collection...**: Organize series into custom collections.
- **Fetch info & synopsis**: Looks up metadata from AniList, MangaDex, or nhentai gallery codes.
- **Edit metadata & cover**: Customize title, author, tags, reading direction, and cover image.
- **Mark as completed / unread**: Toggles read state.
- **Remove from Recently Read**: Clears reading progress for that series so it disappears from *Continue Reading* without deleting any files.
- **Delete from Local Library**: Permanently deletes the series from the database and removes its folder/archive from disk (with confirmation).

### External Google Drive Libraries (Read-Only)
- Go to **Settings → Library & Drive → Add External Library**.
- Paste a Google Drive folder link shared with **"Anyone with the link – Viewer"** (and an optional library name).
- Akasha scans series, chapters, and pages into your local library, streams images on demand when reading, and caches them locally for fast subsequent reads. Use **Sync Now** or set a **Google Drive Auto-Sync Interval** (`15m`–`6h`) to pick up newly uploaded chapters automatically. External libraries are strictly read-only.

---

## 3. Online Mode & Multi-Source Reading

Click **Online** in the top title bar (globe icon) to switch between your **Local** library and **Online** mode.

### Available Online Sources
In **Browse** (left sidebar), pick from:
- **AniList Discover**: Trending, Popular, Top Rated, Latest, and genre discovery; chapters are automatically matched from MangaDex, WeebCentral, and MangaPill.
- **MangaDex Catalog**: Direct MangaDex catalog with multi-language support.
- **ComicK**: Rich metadata & discovery catalog; chapters are matched from MangaDex, WeebCentral, and MangaPill.
- **WeebCentral**: Official English volumes and chapters.
- **nhentai**: 18+ doujinshi catalog (requires **NSFW: On** in the top-right).
  - **Direct Code Lookup:** Type a 4–7 digit gallery code (e.g. `706958` or `#706958`) in the search bar while on the **nhentai** source to open that doujin directly.

- **Detail Page & Chapter Downloads:**
  - **Chapter Source Switcher:** When multiple providers have chapters for a title (MangaDex, WeebCentral, MangaPill), Akasha automatically selects the one with the most English chapters and lets you switch providers above the chapter list.
  - **Smart Auto-Download (`Save CBZ`):** Clicking **Save CBZ** automatically downloads from the best available provider (highest page count / working mirror) and saves the `.cbz` (with `ComicInfo.xml`) to `%USERPROFILE%\Downloads\Akasha Downloads`.
  - **Discovery Sections:** Scroll below the chapter list for **Prequel & Sequel**, **Read Similar to This**, and **From the Same Creator**.
- **Follow List Import / Export (Settings → Online Mode):**
  - **Import:** Select a `.csv` (MangaFire, MangaDex, etc.) or MyAnimeList `.xml` file to match titles against Akasha's online sources while preserving existing favorites and skipping duplicates.
  - **Export:** Export your current online favorites to **CSV** or **MAL XML**.

---

## 4. Reader Controls & Shortcuts

| Key | Action |
|---|---|
| `←` / `→` or `A` / `D` | Next / Previous page (respects RTL/LTR direction) |
| `Space` / `Shift+Space` | Page forward / backward |
| `P` | Toggle **Auto-Slide / Auto-Scroll** (1–60s timer) |
| `F` or `F11` | Toggle Fullscreen |
| `B` | Add / remove bookmark on current page |
| `C` | Toggle chapter drawer |
| `S` | Toggle reader settings drawer (fit mode, brightness, contrast, warmth, grayscale) |
| `+` / `-` / `0` | Zoom in / out / reset zoom |
| `Esc` | Close drawer or exit reader |
| `?` | Open Keyboard Shortcuts modal |

---

## 5. Context-Aware NSFW Panic Button

Default hotkey: `` ` `` (Backquote, configurable in **Settings**).

- **While reading an 18+ (NSFW) manga (local or online):** Immediately hides all NSFW content and switches to your most recently read SFW manga.
- **While browsing (not reading):** Quickly toggles NSFW visibility on/off without switching pages.
- **While reading a normal (SFW) manga:** Toggles NSFW visibility on/off in the background without disturbing your active reader.
- **Panic Key Switch-Back Mode (Settings toggle):**
  - **Off (default):** Stays on the SFW manga even after you press the panic key again to re-enable NSFW.
  - **On:** Pressing the panic key again after a panic switch re-enables NSFW **and** jumps straight back to the exact NSFW manga and page you were reading.

---

## 6. Data Locations

- **Database:** `%APPDATA%\com.akasha.reader\akasha.sqlite`
- **Thumbnail / Cover Cache:** `%APPDATA%\com.akasha.reader\cache`
- **Online Downloads (`.cbz`):** `%USERPROFILE%\Downloads\Akasha Downloads`
