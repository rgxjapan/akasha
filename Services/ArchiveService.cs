using System.IO;
using System.IO.Compression;
using System.Xml.Linq;
using SharpCompress.Archives;

namespace Tanko.Services;

public class ArchiveInfo
{
    public List<string> Pages { get; set; } = new();
    public string? ComicInfoXml { get; set; }
}

public class ParsedComicInfo
{
    public string? Writer { get; set; }
    public string? Penciller { get; set; }
    public string? Publisher { get; set; }
    public int? Year { get; set; }
    public string? Summary { get; set; }
    public List<string> Genres { get; set; } = new();
    public List<string> Tags { get; set; } = new();
    public string? Manga { get; set; }
}

public static class ArchiveService
{
    private static readonly HashSet<string> ImageExts = new(StringComparer.OrdinalIgnoreCase)
    {
        ".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp"
    };

    private static readonly Dictionary<string, (long Mtime, ArchiveInfo Info)> PageCache = new();
    private static readonly object CacheLock = new();

    public static bool IsImageName(string name)
    {
        if (string.IsNullOrEmpty(name)) return false;
        var lower = name.ToLowerInvariant();
        if (lower.Contains("__macosx")) return false;
        var file = Path.GetFileName(lower);
        if (file.StartsWith('.')) return false;
        return ImageExts.Contains(Path.GetExtension(lower));
    }

    public static int NaturalCompare(string? a, string? b)
    {
        a ??= "";
        b ??= "";
        int ia = 0, ib = 0;
        while (ia < a.Length && ib < b.Length)
        {
            if (char.IsDigit(a[ia]) && char.IsDigit(b[ib]))
            {
                int sa = ia, sb = ib;
                while (ia < a.Length && char.IsDigit(a[ia])) ia++;
                while (ib < b.Length && char.IsDigit(b[ib])) ib++;
                var na = a[sa..ia].TrimStart('0');
                var nb = b[sb..ib].TrimStart('0');
                if (na.Length != nb.Length) return na.Length.CompareTo(nb.Length);
                int cmp = string.CompareOrdinal(na, nb);
                if (cmp != 0) return cmp;
            }
            else
            {
                int cmp = char.ToLowerInvariant(a[ia]).CompareTo(char.ToLowerInvariant(b[ib]));
                if (cmp != 0) return cmp;
                ia++;
                ib++;
            }
        }
        return (a.Length - ia).CompareTo(b.Length - ib);
    }

    public static ArchiveInfo ListPages(string format, string targetPath)
    {
        long mtime = 0;
        try
        {
            mtime = Directory.Exists(targetPath)
                ? Directory.GetLastWriteTimeUtc(targetPath).Ticks
                : File.Exists(targetPath)
                    ? File.GetLastWriteTimeUtc(targetPath).Ticks
                    : 0;
        }
        catch { }

        string cacheKey = $"{format}:{targetPath}";
        lock (CacheLock)
        {
            if (PageCache.TryGetValue(cacheKey, out var hit) && hit.Mtime == mtime)
                return hit.Info;
        }

        var info = new ArchiveInfo();
        try
        {
            if (format == "folder" && Directory.Exists(targetPath))
            {
                foreach (var f in Directory.EnumerateFiles(targetPath))
                {
                    var name = Path.GetFileName(f);
                    if (name.Equals("ComicInfo.xml", StringComparison.OrdinalIgnoreCase))
                        info.ComicInfoXml = File.ReadAllText(f);
                    else if (IsImageName(name))
                        info.Pages.Add(name);
                }
            }
            else if (format == "pdf" && File.Exists(targetPath))
            {
                int count = GetPdfPageCount(targetPath);
                for (int i = 0; i < count; i++)
                    info.Pages.Add($"Page {i + 1}");
            }
            else if (File.Exists(targetPath))
            {
                using var archive = ArchiveFactory.Open(targetPath);
                foreach (var entry in archive.Entries)
                {
                    if (entry.IsDirectory || entry.Key == null) continue;
                    if (entry.Key.EndsWith("ComicInfo.xml", StringComparison.OrdinalIgnoreCase) && info.ComicInfoXml == null)
                    {
                        using var s = entry.OpenEntryStream();
                        using var sr = new StreamReader(s);
                        info.ComicInfoXml = sr.ReadToEnd();
                    }
                    else if (IsImageName(entry.Key))
                    {
                        info.Pages.Add(entry.Key);
                    }
                }
            }
        }
        catch { }

        if (format != "pdf")
            info.Pages.Sort(NaturalCompare);

        lock (CacheLock)
        {
            if (PageCache.Count > 128) PageCache.Clear();
            PageCache[cacheKey] = (mtime, info);
        }
        return info;
    }

    public static byte[]? ReadPageBytes(string format, string targetPath, string pageName, int pageIndex)
    {
        try
        {
            if (format == "folder")
            {
                var p = Path.Combine(targetPath, pageName);
                return File.Exists(p) ? File.ReadAllBytes(p) : null;
            }
            if (format == "pdf")
            {
                return RenderPdfPagePng(targetPath, pageIndex, 1400);
            }
            if (File.Exists(targetPath))
            {
                using var archive = ArchiveFactory.Open(targetPath);
                var norm = pageName.Replace('\\', '/');
                var entry = archive.Entries.FirstOrDefault(e =>
                    !e.IsDirectory && e.Key != null && e.Key.Replace('\\', '/') == norm);
                if (entry == null) return null;
                using var s = entry.OpenEntryStream();
                using var ms = new MemoryStream();
                s.CopyTo(ms);
                return ms.ToArray();
            }
        }
        catch { }
        return null;
    }

    public static int GetPdfPageCount(string pdfPath)
    {
        try
        {
            using var fs = File.OpenRead(pdfPath);
            return PDFtoImage.Conversion.GetPageCount(fs);
        }
        catch
        {
            return 0;
        }
    }

    public static byte[]? RenderPdfPagePng(string pdfPath, int pageIndex, int targetWidth = 1200)
    {
        try
        {
            using var fs = File.OpenRead(pdfPath);
            using var ms = new MemoryStream();
            PDFtoImage.Conversion.SavePng(ms, fs, page: pageIndex, options: new PDFtoImage.RenderOptions(Width: targetWidth));
            return ms.ToArray();
        }
        catch
        {
            return null;
        }
    }

    public static void WriteCbz(string destPath, IEnumerable<(string Name, byte[] Data)> entries)
    {
        var dir = Path.GetDirectoryName(destPath);
        if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
        using var fs = File.Create(destPath);
        using var zip = new ZipArchive(fs, ZipArchiveMode.Create);
        foreach (var (name, data) in entries)
        {
            var entry = zip.CreateEntry(name, CompressionLevel.Fastest);
            using var es = entry.Open();
            es.Write(data, 0, data.Length);
        }
    }

    public static ParsedComicInfo? ParseComicInfo(string xml)
    {
        try
        {
            var doc = XDocument.Parse(xml);
            var root = doc.Root;
            if (root == null) return null;
            var info = new ParsedComicInfo
            {
                Writer = root.Element("Writer")?.Value.Trim(),
                Penciller = root.Element("Penciller")?.Value.Trim(),
                Publisher = root.Element("Publisher")?.Value.Trim(),
                Summary = root.Element("Summary")?.Value.Trim(),
                Manga = root.Element("Manga")?.Value.Trim(),
            };
            if (int.TryParse(root.Element("Year")?.Value.Trim(), out int yr)) info.Year = yr;
            var genre = root.Element("Genre")?.Value;
            if (!string.IsNullOrWhiteSpace(genre))
                info.Genres = genre.Split(',').Select(x => x.Trim()).Where(x => x.Length > 0).ToList();
            var tags = root.Element("Tags")?.Value;
            if (!string.IsNullOrWhiteSpace(tags))
                info.Tags = tags.Split(',').Select(x => x.Trim()).Where(x => x.Length > 0).ToList();
            return info;
        }
        catch
        {
            return null;
        }
    }
}
