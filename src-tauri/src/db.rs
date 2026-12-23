//! SQLite persistence. A faithful port of the v1 (Electron) electron/db.ts: the schema, the
//! per-key settings rows and every query keep v1 semantics, so an existing v1 akasha.sqlite opens as-is.

use crate::cache::now_ms;
use crate::models::*;
use once_cell::sync::Lazy;
use regex::Regex;
use rusqlite::types::Value as SqlValue;
use rusqlite::{params, params_from_iter, Connection, OptionalExtension};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

static RE_LEADING_ARTICLE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^(the|a|an)\s+").unwrap());

/// v1: title.replace(/^(the|a|an)\s+/i, '').trim() || title
pub fn auto_sort_title(title: &str) -> String {
    let stripped = RE_LEADING_ARTICLE.replace(title, "").trim().to_string();
    if stripped.is_empty() {
        title.to_string()
    } else {
        stripped
    }
}

pub struct AkashaDb {
    pub conn: Mutex<Connection>,
    pub db_path: PathBuf,
}

pub struct SeriesPathRow {
    pub id: i64,
    pub path: String,
}

pub struct ChapterPathRow {
    pub id: i64,
    pub path: String,
    pub sub_key: String,
}

pub struct SeriesCoverRow {
    pub id: i64,
    pub custom_cover: bool,
    pub cover_path: Option<String>,
}

#[derive(Default)]
pub struct UpsertSeriesInput<'a> {
    pub library_id: i64,
    pub path: &'a str,
    pub title: &'a str,
    pub author: Option<&'a str>,
    pub artist: Option<&'a str>,
    pub publisher: Option<&'a str>,
    pub year: Option<i64>,
    pub synopsis: Option<&'a str>,
    pub genres: &'a [String],
    pub tags: &'a [String],
    pub is_nsfw: bool,
    pub reading_direction: Option<&'a str>,
}

pub struct UpsertChapterInput<'a> {
    pub series_id: i64,
    pub title: &'a str,
    pub number: Option<f64>,
    pub volume: Option<f64>,
    pub path: &'a str,
    pub sub_key: &'a str,
    pub page_start: Option<i64>,
    pub page_end: Option<i64>,
    pub format: &'a str,
    pub page_count: i64,
    pub file_size: i64,
    pub sort_order: i64,
}

const SERIES_COLS: &str = "id, library_id, title, sort_title, path, author, artist, publisher, year,
    status, synopsis, genres_json, tags_json, rating, cover_path, custom_cover,
    is_favorite, is_nsfw, nsfw_checked, metadata_fetched, chapters_checked,
    reading_direction, reading_mode, fit_mode, metadata_source, external_id,
    metadata_manual, alt_titles_json, characters_json, language,
    added_at, updated_at, last_read_at";

const CHAPTER_COLS: &str = "id, series_id, title, number, volume, path, sub_key, page_start, page_end,
    format, page_count, file_size, sort_order, cover_path, current_page, scroll_progress,
    is_completed, last_read_at, added_at";

fn safe_parse_array(raw: Option<String>) -> Vec<String> {
    raw.and_then(|s| serde_json::from_str::<Vec<serde_json::Value>>(&s).ok())
        .map(|arr| arr.into_iter().filter_map(|v| v.as_str().map(str::to_string)).collect())
        .unwrap_or_default()
}

fn non_empty(s: Option<String>) -> Option<String> {
    s.filter(|v| !v.is_empty())
}

fn map_series_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Series> {
    Ok(Series {
        id: r.get(0)?,
        library_id: r.get(1)?,
        title: r.get(2)?,
        sort_title: r.get(3)?,
        path: r.get(4)?,
        author: r.get::<_, Option<String>>(5)?.unwrap_or_default(),
        artist: r.get::<_, Option<String>>(6)?.unwrap_or_default(),
        publisher: r.get::<_, Option<String>>(7)?.unwrap_or_default(),
        year: r.get(8)?,
        status: non_empty(r.get::<_, Option<String>>(9)?).unwrap_or_else(|| "unknown".to_string()),
        synopsis: r.get::<_, Option<String>>(10)?.unwrap_or_default(),
        genres: safe_parse_array(r.get(11)?),
        tags: safe_parse_array(r.get(12)?),
        rating: r.get(13)?,
        cover_path: non_empty(r.get(14)?),
        custom_cover: r.get::<_, i64>(15)? != 0,
        is_favorite: r.get::<_, i64>(16)? != 0,
        is_nsfw: r.get::<_, i64>(17)? != 0,
        nsfw_checked: r.get::<_, i64>(18)? != 0,
        metadata_fetched: r.get::<_, i64>(19)? != 0,
        chapters_checked: r.get::<_, i64>(20)? != 0,
        reading_direction: non_empty(r.get(21)?),
        reading_mode: non_empty(r.get(22)?),
        fit_mode: non_empty(r.get(23)?),
        metadata_source: non_empty(r.get(24)?),
        external_id: non_empty(r.get(25)?),
        metadata_manual: r.get::<_, i64>(26).unwrap_or(0) != 0,
        alt_titles: safe_parse_array(r.get(27).ok()),
        characters: safe_parse_array(r.get(28).ok()),
        language: r.get::<_, Option<String>>(29).ok().flatten().unwrap_or_default(),
        added_at: r.get(30)?,
        updated_at: r.get(31)?,
        last_read_at: r.get(32)?,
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
}

fn map_chapter_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Chapter> {
    Ok(Chapter {
        id: r.get(0)?,
        series_id: r.get(1)?,
        title: r.get(2)?,
        number: r.get(3)?,
        volume: r.get(4)?,
        path: r.get(5)?,
        sub_key: r.get::<_, Option<String>>(6)?.unwrap_or_default(),
        page_start: r.get(7)?,
        page_end: r.get(8)?,
        format: r.get(9)?,
        page_count: r.get::<_, Option<i64>>(10)?.unwrap_or(0),
        file_size: r.get::<_, Option<i64>>(11)?.unwrap_or(0),
        sort_order: r.get::<_, Option<i64>>(12)?.unwrap_or(0),
        cover_path: non_empty(r.get(13)?),
        current_page: r.get::<_, Option<i64>>(14)?.unwrap_or(0),
        scroll_progress: r.get::<_, Option<f64>>(15)?.unwrap_or(0.0),
        is_completed: r.get::<_, Option<i64>>(16)?.unwrap_or(0) != 0,
        last_read_at: r.get(17)?,
        added_at: r.get(18)?,
    })
}

fn table_columns(conn: &Connection, table: &str) -> Vec<String> {
    let Ok(mut stmt) = conn.prepare(&format!("PRAGMA table_info({table})")) else {
        return Vec::new();
    };
    let rows = stmt.query_map([], |r| r.get::<_, String>(1));
    rows.map(|it| it.flatten().collect()).unwrap_or_default()
}

fn table_exists(conn: &Connection, table: &str) -> bool {
    conn.query_row(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1",
        params![table],
        |_| Ok(()),
    )
    .optional()
    .ok()
    .flatten()
    .is_some()
}

impl AkashaDb {
    pub fn open(app_data_dir: &Path) -> Result<Self, String> {
        std::fs::create_dir_all(app_data_dir).map_err(|e| e.to_string())?;
        let db_path = app_data_dir.join("akasha.sqlite");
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
                fit_mode TEXT,
                fingerprint TEXT NOT NULL DEFAULT '',
                metadata_source TEXT,
                external_id TEXT,
                metadata_manual INTEGER NOT NULL DEFAULT 0,
                alt_titles_json TEXT NOT NULL DEFAULT '[]',
                characters_json TEXT NOT NULL DEFAULT '[]',
                language TEXT NOT NULL DEFAULT '',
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
                current_page INTEGER NOT NULL DEFAULT 0,
                scroll_progress REAL NOT NULL DEFAULT 0,
                is_completed INTEGER NOT NULL DEFAULT 0,
                last_read_at INTEGER,
                added_at INTEGER NOT NULL,
                UNIQUE(path, sub_key),
                FOREIGN KEY (series_id) REFERENCES series(id) ON DELETE CASCADE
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
            CREATE TABLE IF NOT EXISTS collection_series (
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
                chapters_json TEXT NOT NULL DEFAULT '[]',
                created_at INTEGER NOT NULL,
                UNIQUE(chapter_id, page_index)
            );
            CREATE TABLE IF NOT EXISTS online_history (
                item_key TEXT PRIMARY KEY,
                chapter_id TEXT NOT NULL,
                chapter_label TEXT NOT NULL,
                page_index INTEGER NOT NULL DEFAULT 0,
                total_pages INTEGER NOT NULL DEFAULT 0,
                is_nsfw INTEGER NOT NULL DEFAULT 0,
                manga_json TEXT NOT NULL,
                chapter_json TEXT NOT NULL,
                chapters_json TEXT NOT NULL DEFAULT '[]',
                last_read_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS online_follow_state (
                item_key TEXT PRIMARY KEY,
                chapter_count INTEGER NOT NULL DEFAULT 0,
                latest_chapter TEXT,
                checked_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS metadata_cache (
                cache_key TEXT PRIMARY KEY,
                source TEXT NOT NULL,
                external_id TEXT,
                matched_title TEXT,
                payload_json TEXT NOT NULL,
                fetched_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS scan_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                library_id INTEGER,
                library_name TEXT NOT NULL,
                report_json TEXT NOT NULL,
                finished_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_series_library ON series(library_id);
            CREATE INDEX IF NOT EXISTS idx_series_last_read ON series(last_read_at);
            CREATE INDEX IF NOT EXISTS idx_chapters_series ON chapters(series_id, sort_order);
            CREATE INDEX IF NOT EXISTS idx_bookmarks_series ON bookmarks(series_id);
            CREATE INDEX IF NOT EXISTS idx_bookmarks_chapter ON bookmarks(chapter_id);",
        )
        .map_err(|e| e.to_string())?;

        // Incremental column migrations for databases created by older builds.
        let series_cols = table_columns(&conn, "series");
        for col in ["is_nsfw", "nsfw_checked", "metadata_fetched", "chapters_checked", "metadata_manual"] {
            if !series_cols.iter().any(|c| c == col) {
                let _ = conn.execute_batch(&format!(
                    "ALTER TABLE series ADD COLUMN {col} INTEGER NOT NULL DEFAULT 0;"
                ));
            }
        }
        for (col, ddl) in [
            ("fit_mode", "TEXT"),
            ("fingerprint", "TEXT NOT NULL DEFAULT ''"),
            ("metadata_source", "TEXT"),
            ("external_id", "TEXT"),
            ("alt_titles_json", "TEXT NOT NULL DEFAULT '[]'"),
            ("characters_json", "TEXT NOT NULL DEFAULT '[]'"),
            ("language", "TEXT NOT NULL DEFAULT ''"),
        ] {
            if !series_cols.iter().any(|c| c == col) {
                let _ = conn.execute_batch(&format!("ALTER TABLE series ADD COLUMN {col} {ddl};"));
            }
        }

        let ch_cols = table_columns(&conn, "chapters");
        let has = |name: &str| ch_cols.iter().any(|c| c == name);
        for (col, ddl) in [
            ("sub_key", "TEXT NOT NULL DEFAULT ''"),
            ("page_start", "INTEGER"),
            ("page_end", "INTEGER"),
            ("current_page", "INTEGER NOT NULL DEFAULT 0"),
            ("scroll_progress", "REAL NOT NULL DEFAULT 0"),
            ("is_completed", "INTEGER NOT NULL DEFAULT 0"),
            ("last_read_at", "INTEGER"),
        ] {
            if !has(col) {
                let _ = conn.execute_batch(&format!("ALTER TABLE chapters ADD COLUMN {col} {ddl};"));
            }
        }

        // Databases written by the interim 2.0.0 Rust builds kept progress, collection membership and
        // settings in differently named tables. Fold them back into the v1 layout once.
        if table_exists(&conn, "reading_progress") {
            let _ = conn.execute_batch(
                "UPDATE chapters SET
                    current_page = (SELECT rp.current_page FROM reading_progress rp WHERE rp.chapter_id = chapters.id),
                    scroll_progress = (SELECT rp.scroll_progress FROM reading_progress rp WHERE rp.chapter_id = chapters.id),
                    is_completed = (SELECT rp.is_completed FROM reading_progress rp WHERE rp.chapter_id = chapters.id),
                    last_read_at = (SELECT rp.last_read_at FROM reading_progress rp WHERE rp.chapter_id = chapters.id)
                 WHERE id IN (SELECT chapter_id FROM reading_progress);
                 DROP TABLE reading_progress;",
            );
        }
        if table_exists(&conn, "collection_items") {
            let _ = conn.execute_batch(
                "INSERT OR IGNORE INTO collection_series (collection_id, series_id, added_at)
                    SELECT collection_id, series_id, added_at FROM collection_items;
                 DROP TABLE collection_items;",
            );
        }
        let blob: Option<String> = conn
            .query_row("SELECT value_json FROM settings WHERE key = 'app'", [], |r| r.get(0))
            .optional()
            .unwrap_or(None);
        if let Some(raw) = blob {
            if let Ok(serde_json::Value::Object(map)) = serde_json::from_str::<serde_json::Value>(&raw) {
                for (k, v) in map {
                    let _ = conn.execute(
                        "INSERT OR IGNORE INTO settings (key, value_json) VALUES (?1, ?2)",
                        params![k, v.to_string()],
                    );
                }
            }
            let _ = conn.execute("DELETE FROM settings WHERE key = 'app'", []);
        }
        Ok(())
    }

    pub fn db_size_bytes(&self) -> u64 {
        std::fs::metadata(&self.db_path).map(|m| m.len()).unwrap_or(0)
    }

    // ==================== SETTINGS ====================

    fn read_settings(conn: &Connection) -> AppSettings {
        let mut merged = serde_json::to_value(AppSettings::default()).unwrap_or_default();
        let mut rows: Vec<(String, String)> = Vec::new();
        if let Ok(mut stmt) = conn.prepare("SELECT key, value_json FROM settings") {
            if let Ok(it) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))) {
                rows = it.flatten().collect();
            }
        }
        for (key, raw) in rows {
            let Ok(value) = serde_json::from_str::<serde_json::Value>(&raw) else { continue };
            Self::merge_setting(&mut merged, &key, value);
        }
        serde_json::from_value(merged).unwrap_or_default()
    }

    /// Applies one key onto the settings object, but only if it is a known key and the result still
    /// deserializes. One malformed value must never reset every other setting.
    fn merge_setting(merged: &mut serde_json::Value, key: &str, value: serde_json::Value) -> bool {
        let Some(obj) = merged.as_object_mut() else { return false };
        if !obj.contains_key(key) {
            return false;
        }
        let previous = obj.insert(key.to_string(), value);
        if serde_json::from_value::<AppSettings>(merged.clone()).is_ok() {
            return true;
        }
        if let (Some(obj), Some(prev)) = (merged.as_object_mut(), previous) {
            obj.insert(key.to_string(), prev);
        }
        false
    }

    pub fn get_settings(&self) -> AppSettings {
        match self.conn.lock() {
            Ok(conn) => Self::read_settings(&conn),
            Err(_) => AppSettings::default(),
        }
    }

    pub fn update_settings(&self, patch: serde_json::Value) -> AppSettings {
        let Ok(conn) = self.conn.lock() else { return AppSettings::default() };
        let mut merged = serde_json::to_value(Self::read_settings(&conn)).unwrap_or_default();
        if let serde_json::Value::Object(p) = patch {
            for (k, v) in p {
                if Self::merge_setting(&mut merged, &k, v.clone()) {
                    let _ = conn.execute(
                        "INSERT INTO settings (key, value_json) VALUES (?1, ?2)
                         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
                        params![k, v.to_string()],
                    );
                }
            }
        }
        Self::read_settings(&conn)
    }

    // ==================== LIBRARIES ====================

    fn query_libraries(conn: &Connection) -> Vec<LibraryFolder> {
        let Ok(mut stmt) = conn.prepare(
            "SELECT l.id, l.path, l.name, l.is_demo, l.added_at, l.last_scanned_at, COUNT(s.id) AS series_count
             FROM libraries l
             LEFT JOIN series s ON s.library_id = l.id
             GROUP BY l.id
             ORDER BY l.added_at ASC",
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
                last_scanned_at: r.get::<_, Option<i64>>(5)?.filter(|v| *v != 0),
                series_count: r.get(6)?,
            })
        });
        rows.map(|it| it.flatten().collect()).unwrap_or_default()
    }

    pub fn get_libraries(&self) -> Vec<LibraryFolder> {
        let Ok(conn) = self.conn.lock() else { return Vec::new() };
        Self::query_libraries(&conn)
    }

    /// Returns the library plus whether it was newly created (false when the folder was already added).
    pub fn add_library_ex(&self, folder_path: &str, name: Option<&str>, is_demo: bool) -> Result<(LibraryFolder, bool), String> {
        let normalized = normalize_folder_path(folder_path);
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let existing: Option<i64> = conn
            .query_row("SELECT id FROM libraries WHERE path = ?1", params![normalized], |r| r.get(0))
            .optional()
            .map_err(|e| e.to_string())?;
        let (id, created) = match existing {
            Some(id) => (id, false),
            None => {
                let label = name
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .or_else(|| {
                        Path::new(&normalized)
                            .file_name()
                            .map(|n| n.to_string_lossy().to_string())
                            .filter(|s| !s.is_empty())
                    })
                    .unwrap_or_else(|| normalized.clone());
                conn.execute(
                    "INSERT INTO libraries (path, name, is_demo, added_at) VALUES (?1, ?2, ?3, ?4)",
                    params![normalized, label, is_demo as i64, now_ms()],
                )
                .map_err(|e| e.to_string())?;
                (conn.last_insert_rowid(), true)
            }
        };
        Self::query_libraries(&conn)
            .into_iter()
            .find(|l| l.id == id)
            .map(|l| (l, created))
            .ok_or_else(|| "Library not found after insert".to_string())
    }

    pub fn add_library(&self, folder_path: &str, name: Option<&str>, is_demo: bool) -> Result<LibraryFolder, String> {
        self.add_library_ex(folder_path, name, is_demo).map(|(l, _)| l)
    }

    pub fn remove_library(&self, id: i64) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("DELETE FROM libraries WHERE id = ?1", params![id]);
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

    // ==================== SERIES ====================

    fn build_series_objects(conn: &Connection, mut base_rows: Vec<Series>) -> Vec<Series> {
        if base_rows.is_empty() {
            return base_rows;
        }

        struct ChAgg {
            id: i64,
            format: String,
            page_count: i64,
            current_page: i64,
            is_completed: bool,
            last_read_at: Option<i64>,
        }
        let mut ch_by_series: HashMap<i64, Vec<ChAgg>> = HashMap::new();
        if let Ok(mut stmt) = conn.prepare(
            "SELECT id, series_id, format, page_count, current_page, is_completed, last_read_at
             FROM chapters
             ORDER BY sort_order ASC, id ASC",
        ) {
            if let Ok(rows) = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, i64>(1)?,
                    ChAgg {
                        id: r.get(0)?,
                        format: r.get(2)?,
                        page_count: r.get::<_, Option<i64>>(3)?.unwrap_or(0),
                        current_page: r.get::<_, Option<i64>>(4)?.unwrap_or(0),
                        is_completed: r.get::<_, Option<i64>>(5)?.unwrap_or(0) != 0,
                        last_read_at: r.get(6)?,
                    },
                ))
            }) {
                for (sid, agg) in rows.flatten() {
                    ch_by_series.entry(sid).or_default().push(agg);
                }
            }
        }

        let mut cols_by_series: HashMap<i64, Vec<i64>> = HashMap::new();
        if let Ok(mut stmt) = conn.prepare("SELECT collection_id, series_id FROM collection_series") {
            if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))) {
                for (col_id, sid) in rows.flatten() {
                    cols_by_series.entry(sid).or_default().push(col_id);
                }
            }
        }

        for s in &mut base_rows {
            let empty = Vec::new();
            let chs = ch_by_series.get(&s.id).unwrap_or(&empty);
            let mut formats: Vec<String> = Vec::new();
            let mut most_recent: Option<(i64, i64, i64)> = None; // (id, page, ts)
            let mut first_unread: Option<(i64, i64)> = None; // (id, page)

            for ch in chs {
                if !formats.contains(&ch.format) {
                    formats.push(ch.format.clone());
                }
                let pc = ch.page_count.max(0);
                let cp = ch.current_page.max(0);
                let read_ts = ch.last_read_at.filter(|t| *t > 0);
                s.total_pages += pc;
                if ch.is_completed {
                    s.read_chapter_count += 1;
                    s.read_pages += pc;
                } else if cp > 0 || read_ts.is_some() {
                    s.read_pages += pc.min(cp + 1);
                    if first_unread.is_none() {
                        first_unread = Some((ch.id, cp));
                    }
                } else if first_unread.is_none() {
                    first_unread = Some((ch.id, 0));
                }
                if let Some(ts) = read_ts {
                    if most_recent.map(|m| ts > m.2).unwrap_or(true) {
                        most_recent = Some((ch.id, if ch.is_completed { 0 } else { cp }, ts));
                    }
                }
            }

            let resume = most_recent
                .map(|m| (m.0, m.1))
                .or(first_unread)
                .or_else(|| chs.first().map(|c| (c.id, 0)));

            s.chapter_count = chs.len() as i64;
            s.formats = formats;
            s.latest_chapter_id = chs.last().map(|c| c.id);
            s.resume_chapter_id = resume.map(|r| r.0);
            s.resume_page = resume.map(|r| r.1).unwrap_or(0);
            s.collection_ids = cols_by_series.get(&s.id).cloned().unwrap_or_default();
        }
        base_rows
    }

    fn query_all_series(conn: &Connection) -> Vec<Series> {
        let sql = format!("SELECT {SERIES_COLS} FROM series ORDER BY sort_title COLLATE NOCASE ASC");
        let rows: Vec<Series> = conn
            .prepare(&sql)
            .and_then(|mut stmt| stmt.query_map([], map_series_row).map(|it| it.flatten().collect()))
            .unwrap_or_default();
        Self::build_series_objects(conn, rows)
    }

    fn query_series_by_id(conn: &Connection, id: i64) -> Option<Series> {
        let sql = format!("SELECT {SERIES_COLS} FROM series WHERE id = ?1");
        let row = conn.query_row(&sql, params![id], map_series_row).optional().ok().flatten()?;
        Self::build_series_objects(conn, vec![row]).into_iter().next()
    }

    pub fn get_all_series(&self) -> Vec<Series> {
        let Ok(conn) = self.conn.lock() else { return Vec::new() };
        Self::query_all_series(&conn)
    }

    pub fn get_series_by_id(&self, id: i64) -> Option<Series> {
        let conn = self.conn.lock().ok()?;
        Self::query_series_by_id(&conn, id)
    }

    pub fn get_series_by_path(&self, series_path: &str) -> Option<SeriesCoverRow> {
        let conn = self.conn.lock().ok()?;
        conn.query_row(
            "SELECT id, custom_cover, cover_path FROM series WHERE path = ?1",
            params![series_path],
            |r| {
                Ok(SeriesCoverRow {
                    id: r.get(0)?,
                    custom_cover: r.get::<_, i64>(1)? != 0,
                    cover_path: non_empty(r.get(2)?),
                })
            },
        )
        .optional()
        .ok()
        .flatten()
    }

    pub fn get_series_paths_in_library(&self, library_id: i64) -> Vec<SeriesPathRow> {
        let Ok(conn) = self.conn.lock() else { return Vec::new() };
        let Ok(mut stmt) = conn.prepare("SELECT id, path FROM series WHERE library_id = ?1") else {
            return Vec::new();
        };
        let rows = stmt.query_map(params![library_id], |r| Ok(SeriesPathRow { id: r.get(0)?, path: r.get(1)? }));
        rows.map(|it| it.flatten().collect()).unwrap_or_default()
    }

    /// Inserts a series, or for an existing one only fills metadata fields that are still empty so
    /// user edits survive rescans. Never touches is_nsfw / nsfw_checked of an existing series.
    pub fn upsert_series(&self, input: &UpsertSeriesInput<'_>) -> Result<i64, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = now_ms();

        type Existing = (i64, String, String, String, Option<i64>, String, String, String, Option<String>);
        let existing: Option<Existing> = conn
            .query_row(
                "SELECT id, author, artist, publisher, year, synopsis, genres_json, tags_json, reading_direction
                 FROM series WHERE path = ?1",
                params![input.path],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                        r.get::<_, Option<String>>(2)?.unwrap_or_default(),
                        r.get::<_, Option<String>>(3)?.unwrap_or_default(),
                        r.get(4)?,
                        r.get::<_, Option<String>>(5)?.unwrap_or_default(),
                        r.get::<_, Option<String>>(6)?.unwrap_or_default(),
                        r.get::<_, Option<String>>(7)?.unwrap_or_default(),
                        r.get(8)?,
                    ))
                },
            )
            .optional()
            .map_err(|e| e.to_string())?;

        fn nz(v: Option<&str>) -> Option<&str> {
            v.filter(|s| !s.is_empty())
        }

        if let Some((id, author, artist, publisher, year, synopsis, genres_json, tags_json, direction)) = existing {
            let mut sets: Vec<&str> = Vec::new();
            let mut vals: Vec<SqlValue> = Vec::new();
            if author.is_empty() {
                if let Some(v) = nz(input.author) {
                    sets.push("author = ?");
                    vals.push(v.to_string().into());
                }
            }
            if artist.is_empty() {
                if let Some(v) = nz(input.artist) {
                    sets.push("artist = ?");
                    vals.push(v.to_string().into());
                }
            }
            if publisher.is_empty() {
                if let Some(v) = nz(input.publisher) {
                    sets.push("publisher = ?");
                    vals.push(v.to_string().into());
                }
            }
            if year.is_none() {
                if let Some(y) = input.year {
                    sets.push("year = ?");
                    vals.push(y.into());
                }
            }
            if synopsis.is_empty() {
                if let Some(v) = nz(input.synopsis) {
                    sets.push("synopsis = ?");
                    vals.push(v.to_string().into());
                }
            }
            if (genres_json.is_empty() || genres_json == "[]") && !input.genres.is_empty() {
                sets.push("genres_json = ?");
                vals.push(serde_json::to_string(input.genres).unwrap_or_else(|_| "[]".into()).into());
            }
            if (tags_json.is_empty() || tags_json == "[]") && !input.tags.is_empty() {
                sets.push("tags_json = ?");
                vals.push(serde_json::to_string(input.tags).unwrap_or_else(|_| "[]".into()).into());
            }
            if direction.as_deref().unwrap_or("").is_empty() {
                if let Some(v) = nz(input.reading_direction) {
                    sets.push("reading_direction = ?");
                    vals.push(v.to_string().into());
                }
            }
            if !sets.is_empty() {
                sets.push("updated_at = ?");
                vals.push(now.into());
                vals.push(id.into());
                let sql = format!("UPDATE series SET {} WHERE id = ?", sets.join(", "));
                conn.execute(&sql, params_from_iter(vals.iter())).map_err(|e| e.to_string())?;
            }
            return Ok(id);
        }

        conn.execute(
            "INSERT INTO series (
                library_id, title, sort_title, path, author, artist, publisher, year, status, synopsis,
                genres_json, tags_json, is_nsfw, reading_direction, added_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'unknown', ?9, ?10, ?11, ?12, ?13, ?14, ?14)",
            params![
                input.library_id,
                input.title,
                auto_sort_title(input.title),
                input.path,
                input.author.unwrap_or(""),
                input.artist.unwrap_or(""),
                input.publisher.unwrap_or(""),
                input.year,
                input.synopsis.unwrap_or(""),
                serde_json::to_string(input.genres).unwrap_or_else(|_| "[]".into()),
                serde_json::to_string(input.tags).unwrap_or_else(|_| "[]".into()),
                input.is_nsfw as i64,
                nz(input.reading_direction),
                now
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(conn.last_insert_rowid())
    }

    pub fn delete_series_by_id(&self, id: i64) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("DELETE FROM series WHERE id = ?1", params![id]);
        }
    }

    pub fn update_series_cover(&self, series_id: i64, cover_path: Option<&str>, custom: bool) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute(
                "UPDATE series SET cover_path = ?1, custom_cover = ?2, updated_at = ?3 WHERE id = ?4",
                params![cover_path, custom as i64, now_ms(), series_id],
            );
        }
    }

    /// Only fields present in the patch are written; an explicit null clears year / rating /
    /// reading direction / reading mode.
    pub fn update_series_metadata(&self, id: i64, patch: &SeriesMetadataUpdate) -> Option<Series> {
        let conn = self.conn.lock().ok()?;
        let mut sets: Vec<&str> = Vec::new();
        let mut vals: Vec<SqlValue> = Vec::new();
        let opt_text = |v: &Option<String>| -> SqlValue {
            match v {
                Some(s) => s.clone().into(),
                None => SqlValue::Null,
            }
        };

        if let Some(title) = &patch.title {
            let t = title.trim();
            sets.push("title = ?");
            vals.push(t.to_string().into());
            if patch.sort_title.is_none() {
                sets.push("sort_title = ?");
                vals.push(auto_sort_title(t).into());
            }
        }
        if let Some(v) = &patch.sort_title {
            sets.push("sort_title = ?");
            vals.push(v.trim().to_string().into());
        }
        if let Some(v) = &patch.author {
            sets.push("author = ?");
            vals.push(v.trim().to_string().into());
        }
        if let Some(v) = &patch.artist {
            sets.push("artist = ?");
            vals.push(v.trim().to_string().into());
        }
        if let Some(v) = &patch.publisher {
            sets.push("publisher = ?");
            vals.push(v.trim().to_string().into());
        }
        if let Some(v) = &patch.year {
            sets.push("year = ?");
            vals.push(v.map(SqlValue::from).unwrap_or(SqlValue::Null));
        }
        if let Some(v) = &patch.status {
            sets.push("status = ?");
            vals.push(v.clone().into());
        }
        if let Some(v) = &patch.synopsis {
            sets.push("synopsis = ?");
            vals.push(v.trim().to_string().into());
        }
        if let Some(v) = &patch.genres {
            sets.push("genres_json = ?");
            vals.push(serde_json::to_string(v).unwrap_or_else(|_| "[]".into()).into());
        }
        if let Some(v) = &patch.tags {
            sets.push("tags_json = ?");
            vals.push(serde_json::to_string(v).unwrap_or_else(|_| "[]".into()).into());
        }
        if let Some(v) = &patch.rating {
            sets.push("rating = ?");
            vals.push(v.map(SqlValue::from).unwrap_or(SqlValue::Null));
        }
        if let Some(v) = patch.is_favorite {
            sets.push("is_favorite = ?");
            vals.push((v as i64).into());
        }
        if let Some(v) = patch.is_nsfw {
            sets.push("is_nsfw = ?");
            vals.push((v as i64).into());
            sets.push("nsfw_checked = 1");
        }
        if let Some(v) = patch.nsfw_checked {
            sets.push("nsfw_checked = ?");
            vals.push((v as i64).into());
        }
        if let Some(v) = &patch.reading_direction {
            sets.push("reading_direction = ?");
            vals.push(opt_text(v));
        }
        if let Some(v) = &patch.reading_mode {
            sets.push("reading_mode = ?");
            vals.push(opt_text(v));
        }
        if let Some(v) = &patch.fit_mode {
            sets.push("fit_mode = ?");
            vals.push(opt_text(v));
        }
        if let Some(v) = &patch.metadata_source {
            sets.push("metadata_source = ?");
            vals.push(v.clone().into());
        }
        if let Some(v) = &patch.external_id {
            sets.push("external_id = ?");
            vals.push(v.clone().into());
        }
        if let Some(v) = patch.metadata_manual {
            sets.push("metadata_manual = ?");
            vals.push((v as i64).into());
        } else if patch.title.is_some()
            || patch.author.is_some()
            || patch.artist.is_some()
            || patch.synopsis.is_some()
            || patch.genres.is_some()
            || patch.tags.is_some()
        {
            // Protect manual user edits from being overwritten by future automatic rescans
            if patch.metadata_source.is_none() {
                sets.push("metadata_manual = 1");
            }
        }
        if let Some(v) = &patch.alt_titles {
            sets.push("alt_titles_json = ?");
            vals.push(serde_json::to_string(v).unwrap_or_else(|_| "[]".into()).into());
        }
        if let Some(v) = &patch.characters {
            sets.push("characters_json = ?");
            vals.push(serde_json::to_string(v).unwrap_or_else(|_| "[]".into()).into());
        }
        if let Some(v) = &patch.language {
            sets.push("language = ?");
            vals.push(v.clone().into());
        }

        if !sets.is_empty() {
            sets.push("updated_at = ?");
            vals.push(now_ms().into());
            vals.push(id.into());
            let sql = format!("UPDATE series SET {} WHERE id = ?", sets.join(", "));
            let _ = conn.execute(&sql, params_from_iter(vals.iter()));
        }
        Self::query_series_by_id(&conn, id)
    }

    pub fn toggle_favorite(&self, id: i64) -> Option<Series> {
        let conn = self.conn.lock().ok()?;
        let _ = conn.execute(
            "UPDATE series SET is_favorite = CASE WHEN is_favorite = 1 THEN 0 ELSE 1 END, updated_at = ?1 WHERE id = ?2",
            params![now_ms(), id],
        );
        Self::query_series_by_id(&conn, id)
    }

    pub fn toggle_nsfw(&self, id: i64) -> Option<Series> {
        let conn = self.conn.lock().ok()?;
        let _ = conn.execute(
            "UPDATE series SET is_nsfw = CASE WHEN is_nsfw = 1 THEN 0 ELSE 1 END, nsfw_checked = 1, updated_at = ?1 WHERE id = ?2",
            params![now_ms(), id],
        );
        Self::query_series_by_id(&conn, id)
    }

    pub fn set_series_nsfw(&self, id: i64, is_nsfw: bool, mark_checked: bool) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute(
                "UPDATE series SET is_nsfw = ?1, nsfw_checked = CASE WHEN ?2 = 1 THEN 1 ELSE nsfw_checked END, updated_at = ?3 WHERE id = ?4",
                params![is_nsfw as i64, mark_checked as i64, now_ms(), id],
            );
        }
    }

    pub fn set_series_nsfw_checked(&self, id: i64, checked: bool) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("UPDATE series SET nsfw_checked = ?1 WHERE id = ?2", params![checked as i64, id]);
        }
    }

    pub fn reset_all_nsfw_checked(&self) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("UPDATE series SET nsfw_checked = 0", []);
        }
    }

    pub fn set_series_metadata_fetched(&self, id: i64, fetched: bool) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("UPDATE series SET metadata_fetched = ?1 WHERE id = ?2", params![fetched as i64, id]);
        }
    }

    pub fn reset_missing_metadata_fetched(&self) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("UPDATE series SET metadata_fetched = 0 WHERE synopsis = '' OR synopsis IS NULL", []);
        }
    }

    pub fn set_series_chapters_checked(&self, id: i64, checked: bool) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("UPDATE series SET chapters_checked = ?1 WHERE id = ?2", params![checked as i64, id]);
        }
    }

    pub fn reset_missing_chapters_checked(&self) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute(
                "UPDATE series SET chapters_checked = 0
                 WHERE id IN (SELECT series_id FROM chapters GROUP BY series_id HAVING COUNT(*) = 1)",
                [],
            );
        }
    }

    // ==================== CHAPTERS ====================

    fn query_chapters_by_series(conn: &Connection, series_id: i64) -> Vec<Chapter> {
        let sql = format!("SELECT {CHAPTER_COLS} FROM chapters WHERE series_id = ?1 ORDER BY sort_order ASC, id ASC");
        conn.prepare(&sql)
            .and_then(|mut stmt| stmt.query_map(params![series_id], map_chapter_row).map(|it| it.flatten().collect()))
            .unwrap_or_default()
    }

    fn query_chapter_by_id(conn: &Connection, id: i64) -> Option<Chapter> {
        let sql = format!("SELECT {CHAPTER_COLS} FROM chapters WHERE id = ?1");
        conn.query_row(&sql, params![id], map_chapter_row).optional().ok().flatten()
    }

    pub fn get_chapters_by_series(&self, series_id: i64) -> Vec<Chapter> {
        let Ok(conn) = self.conn.lock() else { return Vec::new() };
        Self::query_chapters_by_series(&conn, series_id)
    }

    pub fn get_chapter_by_id(&self, chapter_id: i64) -> Option<Chapter> {
        let conn = self.conn.lock().ok()?;
        Self::query_chapter_by_id(&conn, chapter_id)
    }

    pub fn get_chapter_paths_for_series(&self, series_id: i64) -> Vec<ChapterPathRow> {
        let Ok(conn) = self.conn.lock() else { return Vec::new() };
        let Ok(mut stmt) = conn.prepare("SELECT id, path, sub_key FROM chapters WHERE series_id = ?1") else {
            return Vec::new();
        };
        let rows = stmt.query_map(params![series_id], |r| {
            Ok(ChapterPathRow {
                id: r.get(0)?,
                path: r.get(1)?,
                sub_key: r.get::<_, Option<String>>(2)?.unwrap_or_default(),
            })
        });
        rows.map(|it| it.flatten().collect()).unwrap_or_default()
    }

    fn upsert_chapter_conn(conn: &Connection, input: &UpsertChapterInput<'_>) -> Result<i64, String> {
        let existing: Option<(i64, i64)> = conn
            .query_row(
                "SELECT id, page_count FROM chapters WHERE path = ?1 AND sub_key = ?2",
                params![input.path, input.sub_key],
                |r| Ok((r.get(0)?, r.get::<_, Option<i64>>(1)?.unwrap_or(0))),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        if let Some((id, existing_pages)) = existing {
            // PDFs are counted by the renderer (pdf.js); never clobber a known count with 0.
            let page_count = if input.format == "pdf" && input.page_count == 0 && existing_pages > 0 {
                existing_pages
            } else {
                input.page_count
            };
            conn.execute(
                "UPDATE chapters SET
                    series_id = ?1, title = ?2, number = ?3, volume = ?4, format = ?5,
                    page_start = ?6, page_end = ?7, page_count = ?8, file_size = ?9, sort_order = ?10
                 WHERE id = ?11",
                params![
                    input.series_id,
                    input.title,
                    input.number,
                    input.volume,
                    input.format,
                    input.page_start,
                    input.page_end,
                    page_count,
                    input.file_size,
                    input.sort_order,
                    id
                ],
            )
            .map_err(|e| e.to_string())?;
            return Ok(id);
        }

        conn.execute(
            "INSERT INTO chapters (
                series_id, title, number, volume, path, sub_key, page_start, page_end,
                format, page_count, file_size, sort_order, added_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
            params![
                input.series_id,
                input.title,
                input.number,
                input.volume,
                input.path,
                input.sub_key,
                input.page_start,
                input.page_end,
                input.format,
                input.page_count,
                input.file_size,
                input.sort_order,
                now_ms()
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(conn.last_insert_rowid())
    }

    pub fn upsert_chapter(&self, input: &UpsertChapterInput<'_>) -> Result<i64, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        Self::upsert_chapter_conn(&conn, input)
    }

    /// Replaces one chapter row with virtual chapters over page ranges (page_end is exclusive).
    pub fn replace_chapter_with_splits(&self, parent_chapter_id: i64, splits: &[SplitInput]) -> Vec<Chapter> {
        let Ok(mut conn) = self.conn.lock() else { return Vec::new() };
        let Some(parent) = Self::query_chapter_by_id(&conn, parent_chapter_id) else {
            return Vec::new();
        };
        if splits.len() < 2 {
            return vec![parent];
        }
        let Ok(tx) = conn.transaction() else { return vec![parent] };

        let existing: Vec<(i64, String)> = tx
            .prepare("SELECT id, sub_key FROM chapters WHERE path = ?1 AND series_id = ?2")
            .and_then(|mut stmt| {
                stmt.query_map(params![parent.path, parent.series_id], |r| {
                    Ok((r.get(0)?, r.get::<_, Option<String>>(1)?.unwrap_or_default()))
                })
                .map(|it| it.flatten().collect())
            })
            .unwrap_or_default();

        let mut kept: HashSet<String> = HashSet::new();
        let last_end = splits.last().map(|s| s.page_end).unwrap_or(0);
        let total_pages = (if parent.page_count > 0 { parent.page_count } else { last_end }).max(1);

        for (i, sp) in splits.iter().enumerate() {
            kept.insert(sp.sub_key.clone());
            let count = (sp.page_end - sp.page_start).max(1);
            let approx_size = ((parent.file_size as f64) * (count as f64) / (total_pages as f64)).round() as i64;
            let res = Self::upsert_chapter_conn(
                &tx,
                &UpsertChapterInput {
                    series_id: parent.series_id,
                    title: &sp.title,
                    number: sp.number,
                    volume: sp.volume,
                    path: &parent.path,
                    sub_key: &sp.sub_key,
                    page_start: Some(sp.page_start),
                    page_end: Some(sp.page_end),
                    format: &parent.format,
                    page_count: count,
                    file_size: approx_size,
                    sort_order: parent.sort_order * 100 + i as i64,
                },
            );
            if let (0, Ok(id), Some(cover)) = (i, res, parent.cover_path.as_deref()) {
                let _ = tx.execute("UPDATE chapters SET cover_path = ?1 WHERE id = ?2", params![cover, id]);
            }
        }

        for (id, sub_key) in existing {
            if !kept.contains(&sub_key) {
                let _ = tx.execute("DELETE FROM chapters WHERE id = ?1", params![id]);
            }
        }
        let _ = tx.execute("UPDATE series SET chapters_checked = 1 WHERE id = ?1", params![parent.series_id]);
        let _ = tx.commit();
        Self::query_chapters_by_series(&conn, parent.series_id)
    }

    pub fn delete_chapter_by_id(&self, id: i64) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("DELETE FROM chapters WHERE id = ?1", params![id]);
        }
    }

    pub fn update_chapter_page_count(&self, chapter_id: i64, page_count: i64) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("UPDATE chapters SET page_count = ?1 WHERE id = ?2", params![page_count, chapter_id]);
        }
    }

    pub fn update_chapter_cover(&self, chapter_id: i64, cover_path: Option<&str>) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("UPDATE chapters SET cover_path = ?1 WHERE id = ?2", params![cover_path, chapter_id]);
        }
    }

    pub fn save_reading_progress(&self, input: &SaveProgressInput) {
        let Ok(conn) = self.conn.lock() else { return };
        let Some(ch) = Self::query_chapter_by_id(&conn, input.chapter_id) else { return };
        let now = now_ms();
        let clamped = if ch.page_count > 0 {
            input.current_page.min(ch.page_count - 1)
        } else {
            input.current_page
        }
        .max(0);
        let completed = input
            .is_completed
            .unwrap_or(ch.page_count > 0 && clamped >= ch.page_count - 1);
        let _ = conn.execute(
            "UPDATE chapters SET current_page = ?1, scroll_progress = ?2, is_completed = ?3, last_read_at = ?4 WHERE id = ?5",
            params![clamped, input.scroll_progress.unwrap_or(ch.scroll_progress), completed as i64, now, input.chapter_id],
        );
        let _ = conn.execute(
            "UPDATE series SET last_read_at = ?1, updated_at = ?1 WHERE id = ?2",
            params![now, ch.series_id],
        );
    }

    pub fn mark_chapter_read(&self, chapter_id: i64, is_completed: bool) {
        let Ok(conn) = self.conn.lock() else { return };
        let Some(ch) = Self::query_chapter_by_id(&conn, chapter_id) else { return };
        let now = now_ms();
        let current_page = if is_completed && ch.page_count > 0 { ch.page_count - 1 } else { 0 };
        let last_read: Option<i64> = if is_completed { Some(now) } else { ch.last_read_at };
        let _ = conn.execute(
            "UPDATE chapters SET is_completed = ?1, current_page = ?2, scroll_progress = ?3, last_read_at = ?4 WHERE id = ?5",
            params![is_completed as i64, current_page, if is_completed { 1.0 } else { 0.0 }, last_read, chapter_id],
        );
        if is_completed {
            let _ = conn.execute("UPDATE series SET last_read_at = ?1 WHERE id = ?2", params![now, ch.series_id]);
        }
    }

    pub fn clear_series_read_history(&self, series_id: i64) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute(
                "UPDATE chapters SET current_page = 0, scroll_progress = 0, is_completed = 0, last_read_at = NULL WHERE series_id = ?1",
                params![series_id],
            );
            let _ = conn.execute("UPDATE series SET last_read_at = NULL WHERE id = ?1", params![series_id]);
        }
    }

    pub fn delete_local_series(&self, series_id: i64) -> Option<(i64, String)> {
        let conn = self.conn.lock().ok()?;
        let row: Option<(i64, String)> = conn
            .query_row(
                "SELECT library_id, path FROM series WHERE id = ?1",
                params![series_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .ok();
        if row.is_some() {
            let _ = conn.execute("DELETE FROM series WHERE id = ?1", params![series_id]);
        }
        row
    }

    pub fn mark_series_read(&self, series_id: i64, is_completed: bool) {
        let Ok(conn) = self.conn.lock() else { return };
        let now = now_ms();
        if is_completed {
            let _ = conn.execute(
                "UPDATE chapters SET is_completed = 1,
                    current_page = CASE WHEN page_count > 0 THEN page_count - 1 ELSE 0 END,
                    scroll_progress = 1, last_read_at = ?1
                 WHERE series_id = ?2",
                params![now, series_id],
            );
            let _ = conn.execute("UPDATE series SET last_read_at = ?1 WHERE id = ?2", params![now, series_id]);
        } else {
            let _ = conn.execute(
                "UPDATE chapters SET is_completed = 0, current_page = 0, scroll_progress = 0, last_read_at = NULL WHERE series_id = ?1",
                params![series_id],
            );
            let _ = conn.execute("UPDATE series SET last_read_at = NULL WHERE id = ?1", params![series_id]);
        }
    }

    // ==================== BOOKMARKS ====================

    fn query_bookmarks(conn: &Connection, series_id: Option<i64>) -> Vec<Bookmark> {
        let sql = format!(
            "SELECT b.id, b.series_id, b.chapter_id, b.page_index, b.note, b.thumbnail_path, b.created_at,
                    s.title, c.title, c.format, s.cover_path
             FROM bookmarks b
             JOIN series s ON s.id = b.series_id
             JOIN chapters c ON c.id = b.chapter_id
             {}
             ORDER BY b.created_at DESC",
            if series_id.is_some() { "WHERE b.series_id = ?1" } else { "" }
        );
        let Ok(mut stmt) = conn.prepare(&sql) else { return Vec::new() };
        let mapper = |r: &rusqlite::Row<'_>| {
            Ok(Bookmark {
                id: r.get(0)?,
                series_id: r.get(1)?,
                chapter_id: r.get(2)?,
                page_index: r.get(3)?,
                note: r.get::<_, Option<String>>(4)?.unwrap_or_default(),
                thumbnail_path: non_empty(r.get(5)?),
                created_at: r.get(6)?,
                series_title: r.get(7)?,
                chapter_title: r.get(8)?,
                chapter_format: r.get(9)?,
                series_cover_path: non_empty(r.get(10)?),
            })
        };
        let rows = match series_id {
            Some(sid) => stmt.query_map(params![sid], mapper).map(|it| it.flatten().collect()),
            None => stmt.query_map([], mapper).map(|it| it.flatten().collect()),
        };
        rows.unwrap_or_default()
    }

    pub fn get_bookmarks(&self, series_id: Option<i64>) -> Vec<Bookmark> {
        let Ok(conn) = self.conn.lock() else { return Vec::new() };
        Self::query_bookmarks(&conn, series_id)
    }

    /// One bookmark per (chapter, page): re-bookmarking updates the note / thumbnail in place.
    pub fn add_bookmark(&self, input: &AddBookmarkInput, thumb_path: Option<String>) -> Result<Bookmark, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let note = input.note.clone().unwrap_or_default();
        let existing: Option<i64> = conn
            .query_row(
                "SELECT id FROM bookmarks WHERE chapter_id = ?1 AND page_index = ?2",
                params![input.chapter_id, input.page_index],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let id = if let Some(id) = existing {
            conn.execute(
                "UPDATE bookmarks SET note = ?1, thumbnail_path = COALESCE(?2, thumbnail_path) WHERE id = ?3",
                params![note, thumb_path, id],
            )
            .map_err(|e| e.to_string())?;
            id
        } else {
            conn.execute(
                "INSERT INTO bookmarks (series_id, chapter_id, page_index, note, thumbnail_path, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![input.series_id, input.chapter_id, input.page_index, note, thumb_path, now_ms()],
            )
            .map_err(|e| e.to_string())?;
            conn.last_insert_rowid()
        };
        Self::query_bookmarks(&conn, None)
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

    fn query_collections(conn: &Connection) -> Vec<Collection> {
        let mut cols: Vec<Collection> = conn
            .prepare("SELECT id, name, description, accent_color, created_at FROM collections ORDER BY name COLLATE NOCASE ASC")
            .and_then(|mut stmt| {
                stmt.query_map([], |r| {
                    Ok(Collection {
                        id: r.get(0)?,
                        name: r.get(1)?,
                        description: r.get::<_, Option<String>>(2)?.unwrap_or_default(),
                        accent_color: r.get(3)?,
                        created_at: r.get(4)?,
                        series_count: 0,
                        cover_paths: Vec::new(),
                    })
                })
                .map(|it| it.flatten().collect())
            })
            .unwrap_or_default();

        let joins: Vec<(i64, Option<String>)> = conn
            .prepare(
                "SELECT cs.collection_id, s.cover_path
                 FROM collection_series cs
                 JOIN series s ON s.id = cs.series_id
                 ORDER BY cs.added_at DESC",
            )
            .and_then(|mut stmt| {
                stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).map(|it| it.flatten().collect())
            })
            .unwrap_or_default();

        for c in &mut cols {
            for (cid, cover) in &joins {
                if *cid != c.id {
                    continue;
                }
                c.series_count += 1;
                if let Some(p) = cover.as_ref().filter(|p| !p.is_empty()) {
                    if c.cover_paths.len() < 4 {
                        c.cover_paths.push(p.clone());
                    }
                }
            }
        }
        cols
    }

    pub fn get_collections(&self) -> Vec<Collection> {
        let Ok(conn) = self.conn.lock() else { return Vec::new() };
        Self::query_collections(&conn)
    }

    pub fn create_collection(&self, name: &str, description: &str, accent: &str) -> Result<Collection, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO collections (name, description, accent_color, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![name.trim(), description.trim(), accent, now_ms()],
        )
        .map_err(|e| e.to_string())?;
        let id = conn.last_insert_rowid();
        Self::query_collections(&conn)
            .into_iter()
            .find(|c| c.id == id)
            .ok_or_else(|| "Collection created but not found".to_string())
    }

    pub fn update_collection(&self, id: i64, name: &str, description: &str, accent: &str) -> Option<Collection> {
        let conn = self.conn.lock().ok()?;
        let _ = conn.execute(
            "UPDATE collections SET name = ?1, description = ?2, accent_color = ?3 WHERE id = ?4",
            params![name.trim(), description.trim(), accent, id],
        );
        Self::query_collections(&conn).into_iter().find(|c| c.id == id)
    }

    pub fn delete_collection(&self, id: i64) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("DELETE FROM collections WHERE id = ?1", params![id]);
        }
    }

    pub fn set_series_collections(&self, series_id: i64, collection_ids: &[i64]) {
        let Ok(mut conn) = self.conn.lock() else { return };
        let Ok(tx) = conn.transaction() else { return };
        let _ = tx.execute("DELETE FROM collection_series WHERE series_id = ?1", params![series_id]);
        let now = now_ms();
        for cid in collection_ids {
            let _ = tx.execute(
                "INSERT OR IGNORE INTO collection_series (collection_id, series_id, added_at) VALUES (?1, ?2, ?3)",
                params![cid, series_id, now],
            );
        }
        let _ = tx.commit();
    }

    pub fn toggle_series_in_collection(&self, collection_id: i64, series_id: i64) -> bool {
        let Ok(conn) = self.conn.lock() else { return false };
        let exists = conn
            .query_row(
                "SELECT 1 FROM collection_series WHERE collection_id = ?1 AND series_id = ?2",
                params![collection_id, series_id],
                |_| Ok(()),
            )
            .optional()
            .unwrap_or(None)
            .is_some();
        if exists {
            let _ = conn.execute(
                "DELETE FROM collection_series WHERE collection_id = ?1 AND series_id = ?2",
                params![collection_id, series_id],
            );
            false
        } else {
            let _ = conn.execute(
                "INSERT INTO collection_series (collection_id, series_id, added_at) VALUES (?1, ?2, ?3)",
                params![collection_id, series_id, now_ms()],
            );
            true
        }
    }

    // ==================== STATS ====================

    pub fn get_stats(&self, cache_size_bytes: u64) -> LibraryStats {
        let (series, total_bookmarks) = match self.conn.lock() {
            Ok(conn) => (
                Self::query_all_series(&conn),
                conn.query_row("SELECT COUNT(*) FROM bookmarks", [], |r| r.get::<_, i64>(0)).unwrap_or(0),
            ),
            Err(_) => (Vec::new(), 0),
        };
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
            } else if s.read_chapter_count > 0 || s.read_pages > 0 || s.last_read_at.is_some_and(|t| t > 0) {
                in_progress_series += 1;
            }
        }
        LibraryStats {
            total_series: series.len() as i64,
            total_chapters,
            in_progress_series,
            completed_series,
            total_bookmarks,
            total_favorites,
            cache_size_bytes,
            db_size_bytes: self.db_size_bytes(),
        }
    }

    // ==================== ONLINE FAVORITES, BOOKMARKS & HISTORY ====================

    pub fn get_online_favorites(&self) -> Vec<OnlineFavorite> {
        let Ok(conn) = self.conn.lock() else { return Vec::new() };
        let Ok(mut stmt) = conn.prepare("SELECT item_key, is_nsfw, item_json, added_at FROM online_favorites ORDER BY added_at DESC") else {
            return Vec::new();
        };
        let rows = stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)? != 0, r.get::<_, String>(2)?, r.get::<_, i64>(3)?))
        });
        rows.map(|it| {
            it.flatten()
                .filter_map(|(item_key, is_nsfw, json, added_at)| {
                    let item: OnlineMangaItem = serde_json::from_str(&json).ok()?;
                    Some(OnlineFavorite { item_key, is_nsfw, item, added_at })
                })
                .collect()
        })
        .unwrap_or_default()
    }

    pub fn toggle_online_favorite(&self, item: &OnlineMangaItem) -> bool {
        let Ok(conn) = self.conn.lock() else { return false };
        let exists = conn
            .query_row("SELECT 1 FROM online_favorites WHERE item_key = ?1", params![item.key], |_| Ok(()))
            .optional()
            .unwrap_or(None)
            .is_some();
        if exists {
            let _ = conn.execute("DELETE FROM online_favorites WHERE item_key = ?1", params![item.key]);
            false
        } else {
            let json_str = serde_json::to_string(item).unwrap_or_default();
            let _ = conn.execute(
                "INSERT INTO online_favorites (item_key, is_nsfw, item_json, added_at) VALUES (?1, ?2, ?3, ?4)",
                params![item.key, item.is_nsfw as i64, json_str, now_ms()],
            );
            true
        }
    }

    /// Inserts an online favorite only if its `item_key` is not already stored (preserves existing entries).
    pub fn add_online_favorite_if_absent(&self, item: &OnlineMangaItem) -> bool {
        let Ok(conn) = self.conn.lock() else { return false };
        let json_str = serde_json::to_string(item).unwrap_or_default();
        conn.execute(
            "INSERT OR IGNORE INTO online_favorites (item_key, is_nsfw, item_json, added_at) VALUES (?1, ?2, ?3, ?4)",
            params![item.key, item.is_nsfw as i64, json_str, now_ms()],
        )
        .map(|n| n > 0)
        .unwrap_or(false)
    }

    pub fn get_online_follow_state(&self, item_key: &str) -> Option<(usize, Option<String>)> {
        let conn = self.conn.lock().ok()?;
        conn.query_row(
            "SELECT chapter_count, latest_chapter FROM online_follow_state WHERE item_key = ?1",
            params![item_key],
            |r| Ok((r.get::<_, i64>(0)?.max(0) as usize, r.get(1)?)),
        )
        .optional()
        .unwrap_or(None)
    }

    pub fn upsert_online_follow_state(&self, item_key: &str, chapter_count: usize, latest_chapter: Option<&str>) {
        let Ok(conn) = self.conn.lock() else { return };
        let _ = conn.execute(
            "INSERT INTO online_follow_state (item_key, chapter_count, latest_chapter, checked_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(item_key) DO UPDATE SET
               chapter_count = excluded.chapter_count,
               latest_chapter = excluded.latest_chapter,
               checked_at = excluded.checked_at",
            params![item_key, chapter_count as i64, latest_chapter, now_ms()],
        );
    }

    // ==================== FINGERPRINTS, METADATA CACHE & SCAN HISTORY ====================

    pub fn get_series_fingerprint(&self, id: i64) -> String {
        let Ok(conn) = self.conn.lock() else { return String::new() };
        conn.query_row("SELECT fingerprint FROM series WHERE id = ?1", params![id], |r| r.get(0))
            .unwrap_or_default()
    }

    pub fn set_series_fingerprint(&self, id: i64, fp: &str) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("UPDATE series SET fingerprint = ?1 WHERE id = ?2", params![fp, id]);
        }
    }

    pub fn find_series_by_fingerprint(&self, library_id: i64, fp: &str) -> Option<i64> {
        if fp.is_empty() {
            return None;
        }
        let conn = self.conn.lock().ok()?;
        conn.query_row(
            "SELECT id FROM series WHERE library_id = ?1 AND fingerprint = ?2 LIMIT 1",
            params![library_id, fp],
            |r| r.get(0),
        )
        .optional()
        .unwrap_or(None)
    }

    pub fn relocate_series_path(&self, id: i64, old_path: &str, new_path: &str, new_title: Option<&str>) {
        let Ok(conn) = self.conn.lock() else { return };
        let _ = conn.execute(
            "UPDATE series SET path = ?1, updated_at = ?2 WHERE id = ?3",
            params![new_path, now_ms(), id],
        );
        if let Some(title) = new_title {
            let _ = conn.execute(
                "UPDATE series SET title = ?1, sort_title = ?2 WHERE id = ?3 AND metadata_manual = 0 AND metadata_fetched = 0",
                params![title, auto_sort_title(title), id],
            );
        }
        // Update chapter paths belonging to the relocated folder or archive
        if let Ok(mut stmt) = conn.prepare("SELECT id, path FROM chapters WHERE series_id = ?1") {
            let rows: Vec<(i64, String)> = stmt
                .query_map(params![id], |r| Ok((r.get(0)?, r.get(1)?)))
                .ok()
                .map(|it| it.flatten().collect())
                .unwrap_or_default();
            for (cid, ch_path) in rows {
                if ch_path == old_path {
                    let _ = conn.execute("UPDATE chapters SET path = ?1 WHERE id = ?2", params![new_path, cid]);
                } else if let Some(rest) = ch_path.strip_prefix(old_path) {
                    let updated = format!("{new_path}{rest}");
                    let _ = conn.execute("UPDATE chapters SET path = ?1 WHERE id = ?2", params![updated, cid]);
                }
            }
        };
    }

    pub fn get_cached_metadata(&self, cache_key: &str) -> Option<MetadataPreviewResult> {
        let conn = self.conn.lock().ok()?;
        let raw: Option<String> = conn
            .query_row(
                "SELECT payload_json FROM metadata_cache WHERE cache_key = ?1",
                params![cache_key],
                |r| r.get(0),
            )
            .optional()
            .unwrap_or(None);
        raw.and_then(|s| serde_json::from_str::<MetadataPreviewResult>(&s).ok())
    }

    pub fn put_cached_metadata(&self, cache_key: &str, res: &MetadataPreviewResult) {
        if !res.ok {
            return;
        }
        let Ok(conn) = self.conn.lock() else { return };
        if let Ok(json_str) = serde_json::to_string(res) {
            let _ = conn.execute(
                "INSERT INTO metadata_cache (cache_key, source, external_id, matched_title, payload_json, fetched_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(cache_key) DO UPDATE SET
                   source = excluded.source,
                   external_id = excluded.external_id,
                   matched_title = excluded.matched_title,
                   payload_json = excluded.payload_json,
                   fetched_at = excluded.fetched_at",
                params![
                    cache_key,
                    res.source.as_deref().unwrap_or(""),
                    res.external_id.as_deref(),
                    res.matched_title.as_deref(),
                    json_str,
                    now_ms(),
                ],
            );
        }
    }

    pub fn save_scan_report(&self, report: &ScanReport) {
        let Ok(conn) = self.conn.lock() else { return };
        if let Ok(json_str) = serde_json::to_string(report) {
            let _ = conn.execute(
                "INSERT INTO scan_history (library_id, library_name, report_json, finished_at) VALUES (?1, ?2, ?3, ?4)",
                params![report.library_id, report.library_name, json_str, report.finished_at],
            );
            let _ = conn.execute(
                "DELETE FROM scan_history WHERE id NOT IN (SELECT id FROM scan_history ORDER BY finished_at DESC LIMIT 30)",
                [],
            );
        }
    }

    pub fn get_scan_reports(&self, limit: usize) -> Vec<ScanReport> {
        let Ok(conn) = self.conn.lock() else { return Vec::new() };
        let Ok(mut stmt) = conn.prepare("SELECT report_json FROM scan_history ORDER BY finished_at DESC LIMIT ?1") else {
            return Vec::new();
        };
        stmt.query_map(params![limit as i64], |r| r.get::<_, String>(0))
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|s| serde_json::from_str::<ScanReport>(&s).ok())
            .collect()
    }

    fn query_online_bookmarks(conn: &Connection) -> Vec<OnlineBookmark> {
        struct Raw {
            id: i64,
            item_key: String,
            chapter_id: String,
            chapter_label: String,
            page_index: i64,
            is_nsfw: bool,
            page_url: Option<String>,
            note: String,
            manga: String,
            chapter: String,
            chapters: String,
            created_at: i64,
        }
        let Ok(mut stmt) = conn.prepare(
            "SELECT id, item_key, chapter_id, chapter_label, page_index, is_nsfw, page_url, note,
                    manga_json, chapter_json, chapters_json, created_at
             FROM online_bookmarks ORDER BY created_at DESC",
        ) else {
            return Vec::new();
        };
        let rows = stmt.query_map([], |r| {
            Ok(Raw {
                id: r.get(0)?,
                item_key: r.get(1)?,
                chapter_id: r.get(2)?,
                chapter_label: r.get(3)?,
                page_index: r.get(4)?,
                is_nsfw: r.get::<_, i64>(5)? != 0,
                page_url: non_empty(r.get(6)?),
                note: r.get::<_, Option<String>>(7)?.unwrap_or_default(),
                manga: r.get(8)?,
                chapter: r.get(9)?,
                chapters: r.get::<_, Option<String>>(10)?.unwrap_or_default(),
                created_at: r.get(11)?,
            })
        });
        rows.map(|it| {
            it.flatten()
                .filter_map(|raw| {
                    Some(OnlineBookmark {
                        id: raw.id,
                        item_key: raw.item_key,
                        chapter_id: raw.chapter_id,
                        chapter_label: raw.chapter_label,
                        page_index: raw.page_index,
                        is_nsfw: raw.is_nsfw,
                        page_url: raw.page_url,
                        note: raw.note,
                        manga: serde_json::from_str(&raw.manga).ok()?,
                        chapter: serde_json::from_str(&raw.chapter).ok()?,
                        chapters: serde_json::from_str(if raw.chapters.is_empty() { "[]" } else { &raw.chapters }).ok()?,
                        created_at: raw.created_at,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
    }

    pub fn get_online_bookmarks(&self) -> Vec<OnlineBookmark> {
        let Ok(conn) = self.conn.lock() else { return Vec::new() };
        Self::query_online_bookmarks(&conn)
    }

    pub fn add_online_bookmark(&self, input: &OnlineBookmarkInput) -> Result<OnlineBookmark, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let slim: Vec<&OnlineChapter> = input.chapters.iter().take(300).collect();
        let chapters_json = serde_json::to_string(&slim).map_err(|e| e.to_string())?;
        let note = input.note.clone().unwrap_or_default();
        let existing: Option<i64> = conn
            .query_row(
                "SELECT id FROM online_bookmarks WHERE chapter_id = ?1 AND page_index = ?2",
                params![input.chapter.id, input.page_index],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let id = if let Some(id) = existing {
            conn.execute(
                "UPDATE online_bookmarks SET note = ?1, page_url = COALESCE(?2, page_url), chapters_json = ?3 WHERE id = ?4",
                params![note, input.page_url, chapters_json, id],
            )
            .map_err(|e| e.to_string())?;
            id
        } else {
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
                    input.manga.is_nsfw as i64,
                    input.page_url,
                    note,
                    serde_json::to_string(&input.manga).map_err(|e| e.to_string())?,
                    serde_json::to_string(&input.chapter).map_err(|e| e.to_string())?,
                    chapters_json,
                    now_ms()
                ],
            )
            .map_err(|e| e.to_string())?;
            conn.last_insert_rowid()
        };
        Self::query_online_bookmarks(&conn)
            .into_iter()
            .find(|b| b.id == id)
            .ok_or_else(|| "Online bookmark created but not found".to_string())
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
             FROM online_history ORDER BY last_read_at DESC LIMIT 30",
        ) else {
            return Vec::new();
        };
        type Raw = (String, String, String, i64, i64, bool, String, String, String, i64);
        let rows = stmt.query_map([], |r| -> rusqlite::Result<Raw> {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get::<_, i64>(5)? != 0,
                r.get(6)?,
                r.get(7)?,
                r.get::<_, Option<String>>(8)?.unwrap_or_default(),
                r.get(9)?,
            ))
        });
        rows.map(|it| {
            it.flatten()
                .filter_map(|(item_key, chapter_id, chapter_label, page_index, total_pages, is_nsfw, manga, chapter, chapters, last_read_at)| {
                    Some(OnlineHistoryEntry {
                        item_key,
                        chapter_id,
                        chapter_label,
                        page_index,
                        total_pages,
                        is_nsfw,
                        manga: serde_json::from_str(&manga).ok()?,
                        chapter: serde_json::from_str(&chapter).ok()?,
                        chapters: serde_json::from_str(if chapters.is_empty() { "[]" } else { &chapters }).ok()?,
                        last_read_at,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
    }

    pub fn save_online_history(&self, input: &OnlineHistoryInput) {
        let Ok(conn) = self.conn.lock() else { return };
        let slim: Vec<&OnlineChapter> = input.chapters.iter().take(300).collect();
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
                input.manga.is_nsfw as i64,
                serde_json::to_string(&input.manga).unwrap_or_default(),
                serde_json::to_string(&input.chapter).unwrap_or_default(),
                serde_json::to_string(&slim).unwrap_or_else(|_| "[]".into()),
                now_ms()
            ],
        );
    }

    pub fn remove_online_history(&self, item_key: &str) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute("DELETE FROM online_history WHERE item_key = ?1", params![item_key]);
        }
    }
}

/// v1 used path.resolve(): absolute, no trailing separator. Avoids duplicate libraries for "C:\Manga\" vs "C:\Manga".
pub fn normalize_folder_path(folder_path: &str) -> String {
    let trimmed = folder_path.trim();
    if trimmed.starts_with("gdrive://") {
        return trimmed.to_string();
    }
    let p = Path::new(trimmed);
    let abs = if p.is_absolute() {
        p.to_path_buf()
    } else {
        std::env::current_dir().map(|cwd| cwd.join(p)).unwrap_or_else(|_| p.to_path_buf())
    };
    let mut out = PathBuf::new();
    for comp in abs.components() {
        match comp {
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    out.to_string_lossy().to_string()
}
