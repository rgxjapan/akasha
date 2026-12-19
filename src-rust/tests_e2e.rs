use crate::archive::{list_chapter_pages, read_chapter_page};
use crate::cache::CacheManager;
use crate::db::TankoDb;
use crate::models::{AddBookmarkInput, OnlineBrowseParams, OnlineHistoryInput, SaveProgressInput};
use crate::online::browse_online;
use crate::pdf::{pdf_page_count, render_pdf_page_jpeg};
use crate::scanner::scan_all_libraries_sync;
use std::path::PathBuf;
use std::time::Duration;

#[test]
fn e2e_demo_library_archives_pdf_and_sqlite() {
    let temp = std::env::temp_dir().join(format!(
        "tanko_e2e_{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let db = TankoDb::open(&temp).expect("open db");
    let cache = CacheManager::new(&temp);

    let demo = PathBuf::from("demo-library");
    assert!(demo.exists(), "demo-library must exist");

    db.add_library(&demo.to_string_lossy(), Some("Demo"), true)
        .expect("add demo lib");
    scan_all_libraries_sync(None, &db, &cache, false);

    let series = db.get_all_series();
    assert_eq!(series.len(), 4, "Expected 4 demo series, got {}", series.len());

    for s in &series {
        let chs = db.get_chapters_by_series(s.id);
        assert!(!chs.is_empty(), "Series {} has no chapters", s.title);
        let ch = &chs[0];
        if ch.format == "pdf" {
            let cnt = pdf_page_count(std::path::Path::new(&ch.path));
            assert!(cnt > 0, "PDF page count should be > 0");
            let jpg = render_pdf_page_jpeg(std::path::Path::new(&ch.path), 0, 600);
            assert!(jpg.is_some_and(|b| !b.is_empty()), "PDF page 0 should render");
        } else {
            let info = list_chapter_pages(&ch.format, &ch.path);
            assert!(!info.pages.is_empty(), "Chapter {} has 0 pages", ch.title);
            let bytes = read_chapter_page(&ch.format, &ch.path, &info.pages[0]);
            assert!(
                bytes.is_some_and(|b| !b.is_empty()),
                "Failed reading page 0 of {} ({})",
                ch.title,
                ch.format
            );
        }
    }

    // Test favorites, bookmarks, progress, and online persistence
    let first = &series[0];
    let chs = db.get_chapters_by_series(first.id);
    let fav = db.toggle_favorite(first.id).unwrap();
    assert!(fav.is_favorite);

    db.save_reading_progress(&SaveProgressInput {
        chapter_id: chs[0].id,
        current_page: 2,
        scroll_progress: Some(0.5),
        is_completed: Some(false),
    });
    let bm = db
        .add_bookmark(
            &AddBookmarkInput {
                series_id: first.id,
                chapter_id: chs[0].id,
                page_index: 2,
                note: Some("Test note".into()),
                thumb_data_url: None,
            },
            None,
        )
        .unwrap();
    assert_eq!(bm.page_index, 2);

    let _ = std::fs::remove_dir_all(&temp);
}

#[test]
fn e2e_online_anilist_and_mangadex_browse() {
    let rt = tokio::runtime::Runtime::new().unwrap();
    let http = reqwest::Client::builder()
        .user_agent("Tanko/2.0.0")
        .timeout(Duration::from_secs(15))
        .build()
        .unwrap();

    rt.block_on(async {
        let al = browse_online(
            &http,
            &OnlineBrowseParams {
                source: "anilist".into(),
                sort: "trending".into(),
                query: None,
                genre: None,
                page: Some(1),
                per_page: Some(5),
                include_nsfw: Some(false),
                language: Some("prefer_en".into()),
            },
        )
        .await
        .expect("AniList browse should succeed");
        assert!(!al.items.is_empty(), "AniList returned 0 items");

        let md = browse_online(
            &http,
            &OnlineBrowseParams {
                source: "mangadex".into(),
                sort: "popular".into(),
                query: None,
                genre: None,
                page: Some(1),
                per_page: Some(5),
                include_nsfw: Some(false),
                language: Some("prefer_en".into()),
            },
        )
        .await
        .expect("MangaDex browse should succeed");
        assert!(!md.items.is_empty(), "MangaDex returned 0 items");

        // Verify OnlineHistoryInput serialization/DB roundtrip
        let temp = std::env::temp_dir().join("tanko_e2e_online");
        let db = TankoDb::open(&temp).unwrap();
        let item = al.items[0].clone();
        assert!(db.toggle_online_favorite(&item));
        assert_eq!(db.get_online_favorites().len(), 1);
        let dummy_ch = crate::models::OnlineChapter {
            id: "ch1".into(),
            manga_id: "m1".into(),
            title: "Test".into(),
            chapter: Some("1".into()),
            volume: None,
            language: "en".into(),
            pages: 10,
            scanlation_group: String::new(),
            published_at: None,
        };
        db.save_online_history(&OnlineHistoryInput {
            manga: item,
            chapter: dummy_ch,
            chapters: Vec::new(),
            chapter_label: "Ch. 1".into(),
            page_index: 3,
            total_pages: 10,
        });
        assert_eq!(db.get_online_history().len(), 1);
        let _ = std::fs::remove_dir_all(&temp);
    });
}
