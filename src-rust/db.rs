use crate::cache::now_ms;
use crate::models::*;
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub struct TankoDb {
    pub conn: Mutex<Connection>,
    pub db_path: PathBuf,
}

impl TankoDb {
    pub fn open(app_data_dir: &Path) -> Result<Self, String> {
        std::fs::create_dir_all(app_data_dir).map_err(|e| e.to_string())?;
        let db_path = app_data_dir.join("tanko.sqlite");
        let conn = Connection::open(&db_path).map_err(|e| e.to_string())?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;",
        )
        .map_err(|e| e.to_string())?;

        let db = Self {
            conn: Mutex::new(conn),
            db_path,
        };
        db.migrate()?;
        Ok(db)
    }

    fn migrate(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS libraries (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                path TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                is_demo INTEGER NOT NULL DEFAULT 0,
                added_at INTEGER NOT NULL,
                last_scanned_at INTEGER
            );
            CREATE TABLE IF NOT EXISTS series (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                library_id INTEGER NOT NULL,
                title TEXT NOT NULL,
                sort_title TEXT NOT NULL,
                path TEXT NOT NULL UNIQUE,
                author TEXT NOT NULL DEFAULT '',
                artist TEXT NOT NULL DEFAULT '',
                publisher TEXT NOT NULL DEFAULT '',
                year INTEGER,
                status TEXT NOT NULL DEFAULT 'unknown',
                synopsis TEXT NOT NULL DEFAULT '',
                genres_json TEXT NOT NULL DEFAULT '[]',
                tags_json TEXT NOT NULL DEFAULT '[]',
                rating REAL,
                cover_path TEXT,
                custom_cover INTEGER NOT NULL DEFAULT 0,
                is_favorite INTEGER NOT NULL DEFAULT 0,
                is_nsfw INTEGER NOT NULL DEFAULT 0,
                nsfw_checked INTEGER NOT NULL DEFAULT 0,
                metadata_fetched INTEGER NOT NULL DEFAULT 0,
                chapters_checked INTEGER NOT NULL DEFAULT 0,
                reading_direction TEXT,
                reading_mode TEXT,
                added_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                last_read_at INTEGER,
                FOREIGN KEY (library_id) REFERENCES libraries(id) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS chapters (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                series_id INTEGER NOT NULL,
                title TEXT NOT NULL,
                number REAL,
                volume REAL,
                path TEXT NOT NULL,
                sub_key TEXT NOT NULL DEFAULT '',
                page_start INTEGER,
                page_end INTEGER,
                format TEXT NOT NULL,
                page_count INTEGER NOT NULL DEFAULT 0,
                file_size INTEGER NOT NULL DEFAULT 0,
                sort_order INTEGER NOT NULL DEFAULT 0,
                cover_path TEXT,
                added_at INTEGER NOT NULL,
                UNIQUE(path, sub_key),
                FOREIGN KEY (series_id) REFERENCES series(id) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS reading_progress (
                chapter_id INTEGER PRIMARY KEY,
                current_page INTEGER NOT NULL DEFAULT 0,
                scroll_progress REAL NOT NULL DEFAULT 0,
                is_completed INTEGER NOT NULL DEFAULT 0,
                last_read_at INTEGER NOT NULL,
                FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS bookmarks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                series_id INTEGER NOT NULL,
                chapter_id INTEGER NOT NULL,
                page_index INTEGER NOT NULL,
                note TEXT NOT NULL DEFAULT '',
                thumbnail_path TEXT,
                created_at INTEGER NOT NULL,
                FOREIGN KEY (series_id) REFERENCES series(id) ON DELETE CASCADE,
                FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS collections (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                description TEXT NOT NULL DEFAULT '',
                accent_color TEXT NOT NULL DEFAULT '#3B82F6',
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS collection_items (
                collection_id INTEGER NOT NULL,
                series_id INTEGER NOT NULL,
                added_at INTEGER NOT NULL,
                PRIMARY KEY (collection_id, series_id),
                FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE,
                FOREIGN KEY (series_id) REFERENCES series(id) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value_json TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS online_favorites (
                item_key TEXT PRIMARY KEY,
                is_nsfw INTEGER NOT NULL DEFAULT 0,
                item_json TEXT NOT NULL,
                added_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS online_bookmarks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                item_key TEXT NOT NULL,
                chapter_id TEXT NOT NULL,
                chapter_label TEXT NOT NULL,
                page_index INTEGER NOT NULL,
                is_nsfw INTEGER NOT NULL DEFAULT 0,
                page_url TEXT,
                note TEXT NOT NULL DEFAULT '',
                manga_json TEXT NOT NULL,
                chapter_json TEXT NOT NULL,
                chapters_json TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS online_history (
                item_key TEXT PRIMARY KEY,
                chapter_id TEXT NOT NULL,
                chapter_label TEXT NOT NULL,
                page_index INTEGER NOT NULL,
                total_pages INTEGER NOT NULL DEFAULT 0,
                is_nsfw INTEGER NOT NULL DEFAULT 0,
                manga_json TEXT NOT NULL,
                chapter_json TEXT NOT NULL,
                chapters_json TEXT NOT NULL,
                last_read_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_chapters_series ON chapters(series_id, sort_order);
            CREATE INDEX IF NOT EXISTS idx_bookmarks_series ON bookmarks(series_id);
            CREATE INDEX IF NOT EXISTS idx_online_bookmarks_item ON online_bookmarks(item_key, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_online_history_read ON online_history(last_read_at DESC);",
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    // ==================== SETTINGS ====================

    pub fn get_settings(&self) -> AppSettings {
        let conn = match self.conn.lock() {
            Ok(c) => c,
            Err(_) => return AppSettings::default(),
        };
        let raw: Option<String> = conn
            .query_row(
                "SELECT value_json FROM settings WHERE key = 'app'",
                [],
                |r| r.get(0),
            )
            .optional()
            .unwrap_or(None);

        let mut merged = serde_json::to_value(AppSettings::default()).unwrap_or_default();
        if let Some(json_str) = raw {
            if let Ok(serde_json::Value::Object(patch)) = serde_json::from_str::<serde_json::Value>(&json_str) {
                if let Some(obj) = merged.as_object_mut() {
                    for (k, v) in patch {
                        obj.insert(k, v);
                    }
                }
            }
        }
        serde_json::from_value(merged).unwrap_or_default()
    }

    pub fn update_settings(&self, patch: serde_json::Value) -> AppSettings {
        let current = self.get_settings();
        let mut merged = serde_json::to_value(current).unwrap_or_default();
        if let (Some(obj), serde_json::Value::Object(p)) = (merged.as_object_mut(), patch) {
            for (k, v) in p {
                obj.insert(k, v);
            }
        }
        let next: AppSettings = serde_json::from_value(merged).unwrap_or_default();
        if let Ok(conn) = self.conn.lock() {
            if let Ok(json_str) = serde_json::to_string(&next) {
                let _ = conn.execute(
                    "INSERT INTO settings (key, value_json) VALUES ('app', ?1)
                     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
                    params![json_str],
                );
            }
        }
        next
    }

    // ==================== LIBRARIES ====================

    pub fn get_libraries(&self) -> Vec<LibraryFolder> {
        let Ok(conn) = self.conn.lock() else { return Vec::new() };
        let Ok(mut stmt) = conn.prepare(
            "SELECT l.id, l.path, l.name, l.is_demo, l.added_at, l.last_scanned_at,
                    (SELECT COUNT(*) FROM series s WHERE s.library_id = l.id) AS series_count
             FROM libraries l ORDER BY l.is_demo ASC, l.added_at ASC",
        ) else {
            return Vec::new();
        };
        let rows = stmt.query_map([], |r| {
            Ok(LibraryFolder {
                id: r.get(0)?,
                path: r.get(1)?,
                name: r.get(2)?,
                is_demo: r.get::<_, i64>(3)? != 0,
                added_at: r.get(4)?,
                last_scanned_at: r.get(5)?,
                series_count: r.get(6)?,
            })
        });
        rows.map(|it| it.flatten().collect()).unwrap_or_default()
    }

    pub fn add_library(&self, folder_path: &str, name: Option<&str>, is_demo: bool) -> Result<LibraryFolder, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        if let Ok(existing) = conn.query_row(
            "SELECT l.id, l.path, l.name, l.is_demo, l.added_at, l.last_scanned_at,
                    (SELECT COUNT(*) FROM series s WHERE s.library_id = l.id)
             FROM libraries l WHERE l.path = ?1",
            params![folder_path],
            |r| {
                Ok(LibraryFolder {
                    id: r.get(0)?,
                    path: r.get(1)?,
                    name: r.get(2)?,
                    is_demo: r.get::<_, i64>(3)? != 0,
                    added_at: r.get(4)?,
                    last_scanned_at: r.get(5)?,
                    series_count: r.get(6)?,
                })
            },
        ) {
            return Ok(existing);
        }

        let clean_name = name
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| {
                Path::new(folder_path)
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| folder_path.to_string())
            });
        let now = now_ms();
        conn.execute(
            "INSERT INTO libraries (path, name, is_demo, added_at) VALUES (?1, ?2, ?3, ?4)",
            params![folder_path, clean_name, if is_demo { 1 } else { 0 }, now],
        )
        .map_err(|e| e.to_string())?;
        let id = conn.last_insert_rowid();
        Ok(LibraryFolder {
            id,
            path: folder_path.to_string(),
            name: clean_name,
            is_demo,
            added_at: now,
            last_scanned_at: None,
            series_count: 0,
        })
    }

    pub fn remove_library(&self, id: i64) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("DELETE FROM libraries WHERE id = ?1", params![id]);
        }
    }

    pub fn remove_demo_library(&self) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("DELETE FROM libraries WHERE is_demo = 1", []);
        }
    }

    pub fn mark_library_scanned(&self, id: i64) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute(
                "UPDATE libraries SET last_scanned_at = ?1 WHERE id = ?2",
                params![now_ms(), id],
            );
        }
    }

    // ==================== SERIES & CHAPTERS ====================

    pub fn get_all_series(&self) -> Vec<Series> {
        let Ok(conn) = self.conn.lock() else { return Vec::new() };
        Self::query_series_list(&conn, None)
    }

    pub fn get_series_by_id(&self, id: i64) -> Option<Series> {
        let conn = self.conn.lock().ok()?;
        Self::query_series_list(&conn, Some(id)).into_iter().next()
    }

    fn query_series_list(conn: &Connection, only_id: Option<i64>) -> Vec<Series> {
        let sql = if only_id.is_some() {
            "SELECT id, library_id, title, sort_title, path, author, artist, publisher, year,
                    status, synopsis, genres_json, tags_json, rating, cover_path, custom_cover,
                    is_favorite, is_nsfw, nsfw_checked, metadata_fetched, chapters_checked,
                    reading_direction, reading_mode, added_at, updated_at, last_read_at
             FROM series WHERE id = ?1"
        } else {
            "SELECT id, library_id, title, sort_title, path, author, artist, publisher, year,
                    status, synopsis, genres_json, tags_json, rating, cover_path, custom_cover,
                    is_favorite, is_nsfw, nsfw_checked, metadata_fetched, chapters_checked,
                    reading_direction, reading_mode, added_at, updated_at, last_read_at
             FROM series ORDER BY sort_title COLLATE NOCASE ASC"
        };

        let mut base_rows: Vec<Series> = Vec::new();
        if let Ok(mut stmt) = conn.prepare(sql) {
            let mapper = |r: &rusqlite::Row<'_>| {
                let genres_json: String = r.get(11)?;
                let tags_json: String = r.get(12)?;
                Ok(Series {
                    id: r.get(0)?,
                    library_id: r.get(1)?,
                    title: r.get(2)?,
                    sort_title: r.get(3)?,
                    path: r.get(4)?,
                    author: r.get(5)?,
                    artist: r.get(6)?,
                    publisher: r.get(7)?,
                    year: r.get(8)?,
                    status: r.get(9)?,
                    synopsis: r.get(10)?,
                    genres: serde_json::from_str(&genres_json).unwrap_or_default(),
                    tags: serde_json::from_str(&tags_json).unwrap_or_default(),
                    rating: r.get(13)?,
                    cover_path: r.get(14)?,
                    custom_cover: r.get::<_, i64>(15)? != 0,
                    is_favorite: r.get::<_, i64>(16)? != 0,
                    is_nsfw: r.get::<_, i64>(17)? != 0,
                    nsfw_checked: r.get::<_, i64>(18)? != 0,
                    metadata_fetched: r.get::<_, i64>(19)? != 0,
                    chapters_checked: r.get::<_, i64>(20)? != 0,
                    reading_direction: r.get(21)?,
                    reading_mode: r.get(22)?,
                    added_at: r.get(23)?,
                    updated_at: r.get(24)?,
                    last_read_at: r.get(25)?,
                    chapter_count: 0,
                    read_chapter_count: 0,
                    total_pages: 0,
                    read_pages: 0,
                    formats: Vec::new(),
                    latest_chapter_id: None,
                    resume_chapter_id: None,
                    resume_page: 0,
                    collection_ids: Vec::new(),
                })
            };
            if let Some(sid) = only_id {
                if let Ok(rows) = stmt.query_map(params![sid], mapper) {
                    base_rows = rows.flatten().collect();
                }
            } else if let Ok(rows) = stmt.query_map([], mapper) {
                base_rows = rows.flatten().collect();
            }
        }

        if base_rows.is_empty() {
            return base_rows;
        }

        // Load chapters + progress once to compute aggregates cleanly in O(N)
        type ChapterAgg = (i64, String, i64, i64, bool, Option<i64>);
        let mut ch_by_series: HashMap<i64, Vec<ChapterAgg>> = HashMap::new();
        if let Ok(mut stmt) = conn.prepare(
            "SELECT c.id, c.series_id, c.format, c.page_count,
                    COALESCE(rp.current_page, 0), COALESCE(rp.is_completed, 0), rp.last_read_at
             FROM chapters c
             LEFT JOIN reading_progress rp ON rp.chapter_id = c.id
             ORDER BY c.sort_order ASC, c.id ASC",
        ) {
            if let Ok(rows) = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, i64>(1)?,
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, i64>(4)?,
                    r.get::<_, i64>(5)? != 0,
                    r.get::<_, Option<i64>>(6)?,
                ))
            }) {
                for (sid, cid, fmt, pc, cur_p, done, lra) in rows.flatten() {
                    ch_by_series.entry(sid).or_default().push((cid, fmt, pc, cur_p, done, lra));
                }
            }
        }

        let mut cols_by_series: HashMap<i64, Vec<i64>> = HashMap::new();
        if let Ok(mut stmt) = conn.prepare("SELECT series_id, collection_id FROM collection_items") {
            if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))) {
                for (sid, col_id) in rows.flatten() {
                    cols_by_series.entry(sid).or_default().push(col_id);
                }
            }
        }

        for s in &mut base_rows {
            if let Some(chs) = ch_by_series.get(&s.id) {
                s.chapter_count = chs.len() as i64;
                let mut fmt_set = Vec::new();
                let mut latest_read: Option<(i64, i64, i64)> = None; // (last_read_at, cid, page)
                let mut first_unread: Option<i64> = None;

                for (cid, fmt, pc, cur_p, done, lra) in chs {
                    if !fmt_set.contains(fmt) {
                        fmt_set.push(fmt.clone());
                    }
                    s.total_pages += *pc;
                    if *done {
                        s.read_chapter_count += 1;
                        s.read_pages += *pc;
                    } else {
                        s.read_pages += (*cur_p).min(*pc);
                        if first_unread.is_none() {
                            first_unread = Some(*cid);
                        }
                    }
                    if let Some(t) = lra {
                        if latest_read.map(|x| *t > x.0).unwrap_or(true) {
                            latest_read = Some((*t, *cid, *cur_p));
                        }
                    }
                    s.latest_chapter_id = Some(*cid);
                }
                s.formats = fmt_set;
                if let Some((_, cid, page)) = latest_read {
                    s.resume_chapter_id = Some(cid);
                    s.resume_page = page;
                } else if let Some(cid) = first_unread.or_else(|| chs.first().map(|c| c.0)) {
                    s.resume_chapter_id = Some(cid);
                    s.resume_page = 0;
                }
            }
            if let Some(cids) = cols_by_series.get(&s.id) {
                s.collection_ids = cids.clone();
            }
        }

        base_rows
    }

    #[allow(clippy::too_many_arguments)]
    pub fn upsert_series_from_scan(
        &self,
        library_id: i64,
        title: &str,
        series_path: &str,
        author: &str,
        artist: &str,
        publisher: &str,
        year: Option<i64>,
        synopsis: &str,
        genres: &[String],
        tags: &[String],
        is_nsfw: bool,
        reading_direction: Option<&str>,
    ) -> Result<(i64, bool), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = now_ms();
        let sort_title = title.trim().to_lowercase();

        if let Ok((id, custom_cover, nsfw_checked, existing_nsfw)) = conn.query_row(
            "SELECT id, custom_cover, nsfw_checked, is_nsfw FROM series WHERE path = ?1",
            params![series_path],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, i64>(1)? != 0,
                    r.get::<_, i64>(2)? != 0,
                    r.get::<_, i64>(3)? != 0,
                ))
            },
        ) {
            let final_nsfw = if nsfw_checked { existing_nsfw } else { existing_nsfw || is_nsfw };
            conn.execute(
                "UPDATE series SET library_id = ?1, is_nsfw = ?2, updated_at = ?3 WHERE id = ?4",
                params![library_id, if final_nsfw { 1 } else { 0 }, now, id],
            )
            .map_err(|e| e.to_string())?;
            return Ok((id, custom_cover));
        }

        let genres_json = serde_json::to_string(genres).unwrap_or_else(|_| "[]".to_string());
        let tags_json = serde_json::to_string(tags).unwrap_or_else(|_| "[]".to_string());
        conn.execute(
            "INSERT INTO series (
                library_id, title, sort_title, path, author, artist, publisher, year,
                status, synopsis, genres_json, tags_json, is_nsfw, nsfw_checked,
                reading_direction, added_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'unknown', ?9, ?10, ?11, ?12, 1, ?13, ?14, ?14)",
            params![
                library_id,
                title,
                sort_title,
                series_path,
                author,
                artist,
                publisher,
                year,
                synopsis,
                genres_json,
                tags_json,
                if is_nsfw { 1 } else { 0 },
                reading_direction,
                now
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok((conn.last_insert_rowid(), false))
    }

    #[allow(clippy::too_many_arguments)]
    pub fn upsert_chapter_from_scan(
        &self,
        series_id: i64,
        title: &str,
        number: Option<f64>,
        volume: Option<f64>,
        path: &str,
        sub_key: &str,
        format: &str,
        page_count: i64,
        file_size: i64,
        sort_order: i64,
    ) -> Result<i64, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = now_ms();
        if let Ok(id) = conn.query_row(
            "SELECT id FROM chapters WHERE path = ?1 AND sub_key = ?2",
            params![path, sub_key],
            |r| r.get::<_, i64>(0),
        ) {
            let _ = conn.execute(
                "UPDATE chapters SET series_id = ?1, title = ?2, number = ?3, volume = ?4,
                                     format = ?5, page_count = CASE WHEN ?6 > 0 THEN ?6 ELSE page_count END,
                                     file_size = ?7, sort_order = ?8
                 WHERE id = ?9",
                params![series_id, title, number, volume, format, page_count, file_size, sort_order, id],
            );
            return Ok(id);
        }
        conn.execute(
            "INSERT INTO chapters (
                series_id, title, number, volume, path, sub_key, format,
                page_count, file_size, sort_order, added_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![series_id, title, number, volume, path, sub_key, format, page_count, file_size, sort_order, now],
        )
        .map_err(|e| e.to_string())?;
        Ok(conn.last_insert_rowid())
    }

    pub fn update_series_cover(&self, series_id: i64, cover_path: Option<&str>, custom: bool) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute(
                "UPDATE series SET cover_path = ?1, custom_cover = ?2, updated_at = ?3 WHERE id = ?4",
                params![cover_path, if custom { 1 } else { 0 }, now_ms(), series_id],
            );
        }
    }

    pub fn update_series_metadata(&self, id: i64, patch: &SeriesMetadataUpdate) -> Option<Series> {
        let current = self.get_series_by_id(id)?;
        let title = patch.title.clone().unwrap_or(current.title);
        let sort_title = patch.sort_title.clone().unwrap_or_else(|| title.trim().to_lowercase());
        let author = patch.author.clone().unwrap_or(current.author);
        let artist = patch.artist.clone().unwrap_or(current.artist);
        let publisher = patch.publisher.clone().unwrap_or(current.publisher);
        let year = patch.year.unwrap_or(current.year);
        let status = patch.status.clone().unwrap_or(current.status);
        let synopsis = patch.synopsis.clone().unwrap_or(current.synopsis);
        let genres = patch.genres.clone().unwrap_or(current.genres);
        let tags = patch.tags.clone().unwrap_or(current.tags);
        let rating = patch.rating.unwrap_or(current.rating);
        let is_favorite = patch.is_favorite.unwrap_or(current.is_favorite);
        let is_nsfw = patch.is_nsfw.unwrap_or(current.is_nsfw);
        let nsfw_checked = patch.nsfw_checked.unwrap_or(current.nsfw_checked);
        let reading_direction = patch.reading_direction.clone().unwrap_or(current.reading_direction);
        let reading_mode = patch.reading_mode.clone().unwrap_or(current.reading_mode);

        let genres_json = serde_json::to_string(&genres).unwrap_or_else(|_| "[]".to_string());
        let tags_json = serde_json::to_string(&tags).unwrap_or_else(|_| "[]".to_string());

        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute(
                "UPDATE series SET
                    title = ?1, sort_title = ?2, author = ?3, artist = ?4, publisher = ?5,
                    year = ?6, status = ?7, synopsis = ?8, genres_json = ?9, tags_json = ?10,
                    rating = ?11, is_favorite = ?12, is_nsfw = ?13, nsfw_checked = ?14,
                    reading_direction = ?15, reading_mode = ?16, updated_at = ?17
                 WHERE id = ?18",
                params![
                    title,
                    sort_title,
                    author,
                    artist,
                    publisher,
                    year,
                    status,
                    synopsis,
                    genres_json,
                    tags_json,
                    rating,
                    if is_favorite { 1 } else { 0 },
                    if is_nsfw { 1 } else { 0 },
                    if nsfw_checked { 1 } else { 0 },
                    reading_direction,
                    reading_mode,
                    now_ms(),
                    id
                ],
            );
        }
        self.get_series_by_id(id)
    }

    pub fn toggle_favorite(&self, id: i64) -> Option<Series> {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute(
                "UPDATE series SET is_favorite = CASE WHEN is_favorite = 1 THEN 0 ELSE 1 END, updated_at = ?1 WHERE id = ?2",
                params![now_ms(), id],
            );
        }
        self.get_series_by_id(id)
    }

    pub fn toggle_nsfw(&self, id: i64) -> Option<Series> {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute(
                "UPDATE series SET is_nsfw = CASE WHEN is_nsfw = 1 THEN 0 ELSE 1 END, nsfw_checked = 1, updated_at = ?1 WHERE id = ?2",
                params![now_ms(), id],
            );
        }
        self.get_series_by_id(id)
    }

    pub fn set_series_nsfw_result(&self, id: i64, is_nsfw: bool) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute(
                "UPDATE series SET is_nsfw = ?1, nsfw_checked = 1, updated_at = ?2 WHERE id = ?3",
                params![if is_nsfw { 1 } else { 0 }, now_ms(), id],
            );
        }
    }

    pub fn mark_series_nsfw_checked(&self, id: i64) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("UPDATE series SET nsfw_checked = 1 WHERE id = ?1", params![id]);
        }
    }

    pub fn reset_all_nsfw_checked(&self) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("UPDATE series SET nsfw_checked = 0", []);
        }
    }

    pub fn mark_series_metadata_fetched(&self, id: i64) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("UPDATE series SET metadata_fetched = 1 WHERE id = ?1", params![id]);
        }
    }

    pub fn reset_missing_metadata_fetched(&self) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("UPDATE series SET metadata_fetched = 0 WHERE synopsis = ''", []);
        }
    }

    pub fn set_series_chapters_checked(&self, id: i64, checked: bool) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute(
                "UPDATE series SET chapters_checked = ?1 WHERE id = ?2",
                params![if checked { 1 } else { 0 }, id],
            );
        }
    }

    pub fn reset_missing_chapters_checked(&self) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("UPDATE series SET chapters_checked = 0", []);
        }
    }

    pub fn get_chapters_by_series(&self, series_id: i64) -> Vec<Chapter> {
        let Ok(conn) = self.conn.lock() else { return Vec::new() };
        let Ok(mut stmt) = conn.prepare(
            "SELECT c.id, c.series_id, c.title, c.number, c.volume, c.path, c.sub_key,
                    c.page_start, c.page_end, c.format, c.page_count, c.file_size,
                    c.sort_order, c.cover_path, COALESCE(rp.current_page, 0),
                    COALESCE(rp.scroll_progress, 0.0), COALESCE(rp.is_completed, 0),
                    rp.last_read_at, c.added_at
             FROM chapters c
             LEFT JOIN reading_progress rp ON rp.chapter_id = c.id
             WHERE c.series_id = ?1
             ORDER BY c.sort_order ASC, c.id ASC",
        ) else {
            return Vec::new();
        };
        let rows = stmt.query_map(params![series_id], |r| {
            Ok(Chapter {
                id: r.get(0)?,
                series_id: r.get(1)?,
                title: r.get(2)?,
                number: r.get(3)?,
                volume: r.get(4)?,
                path: r.get(5)?,
                sub_key: r.get(6)?,
                page_start: r.get(7)?,
                page_end: r.get(8)?,
                format: r.get(9)?,
                page_count: r.get(10)?,
                file_size: r.get(11)?,
                sort_order: r.get(12)?,
                cover_path: r.get(13)?,
                current_page: r.get(14)?,
                scroll_progress: r.get(15)?,
                is_completed: r.get::<_, i64>(16)? != 0,
                last_read_at: r.get(17)?,
                added_at: r.get(18)?,
            })
        });
        rows.map(|it| it.flatten().collect()).unwrap_or_default()
    }

    pub fn get_chapter_by_id(&self, chapter_id: i64) -> Option<Chapter> {
        let conn = self.conn.lock().ok()?;
        conn.query_row(
            "SELECT c.id, c.series_id, c.title, c.number, c.volume, c.path, c.sub_key,
                    c.page_start, c.page_end, c.format, c.page_count, c.file_size,
                    c.sort_order, c.cover_path, COALESCE(rp.current_page, 0),
                    COALESCE(rp.scroll_progress, 0.0), COALESCE(rp.is_completed, 0),
                    rp.last_read_at, c.added_at
             FROM chapters c
             LEFT JOIN reading_progress rp ON rp.chapter_id = c.id
             WHERE c.id = ?1",
            params![chapter_id],
            |r| {
                Ok(Chapter {
                    id: r.get(0)?,
                    series_id: r.get(1)?,
                    title: r.get(2)?,
                    number: r.get(3)?,
                    volume: r.get(4)?,
                    path: r.get(5)?,
                    sub_key: r.get(6)?,
                    page_start: r.get(7)?,
                    page_end: r.get(8)?,
                    format: r.get(9)?,
                    page_count: r.get(10)?,
                    file_size: r.get(11)?,
                    sort_order: r.get(12)?,
                    cover_path: r.get(13)?,
                    current_page: r.get(14)?,
                    scroll_progress: r.get(15)?,
                    is_completed: r.get::<_, i64>(16)? != 0,
                    last_read_at: r.get(17)?,
                    added_at: r.get(18)?,
                })
            },
        )
        .optional()
        .ok()
        .flatten()
    }

    pub fn split_chapter(&self, parent_chapter_id: i64, splits: &[SplitInput]) -> Vec<Chapter> {
        let Some(parent) = self.get_chapter_by_id(parent_chapter_id) else {
            return Vec::new();
        };
        if splits.is_empty() {
            return self.get_chapters_by_series(parent.series_id);
        }
        if let Ok(mut conn) = self.conn.lock() {
            if let Ok(tx) = conn.transaction() {
                let _ = tx.execute(
                    "DELETE FROM chapters WHERE path = ?1 AND sub_key = ''",
                    params![parent.path],
                );
                let now = now_ms();
                for (idx, sp) in splits.iter().enumerate() {
                    let count = (sp.page_end - sp.page_start + 1).max(1);
                    let _ = tx.execute(
                        "INSERT INTO chapters (
                            series_id, title, number, volume, path, sub_key,
                            page_start, page_end, format, page_count, file_size, sort_order, added_at
                         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
                         ON CONFLICT(path, sub_key) DO UPDATE SET
                            title = excluded.title, number = excluded.number, volume = excluded.volume,
                            page_start = excluded.page_start, page_end = excluded.page_end,
                            page_count = excluded.page_count, sort_order = excluded.sort_order",
                        params![
                            parent.series_id,
                            sp.title,
                            sp.number,
                            sp.volume,
                            parent.path,
                            sp.sub_key,
                            sp.page_start,
                            sp.page_end,
                            parent.format,
                            count,
                            parent.file_size,
                            idx as i64,
                            now
                        ],
                    );
                }
                let _ = tx.execute(
                    "UPDATE series SET chapters_checked = 1 WHERE id = ?1",
                    params![parent.series_id],
                );
                let _ = tx.commit();
            }
        }
        self.get_chapters_by_series(parent.series_id)
    }

    pub fn update_chapter_page_count(&self, chapter_id: i64, page_count: i64) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute(
                "UPDATE chapters SET page_count = ?1 WHERE id = ?2",
                params![page_count, chapter_id],
            );
        }
    }

    pub fn update_chapter_cover(&self, chapter_id: i64, cover_path: Option<&str>) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute(
                "UPDATE chapters SET cover_path = ?1 WHERE id = ?2",
                params![cover_path, chapter_id],
            );
        }
    }

    pub fn save_reading_progress(&self, input: &SaveProgressInput) {
        let Ok(conn) = self.conn.lock() else { return };
        let now = now_ms();
        let done = if input.is_completed.unwrap_or(false) { 1 } else { 0 };
        let scroll = input.scroll_progress.unwrap_or(0.0);
        let _ = conn.execute(
            "INSERT INTO reading_progress (chapter_id, current_page, scroll_progress, is_completed, last_read_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(chapter_id) DO UPDATE SET
                current_page = excluded.current_page,
                scroll_progress = excluded.scroll_progress,
                is_completed = excluded.is_completed,
                last_read_at = excluded.last_read_at",
            params![input.chapter_id, input.current_page, scroll, done, now],
        );
        let _ = conn.execute(
            "UPDATE series SET last_read_at = ?1 WHERE id = (SELECT series_id FROM chapters WHERE id = ?2)",
            params![now, input.chapter_id],
        );
    }

    pub fn mark_chapter_read(&self, chapter_id: i64, is_completed: bool) {
        let Ok(conn) = self.conn.lock() else { return };
        let now = now_ms();
        if is_completed {
            let pc: i64 = conn
                .query_row("SELECT page_count FROM chapters WHERE id = ?1", params![chapter_id], |r| r.get(0))
                .unwrap_or(1);
            let _ = conn.execute(
                "INSERT INTO reading_progress (chapter_id, current_page, scroll_progress, is_completed, last_read_at)
                 VALUES (?1, ?2, 1.0, 1, ?3)
                 ON CONFLICT(chapter_id) DO UPDATE SET current_page = excluded.current_page, scroll_progress = 1.0, is_completed = 1, last_read_at = excluded.last_read_at",
                params![chapter_id, (pc - 1).max(0), now],
            );
        } else {
            let _ = conn.execute("DELETE FROM reading_progress WHERE chapter_id = ?1", params![chapter_id]);
        }
    }

    pub fn mark_series_read(&self, series_id: i64, is_completed: bool) {
        let chs = self.get_chapters_by_series(series_id);
        for c in chs {
            self.mark_chapter_read(c.id, is_completed);
        }
    }

    // ==================== BOOKMARKS ====================

    pub fn get_bookmarks(&self, series_id: Option<i64>) -> Vec<Bookmark> {
        let Ok(conn) = self.conn.lock() else { return Vec::new() };
        let sql = if series_id.is_some() {
            "SELECT b.id, b.series_id, b.chapter_id, b.page_index, b.note, b.thumbnail_path, b.created_at,
                    s.title, c.title, c.format, s.cover_path
             FROM bookmarks b
             JOIN series s ON s.id = b.series_id
             JOIN chapters c ON c.id = b.chapter_id
             WHERE b.series_id = ?1
             ORDER BY b.created_at DESC"
        } else {
            "SELECT b.id, b.series_id, b.chapter_id, b.page_index, b.note, b.thumbnail_path, b.created_at,
                    s.title, c.title, c.format, s.cover_path
             FROM bookmarks b
             JOIN series s ON s.id = b.series_id
             JOIN chapters c ON c.id = b.chapter_id
             ORDER BY b.created_at DESC"
        };
        let Ok(mut stmt) = conn.prepare(sql) else { return Vec::new() };
        let mapper = |r: &rusqlite::Row<'_>| {
            Ok(Bookmark {
                id: r.get(0)?,
                series_id: r.get(1)?,
                chapter_id: r.get(2)?,
                page_index: r.get(3)?,
                note: r.get(4)?,
                thumbnail_path: r.get(5)?,
                created_at: r.get(6)?,
                series_title: r.get(7)?,
                chapter_title: r.get(8)?,
                chapter_format: r.get(9)?,
                series_cover_path: r.get(10)?,
            })
        };
        if let Some(sid) = series_id {
            stmt.query_map(params![sid], mapper)
                .map(|it| it.flatten().collect())
                .unwrap_or_default()
        } else {
            stmt.query_map([], mapper)
                .map(|it| it.flatten().collect())
                .unwrap_or_default()
        }
    }

    pub fn add_bookmark(&self, input: &AddBookmarkInput, thumb_path: Option<String>) -> Result<Bookmark, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = now_ms();
        let note = input.note.clone().unwrap_or_default();
        conn.execute(
            "INSERT INTO bookmarks (series_id, chapter_id, page_index, note, thumbnail_path, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![input.series_id, input.chapter_id, input.page_index, note, thumb_path, now],
        )
        .map_err(|e| e.to_string())?;
        let id = conn.last_insert_rowid();
        drop(conn);
        self.get_bookmarks(Some(input.series_id))
            .into_iter()
            .find(|b| b.id == id)
            .ok_or_else(|| "Bookmark created but not found".to_string())
    }

    pub fn update_bookmark_note(&self, id: i64, note: &str) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("UPDATE bookmarks SET note = ?1 WHERE id = ?2", params![note, id]);
        }
    }

    pub fn remove_bookmark(&self, id: i64) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("DELETE FROM bookmarks WHERE id = ?1", params![id]);
        }
    }

    // ==================== COLLECTIONS ====================

    pub fn get_collections(&self) -> Vec<Collection> {
        let Ok(conn) = self.conn.lock() else { return Vec::new() };
        let Ok(mut stmt) = conn.prepare(
            "SELECT id, name, description, accent_color, created_at FROM collections ORDER BY name COLLATE NOCASE ASC",
        ) else {
            return Vec::new();
        };
        let mut cols: Vec<Collection> = stmt
            .query_map([], |r| {
                Ok(Collection {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    description: r.get(2)?,
                    accent_color: r.get(3)?,
                    created_at: r.get(4)?,
                    series_count: 0,
                    cover_paths: Vec::new(),
                })
            })
            .map(|it| it.flatten().collect())
            .unwrap_or_default();

        for c in &mut cols {
            if let Ok(mut s2) = conn.prepare(
                "SELECT s.cover_path FROM collection_items ci
                 JOIN series s ON s.id = ci.series_id
                 WHERE ci.collection_id = ?1
                 ORDER BY ci.added_at DESC",
            ) {
                let covers: Vec<Option<String>> = s2
                    .query_map(params![c.id], |r| r.get(0))
                    .map(|it| it.flatten().collect())
                    .unwrap_or_default();
                c.series_count = covers.len() as i64;
                c.cover_paths = covers.into_iter().flatten().take(4).collect();
            }
        }
        cols
    }

    pub fn create_collection(&self, name: &str, description: &str, accent: &str) -> Result<Collection, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = now_ms();
        conn.execute(
            "INSERT INTO collections (name, description, accent_color, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![name.trim(), description, accent, now],
        )
        .map_err(|e| e.to_string())?;
        let id = conn.last_insert_rowid();
        Ok(Collection {
            id,
            name: name.trim().to_string(),
            description: description.to_string(),
            accent_color: accent.to_string(),
            created_at: now,
            series_count: 0,
            cover_paths: Vec::new(),
        })
    }

    pub fn update_collection(&self, id: i64, name: &str, description: &str, accent: &str) -> Option<Collection> {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute(
                "UPDATE collections SET name = ?1, description = ?2, accent_color = ?3 WHERE id = ?4",
                params![name.trim(), description, accent, id],
            );
        }
        self.get_collections().into_iter().find(|c| c.id == id)
    }

    pub fn delete_collection(&self, id: i64) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("DELETE FROM collections WHERE id = ?1", params![id]);
        }
    }

    pub fn set_series_collections(&self, series_id: i64, collection_ids: &[i64]) {
        if let Ok(mut conn) = self.conn.lock() {
            if let Ok(tx) = conn.transaction() {
                let _ = tx.execute("DELETE FROM collection_items WHERE series_id = ?1", params![series_id]);
                let now = now_ms();
                for cid in collection_ids {
                    let _ = tx.execute(
                        "INSERT OR IGNORE INTO collection_items (collection_id, series_id, added_at) VALUES (?1, ?2, ?3)",
                        params![cid, series_id, now],
                    );
                }
                let _ = tx.commit();
            }
        }
    }

    pub fn toggle_series_in_collection(&self, collection_id: i64, series_id: i64) -> bool {
        let Ok(conn) = self.conn.lock() else { return false };
        let exists: bool = conn
            .query_row(
                "SELECT 1 FROM collection_items WHERE collection_id = ?1 AND series_id = ?2",
                params![collection_id, series_id],
                |_| Ok(true),
            )
            .optional()
            .unwrap_or(None)
            .unwrap_or(false);
        if exists {
            let _ = conn.execute(
                "DELETE FROM collection_items WHERE collection_id = ?1 AND series_id = ?2",
                params![collection_id, series_id],
            );
            false
        } else {
            let _ = conn.execute(
                "INSERT INTO collection_items (collection_id, series_id, added_at) VALUES (?1, ?2, ?3)",
                params![collection_id, series_id, now_ms()],
            );
            true
        }
    }

    // ==================== ONLINE PERSISTENCE ====================

    pub fn get_online_favorites(&self) -> Vec<OnlineFavorite> {
        let Ok(conn) = self.conn.lock() else { return Vec::new() };
        let Ok(mut stmt) = conn.prepare(
            "SELECT item_key, is_nsfw, item_json, added_at FROM online_favorites ORDER BY added_at DESC",
        ) else {
            return Vec::new();
        };
        stmt.query_map([], |r| {
            let json_str: String = r.get(2)?;
            let item: OnlineMangaItem = serde_json::from_str(&json_str).map_err(|_| rusqlite::Error::InvalidQuery)?;
            Ok(OnlineFavorite {
                item_key: r.get(0)?,
                is_nsfw: r.get::<_, i64>(1)? != 0,
                item,
                added_at: r.get(3)?,
            })
        })
        .map(|it| it.flatten().collect())
        .unwrap_or_default()
    }

    pub fn toggle_online_favorite(&self, item: &OnlineMangaItem) -> bool {
        let Ok(conn) = self.conn.lock() else { return false };
        let exists: bool = conn
            .query_row(
                "SELECT 1 FROM online_favorites WHERE item_key = ?1",
                params![item.key],
                |_| Ok(true),
            )
            .optional()
            .unwrap_or(None)
            .unwrap_or(false);
        if exists {
            let _ = conn.execute("DELETE FROM online_favorites WHERE item_key = ?1", params![item.key]);
            false
        } else {
            let json_str = serde_json::to_string(item).unwrap_or_default();
            let _ = conn.execute(
                "INSERT INTO online_favorites (item_key, is_nsfw, item_json, added_at) VALUES (?1, ?2, ?3, ?4)",
                params![item.key, if item.is_nsfw { 1 } else { 0 }, json_str, now_ms()],
            );
            true
        }
    }

    pub fn get_online_bookmarks(&self) -> Vec<OnlineBookmark> {
        let Ok(conn) = self.conn.lock() else { return Vec::new() };
        let Ok(mut stmt) = conn.prepare(
            "SELECT id, item_key, chapter_id, chapter_label, page_index, is_nsfw, page_url, note,
                    manga_json, chapter_json, chapters_json, created_at
             FROM online_bookmarks ORDER BY created_at DESC",
        ) else {
            return Vec::new();
        };
        stmt.query_map([], |r| {
            let manga_s: String = r.get(8)?;
            let ch_s: String = r.get(9)?;
            let chs_s: String = r.get(10)?;
            Ok(OnlineBookmark {
                id: r.get(0)?,
                item_key: r.get(1)?,
                chapter_id: r.get(2)?,
                chapter_label: r.get(3)?,
                page_index: r.get(4)?,
                is_nsfw: r.get::<_, i64>(5)? != 0,
                page_url: r.get(6)?,
                note: r.get(7)?,
                manga: serde_json::from_str(&manga_s).map_err(|_| rusqlite::Error::InvalidQuery)?,
                chapter: serde_json::from_str(&ch_s).map_err(|_| rusqlite::Error::InvalidQuery)?,
                chapters: serde_json::from_str(&chs_s).unwrap_or_default(),
                created_at: r.get(11)?,
            })
        })
        .map(|it| it.flatten().collect())
        .unwrap_or_default()
    }

    pub fn add_online_bookmark(&self, input: &OnlineBookmarkInput) -> Result<OnlineBookmark, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = now_ms();
        let manga_json = serde_json::to_string(&input.manga).map_err(|e| e.to_string())?;
        let ch_json = serde_json::to_string(&input.chapter).map_err(|e| e.to_string())?;
        let chs_json = serde_json::to_string(&input.chapters).map_err(|e| e.to_string())?;
        let note = input.note.clone().unwrap_or_default();
        conn.execute(
            "INSERT INTO online_bookmarks (
                item_key, chapter_id, chapter_label, page_index, is_nsfw, page_url, note,
                manga_json, chapter_json, chapters_json, created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                input.manga.key,
                input.chapter.id,
                input.chapter_label,
                input.page_index,
                if input.manga.is_nsfw { 1 } else { 0 },
                input.page_url,
                note,
                manga_json,
                ch_json,
                chs_json,
                now
            ],
        )
        .map_err(|e| e.to_string())?;
        let id = conn.last_insert_rowid();
        Ok(OnlineBookmark {
            id,
            item_key: input.manga.key.clone(),
            chapter_id: input.chapter.id.clone(),
            chapter_label: input.chapter_label.clone(),
            page_index: input.page_index,
            is_nsfw: input.manga.is_nsfw,
            page_url: input.page_url.clone(),
            note,
            manga: input.manga.clone(),
            chapter: input.chapter.clone(),
            chapters: input.chapters.clone(),
            created_at: now,
        })
    }

    pub fn remove_online_bookmark(&self, id: i64) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("DELETE FROM online_bookmarks WHERE id = ?1", params![id]);
        }
    }

    pub fn get_online_history(&self) -> Vec<OnlineHistoryEntry> {
        let Ok(conn) = self.conn.lock() else { return Vec::new() };
        let Ok(mut stmt) = conn.prepare(
            "SELECT item_key, chapter_id, chapter_label, page_index, total_pages, is_nsfw,
                    manga_json, chapter_json, chapters_json, last_read_at
             FROM online_history ORDER BY last_read_at DESC LIMIT 60",
        ) else {
            return Vec::new();
        };
        stmt.query_map([], |r| {
            let manga_s: String = r.get(6)?;
            let ch_s: String = r.get(7)?;
            let chs_s: String = r.get(8)?;
            Ok(OnlineHistoryEntry {
                item_key: r.get(0)?,
                chapter_id: r.get(1)?,
                chapter_label: r.get(2)?,
                page_index: r.get(3)?,
                total_pages: r.get(4)?,
                is_nsfw: r.get::<_, i64>(5)? != 0,
                manga: serde_json::from_str(&manga_s).map_err(|_| rusqlite::Error::InvalidQuery)?,
                chapter: serde_json::from_str(&ch_s).map_err(|_| rusqlite::Error::InvalidQuery)?,
                chapters: serde_json::from_str(&chs_s).unwrap_or_default(),
                last_read_at: r.get(9)?,
            })
        })
        .map(|it| it.flatten().collect())
        .unwrap_or_default()
    }

    pub fn save_online_history(&self, input: &OnlineHistoryInput) {
        let Ok(conn) = self.conn.lock() else { return };
        let manga_json = serde_json::to_string(&input.manga).unwrap_or_default();
        let ch_json = serde_json::to_string(&input.chapter).unwrap_or_default();
        let chs_json = serde_json::to_string(&input.chapters).unwrap_or_default();
        let _ = conn.execute(
            "INSERT INTO online_history (
                item_key, chapter_id, chapter_label, page_index, total_pages, is_nsfw,
                manga_json, chapter_json, chapters_json, last_read_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT(item_key) DO UPDATE SET
                chapter_id = excluded.chapter_id,
                chapter_label = excluded.chapter_label,
                page_index = excluded.page_index,
                total_pages = excluded.total_pages,
                is_nsfw = excluded.is_nsfw,
                manga_json = excluded.manga_json,
                chapter_json = excluded.chapter_json,
                chapters_json = excluded.chapters_json,
                last_read_at = excluded.last_read_at",
            params![
                input.manga.key,
                input.chapter.id,
                input.chapter_label,
                input.page_index,
                input.total_pages,
                if input.manga.is_nsfw { 1 } else { 0 },
                manga_json,
                ch_json,
                chs_json,
                now_ms()
            ],
        );
    }

    pub fn remove_online_history(&self, item_key: &str) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("DELETE FROM online_history WHERE item_key = ?1", params![item_key]);
        }
    }

    // ==================== STATS ====================

    pub fn get_stats(&self, cache_size_bytes: u64) -> LibraryStats {
        let series = self.get_all_series();
        let total_series = series.len() as i64;
        let mut total_chapters = 0i64;
        let mut in_progress_series = 0i64;
        let mut completed_series = 0i64;
        let mut total_favorites = 0i64;

        for s in &series {
            total_chapters += s.chapter_count;
            if s.is_favorite {
                total_favorites += 1;
            }
            if s.chapter_count > 0 && s.read_chapter_count >= s.chapter_count {
                completed_series += 1;
            } else if s.read_pages > 0 || s.last_read_at.is_some() {
                in_progress_series += 1;
            }
        }
        let total_bookmarks = self.get_bookmarks(None).len() as i64;
        let db_size_bytes = std::fs::metadata(&self.db_path).map(|m| m.len()).unwrap_or(0);

        LibraryStats {
            total_series,
            total_chapters,
            in_progress_series,
            completed_series,
            total_bookmarks,
            total_favorites,
            cache_size_bytes,
            db_size_bytes,
        }
    }
}
