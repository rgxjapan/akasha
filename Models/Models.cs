using System.Text.Json.Serialization;

namespace Tanko.Models;

public class LibraryFolder
{
    public long Id { get; set; }
    public string Path { get; set; } = "";
    public string Name { get; set; } = "";
    public bool IsDemo { get; set; }
    public long AddedAt { get; set; }
    public long? LastScannedAt { get; set; }
    public long SeriesCount { get; set; }
}

public class Series
{
    public long Id { get; set; }
    public long LibraryId { get; set; }
    public string Title { get; set; } = "";
    public string SortTitle { get; set; } = "";
    public string Path { get; set; } = "";
    public string Author { get; set; } = "";
    public string Artist { get; set; } = "";
    public string Publisher { get; set; } = "";
    public int? Year { get; set; }
    public string Status { get; set; } = "unknown";
    public string Synopsis { get; set; } = "";
    public List<string> Genres { get; set; } = new();
    public List<string> Tags { get; set; } = new();
    public double? Rating { get; set; }
    public string? CoverPath { get; set; }
    public bool CustomCover { get; set; }
    public bool IsFavorite { get; set; }
    public bool IsNsfw { get; set; }
    public bool NsfwChecked { get; set; }
    public bool MetadataFetched { get; set; }
    public string? ReadingDirection { get; set; }
    public string? ReadingMode { get; set; }
    public long AddedAt { get; set; }
    public long UpdatedAt { get; set; }
    public long? LastReadAt { get; set; }

    // Computed
    public long ChapterCount { get; set; }
    public long ReadChapterCount { get; set; }
    public long TotalPages { get; set; }
    public long ReadPages { get; set; }
    public List<string> Formats { get; set; } = new();
    public long? ResumeChapterId { get; set; }
    public int ResumePage { get; set; }
    public List<long> CollectionIds { get; set; } = new();

    public string PrimaryFormatLabel => Formats.FirstOrDefault()?.ToUpperInvariant() switch
    {
        "FOLDER" => "IMG",
        { } f => f,
        _ => "BOOK"
    };

    public double ProgressFraction => TotalPages > 0 ? Math.Clamp((double)ReadPages / TotalPages, 0, 1) : 0;
}

public class Chapter
{
    public long Id { get; set; }
    public long SeriesId { get; set; }
    public string Title { get; set; } = "";
    public double? Number { get; set; }
    public double? Volume { get; set; }
    public string Path { get; set; } = "";
    public string SubKey { get; set; } = "";
    public string Format { get; set; } = "";
    public int PageCount { get; set; }
    public long FileSize { get; set; }
    public int SortOrder { get; set; }
    public int CurrentPage { get; set; }
    public double ScrollProgress { get; set; }
    public bool IsCompleted { get; set; }
    public long? LastReadAt { get; set; }
    public long AddedAt { get; set; }
}

public class Bookmark
{
    public long Id { get; set; }
    public long SeriesId { get; set; }
    public long ChapterId { get; set; }
    public int PageIndex { get; set; }
    public string Note { get; set; } = "";
    public string? ThumbnailPath { get; set; }
    public long CreatedAt { get; set; }
    public string SeriesTitle { get; set; } = "";
    public string ChapterTitle { get; set; } = "";
    public string? SeriesCoverPath { get; set; }
}

public class Collection
{
    public long Id { get; set; }
    public string Name { get; set; } = "";
    public string Description { get; set; } = "";
    public string AccentColor { get; set; } = "#3B82F6";
    public long CreatedAt { get; set; }
    public long SeriesCount { get; set; }
}

public class AppSettings
{
    public string Theme { get; set; } = "dark";
    public string AccentColor { get; set; } = "#3B82F6";
    public string DefaultReadingMode { get; set; } = "single";
    public string DefaultDirection { get; set; } = "rtl";
    public string DefaultFitMode { get; set; } = "contain";
    public bool AutoWatchFolders { get; set; } = true;
    public int Brightness { get; set; } = 100;
    public int Warmth { get; set; } = 0;
    public string CardSize { get; set; } = "medium";
    public bool ShowNsfw { get; set; } = false;
    public bool ShowOnlineNsfw { get; set; } = false;
    public string OnlineLanguage { get; set; } = "prefer_en";
    public string AppMode { get; set; } = "local";
    public bool AutoDetectNsfw { get; set; } = true;
    public bool OnboardingCompleted { get; set; } = false;
}

public class LibraryStats
{
    public long TotalSeries { get; set; }
    public long TotalChapters { get; set; }
    public long InProgressSeries { get; set; }
    public long CompletedSeries { get; set; }
    public long TotalBookmarks { get; set; }
    public long TotalFavorites { get; set; }
    public long CacheSizeBytes { get; set; }
    public long DbSizeBytes { get; set; }
}

public class OnlineMangaItem
{
    public string Key { get; set; } = "";
    public string Source { get; set; } = "anilist";
    public long? AnilistId { get; set; }
    public string? MangadexId { get; set; }
    public string Title { get; set; } = "";
    public List<string> AltTitles { get; set; } = new();
    public string? CoverUrl { get; set; }
    public string? BannerUrl { get; set; }
    public string Synopsis { get; set; } = "";
    public string Author { get; set; } = "";
    public string Artist { get; set; } = "";
    public int? Year { get; set; }
    public string Status { get; set; } = "unknown";
    public double? Rating { get; set; }
    public List<string> Genres { get; set; } = new();
    public List<string> Tags { get; set; } = new();
    public bool IsNsfw { get; set; }
    public string FormatLabel { get; set; } = "Manga";
}

public class OnlineChapter
{
    public string Id { get; set; } = "";
    public string MangaId { get; set; } = "";
    public string Title { get; set; } = "";
    public string? Chapter { get; set; }
    public string? Volume { get; set; }
    public string Language { get; set; } = "en";
    public int Pages { get; set; }
    public string ScanlationGroup { get; set; } = "";
    public string DisplayLabel =>
        (!string.IsNullOrEmpty(Chapter) ? $"Ch. {Chapter}" : "One-Shot") +
        (!string.IsNullOrEmpty(Title) ? $" — {Title}" : "");
}

public class OnlineMangaDetail
{
    public OnlineMangaItem Item { get; set; } = new();
    public string? MangadexId { get; set; }
    public List<OnlineChapter> Chapters { get; set; } = new();
    public List<string> AvailableLanguages { get; set; } = new();
}

public class OnlineFavorite
{
    public string ItemKey { get; set; } = "";
    public bool IsNsfw { get; set; }
    public OnlineMangaItem Item { get; set; } = new();
    public long AddedAt { get; set; }
}

public class OnlineBookmark
{
    public long Id { get; set; }
    public string ItemKey { get; set; } = "";
    public string ChapterId { get; set; } = "";
    public string ChapterLabel { get; set; } = "";
    public int PageIndex { get; set; }
    public bool IsNsfw { get; set; }
    public string? PageUrl { get; set; }
    public string Note { get; set; } = "";
    public OnlineMangaItem Manga { get; set; } = new();
    public OnlineChapter Chapter { get; set; } = new();
    public List<OnlineChapter> Chapters { get; set; } = new();
    public long CreatedAt { get; set; }
}

public class OnlineHistoryEntry
{
    public string ItemKey { get; set; } = "";
    public string ChapterId { get; set; } = "";
    public string ChapterLabel { get; set; } = "";
    public int PageIndex { get; set; }
    public int TotalPages { get; set; }
    public bool IsNsfw { get; set; }
    public OnlineMangaItem Manga { get; set; } = new();
    public OnlineChapter Chapter { get; set; } = new();
    public List<OnlineChapter> Chapters { get; set; } = new();
    public long LastReadAt { get; set; }
}
