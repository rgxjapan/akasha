use crate::archive::{list_chapter_pages, read_chapter_page};
use crate::pdf::render_pdf_page_rgba;
use eframe::egui::{ColorImage, Context, TextureHandle, TextureOptions};
use lru::LruCache;
use reqwest::Client;
use std::collections::HashSet;
use std::num::NonZeroUsize;
use std::path::PathBuf;
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::Arc;
use tokio::runtime::Runtime;

#[derive(Clone)]
pub enum ImageSource {
    File(PathBuf),
    ArchivePage {
        format: String,
        path: String,
        page_index: usize,
    },
    PdfPage {
        path: PathBuf,
        page_index: usize,
        target_width: u32,
    },
    Url(String),
}

struct LoadedImage {
    key: String,
    image: Option<ColorImage>,
}

pub struct TextureManager {
    cache: LruCache<String, Option<TextureHandle>>,
    in_flight: HashSet<String>,
    tx: Sender<LoadedImage>,
    rx: Receiver<LoadedImage>,
    rt: Arc<Runtime>,
    http: Client,
}

impl TextureManager {
    pub fn new(rt: Arc<Runtime>, http: Client, max_entries: usize) -> Self {
        let (tx, rx) = mpsc::channel();
        Self {
            cache: LruCache::new(NonZeroUsize::new(max_entries.max(32)).unwrap()),
            in_flight: HashSet::new(),
            tx,
            rx,
            rt,
            http,
        }
    }

    pub fn poll(&mut self, ctx: &Context) {
        while let Ok(item) = self.rx.try_recv() {
            self.in_flight.remove(&item.key);
            let handle = item.image.map(|ci| {
                ctx.load_texture(item.key.clone(), ci, TextureOptions::LINEAR)
            });
            self.cache.put(item.key, handle);
        }
    }

    pub fn clear(&mut self) {
        self.cache.clear();
        self.in_flight.clear();
    }

    pub fn get_or_load(
        &mut self,
        ctx: &Context,
        key: &str,
        source: ImageSource,
    ) -> Option<TextureHandle> {
        if let Some(hit) = self.cache.get(key) {
            return hit.clone();
        }
        if !self.in_flight.contains(key) {
            self.in_flight.insert(key.to_string());
            let key_owned = key.to_string();
            let tx = self.tx.clone();
            let ctx_clone = ctx.clone();
            let http = self.http.clone();

            self.rt.spawn(async move {
                let image = match source {
                    ImageSource::File(p) => {
                        tokio::task::spawn_blocking(move || {
                            let bytes = std::fs::read(&p).ok()?;
                            decode_color_image(&bytes)
                        })
                        .await
                        .ok()
                        .flatten()
                    }
                    ImageSource::ArchivePage {
                        format,
                        path,
                        page_index,
                    } => {
                        tokio::task::spawn_blocking(move || {
                            let info = list_chapter_pages(&format, &path);
                            let name = info.pages.get(page_index)?;
                            let bytes = read_chapter_page(&format, &path, name)?;
                            decode_color_image(&bytes)
                        })
                        .await
                        .ok()
                        .flatten()
                    }
                    ImageSource::PdfPage {
                        path,
                        page_index,
                        target_width,
                    } => {
                        tokio::task::spawn_blocking(move || {
                            let (w, h, rgba) =
                                render_pdf_page_rgba(&path, page_index, target_width)?;
                            Some(ColorImage::from_rgba_unmultiplied(
                                [w as usize, h as usize],
                                &rgba,
                            ))
                        })
                        .await
                        .ok()
                        .flatten()
                    }
                    ImageSource::Url(url) => {
                        let resp = http.get(&url).send().await.ok();
                        if let Some(r) = resp {
                            if r.status().is_success() {
                                if let Ok(bytes) = r.bytes().await {
                                    tokio::task::spawn_blocking(move || decode_color_image(&bytes))
                                        .await
                                        .ok()
                                        .flatten()
                                } else {
                                    None
                                }
                            } else {
                                None
                            }
                        } else {
                            None
                        }
                    }
                };
                let _ = tx.send(LoadedImage {
                    key: key_owned,
                    image,
                });
                ctx_clone.request_repaint();
            });
        }
        None
    }
}

fn decode_color_image(bytes: &[u8]) -> Option<ColorImage> {
    let img = image::load_from_memory(bytes).ok()?;
    let rgba = img.to_rgba8();
    let size = [rgba.width() as usize, rgba.height() as usize];
    Some(ColorImage::from_rgba_unmultiplied(size, rgba.as_raw()))
}
