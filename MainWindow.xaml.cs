using System.Diagnostics;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Microsoft.Win32;
using Tanko.Models;
using Tanko.Services;
using Wpf.Ui.Appearance;
using Wpf.Ui.Controls;

namespace Tanko;

public partial class MainWindow : FluentWindow
{
    private readonly string _appDataDir;
    private readonly string _downloadsDir;
    private readonly DatabaseService _db;
    private readonly ScannerService _scanner;
    private readonly OnlineService _online;

    private AppSettings _settings = new();
    private List<Series> _allSeries = new();
    private List<LibraryFolder> _libraries = new();
    private List<Bookmark> _bookmarks = new();
    private List<Collection> _collections = new();
    private List<OnlineFavorite> _onlineFavs = new();
    private List<OnlineBookmark> _onlineBookmarks = new();
    private List<OnlineHistoryEntry> _onlineHistory = new();

    private string _localRoute = "home";
    private string _onlineRoute = "home";
    private long? _detailSeriesId;
    private long? _selectedCollectionId;
    private string _libReadFilter = "all";
    private string _libFormatFilter = "all";
    private string _libSort = "title";
    private string _searchQuery = "";

    // Online browse + 5-min home feed cache
    private List<OnlineMangaItem> _homeTrending = new();
    private List<OnlineMangaItem> _homePopular = new();
    private List<OnlineMangaItem> _homeLatest = new();
    private DateTime? _homeLoadedAt;
    private bool _homeLoadedNsfw;
    private string _browseSource = "anilist";
    private string _browseSort = "trending";
    private string _browseGenre = "all";
    private int _browsePage = 1;
    private bool _browseHasNext;
    private List<OnlineMangaItem> _browseItems = new();
    private OnlineMangaItem? _onlineDetailItem;
    private OnlineMangaDetail? _onlineDetail;
    private string _onlineDetailLang = "en";

    private readonly Stack<(string Mode, string Route, long? SeriesId)> _history = new();
    private readonly DispatcherTimer _toastTimer = new() { Interval = TimeSpan.FromSeconds(3.5) };

    public MainWindow()
    {
        InitializeComponent();
        _appDataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Tanko");
        _downloadsDir = Path.Combine(_appDataDir, "downloads");
        Directory.CreateDirectory(_downloadsDir);

        _db = new DatabaseService(_appDataDir);
        _scanner = new ScannerService(_db, _appDataDir);
        _online = new OnlineService();

        _toastTimer.Tick += (_, _) => { ToastBorder.Visibility = Visibility.Collapsed; _toastTimer.Stop(); };

        Loaded += MainWindow_Loaded;
    }

    private async void MainWindow_Loaded(object sender, RoutedEventArgs e)
    {
        RefreshData();
        ApplyTheme();

        var demoPath = FindDemoPath();
        if (_libraries.Count == 0 && !_settings.OnboardingCompleted && demoPath != null)
        {
            _db.AddLibrary(demoPath, "Demo Showcase", isDemo: true);
            _settings.OnboardingCompleted = true;
            _db.SaveSettings(_settings);
            await RunScanAsync(false);
        }
        RenderCurrentView();
    }

    private static string? FindDemoPath()
    {
        var cands = new[]
        {
            Path.Combine(AppContext.BaseDirectory, "demo-library"),
            Path.Combine(Directory.GetCurrentDirectory(), "demo-library")
        };
        return cands.FirstOrDefault(Directory.Exists);
    }

    private void RefreshData()
    {
        _settings = _db.GetSettings();
        _libraries = _db.GetLibraries();
        _allSeries = _db.GetAllSeries();
        _bookmarks = _db.GetBookmarks();
        _collections = _db.GetCollections();
        _onlineFavs = _db.GetOnlineFavorites();
        _onlineBookmarks = _db.GetOnlineBookmarks();
        _onlineHistory = _db.GetOnlineHistory();
    }

    private void ShowToast(string msg)
    {
        ToastText.Text = msg;
        ToastBorder.Visibility = Visibility.Visible;
        _toastTimer.Stop();
        _toastTimer.Start();
    }

    private void ApplyTheme()
    {
        bool isDark = _settings.Theme != "light";
        ApplicationThemeManager.Apply(isDark ? ApplicationTheme.Dark : ApplicationTheme.Light, WindowBackdropType.Mica, true);
        Background = new SolidColorBrush((Color)ColorConverter.ConvertFromString(isDark ? "#0D1017" : "#F4F6FA"));
    }

    private List<Series> VisibleLocalSeries() =>
        _allSeries.Where(s => _settings.ShowNsfw || !s.IsNsfw).ToList();

    private void UpdateChrome()
    {
        bool isOnline = _settings.AppMode == "online";
        ModeLocalBtn.Appearance = isOnline ? ControlAppearance.Transparent : ControlAppearance.Primary;
        ModeOnlineBtn.Appearance = isOnline ? ControlAppearance.Primary : ControlAppearance.Transparent;
        AddFolderBtn.Visibility = isOnline ? Visibility.Collapsed : Visibility.Visible;
        RescanBtn.Visibility = isOnline ? Visibility.Collapsed : Visibility.Visible;
        SearchBox.PlaceholderText = isOnline
            ? "Search online manga, manhwa, webtoons..."
            : "Search manga, comics, authors, tags...";

        bool nsfwVisible = isOnline ? _settings.ShowOnlineNsfw : _settings.ShowNsfw;
        NsfwIcon.Symbol = nsfwVisible ? SymbolRegular.Eye24 : SymbolRegular.EyeOff24;
        BackBtn.IsEnabled = _history.Count > 0;

        SidebarHeader.Text = isOnline ? "ONLINE MODE" : "LOCAL LIBRARY";
        SidebarNavPanel.Children.Clear();

        if (isOnline)
        {
            var favCnt = _onlineFavs.Count(f => _settings.ShowOnlineNsfw || !f.IsNsfw);
            var bmCnt = _onlineBookmarks.Count(b => _settings.ShowOnlineNsfw || !b.IsNsfw);
            AddNavBtn("home", "Home", SymbolRegular.Home24, null, _onlineRoute == "home");
            AddNavBtn("browse", "Browse", SymbolRegular.Globe24, null, _onlineRoute == "browse");
            AddNavBtn("favorites", "Favorites", SymbolRegular.Heart24, favCnt, _onlineRoute == "favorites");
            AddNavBtn("bookmarks", "Bookmarks", SymbolRegular.Bookmark24, bmCnt, _onlineRoute == "bookmarks");
            NavSettingsBtn.Appearance = _onlineRoute == "settings" ? ControlAppearance.Secondary : ControlAppearance.Transparent;
        }
        else
        {
            var vis = VisibleLocalSeries();
            AddNavBtn("home", "Home", SymbolRegular.Home24, null, _localRoute == "home");
            AddNavBtn("library", "Library", SymbolRegular.Library24, vis.Count, _localRoute == "library");
            AddNavBtn("collections", "Collections", SymbolRegular.Folder24, _collections.Count, _localRoute == "collections");
            AddNavBtn("favorites", "Favorites", SymbolRegular.Heart24, vis.Count(s => s.IsFavorite), _localRoute == "favorites");
            AddNavBtn("bookmarks", "Bookmarks", SymbolRegular.Bookmark24, _bookmarks.Count, _localRoute == "bookmarks");
            NavSettingsBtn.Appearance = _localRoute == "settings" ? ControlAppearance.Secondary : ControlAppearance.Transparent;
        }
    }

    private void AddNavBtn(string route, string label, SymbolRegular icon, int? count, bool active)
    {
        var btn = new Wpf.Ui.Controls.Button
        {
            HorizontalAlignment = HorizontalAlignment.Stretch,
            HorizontalContentAlignment = HorizontalAlignment.Stretch,
            Appearance = active ? ControlAppearance.Secondary : ControlAppearance.Transparent,
            Padding = new Thickness(12, 8, 12, 8),
            Margin = new Thickness(0, 0, 0, 4),
        };
        var row = new Grid();
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var ico = new SymbolIcon { Symbol = icon, FontSize = 15, Margin = new Thickness(0, 0, 10, 0) };
        var txt = new System.Windows.Controls.TextBlock { Text = label, FontSize = 13.5, VerticalAlignment = VerticalAlignment.Center };
        Grid.SetColumn(ico, 0);
        Grid.SetColumn(txt, 1);
        row.Children.Add(ico);
        row.Children.Add(txt);

        if (count.HasValue)
        {
            var badge = new Border
            {
                Background = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#202737")),
                CornerRadius = new CornerRadius(9),
                Padding = new Thickness(7, 1, 7, 1),
                Child = new System.Windows.Controls.TextBlock { Text = count.Value.ToString(), FontSize = 11, Foreground = Brushes.LightSlateGray }
            };
            Grid.SetColumn(badge, 2);
            row.Children.Add(badge);
        }

        btn.Content = row;
        btn.Click += (_, _) => NavigateTo(route);
        SidebarNavPanel.Children.Add(btn);
    }

    private void NavigateTo(string route, long? seriesId = null, bool pushHistory = true)
    {
        if (pushHistory)
            _history.Push((_settings.AppMode, _settings.AppMode == "online" ? _onlineRoute : _localRoute, _detailSeriesId));

        if (_settings.AppMode == "online")
            _onlineRoute = route;
        else
        {
            _localRoute = route;
            if (seriesId.HasValue) _detailSeriesId = seriesId;
        }
        MainScroll.ScrollToTop();
        RenderCurrentView();
    }

    private void RenderCurrentView()
    {
        UpdateChrome();
        if (_settings.AppMode == "online")
        {
            PageContent.Content = _onlineRoute switch
            {
                "home" => BuildOnlineHomeView(),
                "browse" => BuildOnlineBrowseView(),
                "favorites" => BuildOnlineFavoritesView(),
                "bookmarks" => BuildOnlineBookmarksView(),
                "detail" => BuildOnlineDetailView(),
                "settings" => BuildSettingsView(),
                _ => BuildOnlineHomeView()
            };
        }
        else
        {
            PageContent.Content = _localRoute switch
            {
                "home" => BuildLocalHomeView(),
                "library" => BuildLocalLibraryView(),
                "collections" => BuildCollectionsView(),
                "favorites" => BuildLocalFavoritesView(),
                "bookmarks" => BuildLocalBookmarksView(),
                "detail" => BuildLocalDetailView(),
                "settings" => BuildSettingsView(),
                _ => BuildLocalHomeView()
            };
        }
    }

    // ==================== POSTER CARD BUILDER (v1.0 FLUENT STYLE) ====================

    private Border BuildSeriesPosterCard(Series s)
    {
        var wrap = new Border { Width = 176, Margin = new Thickness(0, 0, 16, 20), Cursor = Cursors.Hand };
        var stack = new StackPanel();

        var posterBox = new Border
        {
            Width = 176,
            Height = 252,
            CornerRadius = new CornerRadius(10),
            ClipToBounds = true,
            Background = new SolidColorBrush(GradientColorFor(s.Title)),
            BorderBrush = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#22FFFFFF")),
            BorderThickness = new Thickness(1),
        };

        var grid = new Grid();
        var img = new System.Windows.Controls.Image { Stretch = Stretch.UniformToFill };
        RenderOptions.SetBitmapScalingMode(img, BitmapScalingMode.HighQuality);
        grid.Children.Add(img);

        var fallbackTxt = new System.Windows.Controls.TextBlock
        {
            Text = s.Title,
            Foreground = Brushes.White,
            FontWeight = FontWeights.SemiBold,
            TextAlignment = TextAlignment.Center,
            TextWrapping = TextWrapping.Wrap,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(10)
        };
        grid.Children.Add(fallbackTxt);

        if (!string.IsNullOrEmpty(s.CoverPath))
        {
            _ = LoadImageIntoAsync(img, fallbackTxt, () => ImageLoader.LoadFileAsync(s.CoverPath, 420));
        }

        // Top badges + Favorite heart
        var topRow = new Grid { VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(8) };
        var leftBadges = new StackPanel { Orientation = Orientation.Horizontal };
        leftBadges.Children.Add(MakeBadge(s.PrimaryFormatLabel, "#CC0A0C12", "#FFFFFF"));
        if (s.IsNsfw) leftBadges.Children.Add(MakeBadge("18+", "#E11D48", "#FFFFFF"));
        topRow.Children.Add(leftBadges);

        var favBtn = new Wpf.Ui.Controls.Button
        {
            HorizontalAlignment = HorizontalAlignment.Right,
            Width = 28,
            Height = 28,
            Padding = new Thickness(0),
            CornerRadius = new CornerRadius(14),
            Appearance = s.IsFavorite ? ControlAppearance.Danger : ControlAppearance.Secondary,
            Content = new SymbolIcon { Symbol = SymbolRegular.Heart24, FontSize = 13, Filled = s.IsFavorite }
        };
        favBtn.Click += (_, ev) =>
        {
            ev.Handled = true;
            _db.ToggleFavorite(s.Id);
            RefreshData();
            RenderCurrentView();
        };
        topRow.Children.Add(favBtn);
        grid.Children.Add(topRow);

        // Progress track
        if (s.ProgressFraction > 0)
        {
            var bar = new ProgressBar
            {
                Value = s.ProgressFraction * 100,
                Height = 4,
                VerticalAlignment = VerticalAlignment.Bottom,
                Margin = new Thickness(8, 0, 8, 8),
                Foreground = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#3B82F6")),
                Background = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#99000000")),
                BorderThickness = new Thickness(0)
            };
            grid.Children.Add(bar);
        }

        posterBox.Child = grid;
        posterBox.MouseLeftButtonUp += (_, _) => NavigateTo("detail", s.Id);
        stack.Children.Add(posterBox);

        stack.Children.Add(new System.Windows.Controls.TextBlock
        {
            Text = s.Title,
            FontSize = 13.5,
            FontWeight = FontWeights.SemiBold,
            Foreground = Brushes.White,
            TextTrimming = TextTrimming.CharacterEllipsis,
            Margin = new Thickness(0, 7, 0, 2)
        });
        long unread = Math.Max(0, s.ChapterCount - s.ReadChapterCount);
        stack.Children.Add(new System.Windows.Controls.TextBlock
        {
            Text = $"{s.ChapterCount} ch · {unread} unread",
            FontSize = 11.5,
            Foreground = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#94A3B8"))
        });

        wrap.Child = stack;
        return wrap;
    }

    private Border BuildOnlinePosterCard(OnlineMangaItem item)
    {
        var wrap = new Border { Width = 176, Margin = new Thickness(0, 0, 16, 20), Cursor = Cursors.Hand };
        var stack = new StackPanel();
        var posterBox = new Border
        {
            Width = 176,
            Height = 252,
            CornerRadius = new CornerRadius(10),
            ClipToBounds = true,
            Background = new SolidColorBrush(GradientColorFor(item.Title)),
            BorderBrush = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#22FFFFFF")),
            BorderThickness = new Thickness(1),
        };
        var grid = new Grid();
        var img = new System.Windows.Controls.Image { Stretch = Stretch.UniformToFill };
        RenderOptions.SetBitmapScalingMode(img, BitmapScalingMode.HighQuality);
        grid.Children.Add(img);
        var fallback = new System.Windows.Controls.TextBlock
        {
            Text = item.Title,
            Foreground = Brushes.White,
            TextAlignment = TextAlignment.Center,
            TextWrapping = TextWrapping.Wrap,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(10)
        };
        grid.Children.Add(fallback);
        if (!string.IsNullOrEmpty(item.CoverUrl))
            _ = LoadImageIntoAsync(img, fallback, () => ImageLoader.LoadUrlAsync(item.CoverUrl, 420));

        bool isFav = _onlineFavs.Any(f => f.ItemKey == item.Key);
        var topRow = new Grid { VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(8) };
        var leftBadges = new StackPanel { Orientation = Orientation.Horizontal };
        leftBadges.Children.Add(MakeBadge(item.FormatLabel, "#CC0A0C12", "#FFFFFF"));
        if (item.IsNsfw) leftBadges.Children.Add(MakeBadge("18+", "#E11D48", "#FFFFFF"));
        topRow.Children.Add(leftBadges);

        var favBtn = new Wpf.Ui.Controls.Button
        {
            HorizontalAlignment = HorizontalAlignment.Right,
            Width = 28,
            Height = 28,
            Padding = new Thickness(0),
            CornerRadius = new CornerRadius(14),
            Appearance = isFav ? ControlAppearance.Danger : ControlAppearance.Secondary,
            Content = new SymbolIcon { Symbol = SymbolRegular.Heart24, FontSize = 13, Filled = isFav }
        };
        favBtn.Click += (_, ev) =>
        {
            ev.Handled = true;
            bool added = _db.ToggleOnlineFavorite(item);
            RefreshData();
            ShowToast(added ? $"Added \"{item.Title}\" to Online Favorites" : $"Removed \"{item.Title}\"");
            RenderCurrentView();
        };
        topRow.Children.Add(favBtn);
        grid.Children.Add(topRow);

        posterBox.Child = grid;
        posterBox.MouseLeftButtonUp += (_, _) => OpenOnlineDetail(item);
        stack.Children.Add(posterBox);

        stack.Children.Add(new System.Windows.Controls.TextBlock
        {
            Text = item.Title,
            FontSize = 13.5,
            FontWeight = FontWeights.SemiBold,
            Foreground = Brushes.White,
            TextTrimming = TextTrimming.CharacterEllipsis,
            Margin = new Thickness(0, 7, 0, 2)
        });
        stack.Children.Add(new System.Windows.Controls.TextBlock
        {
            Text = !string.IsNullOrEmpty(item.Author) ? item.Author : (item.Rating.HasValue ? $"★ {item.Rating:F1}" : item.Source),
            FontSize = 11.5,
            Foreground = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#94A3B8")),
            TextTrimming = TextTrimming.CharacterEllipsis
        });
        wrap.Child = stack;
        return wrap;
    }

    private static async Task LoadImageIntoAsync(System.Windows.Controls.Image img, UIElement fallback, Func<Task<BitmapImage?>> loader)
    {
        var bmp = await loader();
        if (bmp != null)
        {
            img.Source = bmp;
            fallback.Visibility = Visibility.Collapsed;
        }
    }

    private static Border MakeBadge(string text, string bgHex, string fgHex) => new()
    {
        Background = new SolidColorBrush((Color)ColorConverter.ConvertFromString(bgHex)),
        CornerRadius = new CornerRadius(5),
        Padding = new Thickness(6, 2, 6, 2),
        Margin = new Thickness(0, 0, 4, 0),
        Child = new System.Windows.Controls.TextBlock { Text = text, FontSize = 10.5, FontWeight = FontWeights.SemiBold, Foreground = new SolidColorBrush((Color)ColorConverter.ConvertFromString(fgHex)) }
    };

    private static Color GradientColorFor(string title)
    {
        int h = title.Aggregate(5381, (a, c) => a * 33 + c);
        var hexes = new[] { "#1E3A8A", "#4338CA", "#6D28D9", "#9D174D", "#0F766E", "#0369A1" };
        return (Color)ColorConverter.ConvertFromString(hexes[Math.Abs(h) % hexes.Length]);
    }

    // ==================== LOCAL VIEWS ====================

    private UIElement BuildLocalHomeView()
    {
        var root = new StackPanel();
        root.Children.Add(MakePageHeader("Home", "Your local manga & comic library"));

        var vis = VisibleLocalSeries();
        if (vis.Count == 0)
        {
            var empty = MakeCard();
            var sp = new StackPanel { HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0, 28, 0, 28) };
            sp.Children.Add(new System.Windows.Controls.TextBlock { Text = "Welcome to Tankō", FontSize = 20, FontWeight = FontWeights.SemiBold, HorizontalAlignment = HorizontalAlignment.Center });
            sp.Children.Add(new System.Windows.Controls.TextBlock { Text = "Add a local manga/comic folder or load the Demo Showcase.", Foreground = Brushes.LightSlateGray, Margin = new Thickness(0, 6, 0, 14) });
            var btns = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Center };
            var addB = new Wpf.Ui.Controls.Button { Content = "Add Folder", Appearance = ControlAppearance.Primary, Margin = new Thickness(0, 0, 8, 0) };
            addB.Click += AddFolder_Click;
            btns.Children.Add(addB);
            if (FindDemoPath() != null)
            {
                var demoB = new Wpf.Ui.Controls.Button { Content = "Load Demo Showcase" };
                demoB.Click += async (_, _) => { _db.AddLibrary(FindDemoPath()!, "Demo Showcase", true); await RunScanAsync(false); };
                btns.Children.Add(demoB);
            }
            sp.Children.Add(btns);
            empty.Child = sp;
            root.Children.Add(empty);
            return root;
        }

        var hero = vis.Where(s => s.LastReadAt.HasValue || s.ReadPages > 0)
            .OrderByDescending(s => s.LastReadAt ?? 0)
            .FirstOrDefault();

        if (hero != null)
        {
            var card = MakeCard();
            var grid = new Grid();
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            var poster = new Border { Width = 118, Height = 168, CornerRadius = new CornerRadius(10), ClipToBounds = true, Background = new SolidColorBrush(GradientColorFor(hero.Title)) };
            var pImg = new System.Windows.Controls.Image { Stretch = Stretch.UniformToFill };
            var pFb = new System.Windows.Controls.TextBlock { Text = hero.Title, VerticalAlignment = VerticalAlignment.Center, TextAlignment = TextAlignment.Center, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(6) };
            var pg = new Grid();
            pg.Children.Add(pImg);
            pg.Children.Add(pFb);
            if (!string.IsNullOrEmpty(hero.CoverPath)) _ = LoadImageIntoAsync(pImg, pFb, () => ImageLoader.LoadFileAsync(hero.CoverPath, 420));
            poster.Child = pg;
            Grid.SetColumn(poster, 0);
            grid.Children.Add(poster);

            var info = new StackPanel { Margin = new Thickness(18, 2, 0, 0), VerticalAlignment = VerticalAlignment.Center };
            info.Children.Add(MakeBadge("CONTINUE READING", "#3B82F6", "#FFFFFF"));
            info.Children.Add(new System.Windows.Controls.TextBlock { Text = hero.Title, FontSize = 21, FontWeight = FontWeights.Bold, Margin = new Thickness(0, 6, 0, 2) });
            info.Children.Add(new System.Windows.Controls.TextBlock { Text = $"{hero.ReadChapterCount}/{hero.ChapterCount} chapters · {Math.Round(hero.ProgressFraction * 100)}% read", Foreground = Brushes.LightSlateGray, Margin = new Thickness(0, 0, 0, 12) });

            var btns = new StackPanel { Orientation = Orientation.Horizontal };
            if (hero.ResumeChapterId.HasValue)
            {
                var resBtn = new Wpf.Ui.Controls.Button { Content = "▶  Resume Reading", Appearance = ControlAppearance.Primary, Margin = new Thickness(0, 0, 8, 0) };
                resBtn.Click += (_, _) => OpenLocalReader(hero, hero.ResumeChapterId.Value, hero.ResumePage);
                btns.Children.Add(resBtn);
            }
            var detBtn = new Wpf.Ui.Controls.Button { Content = "View Series" };
            detBtn.Click += (_, _) => NavigateTo("detail", hero.Id);
            btns.Children.Add(detBtn);
            info.Children.Add(btns);

            Grid.SetColumn(info, 1);
            grid.Children.Add(info);
            card.Child = grid;
            root.Children.Add(card);
        }

        root.Children.Add(new System.Windows.Controls.TextBlock { Text = "Recently Added", FontSize = 16.5, FontWeight = FontWeights.SemiBold, Margin = new Thickness(0, 16, 0, 10) });
        var wrap = new WrapPanel();
        foreach (var s in vis.OrderByDescending(x => x.AddedAt).Take(12))
            wrap.Children.Add(BuildSeriesPosterCard(s));
        root.Children.Add(wrap);
        return root;
    }

    private UIElement BuildLocalLibraryView()
    {
        var root = new StackPanel();
        root.Children.Add(MakePageHeader("Library", $"{VisibleLocalSeries().Count} series indexed"));

        var filters = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 0, 0, 14) };
        var fmtBox = new ComboBox { Width = 120, Margin = new Thickness(0, 0, 8, 0) };
        foreach (var f in new[] { "all", "folder", "cbz", "cbr", "cb7", "pdf" }) fmtBox.Items.Add(f);
        fmtBox.SelectedItem = _libFormatFilter;
        fmtBox.SelectionChanged += (_, _) => { _libFormatFilter = fmtBox.SelectedItem?.ToString() ?? "all"; RenderCurrentView(); };
        filters.Children.Add(fmtBox);

        var sortBox = new ComboBox { Width = 130 };
        foreach (var s in new[] { "title", "recent", "chapters" }) sortBox.Items.Add(s);
        sortBox.SelectedItem = _libSort;
        sortBox.SelectionChanged += (_, _) => { _libSort = sortBox.SelectedItem?.ToString() ?? "title"; RenderCurrentView(); };
        filters.Children.Add(sortBox);
        root.Children.Add(filters);

        var q = _searchQuery.Trim().ToLowerInvariant();
        var filtered = VisibleLocalSeries().Where(s =>
            (string.IsNullOrEmpty(q) || s.Title.ToLowerInvariant().Contains(q) || s.Author.ToLowerInvariant().Contains(q)) &&
            (_libFormatFilter == "all" || s.Formats.Contains(_libFormatFilter))
        );
        filtered = _libSort switch
        {
            "recent" => filtered.OrderByDescending(s => s.AddedAt),
            "chapters" => filtered.OrderByDescending(s => s.ChapterCount),
            _ => filtered.OrderBy(s => s.SortTitle)
        };

        var wrap = new WrapPanel();
        foreach (var s in filtered) wrap.Children.Add(BuildSeriesPosterCard(s));
        root.Children.Add(wrap);
        return root;
    }

    private UIElement BuildCollectionsView()
    {
        var root = new StackPanel();
        root.Children.Add(MakePageHeader("Collections", "Group your local series into custom shelves"));

        var createRow = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 0, 0, 12) };
        var box = new Wpf.Ui.Controls.TextBox { Width = 240, PlaceholderText = "New collection name...", Margin = new Thickness(0, 0, 8, 0) };
        var btn = new Wpf.Ui.Controls.Button { Content = "Create", Appearance = ControlAppearance.Primary };
        btn.Click += (_, _) =>
        {
            if (!string.IsNullOrWhiteSpace(box.Text))
            {
                _db.CreateCollection(box.Text);
                RefreshData();
                RenderCurrentView();
            }
        };
        createRow.Children.Add(box);
        createRow.Children.Add(btn);
        root.Children.Add(createRow);

        var pills = new WrapPanel { Margin = new Thickness(0, 0, 0, 14) };
        foreach (var c in _collections)
        {
            var cb = new Wpf.Ui.Controls.Button
            {
                Content = $"{c.Name} ({c.SeriesCount})",
                Appearance = _selectedCollectionId == c.Id ? ControlAppearance.Primary : ControlAppearance.Secondary,
                Margin = new Thickness(0, 0, 8, 6)
            };
            cb.Click += (_, _) => { _selectedCollectionId = _selectedCollectionId == c.Id ? null : c.Id; RenderCurrentView(); };
            pills.Children.Add(cb);
        }
        root.Children.Add(pills);

        var wrap = new WrapPanel();
        var list = VisibleLocalSeries().Where(s => _selectedCollectionId.HasValue ? s.CollectionIds.Contains(_selectedCollectionId.Value) : s.CollectionIds.Count > 0);
        foreach (var s in list) wrap.Children.Add(BuildSeriesPosterCard(s));
        root.Children.Add(wrap);
        return root;
    }

    private UIElement BuildLocalFavoritesView()
    {
        var root = new StackPanel();
        root.Children.Add(MakePageHeader("Favorites", "Your starred local series"));
        var wrap = new WrapPanel();
        foreach (var s in VisibleLocalSeries().Where(x => x.IsFavorite)) wrap.Children.Add(BuildSeriesPosterCard(s));
        root.Children.Add(wrap);
        return root;
    }

    private UIElement BuildLocalBookmarksView()
    {
        var root = new StackPanel();
        root.Children.Add(MakePageHeader("Bookmarks", $"{_bookmarks.Count} saved pages"));
        foreach (var bm in _bookmarks)
        {
            var card = MakeCard();
            var row = new DockPanel();
            var jump = new Wpf.Ui.Controls.Button { Content = "▶ Jump to Page", Appearance = ControlAppearance.Primary, Margin = new Thickness(8, 0, 0, 0) };
            jump.Click += (_, _) =>
            {
                var s = _allSeries.FirstOrDefault(x => x.Id == bm.SeriesId);
                if (s != null) OpenLocalReader(s, bm.ChapterId, bm.PageIndex);
            };
            var del = new Wpf.Ui.Controls.Button { Content = "Remove", Margin = new Thickness(8, 0, 0, 0) };
            del.Click += (_, _) => { _db.RemoveBookmark(bm.Id); RefreshData(); RenderCurrentView(); };
            DockPanel.SetDock(del, Dock.Right);
            DockPanel.SetDock(jump, Dock.Right);
            row.Children.Add(del);
            row.Children.Add(jump);

            var info = new StackPanel();
            info.Children.Add(new System.Windows.Controls.TextBlock { Text = bm.SeriesTitle, FontWeight = FontWeights.SemiBold, FontSize = 14.5 });
            info.Children.Add(new System.Windows.Controls.TextBlock { Text = $"{bm.ChapterTitle} · Page {bm.PageIndex + 1}", Foreground = Brushes.LightSlateGray });
            row.Children.Add(info);
            card.Child = row;
            root.Children.Add(card);
        }
        return root;
    }

    private UIElement BuildLocalDetailView()
    {
        var s = _allSeries.FirstOrDefault(x => x.Id == _detailSeriesId);
        if (s == null) return BuildLocalLibraryView();

        var root = new StackPanel();
        var back = new Wpf.Ui.Controls.Button { Content = "← Back to Library", Margin = new Thickness(0, 0, 0, 12) };
        back.Click += (_, _) => NavigateTo("library");
        root.Children.Add(back);

        var hero = MakeCard();
        var grid = new Grid();
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

        var poster = new Border { Width = 170, Height = 244, CornerRadius = new CornerRadius(10), ClipToBounds = true, Background = new SolidColorBrush(GradientColorFor(s.Title)) };
        var pImg = new System.Windows.Controls.Image { Stretch = Stretch.UniformToFill };
        var pFb = new System.Windows.Controls.TextBlock { Text = s.Title, VerticalAlignment = VerticalAlignment.Center, TextAlignment = TextAlignment.Center, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(8) };
        var pg = new Grid(); pg.Children.Add(pImg); pg.Children.Add(pFb);
        if (!string.IsNullOrEmpty(s.CoverPath)) _ = LoadImageIntoAsync(pImg, pFb, () => ImageLoader.LoadFileAsync(s.CoverPath, 420));
        poster.Child = pg;
        Grid.SetColumn(poster, 0);
        grid.Children.Add(poster);

        var info = new StackPanel { Margin = new Thickness(20, 0, 0, 0) };
        info.Children.Add(new System.Windows.Controls.TextBlock { Text = s.Title, FontSize = 23, FontWeight = FontWeights.Bold });
        if (!string.IsNullOrEmpty(s.Author))
            info.Children.Add(new System.Windows.Controls.TextBlock { Text = s.Author, Foreground = Brushes.LightSlateGray, Margin = new Thickness(0, 2, 0, 8) });
        if (!string.IsNullOrEmpty(s.Synopsis))
            info.Children.Add(new System.Windows.Controls.TextBlock { Text = s.Synopsis, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 4, 0, 10) });

        var actions = new WrapPanel { Margin = new Thickness(0, 6, 0, 0) };
        if (s.ResumeChapterId.HasValue)
        {
            var play = new Wpf.Ui.Controls.Button { Content = "▶  Start / Continue Reading", Appearance = ControlAppearance.Primary, Margin = new Thickness(0, 0, 8, 6) };
            play.Click += (_, _) => OpenLocalReader(s, s.ResumeChapterId.Value, s.ResumePage);
            actions.Children.Add(play);
        }
        var fav = new Wpf.Ui.Controls.Button { Content = s.IsFavorite ? "♥ Favorited" : "♡ Favorite", Margin = new Thickness(0, 0, 8, 6) };
        fav.Click += (_, _) => { _db.ToggleFavorite(s.Id); RefreshData(); RenderCurrentView(); };
        actions.Children.Add(fav);

        var nsfw = new Wpf.Ui.Controls.Button { Content = s.IsNsfw ? "18+ NSFW" : "Mark NSFW", Margin = new Thickness(0, 0, 8, 6) };
        nsfw.Click += (_, _) => { _db.ToggleNsfw(s.Id); RefreshData(); RenderCurrentView(); };
        actions.Children.Add(nsfw);

        var fetch = new Wpf.Ui.Controls.Button { Content = "Fetch Online Info", Margin = new Thickness(0, 0, 8, 6) };
        fetch.Click += async (_, _) =>
        {
            ShowToast($"Fetching metadata for \"{s.Title}\"...");
            var meta = await _online.FetchMetadataForTitleAsync(s.Title);
            if (meta != null)
            {
                _db.UpdateSeriesMetadata(s.Id, s.Title, meta.Author, meta.Artist, meta.Synopsis, meta.Genres, meta.Status, meta.Year, meta.Rating, meta.IsNsfw);
                RefreshData();
                ShowToast("Metadata updated!");
                RenderCurrentView();
            }
            else ShowToast("No online match found");
        };
        actions.Children.Add(fetch);
        info.Children.Add(actions);

        Grid.SetColumn(info, 1);
        grid.Children.Add(info);
        hero.Child = grid;
        root.Children.Add(hero);

        var chs = _db.GetChaptersBySeries(s.Id);
        root.Children.Add(new System.Windows.Controls.TextBlock { Text = $"Chapters ({chs.Count})", FontSize = 16.5, FontWeight = FontWeights.SemiBold, Margin = new Thickness(0, 14, 0, 8) });
        foreach (var ch in chs)
        {
            var cCard = MakeCard();
            var crow = new DockPanel();
            var rBtn = new Wpf.Ui.Controls.Button { Content = "▶ Read", Appearance = ControlAppearance.Primary };
            rBtn.Click += (_, _) => OpenLocalReader(s, ch.Id, ch.CurrentPage);
            DockPanel.SetDock(rBtn, Dock.Right);
            crow.Children.Add(rBtn);

            var cInfo = new StackPanel();
            cInfo.Children.Add(new System.Windows.Controls.TextBlock { Text = ch.Title, FontWeight = FontWeights.SemiBold });
            cInfo.Children.Add(new System.Windows.Controls.TextBlock { Text = $"{ch.Format.ToUpperInvariant()} · {ch.PageCount} pages" + (ch.IsCompleted ? " · Completed" : ""), FontSize = 11.5, Foreground = Brushes.LightSlateGray });
            crow.Children.Add(cInfo);
            cCard.Child = crow;
            root.Children.Add(cCard);
        }
        return root;
    }

    // ==================== ONLINE VIEWS ====================

    private UIElement BuildOnlineHomeView()
    {
        var root = new StackPanel();
        root.Children.Add(MakePageHeader("Online Home", "AniList discovery & MangaDex reading"));

        if (!_homeLoadedAt.HasValue || (DateTime.UtcNow - _homeLoadedAt.Value).TotalMinutes >= 5 || _homeLoadedNsfw != _settings.ShowOnlineNsfw)
        {
            _ = LoadOnlineHomeAsync();
        }

        var hist = _onlineHistory.Where(h => _settings.ShowOnlineNsfw || !h.IsNsfw).ToList();
        if (hist.Count > 0)
        {
            var h = hist[0];
            var card = MakeCard();
            var row = new StackPanel { Orientation = Orientation.Horizontal };
            var info = new StackPanel();
            info.Children.Add(MakeBadge("CONTINUE ONLINE", "#3B82F6", "#FFFFFF"));
            info.Children.Add(new System.Windows.Controls.TextBlock { Text = h.Manga.Title, FontSize = 19, FontWeight = FontWeights.Bold, Margin = new Thickness(0, 6, 0, 2) });
            info.Children.Add(new System.Windows.Controls.TextBlock { Text = $"{h.ChapterLabel} · Page {h.PageIndex + 1}/{Math.Max(1, h.TotalPages)}", Foreground = Brushes.LightSlateGray, Margin = new Thickness(0, 0, 0, 10) });
            var res = new Wpf.Ui.Controls.Button { Content = "▶  Resume Reading", Appearance = ControlAppearance.Primary };
            res.Click += (_, _) => OpenOnlineReader(h.Manga, h.Chapter, h.Chapters, h.PageIndex);
            info.Children.Add(res);
            row.Children.Add(info);
            card.Child = row;
            root.Children.Add(card);
        }

        if (_homeTrending.Count > 0)
        {
            root.Children.Add(new System.Windows.Controls.TextBlock { Text = "Trending on AniList", FontSize = 16.5, FontWeight = FontWeights.SemiBold, Margin = new Thickness(0, 12, 0, 10) });
            var w1 = new WrapPanel();
            foreach (var it in _homeTrending) w1.Children.Add(BuildOnlinePosterCard(it));
            root.Children.Add(w1);
        }
        if (_homePopular.Count > 0)
        {
            root.Children.Add(new System.Windows.Controls.TextBlock { Text = "All-Time Popular", FontSize = 16.5, FontWeight = FontWeights.SemiBold, Margin = new Thickness(0, 12, 0, 10) });
            var w2 = new WrapPanel();
            foreach (var it in _homePopular) w2.Children.Add(BuildOnlinePosterCard(it));
            root.Children.Add(w2);
        }
        if (_homeLatest.Count > 0)
        {
            root.Children.Add(new System.Windows.Controls.TextBlock { Text = "Latest on MangaDex", FontSize = 16.5, FontWeight = FontWeights.SemiBold, Margin = new Thickness(0, 12, 0, 10) });
            var w3 = new WrapPanel();
            foreach (var it in _homeLatest) w3.Children.Add(BuildOnlinePosterCard(it));
            root.Children.Add(w3);
        }
        if (_homeTrending.Count == 0 && _homePopular.Count == 0)
        {
            root.Children.Add(new System.Windows.Controls.TextBlock { Text = "Loading AniList & MangaDex feeds...", Foreground = Brushes.LightSlateGray, Margin = new Thickness(0, 20, 0, 0) });
        }
        return root;
    }

    private async Task LoadOnlineHomeAsync()
    {
        try
        {
            bool nsfw = _settings.ShowOnlineNsfw;
            var t1 = _online.BrowseAsync("anilist", "trending", null, null, 1, 10, nsfw, _settings.OnlineLanguage);
            var t2 = _online.BrowseAsync("anilist", "popular", null, null, 1, 10, nsfw, _settings.OnlineLanguage);
            var t3 = _online.BrowseAsync("mangadex", "latest", null, null, 1, 10, nsfw, _settings.OnlineLanguage);
            await Task.WhenAll(t1, t2, t3);
            _homeTrending = t1.Result.Items;
            _homePopular = t2.Result.Items;
            _homeLatest = t3.Result.Items;
            _homeLoadedAt = DateTime.UtcNow;
            _homeLoadedNsfw = nsfw;
            if (_settings.AppMode == "online" && _onlineRoute == "home") RenderCurrentView();
        }
        catch { }
    }

    private UIElement BuildOnlineBrowseView()
    {
        if (_browseItems.Count == 0) _ = FetchOnlineBrowseAsync(1, false);

        var root = new StackPanel();
        root.Children.Add(MakePageHeader("Browse Online", "Search AniList & MangaDex"));

        var bar = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 0, 0, 14) };
        var srcBox = new ComboBox { Width = 120, Margin = new Thickness(0, 0, 8, 0) };
        srcBox.Items.Add("anilist"); srcBox.Items.Add("mangadex");
        srcBox.SelectedItem = _browseSource;
        srcBox.SelectionChanged += (_, _) => { _browseSource = srcBox.SelectedItem?.ToString() ?? "anilist"; _ = FetchOnlineBrowseAsync(1, false); };
        bar.Children.Add(srcBox);

        var sortBox = new ComboBox { Width = 120, Margin = new Thickness(0, 0, 8, 0) };
        foreach (var s in new[] { "trending", "popular", "top_rated", "latest" }) sortBox.Items.Add(s);
        sortBox.SelectedItem = _browseSort;
        sortBox.SelectionChanged += (_, _) => { _browseSort = sortBox.SelectedItem?.ToString() ?? "trending"; _ = FetchOnlineBrowseAsync(1, false); };
        bar.Children.Add(sortBox);

        var gBox = new ComboBox { Width = 140, Margin = new Thickness(0, 0, 8, 0) };
        gBox.Items.Add("all");
        foreach (var g in OnlineService.AniListGenres) gBox.Items.Add(g);
        gBox.SelectedItem = _browseGenre;
        gBox.SelectionChanged += (_, _) => { _browseGenre = gBox.SelectedItem?.ToString() ?? "all"; _ = FetchOnlineBrowseAsync(1, false); };
        bar.Children.Add(gBox);
        root.Children.Add(bar);

        var wrap = new WrapPanel();
        foreach (var it in _browseItems) wrap.Children.Add(BuildOnlinePosterCard(it));
        root.Children.Add(wrap);

        if (_browseHasNext)
        {
            var more = new Wpf.Ui.Controls.Button { Content = "Load More", HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0, 12, 0, 0) };
            more.Click += (_, _) => _ = FetchOnlineBrowseAsync(_browsePage + 1, true);
            root.Children.Add(more);
        }
        return root;
    }

    private async Task FetchOnlineBrowseAsync(int page, bool append)
    {
        try
        {
            var (items, hasNext) = await _online.BrowseAsync(_browseSource, _browseSort, _searchQuery, _browseGenre, page, 20, _settings.ShowOnlineNsfw, _settings.OnlineLanguage);
            _browseItems = append ? _browseItems.Concat(items).ToList() : items;
            _browsePage = page;
            _browseHasNext = hasNext;
            if (_settings.AppMode == "online" && _onlineRoute == "browse") RenderCurrentView();
        }
        catch (Exception ex) { ShowToast($"Online error: {ex.Message}"); }
    }

    private UIElement BuildOnlineFavoritesView()
    {
        var root = new StackPanel();
        root.Children.Add(MakePageHeader("Online Favorites", "Your starred online titles"));
        var wrap = new WrapPanel();
        foreach (var f in _onlineFavs.Where(x => _settings.ShowOnlineNsfw || !x.IsNsfw))
            wrap.Children.Add(BuildOnlinePosterCard(f.Item));
        root.Children.Add(wrap);
        return root;
    }

    private UIElement BuildOnlineBookmarksView()
    {
        var root = new StackPanel();
        root.Children.Add(MakePageHeader("Online Bookmarks", "Jump directly back to saved online pages"));
        foreach (var bm in _onlineBookmarks.Where(x => _settings.ShowOnlineNsfw || !x.IsNsfw))
        {
            var card = MakeCard();
            var row = new DockPanel();
            var jump = new Wpf.Ui.Controls.Button { Content = "▶ Jump to Page", Appearance = ControlAppearance.Primary, Margin = new Thickness(8, 0, 0, 0) };
            jump.Click += (_, _) => OpenOnlineReader(bm.Manga, bm.Chapter, bm.Chapters, bm.PageIndex);
            var del = new Wpf.Ui.Controls.Button { Content = "Remove", Margin = new Thickness(8, 0, 0, 0) };
            del.Click += (_, _) => { _db.RemoveOnlineBookmark(bm.Id); RefreshData(); RenderCurrentView(); };
            DockPanel.SetDock(del, Dock.Right);
            DockPanel.SetDock(jump, Dock.Right);
            row.Children.Add(del);
            row.Children.Add(jump);

            var info = new StackPanel();
            info.Children.Add(new System.Windows.Controls.TextBlock { Text = bm.Manga.Title, FontWeight = FontWeights.SemiBold, FontSize = 14.5 });
            info.Children.Add(new System.Windows.Controls.TextBlock { Text = $"{bm.ChapterLabel} · Page {bm.PageIndex + 1}", Foreground = Brushes.LightSlateGray });
            row.Children.Add(info);
            card.Child = row;
            root.Children.Add(card);
        }
        return root;
    }

    private async void OpenOnlineDetail(OnlineMangaItem item)
    {
        _onlineDetailItem = item;
        _onlineDetail = null;
        NavigateTo("detail");
        _onlineDetail = await _online.GetDetailAsync(item, _settings.ShowOnlineNsfw);
        _onlineDetailLang = _onlineDetail.AvailableLanguages.Contains("en") ? "en" : "all";
        if (_settings.AppMode == "online" && _onlineRoute == "detail") RenderCurrentView();
    }

    private UIElement BuildOnlineDetailView()
    {
        if (_onlineDetailItem == null) return BuildOnlineBrowseView();
        var item = _onlineDetailItem;
        var root = new StackPanel();
        var back = new Wpf.Ui.Controls.Button { Content = "← Back", Margin = new Thickness(0, 0, 0, 12) };
        back.Click += (_, _) => NavigateTo("browse");
        root.Children.Add(back);

        var hero = MakeCard();
        var grid = new Grid();
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

        var poster = new Border { Width = 170, Height = 244, CornerRadius = new CornerRadius(10), ClipToBounds = true, Background = new SolidColorBrush(GradientColorFor(item.Title)) };
        var pImg = new System.Windows.Controls.Image { Stretch = Stretch.UniformToFill };
        var pFb = new System.Windows.Controls.TextBlock { Text = item.Title, VerticalAlignment = VerticalAlignment.Center, TextAlignment = TextAlignment.Center, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(8) };
        var pg = new Grid(); pg.Children.Add(pImg); pg.Children.Add(pFb);
        if (!string.IsNullOrEmpty(item.CoverUrl)) _ = LoadImageIntoAsync(pImg, pFb, () => ImageLoader.LoadUrlAsync(item.CoverUrl, 420));
        poster.Child = pg;
        Grid.SetColumn(poster, 0);
        grid.Children.Add(poster);

        var info = new StackPanel { Margin = new Thickness(20, 0, 0, 0) };
        info.Children.Add(new System.Windows.Controls.TextBlock { Text = item.Title, FontSize = 23, FontWeight = FontWeights.Bold });
        if (!string.IsNullOrEmpty(item.Synopsis))
            info.Children.Add(new System.Windows.Controls.TextBlock { Text = item.Synopsis, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 8, 0, 10) });

        var filteredChs = _onlineDetail?.Chapters.Where(c => _onlineDetailLang == "all" || c.Language == _onlineDetailLang).ToList() ?? new();
        var actions = new StackPanel { Orientation = Orientation.Horizontal };
        if (filteredChs.Count > 0)
        {
            var play = new Wpf.Ui.Controls.Button { Content = "▶  Start Reading", Appearance = ControlAppearance.Primary, Margin = new Thickness(0, 0, 8, 0) };
            play.Click += (_, _) => OpenOnlineReader(item, filteredChs[0], filteredChs, 0);
            actions.Children.Add(play);
        }
        bool isFav = _onlineFavs.Any(f => f.ItemKey == item.Key);
        var fav = new Wpf.Ui.Controls.Button { Content = isFav ? "♥ Favorited" : "♡ Favorite" };
        fav.Click += (_, _) => { _db.ToggleOnlineFavorite(item); RefreshData(); RenderCurrentView(); };
        actions.Children.Add(fav);
        info.Children.Add(actions);

        Grid.SetColumn(info, 1);
        grid.Children.Add(info);
        hero.Child = grid;
        root.Children.Add(hero);

        if (_onlineDetail == null)
        {
            root.Children.Add(new System.Windows.Controls.TextBlock { Text = "Loading MangaDex chapters...", Foreground = Brushes.LightSlateGray, Margin = new Thickness(0, 14, 0, 0) });
            return root;
        }

        foreach (var ch in filteredChs)
        {
            var cCard = MakeCard();
            var crow = new DockPanel();
            var dl = new Wpf.Ui.Controls.Button { Content = "⬇ Save .cbz", Margin = new Thickness(8, 0, 0, 0) };
            dl.Click += async (_, _) =>
            {
                ShowToast($"Downloading {ch.DisplayLabel}...");
                try
                {
                    var (_, count) = await _online.DownloadChapterToCbzAsync(_downloadsDir, item, ch);
                    ShowToast($"Saved ({count} pages) as .cbz");
                }
                catch (Exception ex) { ShowToast($"Download failed: {ex.Message}"); }
            };
            var rd = new Wpf.Ui.Controls.Button { Content = "▶ Read", Appearance = ControlAppearance.Primary };
            rd.Click += (_, _) => OpenOnlineReader(item, ch, filteredChs, 0);
            DockPanel.SetDock(dl, Dock.Right);
            DockPanel.SetDock(rd, Dock.Right);
            crow.Children.Add(dl);
            crow.Children.Add(rd);
            crow.Children.Add(new System.Windows.Controls.TextBlock { Text = $"{ch.DisplayLabel} ({ch.Language.ToUpperInvariant()} · {ch.Pages}p)", VerticalAlignment = VerticalAlignment.Center });
            cCard.Child = crow;
            root.Children.Add(cCard);
        }
        return root;
    }

    private UIElement BuildSettingsView()
    {
        var root = new StackPanel { MaxWidth = 860, HorizontalAlignment = HorizontalAlignment.Left };
        root.Children.Add(MakePageHeader("Settings", "Personalize Tankō’s native Windows 11 appearance, folders, and info"));

        var about = MakeCard();
        var grid = new Grid();
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var ico = new System.Windows.Controls.Image { Source = new BitmapImage(new Uri("pack://application:,,,/resources/icon.png")), Width = 54, Height = 54, Margin = new Thickness(0, 0, 14, 0) };
        Grid.SetColumn(ico, 0);
        grid.Children.Add(ico);

        var info = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        info.Children.Add(new System.Windows.Controls.TextBlock { Text = "Tankō v4.0.0 (Native Windows WPF)", FontSize = 16, FontWeight = FontWeights.Bold });
        info.Children.Add(new System.Windows.Controls.TextBlock { Text = "100% Native Windows 11 Fluent Manga & Comic Reader · Zero Browser / Zero WebView2", Foreground = Brushes.LightSlateGray, Margin = new Thickness(0, 2, 0, 4) });
        info.Children.Add(new System.Windows.Controls.TextBlock { Text = "Created by rgxjapan (kawaiisenpai) · MIT License · © 2026 rgxjapan", Foreground = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#60A5FA")), FontWeight = FontWeights.SemiBold });
        Grid.SetColumn(info, 1);
        grid.Children.Add(info);

        var ghBtn = new Wpf.Ui.Controls.Button { Content = "GitHub (@rgxjapan)", VerticalAlignment = VerticalAlignment.Center };
        ghBtn.Click += (_, _) => Process.Start(new ProcessStartInfo("https://github.com/rgxjapan") { UseShellExecute = true });
        Grid.SetColumn(ghBtn, 2);
        grid.Children.Add(ghBtn);

        about.Child = grid;
        root.Children.Add(about);
        return root;
    }

    // ==================== HELPERS & EVENTS ====================

    private static StackPanel MakePageHeader(string title, string sub)
    {
        var sp = new StackPanel { Margin = new Thickness(0, 0, 0, 16) };
        sp.Children.Add(new System.Windows.Controls.TextBlock { Text = title, FontSize = 25, FontWeight = FontWeights.Bold });
        sp.Children.Add(new System.Windows.Controls.TextBlock { Text = sub, FontSize = 13, Foreground = Brushes.LightSlateGray, Margin = new Thickness(0, 2, 0, 0) });
        return sp;
    }

    private static Border MakeCard() => new()
    {
        Background = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#181D29")),
        BorderBrush = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#1AFFFFFF")),
        BorderThickness = new Thickness(1),
        CornerRadius = new CornerRadius(12),
        Padding = new Thickness(16),
        Margin = new Thickness(0, 0, 0, 10)
    };

    private void OpenLocalReader(Series s, long chapterId, int page)
    {
        var chs = _db.GetChaptersBySeries(s.Id);
        var ch = chs.FirstOrDefault(c => c.Id == chapterId);
        if (ch == null) return;
        var rw = new ReaderWindow(_db, _online, s, ch, chs, page) { Owner = this };
        rw.OnReaderClosed = () => { RefreshData(); RenderCurrentView(); };
        rw.Show();
    }

    private void OpenOnlineReader(OnlineMangaItem manga, OnlineChapter ch, List<OnlineChapter> chapters, int page)
    {
        var rw = new ReaderWindow(_db, _online, manga, ch, chapters, page) { Owner = this };
        rw.OnReaderClosed = () => { RefreshData(); RenderCurrentView(); };
        rw.Show();
    }

    private async Task RunScanAsync(bool forceCovers)
    {
        ScanStatusText.Visibility = Visibility.Visible;
        await _scanner.ScanAllAsync(forceCovers, msg => Dispatcher.Invoke(() => ScanStatusText.Text = msg));
        ScanStatusText.Visibility = Visibility.Collapsed;
        RefreshData();
        RenderCurrentView();
    }

    private void BackBtn_Click(object sender, RoutedEventArgs e)
    {
        if (_history.Count == 0) return;
        var prev = _history.Pop();
        _settings.AppMode = prev.Mode;
        _db.SaveSettings(_settings);
        if (prev.Mode == "online") _onlineRoute = prev.Route;
        else { _localRoute = prev.Route; _detailSeriesId = prev.SeriesId; }
        RenderCurrentView();
    }

    private void ToggleSidebar_Click(object sender, RoutedEventArgs e) =>
        SidebarCol.Width = SidebarCol.Width.Value > 0 ? new GridLength(0) : new GridLength(216);

    private void ModeLocalBtn_Click(object sender, RoutedEventArgs e) { _settings.AppMode = "local"; _db.SaveSettings(_settings); RenderCurrentView(); }
    private void ModeOnlineBtn_Click(object sender, RoutedEventArgs e) { _settings.AppMode = "online"; _db.SaveSettings(_settings); RenderCurrentView(); }

    private async void AddFolder_Click(object sender, RoutedEventArgs e)
    {
        var dlg = new OpenFolderDialog { Title = "Select Manga / Comic Library Folder" };
        if (dlg.ShowDialog() == true)
        {
            _db.AddLibrary(dlg.FolderName);
            await RunScanAsync(false);
        }
    }

    private async void Rescan_Click(object sender, RoutedEventArgs e) => await RunScanAsync(false);

    private void NsfwToggle_Click(object sender, RoutedEventArgs e)
    {
        if (_settings.AppMode == "online") _settings.ShowOnlineNsfw = !_settings.ShowOnlineNsfw;
        else _settings.ShowNsfw = !_settings.ShowNsfw;
        _db.SaveSettings(_settings);
        RenderCurrentView();
    }

    private void ThemeToggle_Click(object sender, RoutedEventArgs e)
    {
        _settings.Theme = _settings.Theme == "dark" ? "light" : "dark";
        _db.SaveSettings(_settings);
        ApplyTheme();
        RenderCurrentView();
    }

    private void NavSettings_Click(object sender, RoutedEventArgs e) => NavigateTo("settings");

    private void SearchBox_TextChanged(object sender, TextChangedEventArgs e)
    {
        _searchQuery = SearchBox.Text ?? "";
        if (_settings.AppMode == "local" && !string.IsNullOrWhiteSpace(_searchQuery))
        {
            _localRoute = "library";
            RenderCurrentView();
        }
    }

    private void SearchBox_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter && _settings.AppMode == "online")
        {
            _onlineRoute = "browse";
            _ = FetchOnlineBrowseAsync(1, false);
            RenderCurrentView();
        }
    }
}
