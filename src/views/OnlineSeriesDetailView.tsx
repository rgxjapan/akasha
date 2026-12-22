import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Download,
  ExternalLink,
  Globe,
  Heart,
  Loader2,
  Play,
  RotateCcw,
  Star,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useDownloadQueue } from '@/context/DownloadQueueContext';
import { titleGradient } from '@/lib/api';
import type { OnlineChapter, OnlineMangaDetail, OnlineMangaItem } from '@/lib/types';

export function OnlineSeriesDetailView({ initialItem }: { initialItem: OnlineMangaItem }) {
  const {
    goBack,
    openOnlineSeries,
    openOnlineReader,
    isOnlineFavorite,
    toggleOnlineFavorite,
    onlineHistory,
    removeOnlineHistory,
    settings,
    refreshAll,
    toast,
  } = useApp();
  const { tasks: queueTasks, enqueueChapters } = useDownloadQueue();

  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<OnlineMangaDetail | null>(null);
  const [chapterSource, setChapterSource] = useState<string>('');
  const [langFilter, setLangFilter] = useState<string>('auto');
  const [sortAsc, setSortAsc] = useState(true);
  const [downloading, setDownloading] = useState<Record<string, { cur: number; tot: number }>>({});
  const [downloaded, setDownloaded] = useState<Record<string, boolean>>({});

  const includeNsfw = settings?.showOnlineNsfw ?? false;
  const preferredLang = settings?.onlineLanguage ?? 'prefer_en';

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setDetail(null);
    setDownloaded({});
    setLangFilter('auto');
    window.akasha
      .getOnlineMangaDetail(initialItem, includeNsfw)
      .then(async (res) => {
        if (!alive) return;
        setDetail(res);
        setChapterSource(res.activeChapterSource ?? '');
        if (preferredLang === 'all') {
          setLangFilter('all');
        } else if (res.availableLanguages.includes('en')) {
          setLangFilter('en');
        } else {
          setLangFilter('all');
        }
        // Check which chapters are already downloaded locally on disk
        const allForCheck =
          res.chapterSources && res.chapterSources.length > 0
            ? res.chapterSources.flatMap((s) => s.chapters)
            : res.chapters;
        if (allForCheck.length > 0) {
          const savedIds = await window.akasha
            .checkDownloadedOnlineChapters(
              res.item.title,
              allForCheck.map((c) => ({ id: c.id, chapter: c.chapter, title: c.title }))
            )
            .catch(() => [] as string[]);
          if (alive && savedIds.length > 0) {
            const map: Record<string, boolean> = {};
            for (const id of savedIds) map[id] = true;
            setDownloaded(map);
          }
        }
      })
      .catch(() => {
        if (alive) toast('Failed to load online manga details', 'error');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [initialItem, includeNsfw, preferredLang, toast]);

  useEffect(() => {
    return window.akasha.onOnlineDownloadProgress((p) => {
      setDownloading((prev) => ({
        ...prev,
        [p.chapterId]: { cur: p.current, tot: p.total },
      }));
    });
  }, []);

  const item = detail?.item ?? initialItem;
  const hasOnlineProgress = onlineHistory.some((h) => h.itemKey === item.key);
  const chapterSources = detail?.chapterSources ?? [];
  const activeSourceObj =
    chapterSources.find((s) => s.source === chapterSource) ?? chapterSources[0] ?? null;
  const allChapters = activeSourceObj ? activeSourceObj.chapters : (detail?.chapters ?? []);
  const availableLanguages = activeSourceObj
    ? activeSourceObj.availableLanguages
    : (detail?.availableLanguages ?? []);

  const filteredChapters = useMemo(() => {
    if (langFilter === 'all' || langFilter === 'auto') return allChapters;
    return allChapters.filter((c) => c.language === langFilter);
  }, [allChapters, langFilter]);

  const displayedChapters = sortAsc ? filteredChapters : [...filteredChapters].reverse();

  const handleDownload = async (ch: OnlineChapter) => {
    if (downloading[ch.id]) return;
    setDownloading((prev) => ({ ...prev, [ch.id]: { cur: 0, tot: ch.pages } }));

    // Build candidate (chapter, providerLabel) pairs across all available chapterSources
    // matching this chapter number, preferring highest page count then MangaDex > WeebCentral > MangaPill.
    const normNum = (v: string | null) => (v ? v.trim().replace(/^0+(?=\d)/, '') : '');
    const targetNum = normNum(ch.chapter);
    const sourcePriority = (src: string) =>
      src === 'mangadex' ? 3 : src === 'weebcentral' ? 2 : src === 'mangapill' ? 1 : 0;

    type Candidate = { chapter: OnlineChapter; label: string; prio: number };
    const candidates: Candidate[] = [];
    const seenIds = new Set<string>();

    if (chapterSources.length > 0 && targetNum) {
      for (const src of chapterSources) {
        const match = src.chapters.find(
          (c) => normNum(c.chapter) === targetNum && (c.language === ch.language || c.language === 'en')
        );
        if (match && !seenIds.has(match.id)) {
          seenIds.add(match.id);
          candidates.push({ chapter: match, label: src.label, prio: sourcePriority(src.source) });
        }
      }
      candidates.sort((a, b) => {
        if (b.chapter.pages !== a.chapter.pages) return b.chapter.pages - a.chapter.pages;
        return b.prio - a.prio;
      });
    }
    if (!seenIds.has(ch.id)) {
      const fallbackLabel =
        activeSourceObj?.label ??
        (ch.id.startsWith('wc:')
          ? 'WeebCentral'
          : ch.id.startsWith('mp:')
            ? 'MangaPill'
            : ch.id.startsWith('nh:')
              ? 'nhentai'
              : 'MangaDex');
      candidates.unshift({ chapter: ch, label: fallbackLabel, prio: 0 });
    }

    try {
      let lastErr: unknown = null;
      for (const cand of candidates) {
        try {
          const res = await window.akasha.downloadOnlineChapter(item, cand.chapter);
          setDownloaded((prev) => ({ ...prev, [ch.id]: true, [cand.chapter.id]: true }));
          void refreshAll;
          toast(
            `Saved Ch. ${ch.chapter ?? '?'} (${res.pageCount}p via ${cand.label}) to Local Downloads`,
            'success'
          );
          return;
        } catch (err) {
          lastErr = err;
        }
      }
      toast(lastErr instanceof Error ? lastErr.message : 'Download failed across all providers', 'error');
    } finally {
      setDownloading((prev) => {
        const next = { ...prev };
        delete next[ch.id];
        return next;
      });
    }
  };

  const chapterLabel = (ch: OnlineChapter) => {
    const num = ch.chapter ? `Chapter ${ch.chapter}` : 'One-Shot';
    const vol = ch.volume ? `Vol. ${ch.volume} · ` : '';
    return `${vol}${num}${ch.title ? ` — ${ch.title}` : ''}`;
  };

  const sourceLabel =
    item.source === 'anilist'
      ? 'AniList'
      : item.source === 'comick'
        ? 'ComicK'
        : item.source === 'weebcentral'
          ? 'WeebCentral'
          : item.source === 'nhentai'
            ? 'nhentai'
            : item.source === 'mangapill'
              ? 'MangaPill'
              : 'MangaDex';

  const externalUrl =
    detail?.sourceUrl ??
    (detail?.mangadexId ? `https://mangadex.org/title/${detail.mangadexId}` : null);

  return (
    <div className="view-container">
      <button
        className="btn btn-subtle btn-sm"
        style={{ marginBottom: 14, marginLeft: -8 }}
        onClick={goBack}
      >
        <ArrowLeft size={15} /> Back
      </button>

      {/* Hero Header */}
      <section className="detail-hero">
        {(item.bannerUrl || item.coverUrl) && (
          <div
            className="hero-bg"
            style={{ backgroundImage: `url("${item.bannerUrl || item.coverUrl}")` }}
          />
        )}
        <div className="hero-scrim" />

        <div className="detail-cover">
          {item.coverUrl ? (
            <img src={item.coverUrl} alt={item.title} decoding="async" />
          ) : (
            <div
              className="series-poster-fallback"
              style={{ background: titleGradient(item.title) }}
            >
              {item.title}
            </div>
          )}
        </div>

        <div className="detail-info">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
            <span className="badge badge-accent">{item.formatLabel}</span>
            {item.status !== 'unknown' && (
              <span className="badge badge-dark">{item.status}</span>
            )}
            <span className="badge badge-dark">
              <Globe size={10} /> {sourceLabel}
            </span>
            {item.isNsfw && <span className="badge badge-nsfw">18+</span>}
            {item.rating != null && (
              <span
                className="badge badge-dark"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
              >
                <Star size={10} fill="#FBBF24" color="#FBBF24" /> {item.rating.toFixed(1)}
              </span>
            )}
          </div>

          <h1 className="detail-title">{item.title}</h1>

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '6px 14px',
              marginTop: 8,
              fontSize: 13.5,
              color: 'var(--text-secondary)',
            }}
          >
            {item.author && (
              <span>
                By <strong style={{ color: 'var(--text-primary)' }}>{item.author}</strong>
              </span>
            )}
            {item.artist && item.artist !== item.author && <span>Art by {item.artist}</span>}
            {item.year && <span>{item.year}</span>}
          </div>

          <p
            className="selectable"
            style={{
              margin: '14px 0 18px',
              maxWidth: 680,
              fontSize: 13.5,
              lineHeight: 1.6,
              color: 'var(--text-secondary)',
            }}
          >
            {item.synopsis || 'No synopsis available.'}
          </p>

          {(item.genres.length > 0 || item.tags.length > 0) && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 18 }}>
              {item.genres.map((g) => (
                <span key={`g-${g}`} className="badge-subtle">
                  {g}
                </span>
              ))}
              {item.tags.slice(0, 8).map((t) => (
                <span key={`t-${t}`} className="badge-subtle" style={{ opacity: 0.85 }}>
                  #{t}
                </span>
              ))}
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 'auto' }}>
            <button
              className="btn btn-primary btn-lg"
              disabled={loading || filteredChapters.length === 0}
              onClick={() => {
                if (filteredChapters[0]) {
                  openOnlineReader(item, filteredChapters[0], filteredChapters);
                }
              }}
            >
              <Play size={16} fill="currentColor" />
              {filteredChapters.length > 0
                ? `Start Reading (${filteredChapters[0].chapter ? `Ch. ${filteredChapters[0].chapter}` : 'One-Shot'} · ${filteredChapters[0].language.toUpperCase()})`
                : loading
                  ? 'Loading...'
                  : 'No Direct Chapters'}
            </button>
            {externalUrl && (
              <button
                className="btn btn-secondary"
                onClick={() => window.akasha.openExternal(externalUrl)}
              >
                <ExternalLink size={14} /> Open on {sourceLabel}
              </button>
            )}
            <button
              className={`btn ${isOnlineFavorite(item.key) ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => toggleOnlineFavorite(item)}
              title={isOnlineFavorite(item.key) ? 'Remove from Online Favorites' : 'Add to Online Favorites'}
            >
              <Heart
                size={14}
                fill={isOnlineFavorite(item.key) ? 'currentColor' : 'none'}
              />
              {isOnlineFavorite(item.key) ? 'Favorited' : 'Favorite'}
            </button>
            {hasOnlineProgress && (
              <button
                className="btn btn-secondary"
                onClick={async () => {
                  await removeOnlineHistory(item.key);
                  toast('Removed from Recently Read & cleared progress', 'success');
                }}
                title="Remove from Continue Reading Online and clear saved page progress"
              >
                <RotateCcw size={14} /> Clear Progress
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Chapters from MangaDex */}
      <div className="section-header" style={{ marginTop: 14, flexWrap: 'wrap', gap: 10 }}>
        <h2 className="section-title">
          Readable Chapters ({loading ? '...' : filteredChapters.length})
        </h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {chapterSources.length > 1 && (
            <div className="pill-group" role="group" aria-label="Chapter source">
              {chapterSources.map((src) => (
                <button
                  key={src.source}
                  className={`pill ${src.source === (activeSourceObj?.source ?? '') ? 'active' : ''}`}
                  onClick={() => {
                    setChapterSource(src.source);
                    if (preferredLang === 'all') setLangFilter('all');
                    else if (src.availableLanguages.includes('en')) setLangFilter('en');
                    else setLangFilter('all');
                  }}
                >
                  {src.label} ({src.chapters.length})
                </button>
              ))}
            </div>
          )}
          {availableLanguages.length > 1 && (
            <select
              className="select"
              style={{ width: 150, height: 30, padding: '0 8px', fontSize: 12.5 }}
              value={langFilter}
              onChange={(e) => setLangFilter(e.target.value)}
              aria-label="Filter chapter language"
            >
              <option value="all">All Languages ({allChapters.length})</option>
              {availableLanguages.map((lang) => (
                <option key={lang} value={lang}>
                  {lang.toUpperCase()} ({allChapters.filter((c) => c.language === lang).length})
                </option>
              ))}
            </select>
          )}
          {filteredChapters.length > 0 && (
            <>
              <button
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  const doneSet = new Set(
                    queueTasks.filter((t) => t.status === 'done').map((t) => t.chapter.id)
                  );
                  const pending = filteredChapters
                    .filter((c) => !downloaded[c.id] && !doneSet.has(c.id))
                    .slice(0, 10);
                  if (pending.length === 0) {
                    toast('Next 10 chapters are already downloaded', 'info');
                    return;
                  }
                  enqueueChapters(item, pending, chapterSources);
                }}
                title="Queue the next 10 undownloaded chapters as CBZ"
              >
                <Download size={13} /> Download Next 10
              </button>
              <button
                className="btn btn-subtle btn-sm"
                onClick={() => {
                  const doneSet = new Set(
                    queueTasks.filter((t) => t.status === 'done').map((t) => t.chapter.id)
                  );
                  const pending = filteredChapters.filter(
                    (c) => !downloaded[c.id] && !doneSet.has(c.id)
                  );
                  if (pending.length === 0) {
                    toast('All chapters are already downloaded', 'info');
                    return;
                  }
                  enqueueChapters(item, pending, chapterSources);
                }}
                title="Queue all undownloaded chapters as CBZ"
              >
                <Download size={13} /> Download All ({filteredChapters.length})
              </button>
            </>
          )}
          {filteredChapters.length > 1 && (
            <button className="btn btn-subtle btn-sm" onClick={() => setSortAsc((v) => !v)}>
              Order: {sortAsc ? '1 → End' : 'Latest → 1'}
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '24px 0', color: 'var(--text-secondary)' }}>
          <Loader2 size={18} className="spin" color="var(--accent)" />
          <span>Loading readable chapters...</span>
        </div>
      ) : filteredChapters.length === 0 ? (
        <div className="settings-card" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <span className="settings-card-desc">
            No directly readable chapters were found for this title (licensed/external-link chapters are skipped automatically).
          </span>
          {externalUrl && (
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => window.akasha.openExternal(externalUrl)}
            >
              <ExternalLink size={13} /> Check on {sourceLabel}
            </button>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {displayedChapters.map((ch) => {
            const prog = downloading[ch.id];
            const isSaved = downloaded[ch.id];
            return (
              <div
                key={ch.id}
                className="chapter-row"
                onClick={() => openOnlineReader(item, ch, filteredChapters)}
              >
                <div
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 8,
                    background: 'rgba(var(--accent-rgb), 0.14)',
                    color: 'var(--accent)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <Play size={13} fill="currentColor" />
                </div>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 550, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {chapterLabel(ch)}
                    </span>
                    <span className="badge badge-subtle" style={{ padding: '1px 6px', fontSize: 10 }}>
                      {ch.language.toUpperCase()}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-tertiary)', marginTop: 2 }}>
                    {[
                      ch.pages > 0 ? `${ch.pages} pages` : '',
                      ch.scanlationGroup,
                      ch.publishedAt ? new Date(ch.publishedAt).toLocaleDateString() : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>

                <button
                  className={`btn btn-sm ${isSaved ? 'btn-subtle' : 'btn-secondary'}`}
                  disabled={Boolean(prog)}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDownload(ch);
                  }}
                  title="Download chapter as .cbz into your Local Downloads library"
                >
                  {prog ? (
                    <>
                      <Loader2 size={13} className="spin" />
                      {prog.tot > 0 ? `${prog.cur}/${prog.tot}` : '...'}
                    </>
                  ) : isSaved ? (
                    <>
                      <Check size={13} /> Saved
                    </>
                  ) : (
                    <>
                      <Download size={13} /> Save CBZ
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Prequel & Sequel */}
      {detail?.relations && detail.relations.length > 0 && (
        <section style={{ marginTop: 32 }}>
          <div className="section-header">
            <h2 className="section-title">Prequel &amp; Sequel</h2>
          </div>
          <div className="series-grid size-compact">
            {detail.relations.map((rel) => (
              <div
                key={`${rel.relationLabel}-${rel.item.key}`}
                className="series-card"
                onClick={() => openOnlineSeries(rel.item)}
              >
                <div className="series-poster-wrap">
                  {rel.item.coverUrl ? (
                    <img
                      className="series-poster-img"
                      src={rel.item.coverUrl}
                      alt={rel.item.title}
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    <div
                      className="series-poster-fallback"
                      style={{ background: titleGradient(rel.item.title) }}
                    >
                      <span>{rel.item.title}</span>
                    </div>
                  )}
                  <div className="series-badges-top">
                    <span className="badge badge-accent">{rel.relationLabel}</span>
                  </div>
                </div>
                <div className="series-card-title" title={rel.item.title}>
                  {rel.item.title}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Read Similar to This */}
      {detail?.recommendations && detail.recommendations.length > 0 && (
        <section style={{ marginTop: 32 }}>
          <div className="section-header">
            <h2 className="section-title">Read Similar to This</h2>
          </div>
          <div className="series-grid size-compact">
            {detail.recommendations.map((rec) => (
              <div
                key={rec.key}
                className="series-card"
                onClick={() => openOnlineSeries(rec)}
              >
                <div className="series-poster-wrap">
                  {rec.coverUrl ? (
                    <img
                      className="series-poster-img"
                      src={rec.coverUrl}
                      alt={rec.title}
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    <div
                      className="series-poster-fallback"
                      style={{ background: titleGradient(rec.title) }}
                    >
                      <span>{rec.title}</span>
                    </div>
                  )}
                </div>
                <div className="series-card-title" title={rec.title}>
                  {rec.title}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* From the Same Creator */}
      {detail?.sameCreator && detail.sameCreator.length > 0 && (
        <section style={{ marginTop: 32 }}>
          <div className="section-header">
            <h2 className="section-title">From the Same Creator</h2>
          </div>
          <div className="series-grid size-compact">
            {detail.sameCreator.map((work) => (
              <div
                key={work.key}
                className="series-card"
                onClick={() => openOnlineSeries(work)}
              >
                <div className="series-poster-wrap">
                  {work.coverUrl ? (
                    <img
                      className="series-poster-img"
                      src={work.coverUrl}
                      alt={work.title}
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    <div
                      className="series-poster-fallback"
                      style={{ background: titleGradient(work.title) }}
                    >
                      <span>{work.title}</span>
                    </div>
                  )}
                </div>
                <div className="series-card-title" title={work.title}>
                  {work.title}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
