import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js';
import type {
  AppSettings,
  Bookmark,
  Chapter,
  ChapterFormat,
  Collection,
  LibraryFolder,
  LibraryStats,
  OnlineBookmark,
  OnlineFavorite,
  OnlineHistoryEntry,
  OnlineMangaItem,
  OnlineChapter,
  PublicationStatus,
  Series,
  SeriesMetadataUpdate,
} from './types';

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  accentColor: '#3B82F6',
  useSystemAccent: true,
  defaultReadingMode: 'single',
  defaultDirection: 'rtl',
  defaultFitMode: 'contain',
  doublePageOffsetCover: true,
  autoDetectWidePages: true,
  webtoonGap: 8,
  webtoonMaxWidth: 920,
  preloadCount: 3,
  autoWatchFolders: true,
  hideHudOnOpen: false,
  showPageNumberOverlay: true,
  enableClickZones: true,
  smoothScrollWebtoon: true,
  readerBackground: 'black',
  brightness: 100,
  contrast: 100,
  warmth: 0,
  grayscale: false,
  libraryViewMode: 'grid',
  cardSize: 'medium',
  showUnreadBadges: true,
  showNsfw: true,
  showOnlineNsfw: false,
  onlineLanguage: 'prefer_en',
  appMode: 'local',
  autoDetectNsfw: true,
  autoFetchMetadata: true,
  onboardingCompleted: false,
};

function resolveSqlWasmPath(): string {
  let entryDir = path.dirname(require.resolve('sql.js'));
  if (entryDir.includes('app.asar')) {
    entryDir = entryDir.replace('app.asar', 'app.asar.unpacked');
  }
  return path.join(entryDir, 'sql-wasm.wasm');
}

function safeParseArray(val: unknown): string[] {
  if (typeof val !== 'string' || !val) return [];
  try {
    const parsed = JSON.parse(val);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export class TankoDatabase {
  private db!: Database;
  public readonly dbPath: string;
  private saveTimer: NodeJS.Timeout | null = null;
  private dirty = false;

  constructor(userDataPath: string) {
    fs.mkdirSync(userDataPath, { recursive: true });
    this.dbPath = path.join(userDataPath, 'tanko.sqlite');
  }

  public async init(): Promise<void> {
    const SQL: SqlJsStatic = await initSqlJs({
      locateFile: () => resolveSqlWasmPath(),
    });

    if (fs.existsSync(this.dbPath)) {
      const fileData = fs.readFileSync(this.dbPath);
      this.db = new SQL.Database(fileData);
    } else {
      this.db = new SQL.Database();
    }

    this.db.run('PRAGMA foreign_keys = ON;');
    this.migrate();
    this.persistNow();
  }

  private migrate(): void {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS libraries (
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

      CREATE INDEX IF NOT EXISTS idx_series_library ON series(library_id);
      CREATE INDEX IF NOT EXISTS idx_series_last_read ON series(last_read_at);
      CREATE INDEX IF NOT EXISTS idx_chapters_series ON chapters(series_id, sort_order);
      CREATE INDEX IF NOT EXISTS idx_bookmarks_series ON bookmarks(series_id);
      CREATE INDEX IF NOT EXISTS idx_bookmarks_chapter ON bookmarks(chapter_id);
    `);

    // Safe incremental column migrations for existing databases
    const cols = this.queryAll<{ name: string }>('PRAGMA table_info(series)');
    if (!cols.some((c) => c.name === 'is_nsfw')) {
      this.db.run('ALTER TABLE series ADD COLUMN is_nsfw INTEGER NOT NULL DEFAULT 0;');
    }
    if (!cols.some((c) => c.name === 'nsfw_checked')) {
      this.db.run('ALTER TABLE series ADD COLUMN nsfw_checked INTEGER NOT NULL DEFAULT 0;');
    }
    if (!cols.some((c) => c.name === 'metadata_fetched')) {
      this.db.run('ALTER TABLE series ADD COLUMN metadata_fetched INTEGER NOT NULL DEFAULT 0;');
    }
    if (!cols.some((c) => c.name === 'chapters_checked')) {
      this.db.run('ALTER TABLE series ADD COLUMN chapters_checked INTEGER NOT NULL DEFAULT 0;');
    }

    // Upgrade chapters table to support virtual split chapters (UNIQUE(path, sub_key))
    const chCols = this.queryAll<{ name: string }>('PRAGMA table_info(chapters)');
    if (!chCols.some((c) => c.name === 'sub_key')) {
      this.db.run('PRAGMA foreign_keys = OFF;');
      this.db.run(`
        CREATE TABLE chapters_new (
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
        INSERT INTO chapters_new (
          id, series_id, title, number, volume, path, sub_key, page_start, page_end,
          format, page_count, file_size, sort_order, cover_path, current_page,
          scroll_progress, is_completed, last_read_at, added_at
        )
        SELECT
          id, series_id, title, number, volume, path, '', NULL, NULL,
          format, page_count, file_size, sort_order, cover_path, current_page,
          scroll_progress, is_completed, last_read_at, added_at
        FROM chapters;
        DROP TABLE chapters;
        ALTER TABLE chapters_new RENAME TO chapters;
        CREATE INDEX IF NOT EXISTS idx_chapters_series ON chapters(series_id, sort_order);
      `);
      this.db.run('PRAGMA foreign_keys = ON;');
    }
  }

  public scheduleSave(): void {
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.persistNow();
    }, 300);
  }

  public persistNow(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    const data = this.db.export();
    const tmpPath = `${this.dbPath}.tmp`;
    fs.writeFileSync(tmpPath, Buffer.from(data));
    fs.renameSync(tmpPath, this.dbPath);
    this.dirty = false;
  }

  public close(): void {
    if (this.dirty || this.saveTimer) {
      this.persistNow();
    }
    this.db.close();
  }

  public getDbSizeBytes(): number {
    try {
      return fs.statSync(this.dbPath).size;
    } catch {
      return 0;
    }
  }

  private queryAll<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T[] {
    const stmt = this.db.prepare(sql);
    const results: T[] = [];
    try {
      if (params.length > 0) stmt.bind(params);
      while (stmt.step()) {
        results.push(stmt.getAsObject() as T);
      }
    } finally {
      stmt.free();
    }
    return results;
  }

  private queryOne<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T | null {
    const rows = this.queryAll<T>(sql, params);
    return rows.length > 0 ? rows[0] : null;
  }

  private run(sql: string, params: unknown[] = []): void {
    this.db.run(sql, params);
    this.scheduleSave();
  }

  private lastInsertId(): number {
    const row = this.queryOne<{ id: number }>('SELECT last_insert_rowid() as id');
    return row ? Number(row.id) : 0;
  }

  // ==================== SETTINGS ====================

  public getSettings(): AppSettings {
    const rows = this.queryAll<{ key: string; value_json: string }>('SELECT key, value_json FROM settings');
    const result: AppSettings = { ...DEFAULT_SETTINGS };
    for (const row of rows) {
      if (row.key in DEFAULT_SETTINGS) {
        try {
          (result as unknown as Record<string, unknown>)[row.key] = JSON.parse(row.value_json);
        } catch {
          // ignore malformed setting
        }
      }
    }
    return result;
  }

  public updateSettings(patch: Partial<AppSettings>): AppSettings {
    for (const [k, v] of Object.entries(patch)) {
      if (k in DEFAULT_SETTINGS) {
        this.db.run(
          'INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json',
          [k, JSON.stringify(v)]
        );
      }
    }
    this.persistNow();
    return this.getSettings();
  }

  // ==================== LIBRARIES ====================

  public getLibraries(): LibraryFolder[] {
    const rows = this.queryAll<{
      id: number;
      path: string;
      name: string;
      is_demo: number;
      added_at: number;
      last_scanned_at: number | null;
      series_count: number;
    }>(`
      SELECT l.*, COUNT(s.id) AS series_count
      FROM libraries l
      LEFT JOIN series s ON s.library_id = l.id
      GROUP BY l.id
      ORDER BY l.added_at ASC
    `);
    return rows.map((r) => ({
      id: Number(r.id),
      path: r.path,
      name: r.name,
      isDemo: Boolean(r.is_demo),
      addedAt: Number(r.added_at),
      lastScannedAt: r.last_scanned_at ? Number(r.last_scanned_at) : null,
      seriesCount: Number(r.series_count ?? 0),
    }));
  }

  public addLibrary(folderPath: string, name?: string, isDemo = false): LibraryFolder {
    const normalized = path.resolve(folderPath);
    const existing = this.queryOne<{ id: number }>('SELECT id FROM libraries WHERE path = ?', [normalized]);
    if (existing) {
      return this.getLibraries().find((l) => l.id === Number(existing.id))!;
    }
    const label = name?.trim() || path.basename(normalized) || normalized;
    this.db.run(
      'INSERT INTO libraries (path, name, is_demo, added_at) VALUES (?, ?, ?, ?)',
      [normalized, label, isDemo ? 1 : 0, Date.now()]
    );
    const id = this.lastInsertId();
    this.persistNow();
    return this.getLibraries().find((l) => l.id === id)!;
  }

  public removeLibrary(id: number): void {
    this.db.run('DELETE FROM libraries WHERE id = ?', [id]);
    this.persistNow();
  }

  public touchLibraryScanned(id: number): void {
    this.run('UPDATE libraries SET last_scanned_at = ? WHERE id = ?', [Date.now(), id]);
  }

  // ==================== SERIES ====================

  private buildSeriesObjects(rows: Array<Record<string, unknown>>): Series[] {
    if (rows.length === 0) return [];

    // Fetch chapter summaries grouped by series
    const chapterRows = this.queryAll<{
      id: number;
      series_id: number;
      format: ChapterFormat;
      page_count: number;
      current_page: number;
      is_completed: number;
      last_read_at: number | null;
      sort_order: number;
    }>(`
      SELECT id, series_id, format, page_count, current_page, is_completed, last_read_at, sort_order
      FROM chapters
      ORDER BY sort_order ASC, id ASC
    `);

    const colRows = this.queryAll<{ collection_id: number; series_id: number }>(
      'SELECT collection_id, series_id FROM collection_series'
    );

    const colMap = new Map<number, number[]>();
    for (const cr of colRows) {
      const sid = Number(cr.series_id);
      let list = colMap.get(sid);
      if (!list) {
        list = [];
        colMap.set(sid, list);
      }
      list.push(Number(cr.collection_id));
    }

    const chMap = new Map<
      number,
      Array<{
        id: number;
        format: ChapterFormat;
        page_count: number;
        current_page: number;
        is_completed: number;
        last_read_at: number | null;
        sort_order: number;
      }>
    >();
    for (const ch of chapterRows) {
      const sid = Number(ch.series_id);
      let list = chMap.get(sid);
      if (!list) {
        list = [];
        chMap.set(sid, list);
      }
      list.push(ch);
    }

    return rows.map((r) => {
      const id = Number(r.id);
      const chs = chMap.get(id) ?? [];
      let readChapterCount = 0;
      let totalPages = 0;
      let readPages = 0;
      const formatSet = new Set<ChapterFormat>();
      let mostRecentReadChapter: { id: number; page: number; ts: number } | null = null;
      let firstUnreadChapter: { id: number; page: number } | null = null;

      for (const ch of chs) {
        formatSet.add(ch.format);
        const pc = Math.max(0, Number(ch.page_count));
        const cp = Math.max(0, Number(ch.current_page));
        totalPages += pc;
        if (ch.is_completed) {
          readChapterCount += 1;
          readPages += pc;
        } else if (cp > 0 || (ch.last_read_at && ch.last_read_at > 0)) {
          readPages += Math.min(pc, cp + 1);
          if (!firstUnreadChapter) firstUnreadChapter = { id: Number(ch.id), page: cp };
        } else if (!firstUnreadChapter) {
          firstUnreadChapter = { id: Number(ch.id), page: 0 };
        }
        if (ch.last_read_at && ch.last_read_at > 0) {
          if (!mostRecentReadChapter || ch.last_read_at > mostRecentReadChapter.ts) {
            mostRecentReadChapter = {
              id: Number(ch.id),
              page: ch.is_completed ? 0 : cp,
              ts: Number(ch.last_read_at),
            };
          }
        }
      }

      const resumeTarget = mostRecentReadChapter
        ? { id: mostRecentReadChapter.id, page: mostRecentReadChapter.page }
        : firstUnreadChapter ?? (chs.length > 0 ? { id: Number(chs[0].id), page: 0 } : null);

      return {
        id,
        libraryId: Number(r.library_id),
        title: String(r.title),
        sortTitle: String(r.sort_title),
        path: String(r.path),
        author: String(r.author ?? ''),
        artist: String(r.artist ?? ''),
        publisher: String(r.publisher ?? ''),
        year: r.year != null ? Number(r.year) : null,
        status: (r.status as PublicationStatus) || 'unknown',
        synopsis: String(r.synopsis ?? ''),
        genres: safeParseArray(r.genres_json),
        tags: safeParseArray(r.tags_json),
        rating: r.rating != null ? Number(r.rating) : null,
        coverPath: r.cover_path ? String(r.cover_path) : null,
        customCover: Boolean(r.custom_cover),
        isFavorite: Boolean(r.is_favorite),
        isNsfw: Boolean(r.is_nsfw),
        nsfwChecked: Boolean(r.nsfw_checked),
        metadataFetched: Boolean(r.metadata_fetched),
        chaptersChecked: Boolean(r.chapters_checked),
        readingDirection: r.reading_direction ? (r.reading_direction as Series['readingDirection']) : null,
        readingMode: r.reading_mode ? (r.reading_mode as Series['readingMode']) : null,
        addedAt: Number(r.added_at),
        updatedAt: Number(r.updated_at),
        lastReadAt: r.last_read_at != null ? Number(r.last_read_at) : null,
        chapterCount: chs.length,
        readChapterCount,
        totalPages,
        readPages,
        formats: Array.from(formatSet),
        latestChapterId: chs.length > 0 ? Number(chs[chs.length - 1].id) : null,
        resumeChapterId: resumeTarget?.id ?? null,
        resumePage: resumeTarget?.page ?? 0,
        collectionIds: colMap.get(id) ?? [],
      };
    });
  }

  public getAllSeries(): Series[] {
    const rows = this.queryAll('SELECT * FROM series ORDER BY sort_title COLLATE NOCASE ASC');
    return this.buildSeriesObjects(rows);
  }

  public getSeriesById(id: number): Series | null {
    const row = this.queryOne('SELECT * FROM series WHERE id = ?', [id]);
    if (!row) return null;
    return this.buildSeriesObjects([row])[0] ?? null;
  }

  public getSeriesByPath(seriesPath: string): { id: number; customCover: boolean; coverPath: string | null } | null {
    const row = this.queryOne<{ id: number; custom_cover: number; cover_path: string | null }>(
      'SELECT id, custom_cover, cover_path FROM series WHERE path = ?',
      [seriesPath]
    );
    if (!row) return null;
    return {
      id: Number(row.id),
      customCover: Boolean(row.custom_cover),
      coverPath: row.cover_path,
    };
  }

  public getSeriesPathsInLibrary(libraryId: number): Array<{ id: number; path: string }> {
    return this.queryAll<{ id: number; path: string }>(
      'SELECT id, path FROM series WHERE library_id = ?',
      [libraryId]
    ).map((r) => ({ id: Number(r.id), path: r.path }));
  }

  public upsertSeries(input: {
    libraryId: number;
    path: string;
    title: string;
    author?: string;
    artist?: string;
    publisher?: string;
    year?: number | null;
    status?: PublicationStatus;
    synopsis?: string;
    genres?: string[];
    tags?: string[];
    isNsfw?: boolean;
    readingDirection?: 'rtl' | 'ltr' | null;
  }): number {
    const existing = this.queryOne<{
      id: number;
      author: string;
      artist: string;
      publisher: string;
      year: number | null;
      synopsis: string;
      genres_json: string;
      tags_json: string;
      reading_direction: string | null;
    }>('SELECT id, author, artist, publisher, year, synopsis, genres_json, tags_json, reading_direction FROM series WHERE path = ?', [input.path]);

    const now = Date.now();
    if (existing) {
      // Only fill empty metadata fields so user edits are preserved!
      const updates: string[] = [];
      const params: unknown[] = [];
      if (!existing.author && input.author) { updates.push('author = ?'); params.push(input.author); }
      if (!existing.artist && input.artist) { updates.push('artist = ?'); params.push(input.artist); }
      if (!existing.publisher && input.publisher) { updates.push('publisher = ?'); params.push(input.publisher); }
      if (existing.year == null && input.year != null) { updates.push('year = ?'); params.push(input.year); }
      if (!existing.synopsis && input.synopsis) { updates.push('synopsis = ?'); params.push(input.synopsis); }
      if ((existing.genres_json === '[]' || !existing.genres_json) && input.genres?.length) {
        updates.push('genres_json = ?'); params.push(JSON.stringify(input.genres));
      }
      if ((existing.tags_json === '[]' || !existing.tags_json) && input.tags?.length) {
        updates.push('tags_json = ?'); params.push(JSON.stringify(input.tags));
      }
      if (!existing.reading_direction && input.readingDirection) {
        updates.push('reading_direction = ?'); params.push(input.readingDirection);
      }
      if (updates.length > 0) {
        updates.push('updated_at = ?');
        params.push(now, existing.id);
        this.db.run(`UPDATE series SET ${updates.join(', ')} WHERE id = ?`, params);
        this.scheduleSave();
      }
      return Number(existing.id);
    }

    const sortTitle = input.title.replace(/^(the|a|an)\s+/i, '').trim() || input.title;
    this.db.run(
      `INSERT INTO series (
        library_id, title, sort_title, path, author, artist, publisher, year, status, synopsis,
        genres_json, tags_json, is_nsfw, reading_direction, added_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.libraryId,
        input.title,
        sortTitle,
        input.path,
        input.author ?? '',
        input.artist ?? '',
        input.publisher ?? '',
        input.year ?? null,
        input.status ?? 'unknown',
        input.synopsis ?? '',
        JSON.stringify(input.genres ?? []),
        JSON.stringify(input.tags ?? []),
        input.isNsfw ? 1 : 0,
        input.readingDirection ?? null,
        now,
        now,
      ]
    );
    const id = this.lastInsertId();
    this.scheduleSave();
    return id;
  }

  public deleteSeriesById(id: number): void {
    this.run('DELETE FROM series WHERE id = ?', [id]);
  }

  public updateSeriesCover(id: number, coverPath: string | null, customCover = false): void {
    this.run(
      'UPDATE series SET cover_path = ?, custom_cover = ?, updated_at = ? WHERE id = ?',
      [coverPath, customCover ? 1 : 0, Date.now(), id]
    );
  }

  public updateSeriesMetadata(id: number, patch: SeriesMetadataUpdate): Series | null {
    const sets: string[] = [];
    const params: unknown[] = [];

    if (patch.title !== undefined) {
      sets.push('title = ?');
      params.push(patch.title.trim());
      if (patch.sortTitle === undefined) {
        const autoSort = patch.title.trim().replace(/^(the|a|an)\s+/i, '').trim() || patch.title.trim();
        sets.push('sort_title = ?');
        params.push(autoSort);
      }
    }
    if (patch.sortTitle !== undefined) { sets.push('sort_title = ?'); params.push(patch.sortTitle.trim()); }
    if (patch.author !== undefined) { sets.push('author = ?'); params.push(patch.author.trim()); }
    if (patch.artist !== undefined) { sets.push('artist = ?'); params.push(patch.artist.trim()); }
    if (patch.publisher !== undefined) { sets.push('publisher = ?'); params.push(patch.publisher.trim()); }
    if (patch.year !== undefined) { sets.push('year = ?'); params.push(patch.year); }
    if (patch.status !== undefined) { sets.push('status = ?'); params.push(patch.status); }
    if (patch.synopsis !== undefined) { sets.push('synopsis = ?'); params.push(patch.synopsis.trim()); }
    if (patch.genres !== undefined) { sets.push('genres_json = ?'); params.push(JSON.stringify(patch.genres)); }
    if (patch.tags !== undefined) { sets.push('tags_json = ?'); params.push(JSON.stringify(patch.tags)); }
    if (patch.rating !== undefined) { sets.push('rating = ?'); params.push(patch.rating); }
    if (patch.isFavorite !== undefined) { sets.push('is_favorite = ?'); params.push(patch.isFavorite ? 1 : 0); }
    if (patch.isNsfw !== undefined) {
      sets.push('is_nsfw = ?');
      params.push(patch.isNsfw ? 1 : 0);
      sets.push('nsfw_checked = 1');
    }
    if (patch.nsfwChecked !== undefined) {
      sets.push('nsfw_checked = ?');
      params.push(patch.nsfwChecked ? 1 : 0);
    }
    if (patch.readingDirection !== undefined) { sets.push('reading_direction = ?'); params.push(patch.readingDirection); }
    if (patch.readingMode !== undefined) { sets.push('reading_mode = ?'); params.push(patch.readingMode); }

    if (sets.length > 0) {
      sets.push('updated_at = ?');
      params.push(Date.now(), id);
      this.db.run(`UPDATE series SET ${sets.join(', ')} WHERE id = ?`, params);
      this.persistNow();
    }
    return this.getSeriesById(id);
  }

  public toggleFavorite(id: number): Series | null {
    this.db.run(
      'UPDATE series SET is_favorite = CASE WHEN is_favorite = 1 THEN 0 ELSE 1 END, updated_at = ? WHERE id = ?',
      [Date.now(), id]
    );
    this.persistNow();
    return this.getSeriesById(id);
  }

  public toggleNsfw(id: number): Series | null {
    this.db.run(
      'UPDATE series SET is_nsfw = CASE WHEN is_nsfw = 1 THEN 0 ELSE 1 END, nsfw_checked = 1, updated_at = ? WHERE id = ?',
      [Date.now(), id]
    );
    this.persistNow();
    return this.getSeriesById(id);
  }

  public setSeriesNsfw(id: number, isNsfw: boolean, markChecked = true): void {
    this.db.run(
      'UPDATE series SET is_nsfw = ?, nsfw_checked = CASE WHEN ? = 1 THEN 1 ELSE nsfw_checked END, updated_at = ? WHERE id = ?',
      [isNsfw ? 1 : 0, markChecked ? 1 : 0, Date.now(), id]
    );
    this.scheduleSave();
  }

  public setSeriesNsfwChecked(id: number, checked = true): void {
    this.db.run('UPDATE series SET nsfw_checked = ? WHERE id = ?', [checked ? 1 : 0, id]);
    this.scheduleSave();
  }

  public resetAllNsfwChecked(): void {
    this.db.run('UPDATE series SET nsfw_checked = 0');
    this.scheduleSave();
  }

  public setSeriesMetadataFetched(id: number, fetched = true): void {
    this.db.run('UPDATE series SET metadata_fetched = ? WHERE id = ?', [fetched ? 1 : 0, id]);
    this.scheduleSave();
  }

  public resetMissingMetadataFetched(): void {
    this.db.run("UPDATE series SET metadata_fetched = 0 WHERE synopsis = '' OR synopsis IS NULL");
    this.scheduleSave();
  }

  public setSeriesChaptersChecked(id: number, checked = true): void {
    this.db.run('UPDATE series SET chapters_checked = ? WHERE id = ?', [checked ? 1 : 0, id]);
    this.scheduleSave();
  }

  public resetMissingChaptersChecked(): void {
    this.db.run(`
      UPDATE series SET chapters_checked = 0
      WHERE id IN (
        SELECT series_id FROM chapters
        GROUP BY series_id
        HAVING COUNT(*) = 1
      )
    `);
    this.scheduleSave();
  }

  // ==================== CHAPTERS ====================

  private mapChapter(r: Record<string, unknown>): Chapter {
    return {
      id: Number(r.id),
      seriesId: Number(r.series_id),
      title: String(r.title),
      number: r.number != null ? Number(r.number) : null,
      volume: r.volume != null ? Number(r.volume) : null,
      path: String(r.path),
      subKey: r.sub_key ? String(r.sub_key) : '',
      pageStart: r.page_start != null ? Number(r.page_start) : null,
      pageEnd: r.page_end != null ? Number(r.page_end) : null,
      format: r.format as ChapterFormat,
      pageCount: Number(r.page_count ?? 0),
      fileSize: Number(r.file_size ?? 0),
      sortOrder: Number(r.sort_order ?? 0),
      coverPath: r.cover_path ? String(r.cover_path) : null,
      currentPage: Number(r.current_page ?? 0),
      scrollProgress: Number(r.scroll_progress ?? 0),
      isCompleted: Boolean(r.is_completed),
      lastReadAt: r.last_read_at != null ? Number(r.last_read_at) : null,
      addedAt: Number(r.added_at),
    };
  }

  public getChaptersBySeries(seriesId: number): Chapter[] {
    const rows = this.queryAll(
      'SELECT * FROM chapters WHERE series_id = ? ORDER BY sort_order ASC, id ASC',
      [seriesId]
    );
    return rows.map((r) => this.mapChapter(r));
  }

  public getChapterById(id: number): Chapter | null {
    const row = this.queryOne('SELECT * FROM chapters WHERE id = ?', [id]);
    return row ? this.mapChapter(row) : null;
  }

  public getChapterPathsForSeries(seriesId: number): Array<{ id: number; path: string; subKey: string }> {
    return this.queryAll<{ id: number; path: string; sub_key: string }>(
      'SELECT id, path, sub_key FROM chapters WHERE series_id = ?',
      [seriesId]
    ).map((r) => ({ id: Number(r.id), path: r.path, subKey: r.sub_key ?? '' }));
  }

  public upsertChapter(input: {
    seriesId: number;
    title: string;
    number: number | null;
    volume: number | null;
    path: string;
    subKey?: string;
    pageStart?: number | null;
    pageEnd?: number | null;
    format: ChapterFormat;
    pageCount: number;
    fileSize: number;
    sortOrder: number;
  }): number {
    const subKey = input.subKey ?? '';
    const pageStart = input.pageStart ?? null;
    const pageEnd = input.pageEnd ?? null;
    const existing = this.queryOne<{ id: number; page_count: number }>(
      'SELECT id, page_count FROM chapters WHERE path = ? AND sub_key = ?',
      [input.path, subKey]
    );
    if (existing) {
      const keepPageCount =
        input.format === 'pdf' && input.pageCount === 0 && Number(existing.page_count) > 0
          ? Number(existing.page_count)
          : input.pageCount;
      this.db.run(
        `UPDATE chapters SET
          series_id = ?, title = ?, number = ?, volume = ?, format = ?,
          page_start = ?, page_end = ?, page_count = ?, file_size = ?, sort_order = ?
         WHERE id = ?`,
        [
          input.seriesId,
          input.title,
          input.number,
          input.volume,
          input.format,
          pageStart,
          pageEnd,
          keepPageCount,
          input.fileSize,
          input.sortOrder,
          existing.id,
        ]
      );
      this.scheduleSave();
      return Number(existing.id);
    }

    this.db.run(
      `INSERT INTO chapters (
        series_id, title, number, volume, path, sub_key, page_start, page_end,
        format, page_count, file_size, sort_order, added_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.seriesId,
        input.title,
        input.number,
        input.volume,
        input.path,
        subKey,
        pageStart,
        pageEnd,
        input.format,
        input.pageCount,
        input.fileSize,
        input.sortOrder,
        Date.now(),
      ]
    );
    const id = this.lastInsertId();
    this.scheduleSave();
    return id;
  }

  public replaceChapterWithSplits(
    parentChapterId: number,
    splits: Array<{
      subKey: string;
      title: string;
      number: number | null;
      volume: number | null;
      pageStart: number;
      pageEnd: number;
    }>
  ): Chapter[] {
    const parent = this.getChapterById(parentChapterId);
    if (!parent || splits.length < 2) {
      return parent ? [parent] : [];
    }
    const existing = this.queryAll<{ id: number; sub_key: string }>(
      'SELECT id, sub_key FROM chapters WHERE path = ? AND series_id = ?',
      [parent.path, parent.seriesId]
    );
    const keptSubKeys = new Set<string>();
    const totalPages = Math.max(1, parent.pageCount || splits[splits.length - 1].pageEnd);

    for (let i = 0; i < splits.length; i++) {
      const sp = splits[i];
      keptSubKeys.add(sp.subKey);
      const count = Math.max(1, sp.pageEnd - sp.pageStart);
      const approxSize = Math.round((parent.fileSize * count) / totalPages);
      const id = this.upsertChapter({
        seriesId: parent.seriesId,
        title: sp.title,
        number: sp.number,
        volume: sp.volume,
        path: parent.path,
        subKey: sp.subKey,
        pageStart: sp.pageStart,
        pageEnd: sp.pageEnd,
        format: parent.format,
        pageCount: count,
        fileSize: approxSize,
        sortOrder: parent.sortOrder * 100 + i,
      });
      if (i === 0 && parent.coverPath) {
        this.updateChapterCover(id, parent.coverPath);
      }
    }

    // Remove the old unsplit parent row (or stale split rows) replaced by the new splits
    for (const row of existing) {
      if (!keptSubKeys.has(row.sub_key ?? '')) {
        this.db.run('DELETE FROM chapters WHERE id = ?', [row.id]);
      }
    }
    this.db.run('UPDATE series SET chapters_checked = 1 WHERE id = ?', [parent.seriesId]);
    this.persistNow();
    return this.getChaptersBySeries(parent.seriesId);
  }

  public replacePdfWithSplits(
    parentChapterId: number,
    splits: Array<{
      subKey: string;
      title: string;
      number: number | null;
      volume: number | null;
      pageStart: number;
      pageEnd: number;
    }>
  ): Chapter[] {
    return this.replaceChapterWithSplits(parentChapterId, splits);
  }

  public deleteChapterById(id: number): void {
    this.run('DELETE FROM chapters WHERE id = ?', [id]);
  }

  public updateChapterPageCount(id: number, pageCount: number): void {
    this.run('UPDATE chapters SET page_count = ? WHERE id = ?', [pageCount, id]);
  }

  public updateChapterCover(id: number, coverPath: string | null): void {
    this.run('UPDATE chapters SET cover_path = ? WHERE id = ?', [coverPath, id]);
  }

  public saveReadingProgress(input: {
    chapterId: number;
    currentPage: number;
    scrollProgress?: number;
    isCompleted?: boolean;
  }): void {
    const ch = this.getChapterById(input.chapterId);
    if (!ch) return;
    const now = Date.now();
    const clampedPage = Math.max(0, ch.pageCount > 0 ? Math.min(ch.pageCount - 1, input.currentPage) : input.currentPage);
    const completed =
      input.isCompleted !== undefined
        ? input.isCompleted
        : ch.pageCount > 0 && clampedPage >= ch.pageCount - 1;

    this.db.run(
      `UPDATE chapters
       SET current_page = ?, scroll_progress = ?, is_completed = ?, last_read_at = ?
       WHERE id = ?`,
      [clampedPage, input.scrollProgress ?? ch.scrollProgress, completed ? 1 : 0, now, input.chapterId]
    );
    this.db.run('UPDATE series SET last_read_at = ?, updated_at = ? WHERE id = ?', [
      now,
      now,
      ch.seriesId,
    ]);
    this.scheduleSave();
  }

  public markChapterRead(chapterId: number, isCompleted: boolean): void {
    const ch = this.getChapterById(chapterId);
    if (!ch) return;
    const now = Date.now();
    this.db.run(
      `UPDATE chapters SET is_completed = ?, current_page = ?, scroll_progress = ?, last_read_at = ? WHERE id = ?`,
      [
        isCompleted ? 1 : 0,
        isCompleted && ch.pageCount > 0 ? ch.pageCount - 1 : 0,
        isCompleted ? 1 : 0,
        isCompleted ? now : ch.lastReadAt,
        chapterId,
      ]
    );
    if (isCompleted) {
      this.db.run('UPDATE series SET last_read_at = ? WHERE id = ?', [now, ch.seriesId]);
    }
    this.persistNow();
  }

  public markSeriesRead(seriesId: number, isCompleted: boolean): void {
    const now = Date.now();
    if (isCompleted) {
      this.db.run(
        `UPDATE chapters SET is_completed = 1, current_page = CASE WHEN page_count > 0 THEN page_count - 1 ELSE 0 END, scroll_progress = 1, last_read_at = ? WHERE series_id = ?`,
        [now, seriesId]
      );
      this.db.run('UPDATE series SET last_read_at = ? WHERE id = ?', [now, seriesId]);
    } else {
      this.db.run(
        `UPDATE chapters SET is_completed = 0, current_page = 0, scroll_progress = 0, last_read_at = NULL WHERE series_id = ?`,
        [seriesId]
      );
      this.db.run('UPDATE series SET last_read_at = NULL WHERE id = ?', [seriesId]);
    }
    this.persistNow();
  }

  // ==================== BOOKMARKS ====================

  public getBookmarks(seriesId?: number): Bookmark[] {
    const where = seriesId != null ? 'WHERE b.series_id = ?' : '';
    const params = seriesId != null ? [seriesId] : [];
    const rows = this.queryAll<{
      id: number;
      series_id: number;
      chapter_id: number;
      page_index: number;
      note: string;
      thumbnail_path: string | null;
      created_at: number;
      series_title: string;
      chapter_title: string;
      chapter_format: ChapterFormat;
      series_cover_path: string | null;
    }>(
      `SELECT b.*, s.title AS series_title, s.cover_path AS series_cover_path,
              c.title AS chapter_title, c.format AS chapter_format
       FROM bookmarks b
       JOIN series s ON s.id = b.series_id
       JOIN chapters c ON c.id = b.chapter_id
       ${where}
       ORDER BY b.created_at DESC`,
      params
    );
    return rows.map((r) => ({
      id: Number(r.id),
      seriesId: Number(r.series_id),
      chapterId: Number(r.chapter_id),
      pageIndex: Number(r.page_index),
      note: String(r.note ?? ''),
      thumbnailPath: r.thumbnail_path,
      createdAt: Number(r.created_at),
      seriesTitle: r.series_title,
      chapterTitle: r.chapter_title,
      chapterFormat: r.chapter_format,
      seriesCoverPath: r.series_cover_path,
    }));
  }

  public addBookmark(input: {
    seriesId: number;
    chapterId: number;
    pageIndex: number;
    note?: string;
    thumbnailPath?: string | null;
  }): Bookmark {
    const existing = this.queryOne<{ id: number }>(
      'SELECT id FROM bookmarks WHERE chapter_id = ? AND page_index = ?',
      [input.chapterId, input.pageIndex]
    );
    if (existing) {
      this.db.run(
        'UPDATE bookmarks SET note = ?, thumbnail_path = COALESCE(?, thumbnail_path) WHERE id = ?',
        [input.note ?? '', input.thumbnailPath ?? null, existing.id]
      );
      this.persistNow();
      return this.getBookmarks().find((b) => b.id === Number(existing.id))!;
    }
    this.db.run(
      'INSERT INTO bookmarks (series_id, chapter_id, page_index, note, thumbnail_path, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [input.seriesId, input.chapterId, input.pageIndex, input.note ?? '', input.thumbnailPath ?? null, Date.now()]
    );
    const id = this.lastInsertId();
    this.persistNow();
    return this.getBookmarks().find((b) => b.id === id)!;
  }

  public updateBookmarkNote(id: number, note: string): void {
    this.run('UPDATE bookmarks SET note = ? WHERE id = ?', [note, id]);
  }

  public removeBookmark(id: number): void {
    this.db.run('DELETE FROM bookmarks WHERE id = ?', [id]);
    this.persistNow();
  }

  // ==================== COLLECTIONS ====================

  public getCollections(): Collection[] {
    const cols = this.queryAll<{
      id: number;
      name: string;
      description: string;
      accent_color: string;
      created_at: number;
    }>('SELECT * FROM collections ORDER BY name COLLATE NOCASE ASC');

    const joins = this.queryAll<{
      collection_id: number;
      cover_path: string | null;
    }>(`
      SELECT cs.collection_id, s.cover_path
      FROM collection_series cs
      JOIN series s ON s.id = cs.series_id
      ORDER BY cs.added_at DESC
    `);

    const countMap = new Map<number, number>();
    const coverMap = new Map<number, string[]>();
    for (const j of joins) {
      const cid = Number(j.collection_id);
      countMap.set(cid, (countMap.get(cid) ?? 0) + 1);
      if (j.cover_path) {
        let arr = coverMap.get(cid);
        if (!arr) { arr = []; coverMap.set(cid, arr); }
        if (arr.length < 4) arr.push(j.cover_path);
      }
    }

    return cols.map((c) => {
      const id = Number(c.id);
      return {
        id,
        name: c.name,
        description: c.description,
        accentColor: c.accent_color,
        createdAt: Number(c.created_at),
        seriesCount: countMap.get(id) ?? 0,
        coverPaths: coverMap.get(id) ?? [],
      };
    });
  }

  public createCollection(name: string, description = '', accentColor = '#3B82F6'): Collection {
    this.db.run(
      'INSERT INTO collections (name, description, accent_color, created_at) VALUES (?, ?, ?, ?)',
      [name.trim(), description.trim(), accentColor, Date.now()]
    );
    const id = this.lastInsertId();
    this.persistNow();
    return this.getCollections().find((c) => c.id === id)!;
  }

  public updateCollection(id: number, name: string, description = '', accentColor = '#3B82F6'): Collection | null {
    this.db.run(
      'UPDATE collections SET name = ?, description = ?, accent_color = ? WHERE id = ?',
      [name.trim(), description.trim(), accentColor, id]
    );
    this.persistNow();
    return this.getCollections().find((c) => c.id === id) ?? null;
  }

  public deleteCollection(id: number): void {
    this.db.run('DELETE FROM collections WHERE id = ?', [id]);
    this.persistNow();
  }

  public setSeriesCollections(seriesId: number, collectionIds: number[]): void {
    this.db.run('DELETE FROM collection_series WHERE series_id = ?', [seriesId]);
    const now = Date.now();
    for (const cid of collectionIds) {
      this.db.run(
        'INSERT OR IGNORE INTO collection_series (collection_id, series_id, added_at) VALUES (?, ?, ?)',
        [cid, seriesId, now]
      );
    }
    this.persistNow();
  }

  public toggleSeriesInCollection(collectionId: number, seriesId: number): boolean {
    const existing = this.queryOne(
      'SELECT 1 FROM collection_series WHERE collection_id = ? AND series_id = ?',
      [collectionId, seriesId]
    );
    if (existing) {
      this.db.run('DELETE FROM collection_series WHERE collection_id = ? AND series_id = ?', [collectionId, seriesId]);
      this.persistNow();
      return false;
    } else {
      this.db.run('INSERT INTO collection_series (collection_id, series_id, added_at) VALUES (?, ?, ?)', [
        collectionId,
        seriesId,
        Date.now(),
      ]);
      this.persistNow();
      return true;
    }
  }

  // ==================== STATS ====================

  public getStats(cacheSizeBytes: number): LibraryStats {
    const allSeries = this.getAllSeries();
    let inProgress = 0;
    let completed = 0;
    let totalChapters = 0;
    let totalFavorites = 0;

    for (const s of allSeries) {
      totalChapters += s.chapterCount;
      if (s.isFavorite) totalFavorites += 1;
      if (s.chapterCount > 0 && s.readChapterCount >= s.chapterCount) {
        completed += 1;
      } else if (s.readChapterCount > 0 || s.readPages > 0 || (s.lastReadAt && s.lastReadAt > 0)) {
        inProgress += 1;
      }
    }

    const bRow = this.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM bookmarks');
    return {
      totalSeries: allSeries.length,
      totalChapters,
      inProgressSeries: inProgress,
      completedSeries: completed,
      totalBookmarks: Number(bRow?.cnt ?? 0),
      totalFavorites,
      cacheSizeBytes,
      dbSizeBytes: this.getDbSizeBytes(),
    };
  }

  // ==================== ONLINE FAVORITES, BOOKMARKS & HISTORY ====================

  public getOnlineFavorites(): OnlineFavorite[] {
    const rows = this.queryAll<{
      item_key: string;
      is_nsfw: number;
      item_json: string;
      added_at: number;
    }>('SELECT * FROM online_favorites ORDER BY added_at DESC');
    const out: OnlineFavorite[] = [];
    for (const r of rows) {
      try {
        out.push({
          itemKey: String(r.item_key),
          isNsfw: Boolean(r.is_nsfw),
          item: JSON.parse(r.item_json) as OnlineMangaItem,
          addedAt: Number(r.added_at),
        });
      } catch {
        // skip malformed entry
      }
    }
    return out;
  }

  public toggleOnlineFavorite(item: OnlineMangaItem): boolean {
    const existing = this.queryOne('SELECT 1 FROM online_favorites WHERE item_key = ?', [item.key]);
    if (existing) {
      this.db.run('DELETE FROM online_favorites WHERE item_key = ?', [item.key]);
      this.persistNow();
      return false;
    }
    this.db.run(
      'INSERT INTO online_favorites (item_key, is_nsfw, item_json, added_at) VALUES (?, ?, ?, ?)',
      [item.key, item.isNsfw ? 1 : 0, JSON.stringify(item), Date.now()]
    );
    this.persistNow();
    return true;
  }

  public getOnlineBookmarks(): OnlineBookmark[] {
    const rows = this.queryAll<{
      id: number;
      item_key: string;
      chapter_id: string;
      chapter_label: string;
      page_index: number;
      is_nsfw: number;
      page_url: string | null;
      note: string;
      manga_json: string;
      chapter_json: string;
      chapters_json: string;
      created_at: number;
    }>('SELECT * FROM online_bookmarks ORDER BY created_at DESC');
    const out: OnlineBookmark[] = [];
    for (const r of rows) {
      try {
        out.push({
          id: Number(r.id),
          itemKey: String(r.item_key),
          chapterId: String(r.chapter_id),
          chapterLabel: String(r.chapter_label),
          pageIndex: Number(r.page_index),
          isNsfw: Boolean(r.is_nsfw),
          pageUrl: r.page_url ? String(r.page_url) : null,
          note: String(r.note ?? ''),
          manga: JSON.parse(r.manga_json) as OnlineMangaItem,
          chapter: JSON.parse(r.chapter_json) as OnlineChapter,
          chapters: JSON.parse(r.chapters_json || '[]') as OnlineChapter[],
          createdAt: Number(r.created_at),
        });
      } catch {
        // skip malformed entry
      }
    }
    return out;
  }

  public addOnlineBookmark(input: {
    manga: OnlineMangaItem;
    chapter: OnlineChapter;
    chapters: OnlineChapter[];
    chapterLabel: string;
    pageIndex: number;
    pageUrl: string | null;
    note?: string;
  }): OnlineBookmark {
    const chaptersSlim = input.chapters.slice(0, 300);
    const existing = this.queryOne<{ id: number }>(
      'SELECT id FROM online_bookmarks WHERE chapter_id = ? AND page_index = ?',
      [input.chapter.id, input.pageIndex]
    );
    if (existing) {
      this.db.run(
        'UPDATE online_bookmarks SET note = ?, page_url = COALESCE(?, page_url), chapters_json = ? WHERE id = ?',
        [input.note ?? '', input.pageUrl, JSON.stringify(chaptersSlim), existing.id]
      );
      this.persistNow();
      return this.getOnlineBookmarks().find((b) => b.id === Number(existing.id))!;
    }
    this.db.run(
      `INSERT INTO online_bookmarks (
        item_key, chapter_id, chapter_label, page_index, is_nsfw, page_url, note,
        manga_json, chapter_json, chapters_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.manga.key,
        input.chapter.id,
        input.chapterLabel,
        input.pageIndex,
        input.manga.isNsfw ? 1 : 0,
        input.pageUrl,
        input.note ?? '',
        JSON.stringify(input.manga),
        JSON.stringify(input.chapter),
        JSON.stringify(chaptersSlim),
        Date.now(),
      ]
    );
    const id = this.lastInsertId();
    this.persistNow();
    return this.getOnlineBookmarks().find((b) => b.id === id)!;
  }

  public removeOnlineBookmark(id: number): void {
    this.db.run('DELETE FROM online_bookmarks WHERE id = ?', [id]);
    this.persistNow();
  }

  public getOnlineHistory(): OnlineHistoryEntry[] {
    const rows = this.queryAll<{
      item_key: string;
      chapter_id: string;
      chapter_label: string;
      page_index: number;
      total_pages: number;
      is_nsfw: number;
      manga_json: string;
      chapter_json: string;
      chapters_json: string;
      last_read_at: number;
    }>('SELECT * FROM online_history ORDER BY last_read_at DESC LIMIT 30');
    const out: OnlineHistoryEntry[] = [];
    for (const r of rows) {
      try {
        out.push({
          itemKey: String(r.item_key),
          chapterId: String(r.chapter_id),
          chapterLabel: String(r.chapter_label),
          pageIndex: Number(r.page_index),
          totalPages: Number(r.total_pages),
          isNsfw: Boolean(r.is_nsfw),
          manga: JSON.parse(r.manga_json) as OnlineMangaItem,
          chapter: JSON.parse(r.chapter_json) as OnlineChapter,
          chapters: JSON.parse(r.chapters_json || '[]') as OnlineChapter[],
          lastReadAt: Number(r.last_read_at),
        });
      } catch {
        // skip malformed entry
      }
    }
    return out;
  }

  public saveOnlineHistory(input: {
    manga: OnlineMangaItem;
    chapter: OnlineChapter;
    chapters: OnlineChapter[];
    chapterLabel: string;
    pageIndex: number;
    totalPages: number;
  }): void {
    const chaptersSlim = input.chapters.slice(0, 300);
    this.db.run(
      `INSERT INTO online_history (
        item_key, chapter_id, chapter_label, page_index, total_pages, is_nsfw,
        manga_json, chapter_json, chapters_json, last_read_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(item_key) DO UPDATE SET
        chapter_id = excluded.chapter_id,
        chapter_label = excluded.chapter_label,
        page_index = excluded.page_index,
        total_pages = excluded.total_pages,
        is_nsfw = excluded.is_nsfw,
        manga_json = excluded.manga_json,
        chapter_json = excluded.chapter_json,
        chapters_json = excluded.chapters_json,
        last_read_at = excluded.last_read_at`,
      [
        input.manga.key,
        input.chapter.id,
        input.chapterLabel,
        input.pageIndex,
        input.totalPages,
        input.manga.isNsfw ? 1 : 0,
        JSON.stringify(input.manga),
        JSON.stringify(input.chapter),
        JSON.stringify(chaptersSlim),
        Date.now(),
      ]
    );
    this.scheduleSave();
  }

  public removeOnlineHistory(itemKey: string): void {
    this.db.run('DELETE FROM online_history WHERE item_key = ?', [itemKey]);
    this.persistNow();
  }
}
