import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { app, BrowserWindow } from 'electron';
import AdmZip from 'adm-zip';
import { PDFDocument } from 'pdf-lib';

const require = createRequire(import.meta.url);
const { path7za } = require('7zip-bin');

const outRoot = path.join(process.cwd(), 'demo-library');

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function svgWrap(w, h, inner, bg = '#0f172a') {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <rect width="${w}" height="${h}" fill="${bg}"/>
    ${inner}
  </svg>`;
}

function speechBubble(x, y, w, h, lines, tailX, tailY, dark = false) {
  const fill = dark ? '#0f172a' : '#fafaf9';
  const stroke = dark ? '#e2e8f0' : '#0f172a';
  const textCol = dark ? '#f8fafc' : '#0f172a';
  const lineEls = lines
    .map(
      (ln, idx) =>
        `<text x="${x + w / 2}" y="${y + h / 2 + (idx - (lines.length - 1) / 2) * 26 + 6}" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="21" font-weight="600" fill="${textCol}">${escapeXml(ln)}</text>`
    )
    .join('');
  return `
    <g>
      <polygon points="${x + w / 2 - 14},${y + h - 8} ${x + w / 2 + 14},${y + h - 8} ${tailX},${tailY}" fill="${fill}" stroke="${stroke}" stroke-width="4"/>
      <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.min(h / 2, 34)}" fill="${fill}" stroke="${stroke}" stroke-width="4"/>
      <polygon points="${x + w / 2 - 11},${y + h - 10} ${x + w / 2 + 11},${y + h - 10} ${tailX},${tailY - 6}" fill="${fill}"/>
      ${lineEls}
    </g>
  `;
}

function halftonePattern(id, color = '#1e293b', opacity = 0.25, step = 12, r = 2.4) {
  return `<pattern id="${id}" width="${step}" height="${step}" patternUnits="userSpaceOnUse">
    <circle cx="${step / 2}" cy="${step / 2}" r="${r}" fill="${color}" fill-opacity="${opacity}"/>
  </pattern>`;
}

function coverSvg(cfg) {
  return svgWrap(
    900,
    1350,
    `
    <defs>
      <linearGradient id="cbg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${cfg.c1}"/>
        <stop offset="55%" stop-color="${cfg.c2}"/>
        <stop offset="100%" stop-color="${cfg.c3}"/>
      </linearGradient>
      <linearGradient id="glow" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${cfg.accent}" stop-opacity="0.72"/>
        <stop offset="100%" stop-color="${cfg.accent}" stop-opacity="0"/>
      </linearGradient>
      ${halftonePattern('ht', cfg.ink || '#ffffff', 0.14, 18, 2.2)}
    </defs>
    <rect width="900" height="1350" fill="url(#cbg)"/>
    <rect width="900" height="1350" fill="url(#ht)"/>
    ${cfg.art}
    <rect x="0" y="920" width="900" height="430" fill="url(#fadeBot)"/>
    <defs>
      <linearGradient id="fadeBot" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${cfg.c3}" stop-opacity="0"/>
        <stop offset="55%" stop-color="${cfg.c3}" stop-opacity="0.88"/>
        <stop offset="100%" stop-color="${cfg.c3}" stop-opacity="0.98"/>
      </linearGradient>
    </defs>
    <rect x="52" y="54" width="${Math.max(132, cfg.badge.length * 14 + 34)}" height="40" rx="20" fill="#000000" fill-opacity="0.45" stroke="#ffffff" stroke-opacity="0.28" stroke-width="2"/>
    <text x="${52 + Math.max(132, cfg.badge.length * 14 + 34) / 2}" y="81" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="18" font-weight="700" letter-spacing="2" fill="#ffffff">${escapeXml(cfg.badge)}</text>
    <text x="844" y="86" text-anchor="end" font-family="Segoe UI, sans-serif" font-size="22" font-weight="600" letter-spacing="4" fill="#ffffff" fill-opacity="0.78">${escapeXml(cfg.jp)}</text>
    <text x="58" y="1090" font-family="Segoe UI, sans-serif" font-size="78" font-weight="800" letter-spacing="-2" fill="#ffffff">${escapeXml(cfg.title1)}</text>
    ${cfg.title2 ? `<text x="58" y="1174" font-family="Segoe UI, sans-serif" font-size="78" font-weight="800" letter-spacing="-2" fill="${cfg.accent}">${escapeXml(cfg.title2)}</text>` : ''}
    <line x1="58" y1="1214" x2="210" y2="1214" stroke="${cfg.accent}" stroke-width="5" stroke-linecap="round"/>
    <text x="58" y="1264" font-family="Segoe UI, sans-serif" font-size="26" font-weight="500" fill="#e2e8f0" fill-opacity="0.9">${escapeXml(cfg.author)}</text>
    <text x="844" y="1264" text-anchor="end" font-family="Segoe UI, sans-serif" font-size="22" font-weight="700" fill="${cfg.accent}">${escapeXml(cfg.vol)}</text>
    <rect x="18" y="18" width="864" height="1314" rx="18" fill="none" stroke="#ffffff" stroke-opacity="0.16" stroke-width="2"/>
    `,
    cfg.c3
  );
}

// 1. Kurogane Horizon (Monochrome crisp ink manga + cerulean accent)
const kuroganeCover = coverSvg({
  c1: '#0b1220',
  c2: '#132036',
  c3: '#070b14',
  accent: '#38bdf8',
  badge: 'VOL. 01',
  jp: '黒鉄の地平線',
  title1: 'KUROGANE',
  title2: 'HORIZON',
  author: 'HARUTO TAKAHASHI',
  vol: 'TANKŌ PRESS',
  art: `
    <circle cx="450" cy="430" r="245" fill="#38bdf8" fill-opacity="0.18"/>
    <circle cx="450" cy="430" r="185" fill="#e0f2fe" fill-opacity="0.95"/>
    <path d="M120 790 L310 530 L420 640 L560 460 L790 790 Z" fill="#0f172a"/>
    <path d="M40 860 L210 640 L370 760 L530 610 L690 720 L860 630 L900 940 L0 940 Z" fill="#090d16"/>
    <!-- Sky monorail viaduct -->
    <path d="M-20 560 Q 450 470 920 520" fill="none" stroke="#38bdf8" stroke-width="8"/>
    <path d="M-20 578 Q 450 488 920 538" fill="none" stroke="#0f172a" stroke-width="5"/>
    <!-- Distant airship silhouette -->
    <g transform="translate(520,285) rotate(-8)">
      <ellipse cx="90" cy="24" rx="92" ry="26" fill="#0f172a"/>
      <ellipse cx="86" cy="18" rx="64" ry="8" fill="#38bdf8" fill-opacity="0.5"/>
      <rect x="64" y="48" width="52" height="12" rx="4" fill="#0f172a"/>
    </g>
    <!-- Diagonal manga speed lines -->
    <g stroke="#e0f2fe" stroke-opacity="0.24" stroke-width="2">
      <line x1="0" y1="220" x2="480" y2="0"/>
      <line x1="80" y1="310" x2="720" y2="0"/>
      <line x1="200" y1="440" x2="900" y2="110"/>
    </g>
  `,
});

function mangaPageSvg(pageNum, chapterLabel, title, panelsSvg, footer = 'KUROGANE HORIZON') {
  return svgWrap(
    900,
    1350,
    `
    <defs>
      ${halftonePattern('tone1', '#0f172a', 0.16, 10, 1.9)}
      ${halftonePattern('tone2', '#0f172a', 0.34, 8, 2.1)}
      <linearGradient id="skygrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#0f172a"/>
        <stop offset="100%" stop-color="#475569"/>
      </linearGradient>
    </defs>
    <rect width="900" height="1350" fill="#fbfaf7"/>
    <text x="48" y="44" font-family="Segoe UI, sans-serif" font-size="14" font-weight="700" letter-spacing="2" fill="#475569">${escapeXml(chapterLabel)}</text>
    <text x="852" y="44" text-anchor="end" font-family="Segoe UI, sans-serif" font-size="14" font-weight="600" fill="#64748b">${escapeXml(title)}</text>
    ${panelsSvg}
    <text x="450" y="1322" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="15" font-weight="700" letter-spacing="3" fill="#64748b">${escapeXml(footer)} · ${pageNum}</text>
    `,
    '#fbfaf7'
  );
}

function kuroganePages(chNum) {
  const chTag = `CHAPTER 0${chNum}`;
  return [
    // P1: Title opener
    mangaPageSvg(
      1,
      chTag,
      chNum === 1 ? 'IRON CLOUDS' : 'THE GLASS ARCHIPELAGO',
      `
      <rect x="44" y="64" width="812" height="720" fill="url(#skygrad)" stroke="#0f172a" stroke-width="5"/>
      <circle cx="620" cy="270" r="118" fill="#f8fafc"/>
      <path d="M44 610 L260 390 L430 510 L610 350 L856 590 L856 784 L44 784 Z" fill="#0f172a"/>
      <path d="M44 660 Q 450 540 856 610" fill="none" stroke="#38bdf8" stroke-width="10"/>
      <path d="M44 710 Q 450 600 856 660" fill="none" stroke="#f8fafc" stroke-width="3" stroke-dasharray="14 10"/>
      <text x="84" y="150" font-family="Segoe UI, sans-serif" font-size="54" font-weight="800" fill="#f8fafc">${chNum === 1 ? 'IRON CLOUDS' : 'GLASS SPIRE'}</text>
      <text x="86" y="190" font-family="Segoe UI, sans-serif" font-size="22" font-weight="500" letter-spacing="3" fill="#bae6fd">${chNum === 1 ? 'COURIER SECTOR 07 · 05:12 AM' : 'ALTITUDE 4,200M · HIGH WIND WARNING'}</text>
      <rect x="44" y="806" width="396" height="466" fill="url(#tone1)" stroke="#0f172a" stroke-width="5"/>
      <circle cx="242" cy="990" r="88" fill="#0f172a"/>
      <rect x="196" y="966" width="92" height="22" rx="11" fill="#38bdf8"/>
      <path d="M126 1272 C136 1110, 348 1110, 358 1272 Z" fill="#0f172a"/>
      ${speechBubble(72, 832, 300, 92, chNum === 1 ? ['The east rail is open.', 'No turning back now.'] : ['Signal lock achieved.', 'Look below the clouds.'], 220, 946)}
      <rect x="462" y="806" width="394" height="466" fill="#0f172a" stroke="#0f172a" stroke-width="5"/>
      <g stroke="#f8fafc" stroke-width="3" stroke-opacity="0.35">
        <line x1="660" y1="1040" x2="462" y2="830"/>
        <line x1="660" y1="1040" x2="856" y2="860"/>
        <line x1="660" y1="1040" x2="462" y2="1240"/>
        <line x1="660" y1="1040" x2="856" y2="1200"/>
        <line x1="660" y1="1040" x2="660" y2="806"/>
      </g>
      <polygon points="560,1040 760,970 700,1110" fill="#38bdf8"/>
      ${speechBubble(492, 1138, 326, 98, ['ETA to Cloud Spire:', 'Sixteen minutes!'], 650, 1112, true)}
      `
    ),
    // P2: Dynamic action panels
    mangaPageSvg(
      2,
      chTag,
      'SPEEDLINE SEQUENCE',
      `
      <rect x="44" y="64" width="812" height="360" fill="#ffffff" stroke="#0f172a" stroke-width="5"/>
      <g stroke="#0f172a" stroke-width="3">
        ${Array.from({ length: 16 }, (_, i) => `<line x1="${44 + i * 54}" y1="64" x2="${-20 + i * 54}" y2="424" stroke-opacity="${i % 3 === 0 ? 0.45 : 0.16}"/>`).join('')}
      </g>
      <polygon points="150,280 740,145 780,235 190,335" fill="#0f172a"/>
      <polygon points="590,180 740,145 780,235 628,262" fill="#38bdf8"/>
      ${speechBubble(72, 86, 300, 82, ['Rail car 04 crossing!'], 290, 210)}
      <rect x="44" y="446" width="510" height="410" fill="url(#tone2)" stroke="#0f172a" stroke-width="5"/>
      <rect x="96" y="510" width="406" height="290" rx="14" fill="#0f172a"/>
      <circle cx="300" cy="655" r="88" fill="none" stroke="#38bdf8" stroke-width="6"/>
      <circle cx="300" cy="655" r="54" fill="none" stroke="#bae6fd" stroke-width="3" stroke-dasharray="10 8"/>
      <line x1="300" y1="655" x2="368" y2="604" stroke="#38bdf8" stroke-width="5"/>
      <text x="116" y="544" font-family="Cascadia Code, monospace" font-size="16" fill="#38bdf8">NAV // STAR-CHART 09</text>
      <rect x="576" y="446" width="280" height="410" fill="#0f172a" stroke="#0f172a" stroke-width="5"/>
      <text x="716" y="640" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="78" font-weight="900" fill="#38bdf8" transform="rotate(-14 716 640)">KRAKOOM</text>
      <rect x="44" y="878" width="812" height="394" fill="#e2e8f0" stroke="#0f172a" stroke-width="5"/>
      <path d="M44 1090 Q 310 960 560 1070 T 856 1010 L 856 1272 L 44 1272 Z" fill="#0f172a"/>
      <rect x="640" y="910" width="176" height="246" rx="8" fill="#1e293b" stroke="#0f172a" stroke-width="4"/>
      <rect x="668" y="948" width="120" height="12" rx="4" fill="#38bdf8"/>
      ${speechBubble(82, 916, 420, 96, ['The lighthouse tower isn’t', 'supposed to be lit at dawn...'], 340, 1046)}
      `
    ),
    // P3: WIDE DOUBLE-PAGE SPREAD (1800 x 1350!) — tests auto-detect wide spread!
    svgWrap(
      1800,
      1350,
      `
      <defs>
        <linearGradient id="spSky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#09111f"/>
          <stop offset="48%" stop-color="#1e3a5f"/>
          <stop offset="100%" stop-color="#38bdf8"/>
        </linearGradient>
        ${halftonePattern('spTone', '#0f172a', 0.14, 14, 2.2)}
      </defs>
      <rect width="1800" height="1350" fill="url(#spSky)"/>
      <rect width="1800" height="1350" fill="url(#spTone)"/>
      <circle cx="900" cy="480" r="290" fill="#e0f2fe" fill-opacity="0.94"/>
      <circle cx="900" cy="480" r="390" fill="#38bdf8" fill-opacity="0.16"/>
      <!-- Massive cloud sea -->
      <path d="M0 980 Q 220 820 460 940 T 980 860 T 1460 920 T 1800 840 L 1800 1350 L 0 1350 Z" fill="#0f172a"/>
      <path d="M0 1070 Q 260 950 560 1040 T 1180 990 T 1800 1050 L 1800 1350 L 0 1350 Z" fill="#020617"/>
      <!-- Central spire -->
      <polygon points="864,190 936,190 968,940 832,940" fill="#090d16"/>
      <rect x="896" y="130" width="8" height="72" fill="#38bdf8"/>
      <circle cx="900" cy="126" r="14" fill="#e0f2fe"/>
      <!-- Viaduct span across whole spread -->
      <path d="M-20 760 Q 900 580 1820 760" fill="none" stroke="#38bdf8" stroke-width="14"/>
      <path d="M-20 786 Q 900 606 1820 786" fill="none" stroke="#090d16" stroke-width="10"/>
      <rect x="52" y="52" width="1696" height="1246" fill="none" stroke="#ffffff" stroke-opacity="0.45" stroke-width="5"/>
      <text x="900" y="1210" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="64" font-weight="800" letter-spacing="10" fill="#f8fafc">THE CLOUD SPIRE</text>
      <text x="900" y="1256" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="22" font-weight="600" letter-spacing="6" fill="#7dd3fc">WIDE DOUBLE-PAGE SPREAD · ${chTag} · PAGE 3</text>
      `,
      '#09111f'
    ),
    // P4: Dialogue closeup
    mangaPageSvg(
      4,
      chTag,
      'INTERCEPTION',
      `
      <rect x="44" y="64" width="812" height="580" fill="#f1f5f9" stroke="#0f172a" stroke-width="5"/>
      <rect x="44" y="64" width="812" height="580" fill="url(#tone1)"/>
      <circle cx="450" cy="360" r="180" fill="#0f172a"/>
      <ellipse cx="450" cy="340" rx="115" ry="130" fill="#f8fafc"/>
      <rect x="372" y="308" width="60" height="18" rx="6" fill="#0f172a"/>
      <rect x="468" y="308" width="60" height="18" rx="6" fill="#0f172a"/>
      <rect x="412" y="314" width="14" height="8" rx="3" fill="#38bdf8"/>
      <rect x="474" y="314" width="14" height="8" rx="3" fill="#38bdf8"/>
      ${speechBubble(72, 92, 320, 96, ['This chart wasn’t drawn', 'by the Cartography Guild.'], 320, 260)}
      <rect x="44" y="666" width="396" height="606" fill="#0f172a" stroke="#0f172a" stroke-width="5"/>
      <circle cx="242" cy="968" r="130" fill="none" stroke="#38bdf8" stroke-width="6"/>
      <circle cx="242" cy="968" r="8" fill="#f8fafc"/>
      <text x="242" y="1165" text-anchor="middle" font-family="Cascadia Code, monospace" font-size="18" fill="#7dd3fc">35.6762° N · 139.6503° E</text>
      <rect x="462" y="666" width="394" height="606" fill="#ffffff" stroke="#0f172a" stroke-width="5"/>
      ${speechBubble(492, 740, 334, 120, ['Then who mapped', 'the sunken rails?'], 650, 920)}
      <rect x="520" y="990" width="280" height="220" rx="10" fill="#1e293b"/>
      <path d="M540 1160 L610 1070 L670 1120 L740 1020 L784 1160 Z" fill="#38bdf8" fill-opacity="0.7"/>
      `
    ),
    // P5: Cliffhanger ending
    mangaPageSvg(
      5,
      chTag,
      'TO BE CONTINUED',
      `
      <rect x="44" y="64" width="812" height="1208" fill="#090d16" stroke="#0f172a" stroke-width="5"/>
      <circle cx="450" cy="490" r="240" fill="#38bdf8" fill-opacity="0.14"/>
      <path d="M44 900 L300 620 L480 760 L680 540 L856 760 L856 1272 L44 1272 Z" fill="#1e293b"/>
      <rect x="442" y="340" width="16" height="460" fill="#38bdf8"/>
      <circle cx="450" cy="340" r="26" fill="#e0f2fe"/>
      ${speechBubble(120, 120, 440, 108, ['The beacon just answered', 'in three short pulses.'], 420, 310, true)}
      <text x="450" y="1090" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="48" font-weight="800" letter-spacing="6" fill="#f8fafc">${chNum === 1 ? 'END OF CHAPTER 01' : 'END OF DEMO CHAPTER'}</text>
      <text x="450" y="1142" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="22" font-weight="500" letter-spacing="4" fill="#38bdf8">${chNum === 1 ? 'NEXT: THE GLASS ARCHIPELAGO →' : 'PRESS [ OR ] TO SWITCH CHAPTERS'}</text>
      `
    ),
  ];
}

// 2. Paper Lantern Alley (Warm Kyoto slice-of-life CBZ + ComicInfo.xml)
const lanternCover = coverSvg({
  c1: '#1c1917',
  c2: '#3f2218',
  c3: '#120d0a',
  accent: '#fb923c',
  badge: 'CBZ · XML',
  jp: '提灯横丁',
  title1: 'PAPER LANTERN',
  title2: 'ALLEY',
  author: 'YUI SATO',
  vol: 'COMPLETE ED.',
  art: `
    <circle cx="450" cy="400" r="210" fill="#fb923c" fill-opacity="0.22"/>
    <!-- Hanging lanterns -->
    <g>
      <line x1="250" y1="0" x2="250" y2="250" stroke="#78350f" stroke-width="4"/>
      <ellipse cx="250" cy="320" rx="68" ry="86" fill="#fb923c"/>
      <ellipse cx="250" cy="320" rx="46" ry="70" fill="#fed7aa" fill-opacity="0.6"/>
      <rect x="218" y="226" width="64" height="16" rx="4" fill="#1c1917"/>
      <rect x="218" y="398" width="64" height="16" rx="4" fill="#1c1917"/>
    </g>
    <g>
      <line x1="640" y1="0" x2="640" y2="330" stroke="#78350f" stroke-width="4"/>
      <ellipse cx="640" cy="420" rx="82" ry="104" fill="#f97316"/>
      <ellipse cx="640" cy="420" rx="58" ry="84" fill="#ffedd5" fill-opacity="0.55"/>
      <rect x="602" y="308" width="76" height="18" rx="4" fill="#1c1917"/>
      <rect x="602" y="514" width="76" height="18" rx="4" fill="#1c1917"/>
    </g>
    <!-- Rain streaks -->
    <g stroke="#fed7aa" stroke-opacity="0.28" stroke-width="2">
      ${Array.from({ length: 24 }, (_, i) => `<line x1="${i * 42 + 12}" y1="${(i * 97) % 700}" x2="${i * 42 - 20}" y2="${((i * 97) % 700) + 120}"/>`).join('')}
    </g>
    <!-- Bookshop eaves -->
    <polygon points="0,780 900,720 900,820 0,860" fill="#1c1917"/>
    <rect x="110" y="640" width="220" height="180" fill="#292524" stroke="#fb923c" stroke-opacity="0.45" stroke-width="3"/>
    <rect x="132" y="662" width="176" height="136" fill="#fb923c" fill-opacity="0.24"/>
  `,
});

function lanternPages(chNum) {
  const palette = ['#292524', '#431407', '#1c1917', '#57534e', '#1f1612'];
  const captions = [
    ['Midnight rain on cedar eaves.', 'The bell above the door rings once.'],
    ['Warm tea steams beside', 'stacks of unreturned novels.'],
    ['“We only lend stories', 'that want to be found tonight.”'],
    ['Every bookmark left behind', 'remembers a rainy Tuesday.'],
    ['Take shelter until morning.', `End of Volume 0${chNum}.`],
  ];
  return palette.map((bg, i) =>
    svgWrap(
      900,
      1350,
      `
      <rect width="900" height="1350" fill="#faf5ed"/>
      <rect x="44" y="62" width="812" height="1208" rx="8" fill="${bg}" stroke="#1c1917" stroke-width="5"/>
      <circle cx="${260 + i * 90}" cy="${380 + (i % 2) * 110}" r="${120 + i * 16}" fill="#fb923c" fill-opacity="0.24"/>
      <ellipse cx="${260 + i * 90}" cy="${380 + (i % 2) * 110}" rx="68" ry="86" fill="#fb923c"/>
      <ellipse cx="${260 + i * 90}" cy="${380 + (i % 2) * 110}" rx="42" ry="64" fill="#ffedd5" fill-opacity="0.65"/>
      <g stroke="#fed7aa" stroke-opacity="0.22" stroke-width="2">
        ${Array.from({ length: 18 }, (_, j) => `<line x1="${60 + j * 44}" y1="${80 + ((j * 73) % 600)}" x2="${38 + j * 44}" y2="${180 + ((j * 73) % 600)}"/>`).join('')}
      </g>
      <rect x="44" y="880" width="812" height="390" fill="#0c0a09" fill-opacity="0.58"/>
      <text x="90" y="962" font-family="Segoe UI, sans-serif" font-size="22" font-weight="700" letter-spacing="3" fill="#fb923c">PAPER LANTERN ALLEY · CH. 0${chNum}</text>
      <text x="90" y="1040" font-family="Georgia, serif" font-size="40" font-weight="400" fill="#fafaf9">${escapeXml(captions[i][0])}</text>
      <text x="90" y="1100" font-family="Georgia, serif" font-size="40" font-weight="400" fill="#fed7aa">${escapeXml(captions[i][1])}</text>
      <text x="450" y="1320" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="15" font-weight="700" letter-spacing="3" fill="#78716c">PAGE ${i + 1} / 5 · CBZ ARCHIVE</text>
      `,
      '#faf5ed'
    )
  );
}

// 3. Solstice Meridian (Clean Architectural PDF Graphic Novel)
function solsticePages() {
  const scenes = [
    { t: 'SOLSTICE MERIDIAN', s: 'ISSUE 01 · PDF FORMAT', c1: '#1e1b4b', c2: '#312e81', acc: '#a78bfa', cap: 'When the noon shadow vanishes, the glass archive unlocks.' },
    { t: 'OBSERVATORY IV', s: 'NORTHERN PLATEAU', c1: '#0f172a', c2: '#1e293b', acc: '#38bdf8', cap: 'Three hundred mirrors aligned to a single winter star.' },
    { t: 'THE MERIDIAN LINE', s: '09:42 UTC', c1: '#311b47', c2: '#4c1d95', acc: '#f472b6', cap: 'Every city drawn on the map shifted half a degree west.' },
    { t: 'GLASS ATRIUM', s: 'SECTION C-12', c1: '#134e4a', c2: '#115e59', acc: '#2dd4bf', cap: 'Footsteps echo three seconds after they are taken.' },
    { t: 'ALIGNMENT COMPLETE', s: 'END OF ISSUE 01', c1: '#1e1b4b', c2: '#0f172a', acc: '#c4b5fd', cap: 'Continue in Issue 02 — rendered natively by pdfjs-dist.' },
  ];
  return scenes.map((sc, i) =>
    svgWrap(
      900,
      1350,
      `
      <defs>
        <linearGradient id="sg${i}" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${sc.c1}"/>
          <stop offset="100%" stop-color="${sc.c2}"/>
        </linearGradient>
      </defs>
      <rect width="900" height="1350" fill="url(#sg${i})"/>
      <g stroke="${sc.acc}" stroke-opacity="0.22" stroke-width="2">
        ${Array.from({ length: 9 }, (_, g) => `<line x1="${g * 112}" y1="0" x2="${g * 112}" y2="1350"/>`).join('')}
        ${Array.from({ length: 12 }, (_, g) => `<line x1="0" y1="${g * 120}" x2="900" y2="${g * 120}"/>`).join('')}
      </g>
      <circle cx="450" cy="${450 + (i % 2) * 40}" r="220" fill="${sc.acc}" fill-opacity="0.16"/>
      <polygon points="450,200 720,660 180,660" fill="none" stroke="${sc.acc}" stroke-width="5"/>
      <polygon points="450,310 620,600 280,600" fill="${sc.acc}" fill-opacity="0.25"/>
      <line x1="450" y1="120" x2="450" y2="860" stroke="#ffffff" stroke-opacity="0.45" stroke-width="2" stroke-dasharray="10 8"/>
      <rect x="64" y="84" width="142" height="38" rx="19" fill="${sc.acc}" fill-opacity="0.22" stroke="${sc.acc}" stroke-width="1.5"/>
      <text x="135" y="109" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="16" font-weight="700" letter-spacing="2" fill="#ffffff">PDF · P${i + 1}</text>
      <text x="68" y="960" font-family="Segoe UI, sans-serif" font-size="22" font-weight="600" letter-spacing="4" fill="${sc.acc}">${escapeXml(sc.s)}</text>
      <text x="68" y="1046" font-family="Segoe UI, sans-serif" font-size="58" font-weight="800" letter-spacing="-1.5" fill="#ffffff">${escapeXml(sc.t)}</text>
      <line x1="68" y1="1084" x2="240" y2="1084" stroke="${sc.acc}" stroke-width="5"/>
      ${(() => {
        const words = sc.cap.split(' ');
        let l1 = '', l2 = '';
        for (const w of words) {
          if ((l1 + ' ' + w).trim().length <= 40) l1 = (l1 + ' ' + w).trim();
          else l2 = (l2 + ' ' + w).trim();
        }
        return `<text x="68" y="1144" font-family="Segoe UI, sans-serif" font-size="28" font-weight="400" fill="#e2e8f0">${escapeXml(l1)}</text>
      <text x="68" y="1186" font-family="Segoe UI, sans-serif" font-size="28" font-weight="400" fill="#cbd5e1">${escapeXml(l2)}</text>`;
      })()}
      <text x="68" y="1270" font-family="Segoe UI, sans-serif" font-size="20" font-weight="500" fill="#94a3b8">ELENA VANCE &amp; DEVON PARK · NORTHSTAR COMICS</text>
      `,
      sc.c2
    )
  );
}

// 4. Driftwood Signal (Vertical Webtoon CB7 Archive)
const driftwoodCover = coverSvg({
  c1: '#042f2e',
  c2: '#0f766e',
  c3: '#021717',
  accent: '#5eead4',
  badge: 'CB7 · WEBTOON',
  jp: '漂流信号',
  title1: 'DRIFTWOOD',
  title2: 'SIGNAL',
  author: 'KENJI MORI',
  vol: 'EPISODE 01',
  art: `
    <circle cx="450" cy="390" r="215" fill="#5eead4" fill-opacity="0.18"/>
    <circle cx="450" cy="390" r="105" fill="#ccfbf1" fill-opacity="0.9"/>
    <!-- Lighthouse silhouette -->
    <polygon points="418,320 482,320 508,760 392,760" fill="#042f2e"/>
    <rect x="424" y="290" width="52" height="36" fill="#fef08a"/>
    <polygon points="450,256 410,292 490,292" fill="#042f2e"/>
    <!-- Light beams -->
    <polygon points="476,306 900,180 900,340 476,318" fill="#fef08a" fill-opacity="0.22"/>
    <polygon points="424,306 0,210 0,360 424,318" fill="#fef08a" fill-opacity="0.16"/>
    <!-- Ocean waves -->
    <path d="M0 720 Q 180 650 380 730 T 760 700 T 900 720 L 900 980 L 0 980 Z" fill="#022c22"/>
    <path d="M0 800 Q 240 740 480 810 T 900 780 L 900 1040 L 0 1040 Z" fill="#021717"/>
  `,
});

function driftwoodWebtoonStrips() {
  const colors = ['#021717', '#042f2e', '#083344', '#0f172a', '#06282a', '#021717'];
  const notes = [
    ['03:14 AM', 'Amber flash beneath the breakwall.'],
    ['··· — — — ···', 'Not a distress call. A calendar.'],
    ['LOW TIDE', 'Three submerged steel pylons appear.'],
    ['DEPTH 14M', 'A brass lantern burns behind glass.'],
    ['“HELLO?”', 'The radio hums in plain voice.'],
    ['EPISODE 01 COMPLETE', 'Scroll or switch mode anytime.'],
  ];
  return colors.map((bg, i) =>
    svgWrap(
      820,
      1460,
      `
      <rect width="820" height="1460" fill="${bg}"/>
      <circle cx="410" cy="540" r="${150 + i * 24}" fill="#5eead4" fill-opacity="0.13"/>
      <circle cx="410" cy="540" r="${72 + i * 8}" fill="${i === 3 ? '#fbbf24' : '#5eead4'}" fill-opacity="0.78"/>
      <line x1="60" y1="90" x2="760" y2="90" stroke="#5eead4" stroke-opacity="0.22" stroke-width="2"/>
      <text x="60" y="70" font-family="Cascadia Code, monospace" font-size="18" fill="#5eead4">DRIFTWOOD SIGNAL · STRIP ${i + 1}/6</text>
      <text x="410" y="940" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="48" font-weight="800" letter-spacing="2" fill="#f0fdfa">${escapeXml(notes[i][0])}</text>
      <text x="410" y="1008" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="26" font-weight="400" fill="#99f6e4">${escapeXml(notes[i][1])}</text>
      <line x1="330" y1="1064" x2="490" y2="1064" stroke="#5eead4" stroke-opacity="0.5" stroke-width="3"/>
      <text x="410" y="1380" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="18" letter-spacing="4" fill="#5eead4" fill-opacity="0.65">▼ VERTICAL WEBTOON · CB7 ARCHIVE ▼</text>
      `,
      bg
    )
  );
}

app.whenReady().then(async () => {
  await fsp.rm(outRoot, { recursive: true, force: true });
  await fsp.mkdir(outRoot, { recursive: true });

  const win = new BrowserWindow({
    width: 1200,
    height: 900,
    show: false,
    webPreferences: { offscreen: true, contextIsolation: true },
  });
  await win.loadURL('data:text/html;charset=utf-8,<html><body style="margin:0"></body></html>');

  async function renderSvgToJpg(svg, width, height, quality = 0.88) {
    const src = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
    const dataUrl = await win.webContents.executeJavaScript(`
      new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          const c = document.createElement('canvas');
          c.width = ${width};
          c.height = ${height};
          const ctx = c.getContext('2d');
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(0, 0, ${width}, ${height});
          ctx.drawImage(img, 0, 0, ${width}, ${height});
          resolve(c.toDataURL('image/jpeg', ${quality}));
        };
        img.onerror = reject;
        img.src = ${JSON.stringify(src)};
      });
    `);
    return Buffer.from(dataUrl.split(',')[1], 'base64');
  }

  // 1. Kurogane Horizon (Image Folders)
  console.log('Generating Kurogane Horizon (image folders)...');
  const kuroDir = path.join(outRoot, 'Kurogane Horizon');
  const kuroCh1 = path.join(kuroDir, 'Chapter 01 - Iron Clouds');
  const kuroCh2 = path.join(kuroDir, 'Chapter 02 - Glass Archipelago');
  await fsp.mkdir(kuroCh1, { recursive: true });
  await fsp.mkdir(kuroCh2, { recursive: true });
  await fsp.writeFile(path.join(kuroDir, 'cover.jpg'), await renderSvgToJpg(kuroganeCover, 900, 1350));

  for (const [chNum, dir] of [[1, kuroCh1], [2, kuroCh2]]) {
    const svgs = kuroganePages(chNum);
    for (let i = 0; i < svgs.length; i++) {
      const isWide = i === 2;
      const buf = await renderSvgToJpg(svgs[i], isWide ? 1800 : 900, 1350, 0.88);
      await fsp.writeFile(path.join(dir, `${String(i + 1).padStart(3, '0')}.jpg`), buf);
    }
  }

  // 2. Paper Lantern Alley (CBZ + ComicInfo.xml)
  console.log('Generating Paper Lantern Alley (CBZ + ComicInfo.xml)...');
  const lanternDir = path.join(outRoot, 'Paper Lantern Alley');
  await fsp.mkdir(lanternDir, { recursive: true });
  await fsp.writeFile(path.join(lanternDir, 'cover.jpg'), await renderSvgToJpg(lanternCover, 900, 1350));

  for (const chNum of [1, 2]) {
    const zip = new AdmZip();
    const xml = `<?xml version="1.0"?>
<ComicInfo>
  <Title>Rain on Cedar Eaves ${chNum}</Title>
  <Series>Paper Lantern Alley</Series>
  <Number>${chNum}</Number>
  <Summary>A quiet midnight Kyoto bookshop opens only when rain strikes its cedar eaves, lending forgotten volumes to sleepless strangers.</Summary>
  <Writer>Yui Sato</Writer>
  <Penciller>Yui Sato</Penciller>
  <Publisher>Koma Editions</Publisher>
  <Year>2024</Year>
  <Genre>Slice of Life, Drama, Supernatural</Genre>
  <Tags>CBZ Archive, ComicInfo, Cozy</Tags>
  <Manga>YesAndRightToLeft</Manga>
</ComicInfo>`;
    zip.addFile('ComicInfo.xml', Buffer.from(xml, 'utf8'));
    const pages = lanternPages(chNum);
    for (let i = 0; i < pages.length; i++) {
      const buf = await renderSvgToJpg(pages[i], 900, 1350, 0.88);
      zip.addFile(`${String(i + 1).padStart(3, '0')}.jpg`, buf);
    }
    zip.writeZip(path.join(lanternDir, `Chapter 0${chNum}.cbz`));
  }

  // 3. Solstice Meridian (PDF Comic)
  console.log('Generating Solstice Meridian (PDF)...');
  const solDir = path.join(outRoot, 'Solstice Meridian');
  await fsp.mkdir(solDir, { recursive: true });
  const pdfDoc = await PDFDocument.create();
  const solSvgs = solsticePages();
  for (let i = 0; i < solSvgs.length; i++) {
    const jpgBuf = await renderSvgToJpg(solSvgs[i], 900, 1350, 0.9);
    const img = await pdfDoc.embedJpg(jpgBuf);
    const page = pdfDoc.addPage([450, 675]);
    page.drawImage(img, { x: 0, y: 0, width: 450, height: 675 });
  }
  const pdfBytes = await pdfDoc.save();
  await fsp.writeFile(path.join(solDir, 'Issue 01.pdf'), pdfBytes);

  // 4. Driftwood Signal (CB7 / 7z Archive)
  console.log('Generating Driftwood Signal (CB7 via 7za)...');
  const driftDir = path.join(outRoot, 'Driftwood Signal');
  const driftTmp = path.join(driftDir, '_tmp_ep1');
  await fsp.mkdir(driftTmp, { recursive: true });
  await fsp.writeFile(path.join(driftDir, 'cover.jpg'), await renderSvgToJpg(driftwoodCover, 900, 1350));

  const strips = driftwoodWebtoonStrips();
  for (let i = 0; i < strips.length; i++) {
    const buf = await renderSvgToJpg(strips[i], 820, 1460, 0.86);
    await fsp.writeFile(path.join(driftTmp, `${String(i + 1).padStart(3, '0')}.jpg`), buf);
  }
  const cb7Path = path.join(driftDir, 'Episode 01.cb7');
  const res7z = spawnSync(path7za, ['a', '-t7z', cb7Path, path.join(driftTmp, '*')], { windowsHide: true });
  if (res7z.status !== 0) {
    console.warn('7za warning:', res7z.stderr?.toString());
  }
  await fsp.rm(driftTmp, { recursive: true, force: true });

  console.log('Demo library created at', outRoot);
  win.destroy();
  app.quit();
});
