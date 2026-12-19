using System.IO;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using Tanko.Models;

namespace Tanko.Services;

public class OnlineService
{
    public static readonly string[] AniListGenres =
    {
        "Action", "Adventure", "Comedy", "Drama", "Ecchi", "Fantasy", "Horror",
        "Mahou Shoujo", "Mecha", "Music", "Mystery", "Psychological", "Romance",
        "Sci-Fi", "Slice of Life", "Sports", "Supernatural", "Thriller"
    };

    private static readonly Regex ReHtml = new(@"<[^>]+>", RegexOptions.Compiled);
    private static readonly Regex ReSanitize = new(@"[<>:""/\\|?*\x00-\x1f]", RegexOptions.Compiled);

    private readonly HttpClient _http;

    public OnlineService()
    {
        _http = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
        _http.DefaultRequestHeaders.UserAgent.ParseAdd("Tanko/4.0.0 (Windows; +https://github.com/rgxjapan/tanko)");
    }

    private static string StripHtml(string raw) =>
        ReHtml.Replace(raw, "")
            .Replace("&amp;", "&").Replace("&quot;", "\"")
            .Replace("&#39;", "'").Replace("&lt;", "<").Replace("&gt;", ">")
            .Trim();

    private static string SanitizeFile(string s)
    {
        var c = ReSanitize.Replace(s, "_").Trim().Trim('.');
        if (string.IsNullOrEmpty(c)) return "Untitled";
        return c.Length > 120 ? c[..120] : c;
    }

    public async Task<(List<OnlineMangaItem> Items, bool HasNext)> BrowseAsync(
        string source, string sort, string? query, string? genre, int page, int perPage, bool includeNsfw, string lang)
    {
        if (source == "anilist")
        {
            var sortVal = sort switch
            {
                "popular" => "POPULARITY_DESC",
                "top_rated" => "SCORE_DESC",
                "latest" => "UPDATED_AT_DESC",
                _ => string.IsNullOrWhiteSpace(query) ? "TRENDING_DESC" : "SEARCH_MATCH"
            };

            const string gql = @"
            query ($page: Int, $perPage: Int, $search: String, $genre: String, $sort: [MediaSort], $isAdult: Boolean) {
              Page(page: $page, perPage: $perPage) {
                pageInfo { hasNextPage }
                media(type: MANGA, search: $search, genre: $genre, sort: $sort, isAdult: $isAdult) {
                  id title { romaji english native } synonyms
                  coverImage { large extraLarge } bannerImage
                  description(asHtml: false) genres tags { name } status averageScore
                  startDate { year } isAdult countryOfOrigin
                  staff(perPage: 4) { edges { role node { name { full } } } }
                }
              }
            }";

            var vars = new Dictionary<string, object?>
            {
                ["page"] = page,
                ["perPage"] = perPage,
                ["sort"] = new[] { sortVal }
            };
            if (!string.IsNullOrWhiteSpace(query)) vars["search"] = query.Trim();
            if (!string.IsNullOrWhiteSpace(genre) && genre != "all") vars["genre"] = genre;
            if (!includeNsfw) vars["isAdult"] = false;

            var resp = await _http.PostAsJsonAsync("https://graphql.anilist.co", new { query = gql, variables = vars });
            resp.EnsureSuccessStatusCode();
            using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());

            var pageEl = doc.RootElement.GetProperty("data").GetProperty("Page");
            bool hasNext = pageEl.GetProperty("pageInfo").GetProperty("hasNextPage").GetBoolean();
            var items = new List<OnlineMangaItem>();

            foreach (var m in pageEl.GetProperty("media").EnumerateArray())
            {
                var item = ParseAniListMedia(m);
                if (item != null) items.Add(item);
            }
            return (items, hasNext);
        }

        // MangaDex
        int offset = (page - 1) * perPage;
        var qs = new List<string>
        {
            $"limit={perPage}",
            $"offset={offset}",
            "includes[]=cover_art",
            "includes[]=author",
            "includes[]=artist",
            "hasAvailableChapters=true",
            "contentRating[]=safe",
            "contentRating[]=suggestive"
        };
        if (includeNsfw)
        {
            qs.Add("contentRating[]=erotica");
            qs.Add("contentRating[]=pornographic");
        }
        if (lang is "en" or "prefer_en")
            qs.Add("availableTranslatedLanguage[]=en");
        if (!string.IsNullOrWhiteSpace(query))
            qs.Add($"title={Uri.EscapeDataString(query.Trim())}");
        else
            qs.Add(sort switch
            {
                "latest" => "order[latestUploadedChapter]=desc",
                "top_rated" => "order[rating]=desc",
                _ => "order[followedCount]=desc"
            });

        var url = "https://api.mangadex.org/manga?" + string.Join("&", qs);
        var mdResp = await _http.GetStringAsync(url);
        using var mdDoc = JsonDocument.Parse(mdResp);
        int total = mdDoc.RootElement.TryGetProperty("total", out var totEl) ? totEl.GetInt32() : 0;
        var mdItems = new List<OnlineMangaItem>();
        if (mdDoc.RootElement.TryGetProperty("data", out var dataArr))
        {
            foreach (var m in dataArr.EnumerateArray())
            {
                var parsed = ParseMangaDexItem(m);
                if (parsed != null) mdItems.Add(parsed);
            }
        }
        return (mdItems, offset + perPage < total);
    }

    private static OnlineMangaItem? ParseAniListMedia(JsonElement m)
    {
        long id = m.GetProperty("id").GetInt64();
        var t = m.GetProperty("title");
        string en = t.TryGetProperty("english", out var eEl) && eEl.ValueKind == JsonValueKind.String ? eEl.GetString()!.Trim() : "";
        string rom = t.TryGetProperty("romaji", out var rEl) && rEl.ValueKind == JsonValueKind.String ? rEl.GetString()!.Trim() : "";
        string nat = t.TryGetProperty("native", out var nEl) && nEl.ValueKind == JsonValueKind.String ? nEl.GetString()!.Trim() : "";
        string title = !string.IsNullOrEmpty(en) ? en : !string.IsNullOrEmpty(rom) ? rom : nat;
        if (string.IsNullOrEmpty(title)) return null;

        var alts = new List<string>();
        foreach (var c in new[] { en, rom, nat })
            if (!string.IsNullOrEmpty(c) && c != title && !alts.Contains(c)) alts.Add(c);

        string? cover = null;
        if (m.TryGetProperty("coverImage", out var ci))
        {
            if (ci.TryGetProperty("extraLarge", out var xl) && xl.ValueKind == JsonValueKind.String) cover = xl.GetString();
            else if (ci.TryGetProperty("large", out var lg) && lg.ValueKind == JsonValueKind.String) cover = lg.GetString();
        }

        var genres = new List<string>();
        if (m.TryGetProperty("genres", out var gArr) && gArr.ValueKind == JsonValueKind.Array)
            foreach (var g in gArr.EnumerateArray())
                if (g.GetString() is { } gs) genres.Add(gs);

        string author = "", artist = "";
        if (m.TryGetProperty("staff", out var st) && st.TryGetProperty("edges", out var edges))
        {
            foreach (var ed in edges.EnumerateArray())
            {
                var role = ed.TryGetProperty("role", out var rl) ? rl.GetString()?.ToLowerInvariant() ?? "" : "";
                var name = ed.GetProperty("node").GetProperty("name").GetProperty("full").GetString() ?? "";
                if (role.Contains("story") && author == "") author = name;
                if (role.Contains("art") && artist == "") artist = name;
            }
        }

        var country = m.TryGetProperty("countryOfOrigin", out var co) ? co.GetString() : null;
        string fmt = genres.Any(g => g.Equals("webtoon", StringComparison.OrdinalIgnoreCase)) ? "Webtoon" :
            country switch { "KR" => "Manhwa", "CN" or "TW" => "Manhua", _ => "Manga" };

        double? rating = m.TryGetProperty("averageScore", out var sc) && sc.ValueKind == JsonValueKind.Number
            ? Math.Round(sc.GetDouble() / 20.0, 1) : null;
        int? year = m.TryGetProperty("startDate", out var sd) && sd.TryGetProperty("year", out var yr) && yr.ValueKind == JsonValueKind.Number
            ? yr.GetInt32() : null;

        return new OnlineMangaItem
        {
            Key = $"al:{id}",
            Source = "anilist",
            AnilistId = id,
            Title = title,
            AltTitles = alts,
            CoverUrl = cover,
            Synopsis = m.TryGetProperty("description", out var dEl) && dEl.ValueKind == JsonValueKind.String ? StripHtml(dEl.GetString()!) : "",
            Author = author,
            Artist = artist,
            Year = year,
            Rating = rating,
            Genres = genres,
            IsNsfw = m.TryGetProperty("isAdult", out var ad) && ad.ValueKind == JsonValueKind.True,
            FormatLabel = fmt,
        };
    }

    private static OnlineMangaItem? ParseMangaDexItem(JsonElement m)
    {
        var id = m.GetProperty("id").GetString();
        if (string.IsNullOrEmpty(id)) return null;
        var attrs = m.GetProperty("attributes");
        var tObj = attrs.GetProperty("title");
        string title = tObj.TryGetProperty("en", out var en) ? en.GetString() ?? "" :
            tObj.EnumerateObject().FirstOrDefault().Value.GetString() ?? "Untitled";

        string? coverFile = null;
        string author = "", artist = "";
        if (m.TryGetProperty("relationships", out var rels))
        {
            foreach (var r in rels.EnumerateArray())
            {
                var rtype = r.GetProperty("type").GetString();
                if (!r.TryGetProperty("attributes", out var ra)) continue;
                if (rtype == "cover_art" && coverFile == null && ra.TryGetProperty("fileName", out var fn))
                    coverFile = fn.GetString();
                else if (rtype == "author" && author == "" && ra.TryGetProperty("name", out var an))
                    author = an.GetString() ?? "";
                else if (rtype == "artist" && artist == "" && ra.TryGetProperty("name", out var arn))
                    artist = arn.GetString() ?? "";
            }
        }

        var cr = attrs.TryGetProperty("contentRating", out var crEl) ? crEl.GetString() : "safe";
        bool isNsfw = cr is "erotica" or "pornographic";
        var genres = new List<string>();
        if (attrs.TryGetProperty("tags", out var tagArr))
        {
            foreach (var tg in tagArr.EnumerateArray())
            {
                if (tg.GetProperty("attributes").GetProperty("name").TryGetProperty("en", out var tn))
                    genres.Add(tn.GetString()!);
            }
        }

        return new OnlineMangaItem
        {
            Key = $"md:{id}",
            Source = "mangadex",
            MangadexId = id,
            Title = title,
            CoverUrl = coverFile != null ? $"https://uploads.mangadex.org/covers/{id}/{coverFile}.512.jpg" : null,
            Synopsis = attrs.TryGetProperty("description", out var desc) && desc.TryGetProperty("en", out var den) ? den.GetString() ?? "" : "",
            Author = author,
            Artist = artist,
            Year = attrs.TryGetProperty("year", out var yr) && yr.ValueKind == JsonValueKind.Number ? yr.GetInt32() : null,
            Genres = genres.Take(6).ToList(),
            IsNsfw = isNsfw,
            FormatLabel = "Manga",
        };
    }

    public async Task<OnlineMangaDetail> GetDetailAsync(OnlineMangaItem item, bool includeNsfw)
    {
        string? mdId = item.MangadexId;
        if (string.IsNullOrEmpty(mdId))
        {
            foreach (var q in new[] { item.Title }.Concat(item.AltTitles.Take(2)))
            {
                try
                {
                    var qs = $"title={Uri.EscapeDataString(q)}&limit=1&contentRating[]=safe&contentRating[]=suggestive" +
                             (includeNsfw ? "&contentRating[]=erotica&contentRating[]=pornographic" : "");
                    var json = await _http.GetStringAsync("https://api.mangadex.org/manga?" + qs);
                    using var doc = JsonDocument.Parse(json);
                    var arr = doc.RootElement.GetProperty("data");
                    if (arr.GetArrayLength() > 0)
                    {
                        mdId = arr[0].GetProperty("id").GetString();
                        break;
                    }
                }
                catch { }
            }
        }

        var chapters = new List<OnlineChapter>();
        if (!string.IsNullOrEmpty(mdId))
        {
            try
            {
                var url = $"https://api.mangadex.org/manga/{mdId}/feed?limit=100&order[chapter]=asc&includes[]=scanlation_group&contentRating[]=safe&contentRating[]=suggestive" +
                          (includeNsfw ? "&contentRating[]=erotica&contentRating[]=pornographic" : "");
                var json = await _http.GetStringAsync(url);
                using var doc = JsonDocument.Parse(json);
                var seen = new HashSet<string>();
                foreach (var c in doc.RootElement.GetProperty("data").EnumerateArray())
                {
                    var cid = c.GetProperty("id").GetString()!;
                    var attrs = c.GetProperty("attributes");
                    int pages = attrs.TryGetProperty("pages", out var pEl) ? pEl.GetInt32() : 0;
                    var ext = attrs.TryGetProperty("externalUrl", out var exEl) && exEl.ValueKind == JsonValueKind.String ? exEl.GetString() : "";
                    if (pages <= 0 || !string.IsNullOrEmpty(ext)) continue;

                    string lang = attrs.TryGetProperty("translatedLanguage", out var lEl) ? lEl.GetString() ?? "en" : "en";
                    string? chNum = attrs.TryGetProperty("chapter", out var cEl) && cEl.ValueKind == JsonValueKind.String ? cEl.GetString() : null;
                    string title = attrs.TryGetProperty("title", out var tEl) && tEl.ValueKind == JsonValueKind.String ? tEl.GetString() ?? "" : "";
                    string dedupe = $"{lang}:{chNum ?? cid}";
                    if (!seen.Add(dedupe)) continue;

                    chapters.Add(new OnlineChapter
                    {
                        Id = cid,
                        MangaId = mdId,
                        Title = title,
                        Chapter = chNum,
                        Language = lang,
                        Pages = pages,
                    });
                }
            }
            catch { }
        }

        var langs = chapters.GroupBy(c => c.Language)
            .OrderByDescending(g => g.Key == "en")
            .ThenByDescending(g => g.Count())
            .Select(g => g.Key)
            .ToList();

        return new OnlineMangaDetail { Item = item, MangadexId = mdId, Chapters = chapters, AvailableLanguages = langs };
    }

    public async Task<List<string>> GetChapterPageUrlsAsync(string chapterId)
    {
        var json = await _http.GetStringAsync($"https://api.mangadex.org/at-home/server/{chapterId}");
        using var doc = JsonDocument.Parse(json);
        var baseUrl = doc.RootElement.GetProperty("baseUrl").GetString()!;
        var ch = doc.RootElement.GetProperty("chapter");
        var hash = ch.GetProperty("hash").GetString()!;
        var urls = new List<string>();
        foreach (var f in ch.GetProperty("data").EnumerateArray())
            urls.Add($"{baseUrl}/data/{hash}/{f.GetString()}");
        return urls;
    }

    public async Task<(string FilePath, int Pages)> DownloadChapterToCbzAsync(string downloadsRoot, OnlineMangaItem manga, OnlineChapter ch)
    {
        var urls = await GetChapterPageUrlsAsync(ch.Id);
        if (urls.Count == 0) throw new Exception("No pages found for chapter.");
        var dir = Path.Combine(downloadsRoot, SanitizeFile(manga.Title));
        var chName = !string.IsNullOrEmpty(ch.Chapter) ? $"Chapter {ch.Chapter.PadLeft(3, '0')}" : $"Chapter - {ch.Id[..Math.Min(8, ch.Id.Length)]}";
        var filePath = Path.Combine(dir, SanitizeFile(chName) + ".cbz");

        var entries = new List<(string, byte[])>();
        for (int i = 0; i < urls.Count; i++)
        {
            var bytes = await _http.GetByteArrayAsync(urls[i]);
            entries.Add(($"{i + 1:D4}.jpg", bytes));
        }
        ArchiveService.WriteCbz(filePath, entries);
        return (filePath, urls.Count);
    }

    public async Task<OnlineMangaItem?> FetchMetadataForTitleAsync(string title)
    {
        try
        {
            var (items, _) = await BrowseAsync("anilist", "trending", title, null, 1, 1, true, "all");
            return items.FirstOrDefault();
        }
        catch { return null; }
    }
}
