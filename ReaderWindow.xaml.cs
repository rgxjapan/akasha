using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Tanko.Models;
using Tanko.Services;

namespace Tanko;

public partial class ReaderWindow : Window
{
    private readonly DatabaseService _db;
    private readonly OnlineService _online;
    private readonly bool _isOnline;

    // Local
    private Series? _localSeries;
    private Chapter? _localChapter;
    private List<Chapter> _localChapters = new();
    private List<string> _localPages = new();

    // Online
    private OnlineMangaItem? _onlineManga;
    private OnlineChapter? _onlineChapter;
    private List<OnlineChapter> _onlineChapters = new();
    private List<string> _onlinePageUrls = new();

    private int _totalPages;
    private int _pageIndex;
    private string _mode = "single";
    private string _dir = "rtl";
    private double _zoom = 1.0;
    private bool _hudVisible = true;
    private bool _isFullscreen;
    private bool _updatingSlider;

    public Action? OnReaderClosed { get; set; }

    public ReaderWindow(DatabaseService db, OnlineService online, Series series, Chapter chapter, List<Chapter> chapters, int initialPage)
    {
        InitializeComponent();
        _db = db;
        _online = online;
        _isOnline = false;
        _localSeries = series;
        _localChapter = chapter;
        _localChapters = chapters;
        _mode = series.ReadingMode ?? db.GetSettings().DefaultReadingMode;
        _dir = series.ReadingDirection ?? db.GetSettings().DefaultDirection;
        LoadLocalChapter(chapter, initialPage);
    }

    public ReaderWindow(DatabaseService db, OnlineService online, OnlineMangaItem manga, OnlineChapter chapter, List<OnlineChapter> chapters, int initialPage)
    {
        InitializeComponent();
        _db = db;
        _online = online;
        _isOnline = true;
        _onlineManga = manga;
        _onlineChapter = chapter;
        _onlineChapters = chapters;
        _mode = manga.FormatLabel is "Manhwa" or "Manhua" ? "webtoon" : db.GetSettings().DefaultReadingMode;
        _dir = manga.FormatLabel == "Manga" ? "rtl" : "ltr";
        _ = LoadOnlineChapterAsync(chapter, initialPage);
    }

    private void LoadLocalChapter(Chapter ch, int initialPage)
    {
        _localChapter = ch;
        ReaderTitle.Text = _localSeries?.Title ?? "";
        ReaderSubTitle.Text = ch.Title;
        var info = ArchiveService.ListPages(ch.Format, ch.Path);
        _localPages = info.Pages;
        _totalPages = _localPages.Count;
        _pageIndex = Math.Clamp(initialPage, 0, Math.Max(0, _totalPages - 1));
        SetupChapterDrawer();
        UpdateControls();
        _ = RenderCurrentAsync();
    }

    private async Task LoadOnlineChapterAsync(OnlineChapter ch, int initialPage)
    {
        _onlineChapter = ch;
        ReaderTitle.Text = _onlineManga?.Title ?? "";
        ReaderSubTitle.Text = ch.DisplayLabel;
        LoadingPanel.Visibility = Visibility.Visible;
        try
        {
            _onlinePageUrls = await _online.GetChapterPageUrlsAsync(ch.Id);
            _totalPages = _onlinePageUrls.Count;
            _pageIndex = Math.Clamp(initialPage, 0, Math.Max(0, _totalPages - 1));
            SetupChapterDrawer();
            UpdateControls();
            await RenderCurrentAsync();
        }
        catch (Exception ex)
        {
            MessageBox.Show($"Failed to load chapter: {ex.Message}", "Tankō Reader");
        }
        finally
        {
            LoadingPanel.Visibility = Visibility.Collapsed;
        }
    }

    private void SetupChapterDrawer()
    {
        ChaptersDrawerPanel.Children.Clear();
        if (_isOnline)
        {
            foreach (var ch in _onlineChapters)
            {
                var btn = new Wpf.Ui.Controls.Button
                {
                    Content = ch.DisplayLabel,
                    HorizontalAlignment = HorizontalAlignment.Stretch,
                    HorizontalContentAlignment = HorizontalAlignment.Left,
                    Margin = new Thickness(0, 0, 0, 4),
                    Appearance = ch.Id == _onlineChapter?.Id ? Wpf.Ui.Controls.ControlAppearance.Primary : Wpf.Ui.Controls.ControlAppearance.Secondary,
                };
                btn.Click += async (_, _) => await LoadOnlineChapterAsync(ch, 0);
                ChaptersDrawerPanel.Children.Add(btn);
            }
        }
        else
        {
            foreach (var ch in _localChapters)
            {
                var btn = new Wpf.Ui.Controls.Button
                {
                    Content = ch.Title,
                    HorizontalAlignment = HorizontalAlignment.Stretch,
                    HorizontalContentAlignment = HorizontalAlignment.Left,
                    Margin = new Thickness(0, 0, 0, 4),
                    Appearance = ch.Id == _localChapter?.Id ? Wpf.Ui.Controls.ControlAppearance.Primary : Wpf.Ui.Controls.ControlAppearance.Secondary,
                };
                btn.Click += (_, _) => LoadLocalChapter(ch, 0);
                ChaptersDrawerPanel.Children.Add(btn);
            }
        }
    }

    private void UpdateControls()
    {
        DirBtn.Content = _dir.ToUpperInvariant();
        ModeSingleBtn.Appearance = _mode == "single" ? Wpf.Ui.Controls.ControlAppearance.Primary : Wpf.Ui.Controls.ControlAppearance.Secondary;
        ModeDoubleBtn.Appearance = _mode == "double" ? Wpf.Ui.Controls.ControlAppearance.Primary : Wpf.Ui.Controls.ControlAppearance.Secondary;
        ModeWebtoonBtn.Appearance = _mode == "webtoon" ? Wpf.Ui.Controls.ControlAppearance.Primary : Wpf.Ui.Controls.ControlAppearance.Secondary;

        SingleDoubleStage.Visibility = _mode == "webtoon" ? Visibility.Collapsed : Visibility.Visible;
        WebtoonScroll.Visibility = _mode == "webtoon" ? Visibility.Visible : Visibility.Collapsed;

        _updatingSlider = true;
        PageSlider.Maximum = Math.Max(0, _totalPages - 1);
        PageSlider.Value = _pageIndex;
        _updatingSlider = false;
        PageCounterText.Text = _totalPages > 0 ? $"{_pageIndex + 1} / {_totalPages}" : "0 / 0";
        ZoomText.Text = $"{Math.Round(_zoom * 100)}%";
    }

    private Task<BitmapImage?> FetchPageAsync(int idx)
    {
        if (idx < 0 || idx >= _totalPages) return Task.FromResult<BitmapImage?>(null);
        if (_isOnline)
            return ImageLoader.LoadUrlAsync(_onlinePageUrls[idx], null);
        return ImageLoader.LoadArchivePageAsync(_localChapter!.Format, _localChapter.Path, _localPages[idx], idx);
    }

    private async Task RenderCurrentAsync()
    {
        UpdateControls();
        SaveProgress();
        if (_totalPages == 0) return;

        if (_mode == "webtoon")
        {
            WebtoonPanel.Children.Clear();
            int start = Math.Max(0, _pageIndex - 1);
            int end = Math.Min(_totalPages, _pageIndex + 10);
            for (int i = start; i < end; i++)
            {
                var img = new Image
                {
                    MaxWidth = 920 * _zoom,
                    Stretch = Stretch.Uniform,
                    Margin = new Thickness(0, 0, 0, 6),
                };
                RenderOptions.SetBitmapScalingMode(img, BitmapScalingMode.HighQuality);
                WebtoonPanel.Children.Add(img);
                var bmp = await FetchPageAsync(i);
                if (bmp != null) img.Source = bmp;
            }
            return;
        }

        LoadingPanel.Visibility = Visibility.Visible;
        var bmpA = await FetchPageAsync(_pageIndex);
        BitmapImage? bmpB = null;
        if (_mode == "double" && _pageIndex > 0 && _pageIndex + 1 < _totalPages)
            bmpB = await FetchPageAsync(_pageIndex + 1);
        LoadingPanel.Visibility = Visibility.Collapsed;

        if (_mode == "double" && bmpB != null)
        {
            PageImgB.Visibility = Visibility.Visible;
            if (_dir == "rtl")
            {
                PageImgA.Source = bmpB;
                PageImgB.Source = bmpA;
            }
            else
            {
                PageImgA.Source = bmpA;
                PageImgB.Source = bmpB;
            }
        }
        else
        {
            PageImgB.Visibility = Visibility.Collapsed;
            PageImgA.Source = bmpA;
        }

        SpreadPanel.LayoutTransform = new ScaleTransform(_zoom, _zoom);
        // Preload next 2 pages
        _ = FetchPageAsync(_pageIndex + 1);
        _ = FetchPageAsync(_pageIndex + 2);
    }

    private void SaveProgress()
    {
        if (_totalPages == 0) return;
        if (_isOnline && _onlineManga != null && _onlineChapter != null)
        {
            _db.SaveOnlineHistory(_onlineManga, _onlineChapter, _onlineChapters, _onlineChapter.DisplayLabel, _pageIndex, _totalPages);
        }
        else if (_localChapter != null)
        {
            double frac = _totalPages > 1 ? (double)_pageIndex / (_totalPages - 1) : 1.0;
            _db.SaveReadingProgress(_localChapter.Id, _pageIndex, frac, _pageIndex >= _totalPages - 1);
        }
    }

    private void GoNext()
    {
        int step = _mode == "double" && _pageIndex > 0 ? 2 : 1;
        if (_pageIndex + step < _totalPages)
        {
            _pageIndex += step;
            _ = RenderCurrentAsync();
        }
    }

    private void GoPrev()
    {
        int step = _mode == "double" && _pageIndex > 1 ? 2 : 1;
        if (_pageIndex > 0)
        {
            _pageIndex = Math.Max(0, _pageIndex - step);
            _ = RenderCurrentAsync();
        }
    }

    private void Stage_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        var pos = e.GetPosition(SingleDoubleStage);
        double rel = pos.X / Math.Max(1.0, SingleDoubleStage.ActualWidth);
        if (rel < 0.28)
        {
            if (_dir == "rtl") GoNext(); else GoPrev();
        }
        else if (rel > 0.72)
        {
            if (_dir == "rtl") GoPrev(); else GoNext();
        }
        else
        {
            _hudVisible = !_hudVisible;
            var vis = _hudVisible ? Visibility.Visible : Visibility.Collapsed;
            TopHud.Visibility = vis;
            BottomHud.Visibility = vis;
        }
    }

    private void Stage_MouseWheel(object sender, MouseWheelEventArgs e)
    {
        if (Keyboard.Modifiers.HasFlag(ModifierKeys.Control))
        {
            _zoom = Math.Clamp(_zoom + (e.Delta > 0 ? 0.15 : -0.15), 0.5, 4.0);
            SpreadPanel.LayoutTransform = new ScaleTransform(_zoom, _zoom);
            ZoomText.Text = $"{Math.Round(_zoom * 100)}%";
            e.Handled = true;
        }
    }

    private void Window_KeyDown(object sender, KeyEventArgs e)
    {
        switch (e.Key)
        {
            case Key.Escape:
                if (ChaptersDrawer.Visibility == Visibility.Visible) ChaptersDrawer.Visibility = Visibility.Collapsed;
                else Close();
                break;
            case Key.Right or Key.D:
                if (_dir == "rtl") GoPrev(); else GoNext();
                break;
            case Key.Left or Key.A:
                if (_dir == "rtl") GoNext(); else GoPrev();
                break;
            case Key.Space:
                if (Keyboard.Modifiers.HasFlag(ModifierKeys.Shift)) GoPrev(); else GoNext();
                break;
            case Key.Home:
                _pageIndex = 0; _ = RenderCurrentAsync(); break;
            case Key.End:
                _pageIndex = Math.Max(0, _totalPages - 1); _ = RenderCurrentAsync(); break;
            case Key.D1: _mode = "single"; _ = RenderCurrentAsync(); break;
            case Key.D2: _mode = "double"; _ = RenderCurrentAsync(); break;
            case Key.D3: _mode = "webtoon"; _ = RenderCurrentAsync(); break;
            case Key.R:
                _dir = _dir == "rtl" ? "ltr" : "rtl"; _ = RenderCurrentAsync(); break;
            case Key.H:
                _hudVisible = !_hudVisible;
                TopHud.Visibility = BottomHud.Visibility = _hudVisible ? Visibility.Visible : Visibility.Collapsed;
                break;
            case Key.C:
                ChaptersDrawer.Visibility = ChaptersDrawer.Visibility == Visibility.Visible ? Visibility.Collapsed : Visibility.Visible;
                break;
            case Key.B:
                Bookmark_Click(sender, e);
                break;
            case Key.F or Key.F11:
                Fullscreen_Click(sender, e);
                break;
        }
    }

    private void Bookmark_Click(object sender, RoutedEventArgs e)
    {
        if (_totalPages == 0) return;
        if (_isOnline && _onlineManga != null && _onlineChapter != null)
        {
            var url = _pageIndex < _onlinePageUrls.Count ? _onlinePageUrls[_pageIndex] : null;
            _db.AddOnlineBookmark(_onlineManga, _onlineChapter, _onlineChapters, _onlineChapter.DisplayLabel, _pageIndex, url);
            MessageBox.Show($"Bookmarked {_onlineChapter.DisplayLabel} · Page {_pageIndex + 1}", "Tankō");
        }
        else if (_localSeries != null && _localChapter != null)
        {
            _db.AddBookmark(_localSeries.Id, _localChapter.Id, _pageIndex);
            MessageBox.Show($"Bookmarked Page {_pageIndex + 1}", "Tankō");
        }
    }

    private void PageSlider_ValueChanged(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        if (_updatingSlider) return;
        int idx = (int)e.NewValue;
        if (idx != _pageIndex)
        {
            _pageIndex = idx;
            _ = RenderCurrentAsync();
        }
    }

    private void ModeSingle_Click(object sender, RoutedEventArgs e) { _mode = "single"; _ = RenderCurrentAsync(); }
    private void ModeDouble_Click(object sender, RoutedEventArgs e) { _mode = "double"; _ = RenderCurrentAsync(); }
    private void ModeWebtoon_Click(object sender, RoutedEventArgs e) { _mode = "webtoon"; _ = RenderCurrentAsync(); }
    private void ToggleDir_Click(object sender, RoutedEventArgs e) { _dir = _dir == "rtl" ? "ltr" : "rtl"; _ = RenderCurrentAsync(); }
    private void ToggleChaptersDrawer_Click(object sender, RoutedEventArgs e) =>
        ChaptersDrawer.Visibility = ChaptersDrawer.Visibility == Visibility.Visible ? Visibility.Collapsed : Visibility.Visible;

    private void ZoomIn_Click(object sender, RoutedEventArgs e)
    {
        _zoom = Math.Min(4.0, _zoom + 0.2);
        SpreadPanel.LayoutTransform = new ScaleTransform(_zoom, _zoom);
        ZoomText.Text = $"{Math.Round(_zoom * 100)}%";
    }

    private void ZoomOut_Click(object sender, RoutedEventArgs e)
    {
        _zoom = Math.Max(0.5, _zoom - 0.2);
        SpreadPanel.LayoutTransform = new ScaleTransform(_zoom, _zoom);
        ZoomText.Text = $"{Math.Round(_zoom * 100)}%";
    }

    private void Fullscreen_Click(object sender, RoutedEventArgs e)
    {
        _isFullscreen = !_isFullscreen;
        if (_isFullscreen)
        {
            WindowStyle = WindowStyle.None;
            WindowState = WindowState.Maximized;
        }
        else
        {
            WindowStyle = WindowStyle.SingleBorderWindow;
            WindowState = WindowState.Normal;
        }
    }

    private void Close_Click(object sender, RoutedEventArgs e) => Close();

    protected override void OnClosed(EventArgs e)
    {
        SaveProgress();
        OnReaderClosed?.Invoke();
        base.OnClosed(e);
    }
}
