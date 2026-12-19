import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { nativeImage } from 'electron';

export class CacheManager {
  public readonly rootDir: string;
  public readonly coversDir: string;
  public readonly thumbsDir: string;
  private cachedSizeBytes: number | null = null;
  private cachedSizeAt = 0;

  constructor(userDataPath: string) {
    this.rootDir = path.join(userDataPath, 'cache');
    this.coversDir = path.join(this.rootDir, 'covers');
    this.thumbsDir = path.join(this.rootDir, 'thumbs');
    fs.mkdirSync(this.coversDir, { recursive: true });
    fs.mkdirSync(this.thumbsDir, { recursive: true });
  }

  public getCoverFilePath(key: string): string {
    const hash = crypto.createHash('sha1').update(key).digest('hex');
    return path.join(this.coversDir, `${hash}.jpg`);
  }

  public getThumbFilePath(key: string): string {
    const hash = crypto.createHash('sha1').update(key).digest('hex');
    return path.join(this.thumbsDir, `${hash}.jpg`);
  }

  /**
   * Resizes an image buffer to a crisp poster cover (max 480px wide) and saves as JPEG.
   * Falls back to raw buffer if Electron nativeImage cannot decode (e.g., AVIF).
   */
  public async saveCoverFromBuffer(key: string, data: Buffer, maxWidth = 480): Promise<string> {
    const outPath = this.getCoverFilePath(key);
    try {
      const img = nativeImage.createFromBuffer(data);
      if (!img.isEmpty()) {
        const size = img.getSize();
        const resized =
          size.width > maxWidth ? img.resize({ width: maxWidth, quality: 'good' }) : img;
        const jpeg = resized.toJPEG(88);
        await fsp.writeFile(outPath, jpeg);
        this.cachedSizeBytes = null;
        return outPath;
      }
    } catch {
      // Fallback below
    }
    await fsp.writeFile(outPath, data);
    this.cachedSizeBytes = null;
    return outPath;
  }

  public async saveCoverFromDataUrl(key: string, dataUrl: string): Promise<string> {
    const outPath = this.getCoverFilePath(key);
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) throw new Error('Invalid image data URL');
    const base64 = dataUrl.slice(commaIdx + 1);
    const buf = Buffer.from(base64, 'base64');
    return this.saveCoverFromBuffer(key, buf, 520);
  }

  public async saveBookmarkThumb(key: string, data: Buffer): Promise<string> {
    const outPath = this.getThumbFilePath(key);
    try {
      const img = nativeImage.createFromBuffer(data);
      if (!img.isEmpty()) {
        const size = img.getSize();
        const resized = size.width > 360 ? img.resize({ width: 360, quality: 'good' }) : img;
        await fsp.writeFile(outPath, resized.toJPEG(82));
        this.cachedSizeBytes = null;
        return outPath;
      }
    } catch {
      // Fallback
    }
    await fsp.writeFile(outPath, data);
    this.cachedSizeBytes = null;
    return outPath;
  }

  public async saveBookmarkThumbFromDataUrl(key: string, dataUrl: string): Promise<string> {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) throw new Error('Invalid image data URL');
    const buf = Buffer.from(dataUrl.slice(commaIdx + 1), 'base64');
    return this.saveBookmarkThumb(key, buf);
  }

  public async getCacheSizeBytes(): Promise<number> {
    const now = Date.now();
    if (this.cachedSizeBytes !== null && now - this.cachedSizeAt < 15000) {
      return this.cachedSizeBytes;
    }
    const calcDir = async (dir: string): Promise<number> => {
      let total = 0;
      try {
        const entries = await fsp.readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            total += await calcDir(full);
          } else if (entry.isFile()) {
            const st = await fsp.stat(full);
            total += st.size;
          }
        }
      } catch {
        // ignore
      }
      return total;
    };
    const size = await calcDir(this.rootDir);
    this.cachedSizeBytes = size;
    this.cachedSizeAt = Date.now();
    return size;
  }

  public async clearCovers(): Promise<void> {
    try {
      await fsp.rm(this.coversDir, { recursive: true, force: true });
      await fsp.mkdir(this.coversDir, { recursive: true });
      this.cachedSizeBytes = null;
    } catch {
      // ignore
    }
  }

  public async clearAll(): Promise<void> {
    try {
      await fsp.rm(this.rootDir, { recursive: true, force: true });
      await fsp.mkdir(this.coversDir, { recursive: true });
      await fsp.mkdir(this.thumbsDir, { recursive: true });
      this.cachedSizeBytes = 0;
      this.cachedSizeAt = Date.now();
    } catch {
      // ignore
    }
  }
}
