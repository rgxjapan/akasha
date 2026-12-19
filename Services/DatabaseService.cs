using System.IO;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Tanko.Models;

namespace Tanko.Services;

public class DatabaseService
{
    private readonly string _dbPath;
    private readonly object _lock = new();

    public string DbPath => _dbPath;

    public DatabaseService(string appDataDir)
    {
        Directory.CreateDirectory(appDataDir);
        _dbPath = Path.Combine(appDataDir, "tanko.sqlite");
        Migrate();
    }

    private SqliteConnection OpenConn()
    {
        var conn = new SqliteConnection($"Data Source={_dbPath}");
        conn.Open();
        using var pragma = conn.CreateCommand();
        pragma.CommandText = "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;";
        pragma.ExecuteNonQuery();
        return conn;
    }

    private void Migrate()
    {
        lock (_lock)
        {
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"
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
                    format TEXT NOT NULL,
                    page_count INTEGER NOT NULL DEFAULT 0,
                    file_size INTEGER NOT NULL DEFAULT 0,
                    sort_order INTEGER NOT NULL DEFAULT 0,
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
            ";
            cmd.ExecuteNonQuery();
        }
    }

    private static long NowMs() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    public AppSettings GetSettings()
    {
        lock (_lock)
        {
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT value_json FROM settings WHERE key = 'app'";
            var raw = cmd.ExecuteScalar() as string;
            if (!string.IsNullOrEmpty(raw))
            {
                try { return JsonSerializer.Deserialize<AppSettings>(raw) ?? new AppSettings(); }
                catch { }
            }
            return new AppSettings();
        }
    }

    public void SaveSettings(AppSettings s)
    {
        lock (_lock)
        {
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "INSERT INTO settings (key, value_json) VALUES ('app', $v) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json";
            cmd.Parameters.AddWithValue("$v", JsonSerializer.Serialize(s));
            cmd.ExecuteNonQuery();
        }
    }

    public List<LibraryFolder> GetLibraries()
    {
        lock (_lock)
        {
            var list = new List<LibraryFolder>();
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"
                SELECT l.id, l.path, l.name, l.is_demo, l.added_at, l.last_scanned_at,
                       (SELECT COUNT(*) FROM series s WHERE s.library_id = l.id)
                FROM libraries l ORDER BY l.is_demo ASC, l.added_at ASC";
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                list.Add(new LibraryFolder
                {
                    Id = r.GetInt64(0),
                    Path = r.GetString(1),
                    Name = r.GetString(2),
                    IsDemo = r.GetInt64(3) != 0,
                    AddedAt = r.GetInt64(4),
                    LastScannedAt = r.IsDBNull(5) ? null : r.GetInt64(5),
                    SeriesCount = r.GetInt64(6),
                });
            }
            return list;
        }
    }

    public LibraryFolder AddLibrary(string path, string? name = null, bool isDemo = false)
    {
        lock (_lock)
        {
            using var conn = OpenConn();
            using (var chk = conn.CreateCommand())
            {
                chk.CommandText = "SELECT id, path, name, is_demo, added_at, last_scanned_at FROM libraries WHERE path = $p";
                chk.Parameters.AddWithValue("$p", path);
                using var r = chk.ExecuteReader();
                if (r.Read())
                {
                    return new LibraryFolder
                    {
                        Id = r.GetInt64(0),
                        Path = r.GetString(1),
                        Name = r.GetString(2),
                        IsDemo = r.GetInt64(3) != 0,
                        AddedAt = r.GetInt64(4),
                        LastScannedAt = r.IsDBNull(5) ? null : r.GetInt64(5),
                    };
                }
            }

            var cleanName = string.IsNullOrWhiteSpace(name) ? Path.GetFileName(path.TrimEnd('\\', '/')) : name.Trim();
            if (string.IsNullOrEmpty(cleanName)) cleanName = path;
            long now = NowMs();

            using var ins = conn.CreateCommand();
            ins.CommandText = "INSERT INTO libraries (path, name, is_demo, added_at) VALUES ($p, $n, $d, $t); SELECT last_insert_rowid();";
            ins.Parameters.AddWithValue("$p", path);
            ins.Parameters.AddWithValue("$n", cleanName);
            ins.Parameters.AddWithValue("$d", isDemo ? 1 : 0);
            ins.Parameters.AddWithValue("$t", now);
            long id = (long)(ins.ExecuteScalar() ?? 0L);

            return new LibraryFolder { Id = id, Path = path, Name = cleanName, IsDemo = isDemo, AddedAt = now };
        }
    }

    public void RemoveLibrary(long id)
    {
        lock (_lock)
        {
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "DELETE FROM libraries WHERE id = $id";
            cmd.Parameters.AddWithValue("$id", id);
            cmd.ExecuteNonQuery();
        }
    }

    public void RemoveDemoLibrary()
    {
        lock (_lock)
        {
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "DELETE FROM libraries WHERE is_demo = 1";
            cmd.ExecuteNonQuery();
        }
    }

    public void MarkLibraryScanned(long id)
    {
        lock (_lock)
        {
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "UPDATE libraries SET last_scanned_at = $t WHERE id = $id";
            cmd.Parameters.AddWithValue("$t", NowMs());
            cmd.Parameters.AddWithValue("$id", id);
            cmd.ExecuteNonQuery();
        }
    }

    public List<Series> GetAllSeries()
    {
        lock (_lock)
        {
            var list = new List<Series>();
            using var conn = OpenConn();
            using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText = @"
                    SELECT id, library_id, title, sort_title, path, author, artist, publisher, year,
                           status, synopsis, genres_json, tags_json, rating, cover_path, custom_cover,
                           is_favorite, is_nsfw, nsfw_checked, metadata_fetched, reading_direction, reading_mode,
                           added_at, updated_at, last_read_at
                    FROM series ORDER BY sort_title COLLATE NOCASE ASC";
                using var r = cmd.ExecuteReader();
                while (r.Read())
                {
                    list.Add(new Series
                    {
                        Id = r.GetInt64(0),
                        LibraryId = r.GetInt64(1),
                        Title = r.GetString(2),
                        SortTitle = r.GetString(3),
                        Path = r.GetString(4),
                        Author = r.GetString(5),
                        Artist = r.GetString(6),
                        Publisher = r.GetString(7),
                        Year = r.IsDBNull(8) ? null : r.GetInt32(8),
                        Status = r.GetString(9),
                        Synopsis = r.GetString(10),
                        Genres = JsonSerializer.Deserialize<List<string>>(r.GetString(11)) ?? new(),
                        Tags = JsonSerializer.Deserialize<List<string>>(r.GetString(12)) ?? new(),
                        Rating = r.IsDBNull(13) ? null : r.GetDouble(13),
                        CoverPath = r.IsDBNull(14) ? null : r.GetString(14),
                        CustomCover = r.GetInt64(15) != 0,
                        IsFavorite = r.GetInt64(16) != 0,
                        IsNsfw = r.GetInt64(17) != 0,
                        NsfwChecked = r.GetInt64(18) != 0,
                        MetadataFetched = r.GetInt64(19) != 0,
                        ReadingDirection = r.IsDBNull(20) ? null : r.GetString(20),
                        ReadingMode = r.IsDBNull(21) ? null : r.GetString(21),
                        AddedAt = r.GetInt64(22),
                        UpdatedAt = r.GetInt64(23),
                        LastReadAt = r.IsDBNull(24) ? null : r.GetInt64(24),
                    });
                }
            }

            if (list.Count == 0) return list;

            var byId = list.ToDictionary(s => s.Id);
            var latestRead = new Dictionary<long, (long LastRead, long ChapterId, int Page)>();
            var firstUnread = new Dictionary<long, long>();
            var firstCh = new Dictionary<long, long>();

            using (var chCmd = conn.CreateCommand())
            {
                chCmd.CommandText = @"
                    SELECT c.id, c.series_id, c.format, c.page_count,
                           COALESCE(rp.current_page, 0), COALESCE(rp.is_completed, 0), rp.last_read_at
                    FROM chapters c
                    LEFT JOIN reading_progress rp ON rp.chapter_id = c.id
                    ORDER BY c.sort_order ASC, c.id ASC";
                using var r = chCmd.ExecuteReader();
                while (r.Read())
                {
                    long cid = r.GetInt64(0);
                    long sid = r.GetInt64(1);
                    if (!byId.TryGetValue(sid, out var s)) continue;

                    string fmt = r.GetString(2);
                    int pc = r.GetInt32(3);
                    int curP = r.GetInt32(4);
                    bool done = r.GetInt64(5) != 0;
                    long? lra = r.IsDBNull(6) ? null : r.GetInt64(6);

                    s.ChapterCount++;
                    if (!s.Formats.Contains(fmt)) s.Formats.Add(fmt);
                    s.TotalPages += pc;
                    if (done)
                    {
                        s.ReadChapterCount++;
                        s.ReadPages += pc;
                    }
                    else
                    {
                        s.ReadPages += Math.Min(curP, pc);
                        firstUnread.TryAdd(sid, cid);
                    }
                    firstCh.TryAdd(sid, cid);
                    if (lra.HasValue && (!latestRead.TryGetValue(sid, out var cur) || lra.Value > cur.LastRead))
                        latestRead[sid] = (lra.Value, cid, curP);
                }
            }

            foreach (var s in list)
            {
                if (latestRead.TryGetValue(s.Id, out var lr))
                {
                    s.ResumeChapterId = lr.ChapterId;
                    s.ResumePage = lr.Page;
                }
                else if (firstUnread.TryGetValue(s.Id, out var fu))
                {
                    s.ResumeChapterId = fu;
                }
                else if (firstCh.TryGetValue(s.Id, out var fc))
                {
                    s.ResumeChapterId = fc;
                }
            }

            using (var colCmd = conn.CreateCommand())
            {
                colCmd.CommandText = "SELECT series_id, collection_id FROM collection_items";
                using var r = colCmd.ExecuteReader();
                while (r.Read())
                {
                    if (byId.TryGetValue(r.GetInt64(0), out var s))
                        s.CollectionIds.Add(r.GetInt64(1));
                }
            }

            return list;
        }
    }

    public (long SeriesId, bool CustomCover) UpsertSeriesFromScan(
        long libraryId, string title, string path, string author, string artist,
        string publisher, int? year, string synopsis, List<string> genres, List<string> tags,
        bool isNsfw, string? direction)
    {
        lock (_lock)
        {
            long now = NowMs();
            using var conn = OpenConn();
            using (var chk = conn.CreateCommand())
            {
                chk.CommandText = "SELECT id, custom_cover, nsfw_checked, is_nsfw FROM series WHERE path = $p";
                chk.Parameters.AddWithValue("$p", path);
                using var r = chk.ExecuteReader();
                if (r.Read())
                {
                    long id = r.GetInt64(0);
                    bool cc = r.GetInt64(1) != 0;
                    bool nchecked = r.GetInt64(2) != 0;
                    bool oldNsfw = r.GetInt64(3) != 0;
                    r.Close();

                    bool finalNsfw = nchecked ? oldNsfw : (oldNsfw || isNsfw);
                    using var upd = conn.CreateCommand();
                    upd.CommandText = "UPDATE series SET library_id = $lid, is_nsfw = $n, updated_at = $t WHERE id = $id";
                    upd.Parameters.AddWithValue("$lid", libraryId);
                    upd.Parameters.AddWithValue("$n", finalNsfw ? 1 : 0);
                    upd.Parameters.AddWithValue("$t", now);
                    upd.Parameters.AddWithValue("$id", id);
                    upd.ExecuteNonQuery();
                    return (id, cc);
                }
            }

            using var ins = conn.CreateCommand();
            ins.CommandText = @"
                INSERT INTO series (library_id, title, sort_title, path, author, artist, publisher, year,
                    synopsis, genres_json, tags_json, is_nsfw, nsfw_checked, reading_direction, added_at, updated_at)
                VALUES ($lid, $t, $st, $p, $au, $ar, $pub, $yr, $syn, $gj, $tj, $nsfw, 1, $dir, $now, $now);
                SELECT last_insert_rowid();";
            ins.Parameters.AddWithValue("$lid", libraryId);
            ins.Parameters.AddWithValue("$t", title);
            ins.Parameters.AddWithValue("$st", title.Trim().ToLowerInvariant());
            ins.Parameters.AddWithValue("$p", path);
            ins.Parameters.AddWithValue("$au", author);
            ins.Parameters.AddWithValue("$ar", artist);
            ins.Parameters.AddWithValue("$pub", publisher);
            ins.Parameters.AddWithValue("$yr", (object?)year ?? DBNull.Value);
            ins.Parameters.AddWithValue("$syn", synopsis);
            ins.Parameters.AddWithValue("$gj", JsonSerializer.Serialize(genres));
            ins.Parameters.AddWithValue("$tj", JsonSerializer.Serialize(tags));
            ins.Parameters.AddWithValue("$nsfw", isNsfw ? 1 : 0);
            ins.Parameters.AddWithValue("$dir", (object?)direction ?? DBNull.Value);
            ins.Parameters.AddWithValue("$now", now);
            return ((long)(ins.ExecuteScalar() ?? 0L), false);
        }
    }

    public void UpsertChapterFromScan(
        long seriesId, string title, double? number, double? volume,
        string path, string format, int pageCount, long fileSize, int sortOrder)
    {
        lock (_lock)
        {
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"
                INSERT INTO chapters (series_id, title, number, volume, path, sub_key, format, page_count, file_size, sort_order, added_at)
                VALUES ($sid, $t, $num, $vol, $p, '', $fmt, $pc, $fs, $so, $now)
                ON CONFLICT(path, sub_key) DO UPDATE SET
                    series_id = excluded.series_id,
                    title = excluded.title,
                    number = excluded.number,
                    volume = excluded.volume,
                    format = excluded.format,
                    page_count = CASE WHEN excluded.page_count > 0 THEN excluded.page_count ELSE chapters.page_count END,
                    file_size = excluded.file_size,
                    sort_order = excluded.sort_order";
            cmd.Parameters.AddWithValue("$sid", seriesId);
            cmd.Parameters.AddWithValue("$t", title);
            cmd.Parameters.AddWithValue("$num", (object?)number ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$vol", (object?)volume ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$p", path);
            cmd.Parameters.AddWithValue("$fmt", format);
            cmd.Parameters.AddWithValue("$pc", pageCount);
            cmd.Parameters.AddWithValue("$fs", fileSize);
            cmd.Parameters.AddWithValue("$so", sortOrder);
            cmd.Parameters.AddWithValue("$now", NowMs());
            cmd.ExecuteNonQuery();
        }
    }

    public void UpdateSeriesCover(long seriesId, string? coverPath, bool custom = false)
    {
        lock (_lock)
        {
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "UPDATE series SET cover_path = $cp, custom_cover = $cc, updated_at = $now WHERE id = $id";
            cmd.Parameters.AddWithValue("$cp", (object?)coverPath ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$cc", custom ? 1 : 0);
            cmd.Parameters.AddWithValue("$now", NowMs());
            cmd.Parameters.AddWithValue("$id", seriesId);
            cmd.ExecuteNonQuery();
        }
    }

    public void UpdateSeriesMetadata(long id, string title, string author, string artist, string synopsis, List<string> genres, string? status = null, int? year = null, double? rating = null, bool? isNsfw = null)
    {
        lock (_lock)
        {
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"
                UPDATE series SET
                    title = $t, sort_title = $st, author = $au, artist = $ar, synopsis = $syn,
                    genres_json = $gj,
                    status = COALESCE($stat, status),
                    year = COALESCE($yr, year),
                    rating = COALESCE($rat, rating),
                    is_nsfw = COALESCE($nsfw, is_nsfw),
                    updated_at = $now
                WHERE id = $id";
            cmd.Parameters.AddWithValue("$t", title);
            cmd.Parameters.AddWithValue("$st", title.Trim().ToLowerInvariant());
            cmd.Parameters.AddWithValue("$au", author);
            cmd.Parameters.AddWithValue("$ar", artist);
            cmd.Parameters.AddWithValue("$syn", synopsis);
            cmd.Parameters.AddWithValue("$gj", JsonSerializer.Serialize(genres));
            cmd.Parameters.AddWithValue("$stat", (object?)status ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$yr", (object?)year ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$rat", (object?)rating ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$nsfw", isNsfw.HasValue ? (isNsfw.Value ? 1 : 0) : DBNull.Value);
            cmd.Parameters.AddWithValue("$now", NowMs());
            cmd.Parameters.AddWithValue("$id", id);
            cmd.ExecuteNonQuery();
        }
    }

    public void ToggleFavorite(long id)
    {
        lock (_lock)
        {
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "UPDATE series SET is_favorite = CASE WHEN is_favorite = 1 THEN 0 ELSE 1 END, updated_at = $now WHERE id = $id";
            cmd.Parameters.AddWithValue("$now", NowMs());
            cmd.Parameters.AddWithValue("$id", id);
            cmd.ExecuteNonQuery();
        }
    }

    public void ToggleNsfw(long id)
    {
        lock (_lock)
        {
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "UPDATE series SET is_nsfw = CASE WHEN is_nsfw = 1 THEN 0 ELSE 1 END, nsfw_checked = 1, updated_at = $now WHERE id = $id";
            cmd.Parameters.AddWithValue("$now", NowMs());
            cmd.Parameters.AddWithValue("$id", id);
            cmd.ExecuteNonQuery();
        }
    }

    public List<Chapter> GetChaptersBySeries(long seriesId)
    {
        lock (_lock)
        {
            var list = new List<Chapter>();
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"
                SELECT c.id, c.series_id, c.title, c.number, c.volume, c.path, c.sub_key,
                       c.format, c.page_count, c.file_size, c.sort_order,
                       COALESCE(rp.current_page, 0), COALESCE(rp.scroll_progress, 0),
                       COALESCE(rp.is_completed, 0), rp.last_read_at, c.added_at
                FROM chapters c
                LEFT JOIN reading_progress rp ON rp.chapter_id = c.id
                WHERE c.series_id = $sid
                ORDER BY c.sort_order ASC, c.id ASC";
            cmd.Parameters.AddWithValue("$sid", seriesId);
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                list.Add(new Chapter
                {
                    Id = r.GetInt64(0),
                    SeriesId = r.GetInt64(1),
                    Title = r.GetString(2),
                    Number = r.IsDBNull(3) ? null : r.GetDouble(3),
                    Volume = r.IsDBNull(4) ? null : r.GetDouble(4),
                    Path = r.GetString(5),
                    SubKey = r.GetString(6),
                    Format = r.GetString(7),
                    PageCount = r.GetInt32(8),
                    FileSize = r.GetInt64(9),
                    SortOrder = r.GetInt32(10),
                    CurrentPage = r.GetInt32(11),
                    ScrollProgress = r.GetDouble(12),
                    IsCompleted = r.GetInt64(13) != 0,
                    LastReadAt = r.IsDBNull(14) ? null : r.GetInt64(14),
                    AddedAt = r.GetInt64(15),
                });
            }
            return list;
        }
    }

    public void SaveReadingProgress(long chapterId, int currentPage, double scrollProgress, bool isCompleted)
    {
        lock (_lock)
        {
            long now = NowMs();
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"
                INSERT INTO reading_progress (chapter_id, current_page, scroll_progress, is_completed, last_read_at)
                VALUES ($cid, $cp, $sp, $done, $now)
                ON CONFLICT(chapter_id) DO UPDATE SET
                    current_page = excluded.current_page,
                    scroll_progress = excluded.scroll_progress,
                    is_completed = excluded.is_completed,
                    last_read_at = excluded.last_read_at;
                UPDATE series SET last_read_at = $now WHERE id = (SELECT series_id FROM chapters WHERE id = $cid);";
            cmd.Parameters.AddWithValue("$cid", chapterId);
            cmd.Parameters.AddWithValue("$cp", currentPage);
            cmd.Parameters.AddWithValue("$sp", scrollProgress);
            cmd.Parameters.AddWithValue("$done", isCompleted ? 1 : 0);
            cmd.Parameters.AddWithValue("$now", now);
            cmd.ExecuteNonQuery();
        }
    }

    public void MarkChapterRead(long chapterId, bool completed)
    {
        lock (_lock)
        {
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            if (completed)
            {
                cmd.CommandText = @"
                    INSERT INTO reading_progress (chapter_id, current_page, scroll_progress, is_completed, last_read_at)
                    VALUES ($cid, COALESCE((SELECT MAX(0, page_count - 1) FROM chapters WHERE id = $cid), 0), 1.0, 1, $now)
                    ON CONFLICT(chapter_id) DO UPDATE SET scroll_progress = 1.0, is_completed = 1, last_read_at = excluded.last_read_at";
                cmd.Parameters.AddWithValue("$now", NowMs());
            }
            else
            {
                cmd.CommandText = "DELETE FROM reading_progress WHERE chapter_id = $cid";
            }
            cmd.Parameters.AddWithValue("$cid", chapterId);
            cmd.ExecuteNonQuery();
        }
    }

    public List<Bookmark> GetBookmarks(long? seriesId = null)
    {
        lock (_lock)
        {
            var list = new List<Bookmark>();
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = seriesId.HasValue
                ? @"SELECT b.id, b.series_id, b.chapter_id, b.page_index, b.note, b.thumbnail_path, b.created_at,
                           s.title, c.title, s.cover_path
                    FROM bookmarks b JOIN series s ON s.id = b.series_id JOIN chapters c ON c.id = b.chapter_id
                    WHERE b.series_id = $sid ORDER BY b.created_at DESC"
                : @"SELECT b.id, b.series_id, b.chapter_id, b.page_index, b.note, b.thumbnail_path, b.created_at,
                           s.title, c.title, s.cover_path
                    FROM bookmarks b JOIN series s ON s.id = b.series_id JOIN chapters c ON c.id = b.chapter_id
                    ORDER BY b.created_at DESC";
            if (seriesId.HasValue) cmd.Parameters.AddWithValue("$sid", seriesId.Value);
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                list.Add(new Bookmark
                {
                    Id = r.GetInt64(0),
                    SeriesId = r.GetInt64(1),
                    ChapterId = r.GetInt64(2),
                    PageIndex = r.GetInt32(3),
                    Note = r.GetString(4),
                    ThumbnailPath = r.IsDBNull(5) ? null : r.GetString(5),
                    CreatedAt = r.GetInt64(6),
                    SeriesTitle = r.GetString(7),
                    ChapterTitle = r.GetString(8),
                    SeriesCoverPath = r.IsDBNull(9) ? null : r.GetString(9),
                });
            }
            return list;
        }
    }

    public void AddBookmark(long seriesId, long chapterId, int pageIndex, string note = "")
    {
        lock (_lock)
        {
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "INSERT INTO bookmarks (series_id, chapter_id, page_index, note, created_at) VALUES ($sid, $cid, $pi, $n, $now)";
            cmd.Parameters.AddWithValue("$sid", seriesId);
            cmd.Parameters.AddWithValue("$cid", chapterId);
            cmd.Parameters.AddWithValue("$pi", pageIndex);
            cmd.Parameters.AddWithValue("$n", note);
            cmd.Parameters.AddWithValue("$now", NowMs());
            cmd.ExecuteNonQuery();
        }
    }

    public void RemoveBookmark(long id)
    {
        lock (_lock)
        {
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "DELETE FROM bookmarks WHERE id = $id";
            cmd.Parameters.AddWithValue("$id", id);
            cmd.ExecuteNonQuery();
        }
    }

    public List<Collection> GetCollections()
    {
        lock (_lock)
        {
            var list = new List<Collection>();
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"
                SELECT c.id, c.name, c.description, c.accent_color, c.created_at,
                       (SELECT COUNT(*) FROM collection_items ci WHERE ci.collection_id = c.id)
                FROM collections c ORDER BY c.name COLLATE NOCASE ASC";
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                list.Add(new Collection
                {
                    Id = r.GetInt64(0),
                    Name = r.GetString(1),
                    Description = r.GetString(2),
                    AccentColor = r.GetString(3),
                    CreatedAt = r.GetInt64(4),
                    SeriesCount = r.GetInt64(5),
                });
            }
            return list;
        }
    }

    public void CreateCollection(string name)
    {
        lock (_lock)
        {
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "INSERT OR IGNORE INTO collections (name, created_at) VALUES ($n, $now)";
            cmd.Parameters.AddWithValue("$n", name.Trim());
            cmd.Parameters.AddWithValue("$now", NowMs());
            cmd.ExecuteNonQuery();
        }
    }

    public void DeleteCollection(long id)
    {
        lock (_lock)
        {
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "DELETE FROM collections WHERE id = $id";
            cmd.Parameters.AddWithValue("$id", id);
            cmd.ExecuteNonQuery();
        }
    }

    public void ToggleSeriesInCollection(long collectionId, long seriesId)
    {
        lock (_lock)
        {
            using var conn = OpenConn();
            using var chk = conn.CreateCommand();
            chk.CommandText = "SELECT 1 FROM collection_items WHERE collection_id = $c AND series_id = $s";
            chk.Parameters.AddWithValue("$c", collectionId);
            chk.Parameters.AddWithValue("$s", seriesId);
            bool exists = chk.ExecuteScalar() != null;

            using var cmd = conn.CreateCommand();
            if (exists)
                cmd.CommandText = "DELETE FROM collection_items WHERE collection_id = $c AND series_id = $s";
            else
            {
                cmd.CommandText = "INSERT INTO collection_items (collection_id, series_id, added_at) VALUES ($c, $s, $now)";
                cmd.Parameters.AddWithValue("$now", NowMs());
            }
            cmd.Parameters.AddWithValue("$c", collectionId);
            cmd.Parameters.AddWithValue("$s", seriesId);
            cmd.ExecuteNonQuery();
        }
    }

    // ==================== ONLINE ====================

    public List<OnlineFavorite> GetOnlineFavorites()
    {
        lock (_lock)
        {
            var list = new List<OnlineFavorite>();
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT item_key, is_nsfw, item_json, added_at FROM online_favorites ORDER BY added_at DESC";
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                var item = JsonSerializer.Deserialize<OnlineMangaItem>(r.GetString(2));
                if (item == null) continue;
                list.Add(new OnlineFavorite
                {
                    ItemKey = r.GetString(0),
                    IsNsfw = r.GetInt64(1) != 0,
                    Item = item,
                    AddedAt = r.GetInt64(3),
                });
            }
            return list;
        }
    }

    public bool ToggleOnlineFavorite(OnlineMangaItem item)
    {
        lock (_lock)
        {
            using var conn = OpenConn();
            using var chk = conn.CreateCommand();
            chk.CommandText = "SELECT 1 FROM online_favorites WHERE item_key = $k";
            chk.Parameters.AddWithValue("$k", item.Key);
            bool exists = chk.ExecuteScalar() != null;
            using var cmd = conn.CreateCommand();
            if (exists)
            {
                cmd.CommandText = "DELETE FROM online_favorites WHERE item_key = $k";
                cmd.Parameters.AddWithValue("$k", item.Key);
                cmd.ExecuteNonQuery();
                return false;
            }
            cmd.CommandText = "INSERT INTO online_favorites (item_key, is_nsfw, item_json, added_at) VALUES ($k, $n, $j, $now)";
            cmd.Parameters.AddWithValue("$k", item.Key);
            cmd.Parameters.AddWithValue("$n", item.IsNsfw ? 1 : 0);
            cmd.Parameters.AddWithValue("$j", JsonSerializer.Serialize(item));
            cmd.Parameters.AddWithValue("$now", NowMs());
            cmd.ExecuteNonQuery();
            return true;
        }
    }

    public List<OnlineBookmark> GetOnlineBookmarks()
    {
        lock (_lock)
        {
            var list = new List<OnlineBookmark>();
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT id, item_key, chapter_id, chapter_label, page_index, is_nsfw, page_url, note, manga_json, chapter_json, chapters_json, created_at FROM online_bookmarks ORDER BY created_at DESC";
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                var manga = JsonSerializer.Deserialize<OnlineMangaItem>(r.GetString(8));
                var ch = JsonSerializer.Deserialize<OnlineChapter>(r.GetString(9));
                var chs = JsonSerializer.Deserialize<List<OnlineChapter>>(r.GetString(10)) ?? new();
                if (manga == null || ch == null) continue;
                list.Add(new OnlineBookmark
                {
                    Id = r.GetInt64(0),
                    ItemKey = r.GetString(1),
                    ChapterId = r.GetString(2),
                    ChapterLabel = r.GetString(3),
                    PageIndex = r.GetInt32(4),
                    IsNsfw = r.GetInt64(5) != 0,
                    PageUrl = r.IsDBNull(6) ? null : r.GetString(6),
                    Note = r.GetString(7),
                    Manga = manga,
                    Chapter = ch,
                    Chapters = chs,
                    CreatedAt = r.GetInt64(11),
                });
            }
            return list;
        }
    }

    public void AddOnlineBookmark(OnlineMangaItem manga, OnlineChapter ch, List<OnlineChapter> chapters, string label, int pageIndex, string? pageUrl)
    {
        lock (_lock)
        {
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"
                INSERT INTO online_bookmarks (item_key, chapter_id, chapter_label, page_index, is_nsfw, page_url, note, manga_json, chapter_json, chapters_json, created_at)
                VALUES ($ik, $cid, $lbl, $pi, $n, $pu, '', $mj, $cj, $csj, $now)";
            cmd.Parameters.AddWithValue("$ik", manga.Key);
            cmd.Parameters.AddWithValue("$cid", ch.Id);
            cmd.Parameters.AddWithValue("$lbl", label);
            cmd.Parameters.AddWithValue("$pi", pageIndex);
            cmd.Parameters.AddWithValue("$n", manga.IsNsfw ? 1 : 0);
            cmd.Parameters.AddWithValue("$pu", (object?)pageUrl ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$mj", JsonSerializer.Serialize(manga));
            cmd.Parameters.AddWithValue("$cj", JsonSerializer.Serialize(ch));
            cmd.Parameters.AddWithValue("$csj", JsonSerializer.Serialize(chapters));
            cmd.Parameters.AddWithValue("$now", NowMs());
            cmd.ExecuteNonQuery();
        }
    }

    public void RemoveOnlineBookmark(long id)
    {
        lock (_lock)
        {
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "DELETE FROM online_bookmarks WHERE id = $id";
            cmd.Parameters.AddWithValue("$id", id);
            cmd.ExecuteNonQuery();
        }
    }

    public List<OnlineHistoryEntry> GetOnlineHistory()
    {
        lock (_lock)
        {
            var list = new List<OnlineHistoryEntry>();
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT item_key, chapter_id, chapter_label, page_index, total_pages, is_nsfw, manga_json, chapter_json, chapters_json, last_read_at FROM online_history ORDER BY last_read_at DESC LIMIT 60";
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                var manga = JsonSerializer.Deserialize<OnlineMangaItem>(r.GetString(6));
                var ch = JsonSerializer.Deserialize<OnlineChapter>(r.GetString(7));
                var chs = JsonSerializer.Deserialize<List<OnlineChapter>>(r.GetString(8)) ?? new();
                if (manga == null || ch == null) continue;
                list.Add(new OnlineHistoryEntry
                {
                    ItemKey = r.GetString(0),
                    ChapterId = r.GetString(1),
                    ChapterLabel = r.GetString(2),
                    PageIndex = r.GetInt32(3),
                    TotalPages = r.GetInt32(4),
                    IsNsfw = r.GetInt64(5) != 0,
                    Manga = manga,
                    Chapter = ch,
                    Chapters = chs,
                    LastReadAt = r.GetInt64(9),
                });
            }
            return list;
        }
    }

    public void SaveOnlineHistory(OnlineMangaItem manga, OnlineChapter ch, List<OnlineChapter> chapters, string label, int pageIndex, int totalPages)
    {
        lock (_lock)
        {
            using var conn = OpenConn();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"
                INSERT INTO online_history (item_key, chapter_id, chapter_label, page_index, total_pages, is_nsfw, manga_json, chapter_json, chapters_json, last_read_at)
                VALUES ($ik, $cid, $lbl, $pi, $tp, $n, $mj, $cj, $csj, $now)
                ON CONFLICT(item_key) DO UPDATE SET
                    chapter_id = excluded.chapter_id,
                    chapter_label = excluded.chapter_label,
                    page_index = excluded.page_index,
                    total_pages = excluded.total_pages,
                    is_nsfw = excluded.is_nsfw,
                    manga_json = excluded.manga_json,
                    chapter_json = excluded.chapter_json,
                    chapters_json = excluded.chapters_json,
                    last_read_at = excluded.last_read_at";
            cmd.Parameters.AddWithValue("$ik", manga.Key);
            cmd.Parameters.AddWithValue("$cid", ch.Id);
            cmd.Parameters.AddWithValue("$lbl", label);
            cmd.Parameters.AddWithValue("$pi", pageIndex);
            cmd.Parameters.AddWithValue("$tp", totalPages);
            cmd.Parameters.AddWithValue("$n", manga.IsNsfw ? 1 : 0);
            cmd.Parameters.AddWithValue("$mj", JsonSerializer.Serialize(manga));
            cmd.Parameters.AddWithValue("$cj", JsonSerializer.Serialize(ch));
            cmd.Parameters.AddWithValue("$csj", JsonSerializer.Serialize(chapters));
            cmd.Parameters.AddWithValue("$now", NowMs());
            cmd.ExecuteNonQuery();
        }
    }
}
