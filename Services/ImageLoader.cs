using System.Collections.Concurrent;
using System.IO;
using System.Net.Http;
using System.Windows.Media.Imaging;

namespace Tanko.Services;

public static class ImageLoader
{
    private static readonly HttpClient Http = new()
    {
        Timeout = TimeSpan.FromSeconds(20)
    };

    static ImageLoader()
    {
        Http.DefaultRequestHeaders.UserAgent.ParseAdd("Tanko/4.0.0 (Windows; +https://github.com/rgxjapan/tanko)");
    }

    private static readonly ConcurrentDictionary<string, BitmapImage> Cache = new();

    public static void ClearMemoryCache() => Cache.Clear();

    public static BitmapImage? FromBytes(byte[]? bytes, int? decodeWidth = null)
    {
        if (bytes == null || bytes.Length == 0) return null;
        try
        {
            var bmp = new BitmapImage();
            bmp.BeginInit();
            bmp.CacheOption = BitmapCacheOption.OnLoad;
            if (decodeWidth.HasValue) bmp.DecodePixelWidth = decodeWidth.Value;
            bmp.StreamSource = new MemoryStream(bytes);
            bmp.EndInit();
            bmp.Freeze();
            return bmp;
        }
        catch
        {
            return null;
        }
    }

    public static async Task<BitmapImage?> LoadFileAsync(string? path, int decodeWidth = 420)
    {
        if (string.IsNullOrEmpty(path) || !File.Exists(path)) return null;
        string key = $"file:{decodeWidth}:{path}";
        if (Cache.TryGetValue(key, out var hit)) return hit;
        var bytes = await Task.Run(() =>
        {
            try { return File.ReadAllBytes(path); } catch { return null; }
        });
        var bmp = FromBytes(bytes, decodeWidth);
        if (bmp != null)
        {
            if (Cache.Count > 320) Cache.Clear();
            Cache[key] = bmp;
        }
        return bmp;
    }

    public static async Task<BitmapImage?> LoadUrlAsync(string? url, int? decodeWidth = 420)
    {
        if (string.IsNullOrEmpty(url)) return null;
        string key = $"url:{decodeWidth}:{url}";
        if (Cache.TryGetValue(key, out var hit)) return hit;
        try
        {
            var bytes = await Http.GetByteArrayAsync(url);
            var bmp = FromBytes(bytes, decodeWidth);
            if (bmp != null)
            {
                if (Cache.Count > 320) Cache.Clear();
                Cache[key] = bmp;
            }
            return bmp;
        }
        catch
        {
            return null;
        }
    }

    public static async Task<BitmapImage?> LoadArchivePageAsync(string format, string path, string pageName, int pageIndex)
    {
        string key = $"arch:{format}:{path}:{pageIndex}";
        if (Cache.TryGetValue(key, out var hit)) return hit;
        var bytes = await Task.Run(() => ArchiveService.ReadPageBytes(format, path, pageName, pageIndex));
        var bmp = FromBytes(bytes);
        if (bmp != null)
        {
            if (Cache.Count > 64) Cache.Clear();
            Cache[key] = bmp;
        }
        return bmp;
    }
}
