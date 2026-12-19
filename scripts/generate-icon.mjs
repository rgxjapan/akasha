import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow } from 'electron';

const root = process.cwd();
const svgPath = path.join(root, 'resources', 'icon.svg');
const pngOut = path.join(root, 'resources', 'icon.png');
const icoOut = path.join(root, 'resources', 'icon.ico');

function buildIco(pngBuffersWithSizes) {
  const count = pngBuffersWithSizes.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICO type
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  let offset = 6 + count * 16;

  for (const { size, buffer } of pngBuffersWithSizes) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2); // palette
    entry.writeUInt8(0, 3); // reserved
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(buffer.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += buffer.length;
  }

  return Buffer.concat([header, ...dirEntries, ...pngBuffersWithSizes.map((x) => x.buffer)]);
}

app.whenReady().then(async () => {
  const svg = fs.readFileSync(svgPath, 'utf8');
  const win = new BrowserWindow({
    width: 512,
    height: 512,
    show: false,
    webPreferences: {
      offscreen: true,
      contextIsolation: true,
    },
  });

  const html = `<!doctype html><html><body style="margin:0;padding:0;background:transparent;overflow:hidden;">
    <img id="img" style="width:100vw;height:100vh;display:block;" />
  </body></html>`;
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);

  const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;

  async function renderSize(size) {
    const out = await win.webContents.executeJavaScript(`
      new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          const c = document.createElement('canvas');
          c.width = ${size};
          c.height = ${size};
          const ctx = c.getContext('2d');
          ctx.clearRect(0, 0, ${size}, ${size});
          ctx.drawImage(img, 0, 0, ${size}, ${size});
          resolve(c.toDataURL('image/png'));
        };
        img.onerror = reject;
        img.src = ${JSON.stringify(dataUrl)};
      });
    `);
    const base64 = out.split(',')[1];
    return Buffer.from(base64, 'base64');
  }

  const icon512 = await renderSize(512);
  fs.writeFileSync(pngOut, icon512);

  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const entries = [];
  for (const s of sizes) {
    entries.push({ size: s, buffer: await renderSize(s) });
  }
  fs.writeFileSync(icoOut, buildIco(entries));

  console.log(`Generated ${pngOut} (${icon512.length} bytes) and ${icoOut}`);
  win.destroy();
  app.quit();
});
