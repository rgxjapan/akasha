using System.IO;
using System.Text.RegularExpressions;
using System.Windows.Media.Imaging;
using Tanko.Models;

namespace Tanko.Services;

public class ScannerService
{
    private static readonly string[] NsfwKeywords =
    {
        "hentai", "nsfw", "18+", "r18", "r-18", "ecchi", "smut", "erotica", "adult",
        "doujinshi", "uncensored", "lewd", "yaoi", "yuri", "netorare", "ntr", "ahegao",
        "milf", "futanari", "oppai", "pornographic"
    };

    private static readonly Regex ReCh = new(@"(?:chapter|ch\.?|episode|ep\.?|issue|part|#)\s*(\d+(?:\.\d+)?)", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex ReVol = new(@"(?:vol\.?|v)\s*(\d+(?:\.\d+)?)", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex ReTrailNum = new(@"(\d+(?:\.\d+)?)\s*$", RegexOptions.Compiled);

    private readonly DatabaseService _db;
    private readonly string _coversDir;
    private volatile bool _scanning;

    public bool IsScanning => _scanning;
    public string CoversDir => _coversDir;

    public ScannerService(DatabaseService db, string appDataDir)
    {
        _db = db;
        _coversDir = Path.Combine(appDataDir, "cache", "covers");
        Directory.CreateDirectory(_coversDir);
    }

    public static bool DetectNsfw(string title, string path, IEnumerable<string> genres, IEnumerable<string> tags, string synopsis, IEnumerable<string> chTitles)
    {
        var hay = string.Join(" ", new[] { title, path, synopsis }.Concat(genres).Concat(tags).Concat(chTitles)).ToLowerInvariant();
        return NsfwKeywords.Any(kw => hay.Contains(kw));
    }

    private static string? FormatFromExt(string file)
    {
        return Path.GetExtension(file).ToLowerInvariant() switch
        {
            ".cbz" or ".zip" => "cbz",
            ".cbr" or ".rar" => "cbr",
            ".cb7" or ".7z" => "cb7",
            ".pdf" => "pdf",
            _ => null
        };
    }

    private static (double? Ch, double? Vol) ParseNums(string name)
    {
        double? vol = null;
        var vm = ReVol.Match(name);
        if (vm.Success && double.TryParse(vm.Groups[1].Value, out var v)) vol = v;
        var cm = ReCh.Match(name);
        if (cm.Success && double.TryParse(cm.Groups[1].Value, out var c)) return (c, vol);
        var tm = ReTrailNum.Match(name);
        if (tm.Success && double.TryParse(tm.Groups[1].Value, out var tc)) return (tc, vol);
        return (null, vol);
    }

    private static bool DirHasImages(string dir) =>
        Directory.EnumerateFiles(dir).Any(f => ArchiveService.IsImageName(Path.GetFileName(f)));

    private string? SaveCoverBytes(long seriesId, byte[] raw)
    {
        try
        {
            Directory.CreateDirectory(_coversDir);
            var bmp = new BitmapImage();
            bmp.BeginInit();
            bmp.CacheOption = BitmapCacheOption.OnLoad;
            bmp.DecodePixelWidth = 420;
            bmp.StreamSource = new MemoryStream(raw);
            bmp.EndInit();
            bmp.Freeze();

            var outPath = Path.Combine(_coversDir, $"series-{seriesId}.jpg");
            var enc = new JpegBitmapEncoder { QualityLevel = 86 };
            enc.Frames.Add(BitmapFrame.Create(bmp));
            using var fs = File.Create(outPath);
            enc.Save(fs);
            return outPath;
        }
        catch
        {
            return null;
        }
    }

    public async Task ScanAllAsync(bool forceCovers = false, Action<string>? onStatus = null)
    {
        if (_scanning) return;
        _scanning = true;
        try
        {
            await Task.Run(() =>
            {
                var settings = _db.GetSettings();
                foreach (var lib in _db.GetLibraries())
                {
                    if (!Directory.Exists(lib.Path)) continue;
                    ScanLibrarySync(lib, settings, forceCovers, onStatus);
                }
            });
        }
        finally
        {
            _scanning = false;
        }
    }

    private void ScanLibrarySync(LibraryFolder lib, AppSettings settings, bool forceCovers, Action<string>? onStatus)
    {
        var entries = Directory.EnumerateFileSystemEntries(lib.Path)
            .Where(p => !Path.GetFileName(p).StartsWith('.'))
            .OrderBy(p => p, Comparer<string>.Create(ArchiveService.NaturalCompare))
            .ToList();

        int total = Math.Max(entries.Count, 1);
        int idx = 0;

        foreach (var entry in entries)
        {
            idx++;
            var name = Path.GetFileName(entry);
            onStatus?.Invoke($"Scanning {idx}/{total}: {name}");

            var chapters = new List<(string Title, double? Num, double? Vol, string Path, string Fmt, int Pages, long Size, string? Xml, string? FirstPage)>();
            string? localCover = null;

            if (Directory.Exists(entry))
            {
                if (DirHasImages(entry))
                {
                    var info = ArchiveService.ListPages("folder", entry);
                    if (info.Pages.Count > 0)
                        chapters.Add((name, 1, null, entry, "folder", info.Pages.Count, 0, info.ComicInfoXml, info.Pages[0]));
                }
                CollectSubChapters(entry, chapters, ref localCover);
            }
            else if (File.Exists(entry))
            {
                var fmt = FormatFromExt(entry);
                if (fmt != null)
                {
                    var stem = Path.GetFileNameWithoutExtension(entry);
                    var info = ArchiveService.ListPages(fmt, entry);
                    long sz = new FileInfo(entry).Length;
                    chapters.Add((stem, 1, null, entry, fmt, info.Pages.Count, sz, info.ComicInfoXml, info.Pages.FirstOrDefault()));
                }
            }

            if (chapters.Count == 0) continue;

            string author = "", artist = "", publisher = "", synopsis = "";
            int? year = null;
            var genres = new List<string>();
            var tags = new List<string>();
            string? dir = null;

            foreach (var ch in chapters)
            {
                if (string.IsNullOrEmpty(ch.Xml)) continue;
                var ci = ArchiveService.ParseComicInfo(ch.Xml);
                if (ci == null) continue;
                if (string.IsNullOrEmpty(author) && !string.IsNullOrEmpty(ci.Writer)) author = ci.Writer;
                if (string.IsNullOrEmpty(artist) && !string.IsNullOrEmpty(ci.Penciller)) artist = ci.Penciller;
                if (string.IsNullOrEmpty(publisher) && !string.IsNullOrEmpty(ci.Publisher)) publisher = ci.Publisher;
                if (!year.HasValue) year = ci.Year;
                if (string.IsNullOrEmpty(synopsis) && !string.IsNullOrEmpty(ci.Summary)) synopsis = ci.Summary;
                if (genres.Count == 0 && ci.Genres.Count > 0) genres = ci.Genres;
                if (tags.Count == 0 && ci.Tags.Count > 0) tags = ci.Tags;
                if (dir == null && !string.IsNullOrEmpty(ci.Manga))
                    dir = ci.Manga.Equals("YesAndRightToLeft", StringComparison.OrdinalIgnoreCase) ? "rtl" : "ltr";
            }

            bool isNsfw = settings.AutoDetectNsfw && DetectNsfw(name, entry, genres, tags, synopsis, chapters.Select(c => c.Title));
            var seriesTitle = Directory.Exists(entry) ? name : Path.GetFileNameWithoutExtension(entry);
            var (sid, customCover) = _db.UpsertSeriesFromScan(lib.Id, seriesTitle, entry, author, artist, publisher, year, synopsis, genres, tags, isNsfw, dir);

            for (int i = 0; i < chapters.Count; i++)
            {
                var c = chapters[i];
                _db.UpsertChapterFromScan(sid, c.Title, c.Num, c.Vol, c.Path, c.Fmt, c.Pages, c.Size, i);
            }

            var existing = _db.GetAllSeries().FirstOrDefault(s => s.Id == sid)?.CoverPath;
            bool needCover = !customCover && (forceCovers || string.IsNullOrEmpty(existing) || !File.Exists(existing));
            if (needCover)
            {
                string? saved = null;
                if (localCover != null && File.Exists(localCover))
                    saved = SaveCoverBytes(sid, File.ReadAllBytes(localCover));

                if (saved == null)
                {
                    foreach (var c in chapters)
                    {
                        byte[]? raw = c.Fmt == "pdf"
                            ? ArchiveService.RenderPdfPagePng(c.Path, 0, 420)
                            : (c.FirstPage != null ? ArchiveService.ReadPageBytes(c.Fmt, c.Path, c.FirstPage, 0) : null);
                        if (raw != null)
                        {
                            saved = SaveCoverBytes(sid, raw);
                            if (saved != null) break;
                        }
                    }
                }
                if (saved != null) _db.UpdateSeriesCover(sid, saved, false);
            }
        }
        _db.MarkLibraryScanned(lib.Id);
    }

    private static void CollectSubChapters(
        string dir,
        List<(string Title, double? Num, double? Vol, string Path, string Fmt, int Pages, long Size, string? Xml, string? FirstPage)> outList,
        ref string? localCover)
    {
        var items = Directory.EnumerateFileSystemEntries(dir)
            .Where(p => !Path.GetFileName(p).StartsWith('.'))
            .OrderBy(p => p, Comparer<string>.Create(ArchiveService.NaturalCompare));

        foreach (var item in items)
        {
            var name = Path.GetFileName(item);
            if (File.Exists(item))
            {
                if (name.StartsWith("cover.", StringComparison.OrdinalIgnoreCase) && ArchiveService.IsImageName(name) && localCover == null)
                {
                    localCover = item;
                    continue;
                }
                var fmt = FormatFromExt(item);
                if (fmt != null)
                {
                    var stem = Path.GetFileNameWithoutExtension(item);
                    var (ch, vol) = ParseNums(stem);
                    var info = ArchiveService.ListPages(fmt, item);
                    long sz = new FileInfo(item).Length;
                    outList.Add((stem, ch, vol, item, fmt, info.Pages.Count, sz, info.ComicInfoXml, info.Pages.FirstOrDefault()));
                }
            }
            else if (Directory.Exists(item))
            {
                if (DirHasImages(item))
                {
                    var info = ArchiveService.ListPages("folder", item);
                    if (info.Pages.Count > 0)
                    {
                        var (ch, vol) = ParseNums(name);
                        outList.Add((name, ch, vol, item, "folder", info.Pages.Count, 0, info.ComicInfoXml, info.Pages[0]));
                    }
                }
                else
                {
                    CollectSubChapters(item, outList, ref localCover);
                }
            }
        }
    }

    public long CalcCacheBytes()
    {
        if (!Directory.Exists(_coversDir)) return 0;
        return Directory.EnumerateFiles(_coversDir, "*", SearchOption.AllDirectories)
            .Sum(f => { try { return new FileInfo(f).Length; } catch { return 0L; } });
    }

    public void ClearCache()
    {
        try
        {
            if (Directory.Exists(_coversDir)) Directory.Delete(_coversDir, true);
            Directory.CreateDirectory(_coversDir);
        }
        catch { }
    }
}
