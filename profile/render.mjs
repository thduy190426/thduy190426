import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderIconSvg } from './lib/icons.mjs';
import { buildNamePixelGrid } from './lib/pixelFont.mjs';
import { buildPortraitMatrix } from './lib/portrait.mjs';
import {
  apportionLanguages,
  buildSampleGithubData,
  computeActivityMix,
  computeMonthlyTotals,
  computeRecentDailyTrend,
  computeStreaks,
  computeWeekdayTotals,
  createSeededRng,
} from './lib/sampleData.mjs';
import {
  assembleSvg,
  createFontSubsetter,
  escapeXml,
  formatNumber,
  formatShortDate,
  hashSeed,
  shortCommitHash,
  wrapLines,
} from './lib/svgUtils.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const CONFIG_PATH = resolve(ROOT, 'profile', 'config.json');
const DATA_PATH = resolve(ROOT, 'profile', 'data', 'github.json');
const CARDS_DIR = resolve(ROOT, 'profile', 'cards');
const README_PATH = resolve(ROOT, 'README.md');
const FONT_REGULAR = resolve(ROOT, 'profile', 'fonts', 'JetBrainsMono-Regular.ttf');
const FONT_BOLD = resolve(ROOT, 'profile', 'fonts', 'JetBrainsMono-Bold.ttf');

const LANGUAGE_DOT_COLORS = {
  TypeScript: '#3178C6',
  JavaScript: '#E6C229',
  Java: '#D97706',
  Python: '#3572A5',
  'C++': '#F34B7D',
  'C#': '#7C3AED',
  C: '#64748B',
  HTML: '#E34C26',
  CSS: '#6366F1',
  Shell: '#10B981',
  Go: '#00ADD8',
  Rust: '#DEA584',
};

function formatUpdatedStamp(githubData, isSample) {
  if (isSample || !githubData?.fetchedAt) return 'Sample data';
  const dt = new Date(githubData.fetchedAt);
  if (Number.isNaN(dt.getTime())) return 'Live data';
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][
    dt.getUTCMonth()
  ];
  const day = String(dt.getUTCDate()).padStart(2, '0');
  const hh = String(dt.getUTCHours()).padStart(2, '0');
  const mm = String(dt.getUTCMinutes()).padStart(2, '0');
  return `Updated ${month} ${day}, ${hh}:${mm} UTC`;
}

function cardFrame(width, height, theme, radius = 18) {
  return `<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="${radius}" fill="${theme.card}" stroke="${theme.border}" stroke-width="1"/>`;
}

function sampleBadge(xRight, yTop, theme, isSample) {
  if (!isSample) return '';
  const w = 104;
  const h = 24;
  const x = xRight - w;
  return [
    `<g>`,
    `<rect x="${x}" y="${yTop}" width="${w}" height="${h}" rx="5" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1"/>`,
    `<rect x="${x + 9}" y="${yTop + 8}" width="8" height="8" rx="2" fill="${theme.squares[3]}"/>`,
    `<text x="${x + 23}" y="${yTop + 16}" font-size="10.5" font-weight="700" fill="${theme.secondary}">Sample data</text>`,
    `</g>`,
  ].join('');
}

function sectionHeader(width, tag, rightText, theme, { isSample = false } = {}) {
  const parts = [
    `<rect x="34" y="28" width="12" height="12" rx="3" fill="${theme.squares[3]}"/>`,
    `<text x="56" y="39" font-size="13" font-weight="700" letter-spacing="1.4" fill="${theme.secondary}">${escapeXml(tag)}</text>`,
  ];
  if (isSample) {
    parts.push(sampleBadge(width - 34, 22, theme, true));
  } else if (rightText) {
    parts.push(
      `<text x="${width - 34}" y="39" text-anchor="end" font-size="12" fill="${theme.secondary}">${escapeXml(rightText)}</text>`
    );
  }
  parts.push(`<line x1="34" y1="58" x2="${width - 34}" y2="58" stroke="${theme.border}" stroke-width="1"/>`);
  return parts.join('');
}

/* ============================================================================
 * 1. HEADER CARD (1280 x 420)
 * ============================================================================ */
async function renderHeaderCard(config, portraitMatrix, mode, buildFontCss) {
  const W = 1280;
  const H = 420;
  const theme = config.colors[mode];
  const isDark = mode === 'dark';

  // Left: 40x40 portrait mosaic inside 360x360 frame at (36, 30)
  const pX = 36;
  const pY = 30;
  const pPitch = 9;
  const pSize = 7.3;
  const pOffset = (360 - (40 * pPitch - (pPitch - pSize))) / 2;

  const portraitBgRects = [];
  const portraitFgRects = [];

  for (let r = 0; r < 40; r += 1) {
    for (let c = 0; c < 40; c += 1) {
      const x = +(pX + pOffset + c * pPitch).toFixed(1);
      const y = +(pY + pOffset + r * pPitch).toFixed(1);
      const bin = portraitMatrix[r][c];
      portraitBgRects.push(`<use href="#ps" x="${x}" y="${y}"/>`);
      if (bin !== 0) {
        // Flip shade ramp between light and dark so the face always reads naturally
        const shadeIdx = isDark ? bin - 1 : 7 - bin;
        const fill = theme.faceShades[shadeIdx];
        const delay = (((r + c) / 78) * 1.25).toFixed(2);
        portraitFgRects.push(
          `<rect class="px" x="${x}" y="${y}" width="${pSize}" height="${pSize}" rx="1.6" fill="${fill}" style="animation-delay:${delay}s"/>`
        );
      }
    }
  }

  // Right: 5x7 pixel font name on 51x11 contribution grid
  const { grid, rows, cols, text: shortName } = buildNamePixelGrid(config.shortName, {
    padX: 2,
    padY: 2,
    minCols: 51,
  });

  const gX = 432;
  const gY = 68;
  const gPitch = 15.8;
  const gSize = 12.8;
  const rng = createSeededRng(hashSeed(`${config.username}:${shortName}`));

  const baseGridRects = [];
  const randNoiseRects = [];
  const nameRects = [];
  const clipRects = [];

  const namePrimary = isDark ? theme.squares[4] : theme.squares[3];
  const nameAccent = isDark ? theme.squares[3] : theme.squares[4];

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const x = +(gX + c * gPitch).toFixed(1);
      const y = +(gY + r * gPitch).toFixed(1);
      baseGridRects.push(`<use href="#gs" x="${x}" y="${y}"/>`);

      // Initial random contribution graph state
      const roll = rng();
      if (roll > 0.44) {
        const lvl = roll > 0.88 ? 3 : roll > 0.72 ? 2 : 1;
        const colDelay = ((c / cols) * 0.65).toFixed(2);
        randNoiseRects.push(
          `<rect class="rn" x="${x}" y="${y}" width="${gSize}" height="${gSize}" rx="2.6" fill="${theme.squares[lvl]}" style="animation-delay:${colDelay}s"/>`
        );
      }

      if (grid[r][c]) {
        const fill = r <= 4 ? namePrimary : nameAccent;
        const colDelay = ((c / cols) * 0.85 + (r % 3) * 0.015).toFixed(2);
        nameRects.push(
          `<rect class="nm" x="${x}" y="${y}" width="${gSize}" height="${gSize}" rx="2.6" fill="${fill}" style="animation-delay:${colDelay}s"/>`
        );
        clipRects.push(`<rect x="${x}" y="${y}" width="${gSize}" height="${gSize}" rx="2.6"/>`);
      }
    }
  }

  const gridWidth = cols * gPitch;
  const gridHeight = rows * gPitch;

  // Mini contribution legend at bottom right
  const legendStartX = 1094;
  const legendY = 368;
  const legendSquares = theme.squares
    .map(
      (col, idx) =>
        `<rect x="${legendStartX + 36 + idx * 16}" y="${legendY - 10}" width="11" height="11" rx="2.4" fill="${col}"/>`
    )
    .join('');

  // Location pin crisp square-styled line icon
  const pinIcon = `<g transform="translate(432, 317)" fill="none" stroke="${theme.squares[3]}" stroke-width="1.6"><path d="M7 1.5C4.2 1.5 2 3.7 2 6.5C2 10.2 7 14.5 7 14.5C7 14.5 12 10.2 12 6.5C12 3.7 9.8 1.5 7 1.5Z"/><rect x="5.4" y="4.9" width="3.2" height="3.2" rx="0.8" fill="${theme.squares[3]}" stroke="none"/></g>`;

  const sheenColor = theme.sheen || (isDark ? '#FFFFFF' : '#F4FFF7');
  const sheenOpacity = isDark ? '0.68' : '0.72';

  const css = `
    .px,.nm,.rn{transform-box:fill-box;transform-origin:center;}
    .px{opacity:1;transform:scale(1);animation:facePop 12s cubic-bezier(.22,.9,.32,1) infinite both;}
    .rn{opacity:0;transform:scale(0.5);animation:noiseWave 12s ease-in-out infinite both;}
    .nm{opacity:1;transform:scale(1);animation:nameWave 12s cubic-bezier(.22,.9,.32,1) infinite both;}
    .sheen{animation:lightSweep 12s ease-in-out infinite;}
    .sub-in{opacity:1;animation:subReveal 12s ease-out infinite both;}
    @keyframes facePop{
      0%{opacity:0;transform:scale(0.25);}
      4%{opacity:1;transform:scale(1.08);}
      6.5%{opacity:1;transform:scale(1);}
      85%{opacity:1;transform:scale(1);}
      90%{opacity:0;transform:scale(0.35);}
      100%{opacity:0;transform:scale(0.25);}
    }
    @keyframes noiseWave{
      0%{opacity:0.9;transform:scale(1);}
      6%{opacity:0.9;transform:scale(1);}
      12%{opacity:0;transform:scale(0.4);}
      88%{opacity:0;transform:scale(0.4);}
      94%{opacity:0.9;transform:scale(1);}
      100%{opacity:0.9;transform:scale(1);}
    }
    @keyframes nameWave{
      0%{opacity:0;transform:scale(0.25);}
      5%{opacity:0;transform:scale(0.25);}
      10%{opacity:1;transform:scale(1.12);}
      13%{opacity:1;transform:scale(1);}
      85%{opacity:1;transform:scale(1);}
      90%{opacity:0;transform:scale(0.35);}
      100%{opacity:0;transform:scale(0.25);}
    }
    @keyframes lightSweep{
      0%,26%{transform:translateX(-220px);opacity:0;}
      29%{opacity:1;}
      43%{transform:translateX(${Math.round(gridWidth + 240)}px);opacity:1;}
      46%,58%{transform:translateX(-220px);opacity:0;}
      61%{opacity:1;}
      75%{transform:translateX(${Math.round(gridWidth + 240)}px);opacity:1;}
      78%,100%{transform:translateX(${Math.round(gridWidth + 240)}px);opacity:0;}
    }
    @keyframes subReveal{
      0%,9%{opacity:0;transform:translateY(6px);}
      16%{opacity:1;transform:translateY(0);}
      87%{opacity:1;transform:translateY(0);}
      93%{opacity:0;transform:translateY(4px);}
      100%{opacity:0;transform:translateY(6px);}
    }
  `;

  const body = [
    `<defs>`,
    `<rect id="ps" width="${pSize}" height="${pSize}" rx="1.6"/>`,
    `<rect id="gs" width="${gSize}" height="${gSize}" rx="2.6"/>`,
    `<clipPath id="name-clip">${clipRects.join('')}</clipPath>`,
    `<linearGradient id="sheen-grad" x1="0%" y1="0%" x2="100%" y2="0%">`,
    `<stop offset="0%" stop-color="${sheenColor}" stop-opacity="0"/>`,
    `<stop offset="50%" stop-color="${sheenColor}" stop-opacity="${sheenOpacity}"/>`,
    `<stop offset="100%" stop-color="${sheenColor}" stop-opacity="0"/>`,
    `</linearGradient>`,
    `</defs>`,
    cardFrame(W, H, theme, 18),
    // Portrait card border subtle inset
    `<rect x="${pX - 4}" y="${pY - 4}" width="368" height="368" rx="12" fill="none" stroke="${theme.border}" stroke-width="1"/>`,
    `<g fill="${theme.squares[0]}">${portraitBgRects.join('')}</g>`,
    `<g>${portraitFgRects.join('')}</g>`,
    // Right top micro bar
    `<rect x="${gX}" y="30" width="10" height="10" rx="2.5" fill="${theme.squares[3]}"/>`,
    `<text x="${gX + 18}" y="39.5" font-size="12" font-weight="700" letter-spacing="1.2" fill="${theme.secondary}">@${escapeXml(config.username)} · GITHUB PROFILE</text>`,
    `<text x="${W - 36}" y="39.5" text-anchor="end" font-size="11.5" fill="${theme.secondary}">${escapeXml(config.fullName)}</text>`,
    // Pixel-font name grid
    `<g fill="${theme.squares[0]}">${baseGridRects.join('')}</g>`,
    `<g>${randNoiseRects.join('')}</g>`,
    `<g>${nameRects.join('')}</g>`,
    // Soft light sweep clipped strictly to active name squares
    `<g class="motion-only" clip-path="url(#name-clip)">`,
    `<rect class="sheen" x="${gX}" y="${gY - 24}" width="180" height="${Math.round(gridHeight + 48)}" fill="url(#sheen-grad)" transform="skewX(-18)"/>`,
    `</g>`,
    // Divider and role/location underneath
    `<line x1="${gX}" y1="264" x2="${W - 36}" y2="264" stroke="${theme.border}" stroke-width="1"/>`,
    `<g class="sub-in">`,
    `<text x="${gX}" y="300" font-size="21" font-weight="700" fill="${theme.text}">${escapeXml(config.role)}</text>`,
    pinIcon,
    `<text x="${gX + 22}" y="330" font-size="14.5" fill="${theme.secondary}">${escapeXml(config.location)}</text>`,
    `<text x="${gX}" y="376" font-size="12" fill="${theme.secondary}">Built from contribution squares · CSS animated · Light &amp; Dark</text>`,
    `</g>`,
    // Legend bottom-right
    `<text x="${legendStartX}" y="${legendY - 1}" font-size="11" fill="${theme.secondary}">Less</text>`,
    legendSquares,
    `<text x="${legendStartX + 120}" y="${legendY - 1}" font-size="11" fill="${theme.secondary}">More</text>`,
  ].join('');

  return assembleSvg({
    width: W,
    height: H,
    title: `${config.shortName} — ${config.role} (${config.location})`,
    css,
    body,
    buildFontCss,
  });
}

/* ============================================================================
 * 2. ABOUT CARD (1280 x 320) — git log --graph
 * ============================================================================ */
async function renderAboutCard(config, mode, buildFontCss) {
  const W = 1280;
  const H = 320;
  const theme = config.colors[mode];
  const commits = (config.about || []).slice(0, 4);

  const startY = 104;
  const rowGap = 54;
  const trunkX = 62;
  const firstY = startY;
  const lastY = startY + Math.max(0, commits.length - 1) * rowGap;
  const trunkLen = Math.max(10, lastY - firstY);

  // Subtle decorative branch fork between commit 1 and commit 3 for authentic git log --graph look
  const branchPath =
    commits.length >= 3
      ? `M ${trunkX} ${firstY + 6} C ${trunkX} ${firstY + 26}, ${trunkX + 26} ${firstY + 22}, ${trunkX + 26} ${firstY + rowGap} L ${trunkX + 26} ${firstY + rowGap + 18} C ${trunkX + 26} ${firstY + rowGap + 38}, ${trunkX} ${firstY + rowGap + 34}, ${trunkX} ${firstY + rowGap * 2}`
      : '';

  const rowsMarkup = commits
    .map((item, idx) => {
      const y = startY + idx * rowGap;
      const hash = shortCommitHash(`${item.message}|${item.date}`);
      const delay = (0.18 + idx * 0.34).toFixed(2);
      const isHead = idx === 0;
      const refText = item.ref || (isHead ? 'HEAD -> main' : '');
      const nodeFill = isHead ? theme.squares[4] : idx === 1 ? theme.squares[3] : theme.squares[2];

      let msgX = 190;
      let refBadge = '';
      if (refText) {
        const badgeText = `(${refText})`;
        const badgeW = Math.round(badgeText.length * 8.2 + 20);
        refBadge = [
          `<rect x="${msgX}" y="${y - 16}" width="${badgeW}" height="24" rx="5" fill="${theme.squares[0]}" stroke="${theme.squares[3]}" stroke-width="1"/>`,
          `<text x="${msgX + 10}" y="${y}" font-size="12.5" font-weight="700" fill="${theme.squares[isHead && mode === 'dark' ? 4 : 3]}">${escapeXml(badgeText)}</text>`,
        ].join('');
        msgX += badgeW + 14;
      }

      const maxMsgChars = Math.floor((W - 175 - msgX) / 9);
      const msg =
        item.message.length > maxMsgChars
          ? `${item.message.slice(0, Math.max(12, maxMsgChars - 1))}…`
          : item.message;

      // Subtle row highlight for HEAD
      const rowBg = isHead
        ? `<rect x="96" y="${y - 22}" width="${W - 130}" height="38" rx="7" fill="${theme.squares[0]}" opacity="0.55"/>`
        : '';

      return [
        `<g class="commit-row" style="animation-delay:${delay}s">`,
        rowBg,
        `<rect x="${trunkX - 7}" y="${y - 10}" width="14" height="14" rx="3.2" fill="${nodeFill}" stroke="${theme.card}" stroke-width="2.5"/>`,
        `<text x="108" y="${y}" font-size="14" font-weight="700" fill="${theme.squares[mode === 'dark' ? 4 : 3]}">${hash}</text>`,
        refBadge,
        `<text x="${msgX}" y="${y}" font-size="14.5" font-weight="${isHead ? '700' : '400'}" fill="${theme.text}">${escapeXml(msg)}</text>`,
        `<text x="${W - 44}" y="${y}" text-anchor="end" font-size="13" fill="${theme.secondary}">${escapeXml(item.date)}</text>`,
        `</g>`,
      ].join('');
    })
    .join('');

  const css = `
    .trunk{stroke-dasharray:${trunkLen};stroke-dashoffset:0;animation:drawLine 12s cubic-bezier(.25,.8,.25,1) infinite both;}
    .fork{stroke-dasharray:180;stroke-dashoffset:0;animation:drawFork 12s cubic-bezier(.25,.8,.25,1) infinite both;}
    .commit-row{opacity:1;transform:translateX(0);animation:rowPop 12s cubic-bezier(.22,.9,.32,1) infinite both;}
    @keyframes drawLine{
      0%{stroke-dashoffset:${trunkLen};}
      18%{stroke-dashoffset:0;}
      85%{stroke-dashoffset:0;}
      93%{stroke-dashoffset:${trunkLen};}
      100%{stroke-dashoffset:${trunkLen};}
    }
    @keyframes drawFork{
      0%,5%{stroke-dashoffset:180;opacity:0;}
      22%{stroke-dashoffset:0;opacity:0.75;}
      85%{stroke-dashoffset:0;opacity:0.75;}
      92%{stroke-dashoffset:180;opacity:0;}
      100%{stroke-dashoffset:180;opacity:0;}
    }
    @keyframes rowPop{
      0%{opacity:0;transform:translateX(-10px);}
      6%{opacity:1;transform:translateX(0);}
      82%{opacity:1;transform:translateX(0);}
      89%{opacity:0;transform:translateX(-6px);}
      100%{opacity:0;transform:translateX(-10px);}
    }
  `;

  const body = [
    cardFrame(W, H, theme, 18),
    sectionHeader(W, '01 / ABOUT', `$ git log --graph --oneline -n ${commits.length}`, theme),
    `<line class="trunk" x1="${trunkX}" y1="${firstY}" x2="${trunkX}" y2="${lastY}" stroke="${theme.squares[2]}" stroke-width="2.6" stroke-linecap="round"/>`,
    branchPath
      ? `<path class="fork" d="${branchPath}" fill="none" stroke="${theme.squares[1]}" stroke-width="2" stroke-linecap="round"/>`
      : '',
    rowsMarkup,
  ].join('');

  return assembleSvg({
    width: W,
    height: H,
    title: `About ${config.fullName} — Git Log`,
    css,
    body,
    buildFontCss,
  });
}

/* ============================================================================
 * 3. STACK CARD (1280 x 384) — 8 square tiles per row, flipping in one by one
 * ============================================================================ */
async function renderStackCard(config, mode, buildFontCss) {
  const W = 1280;
  const cols = 8;
  const items = (config.stack || []).slice(0, 16);
  const rows = Math.max(1, Math.ceil(items.length / cols));
  const tileSize = 128;
  const gapX = 22;
  const gapY = 20;
  const totalW = cols * tileSize + (cols - 1) * gapX;
  const startX = (W - totalW) / 2;
  const startY = 82;
  const H = startY + rows * tileSize + (rows - 1) * gapY + 34;
  const theme = config.colors[mode];

  const iconColor = mode === 'dark' ? theme.squares[4] : theme.squares[3];

  const tilesMarkup = items
    .map((tool, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = startX + col * (tileSize + gapX);
      const y = startY + row * (tileSize + gapY);
      const delay = (idx * 0.085).toFixed(2);
      const dotShade = theme.squares[1 + ((idx + row) % 3)];
      const iconMarkup = renderIconSvg(tool.icon || tool.name, {
        x: x + (tileSize - 38) / 2,
        y: y + 27,
        size: 38,
        color: iconColor,
      });

      return [
        `<g class="tile" style="animation-delay:${delay}s">`,
        `<rect x="${x}" y="${y}" width="${tileSize}" height="${tileSize}" rx="12" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1"/>`,
        `<rect x="${x + tileSize - 17}" y="${y + 11}" width="6" height="6" rx="1.5" fill="${dotShade}"/>`,
        iconMarkup,
        `<text x="${x + tileSize / 2}" y="${y + 98}" text-anchor="middle" font-size="13" font-weight="700" fill="${theme.text}">${escapeXml(tool.name)}</text>`,
        `</g>`,
      ].join('');
    })
    .join('');

  const css = `
    .tile{transform-box:fill-box;transform-origin:center;opacity:1;transform:scaleX(1) scaleY(1);animation:tileFlip 12s cubic-bezier(.2,.85,.3,1) infinite both;}
    @keyframes tileFlip{
      0%{opacity:0;transform:scaleX(0.04) scaleY(0.9);}
      5%{opacity:1;transform:scaleX(1.06) scaleY(1);}
      8%{opacity:1;transform:scaleX(1) scaleY(1);}
      84%{opacity:1;transform:scaleX(1) scaleY(1);}
      90%{opacity:0;transform:scaleX(0.04) scaleY(0.9);}
      100%{opacity:0;transform:scaleX(0.04) scaleY(0.9);}
    }
  `;

  const body = [
    cardFrame(W, H, theme, 18),
    sectionHeader(W, '02 / STACK', `${items.length} tools · ${rows}×${cols} square grid`, theme),
    tilesMarkup,
  ].join('');

  return assembleSvg({
    width: W,
    height: H,
    title: `Tech Stack — ${items.map((t) => t.name).join(', ')}`,
    css,
    body,
    buildFontCss,
  });
}

/* ============================================================================
 * 4. STATS CARD (630 x 360, Half Width) — Log-scale stacked dropping blocks
 * ============================================================================ */
async function renderStatsCard(config, githubData, isSample, mode, buildFontCss) {
  const W = 630;
  const H = 360;
  const theme = config.colors[mode];
  const stats = githubData.stats;

  const metrics = [
    { label: 'Commits', value: stats.commits ?? 0 },
    { label: 'PRs', value: stats.pullRequests ?? 0 },
    { label: 'Issues', value: stats.issues ?? 0 },
    { label: 'Stars', value: stats.stars ?? 0 },
    { label: 'Repos', value: stats.repos ?? 0 },
  ];

  const maxVal = Math.max(100, ...metrics.map((m) => m.value));
  const maxBlocks = 9;
  const blockW = 24;
  const blockH = 14;
  const blockGapX = 4;
  const blockGapY = 5;
  const towerW = blockW * 2 + blockGapX; // Twin contribution squares per tier = 52px
  const baseY = 286;
  const colSpacing = 112;
  const startX = (W - ((metrics.length - 1) * colSpacing + towerW)) / 2;

  const towersMarkup = metrics
    .map((m, colIdx) => {
      const tx = startX + colIdx * colSpacing;
      const centerX = tx + towerW / 2;
      const blocks =
        m.value <= 0
          ? 0
          : Math.max(
              1,
              Math.min(
                maxBlocks,
                Math.round(1 + (Math.log10(m.value + 1) / Math.log10(maxVal + 1)) * (maxBlocks - 1))
              )
            );

      const parts = [];
      // Ghost background column of empty squares
      for (let tier = 0; tier < maxBlocks; tier += 1) {
        const by = baseY - (tier + 1) * (blockH + blockGapY);
        parts.push(
          `<rect x="${tx}" y="${by}" width="${blockW}" height="${blockH}" rx="3" fill="${theme.squares[0]}" opacity="0.55"/>`,
          `<rect x="${tx + blockW + blockGapX}" y="${by}" width="${blockW}" height="${blockH}" rx="3" fill="${theme.squares[0]}" opacity="0.55"/>`
        );
      }

      // Active stacked blocks dropping in bottom -> top
      for (let tier = 0; tier < blocks; tier += 1) {
        const by = baseY - (tier + 1) * (blockH + blockGapY);
        const shadeIndex = Math.min(4, 1 + Math.floor((tier / Math.max(1, maxBlocks - 1)) * 3.4));
        const fill = theme.squares[shadeIndex];
        const delay = (colIdx * 0.16 + tier * 0.085).toFixed(2);
        parts.push(
          `<g class="blk" style="animation-delay:${delay}s">`,
          `<rect x="${tx}" y="${by}" width="${blockW}" height="${blockH}" rx="3" fill="${fill}"/>`,
          `<rect x="${tx + blockW + blockGapX}" y="${by}" width="${blockW}" height="${blockH}" rx="3" fill="${fill}"/>`,
          `</g>`
        );
      }

      // Value on top of the tower
      const topY = baseY - blocks * (blockH + blockGapY) - 10;
      const labelDelay = (colIdx * 0.16 + blocks * 0.085 + 0.08).toFixed(2);
      parts.push(
        `<text class="num" x="${centerX}" y="${topY}" text-anchor="middle" font-size="16" font-weight="700" fill="${theme.text}" style="animation-delay:${labelDelay}s">${escapeXml(formatNumber(m.value))}</text>`,
        `<text x="${centerX}" y="${baseY + 20}" text-anchor="middle" font-size="12" font-weight="700" fill="${theme.secondary}">${escapeXml(m.label)}</text>`
      );

      return parts.join('');
    })
    .join('');

  const css = `
    .blk{opacity:1;transform:translateY(0);animation:blockDrop 12s cubic-bezier(.2,.9,.3,1) infinite both;}
    .num{opacity:1;transform:translateY(0);animation:numPop 12s ease-out infinite both;}
    @keyframes blockDrop{
      0%{opacity:0;transform:translateY(-24px);}
      4.5%{opacity:1;transform:translateY(2px);}
      7%{opacity:1;transform:translateY(0);}
      84%{opacity:1;transform:translateY(0);}
      90%{opacity:0;transform:translateY(10px);}
      100%{opacity:0;transform:translateY(-24px);}
    }
    @keyframes numPop{
      0%{opacity:0;transform:translateY(-8px);}
      5%{opacity:1;transform:translateY(0);}
      84%{opacity:1;transform:translateY(0);}
      90%{opacity:0;transform:translateY(4px);}
      100%{opacity:0;transform:translateY(-8px);}
    }
  `;

  const statsStamp = formatUpdatedStamp(githubData, isSample);
  const body = [
    cardFrame(W, H, theme, 18),
    sectionHeader(W, '03 / STATS', `${formatNumber(stats.followers ?? 0)} followers`, theme, {
      isSample,
    }),
    `<line x1="34" y1="${baseY + 2}" x2="${W - 34}" y2="${baseY + 2}" stroke="${theme.border}" stroke-width="1"/>`,
    towersMarkup,
    `<text x="34" y="${H - 18}" font-size="10.5" fill="${theme.secondary}">Log scale · 1y commits · all-time PRs/issues · ${escapeXml(statsStamp)}</text>`,
  ].join('');

  return assembleSvg({
    width: W,
    height: H,
    slotWidth: 640,
    offsetX: 0,
    title: `GitHub Stats — ${metrics.map((m) => `${m.label}: ${m.value}`).join(', ')}`,
    css,
    body,
    buildFontCss,
  });
}

/* ============================================================================
 * 5. LANGUAGES CARD (630 x 360, Half Width) — 10x10 grid (1% per square)
 * ============================================================================ */
async function renderLanguagesCard(config, githubData, isSample, mode, buildFontCss) {
  const W = 630;
  const H = 360;
  const theme = config.colors[mode];
  const entries = apportionLanguages(githubData.languages, 5);

  // Distinct palette shades built from the accent scale so all 6 buckets read crisply
  const palette =
    theme.languagePalette ||
    (mode === 'dark'
      ? [theme.squares[4], theme.squares[3], theme.squares[2], theme.secondary, theme.squares[1], theme.border]
      : [theme.squares[4], theme.squares[3], theme.squares[2], theme.squares[1], theme.secondary, theme.border]);

  // Build flat array of 100 cells
  const cells = [];
  entries.forEach((entry, bucketIdx) => {
    const color = palette[bucketIdx % palette.length];
    for (let k = 0; k < entry.pct; k += 1) {
      cells.push({ bucketIdx, color });
    }
  });

  const gridX = 34;
  const gridY = 82;
  const sq = 20;
  const gap = 4;
  const pitch = sq + gap;

  const baseSquares = [];
  const filledSquares = [];

  for (let i = 0; i < 100; i += 1) {
    const r = Math.floor(i / 10);
    const c = i % 10;
    const x = gridX + c * pitch;
    const y = gridY + r * pitch;
    baseSquares.push(
      `<rect x="${x}" y="${y}" width="${sq}" height="${sq}" rx="3.5" fill="${theme.squares[0]}"/>`
    );
    const cell = cells[i] || { color: palette[palette.length - 1] };
    const delay = (i * 0.017).toFixed(2);
    filledSquares.push(
      `<rect class="wsq" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="3.5" fill="${cell.color}" style="animation-delay:${delay}s"/>`
    );
  }

  // Right side legend
  const legX = 304;
  const legW = W - legX - 34;
  const legStartY = 92;
  const legRowH = 39;

  let cumulativePct = 0;
  const legendMarkup = entries
    .map((entry, idx) => {
      const y = legStartY + idx * legRowH;
      const color = palette[idx % palette.length];
      const delay = (cumulativePct * 0.017).toFixed(2);
      cumulativePct += entry.pct;

      const miniCount = 12;
      const miniFilled = Math.max(1, Math.round((entry.pct / 100) * miniCount));
      const miniBar = Array.from({ length: miniCount }, (_, b) => {
        const bx = legX + b * 10;
        const bFill = b < miniFilled ? color : theme.squares[0];
        return `<rect x="${bx}" y="${y + 18}" width="7" height="5" rx="1.4" fill="${bFill}"/>`;
      }).join('');

      return [
        `<g class="leg-row" style="animation-delay:${delay}s">`,
        `<rect x="${legX}" y="${y}" width="13" height="13" rx="3" fill="${color}"/>`,
        `<text x="${legX + 22}" y="${y + 11}" font-size="13.5" font-weight="700" fill="${theme.text}">${escapeXml(entry.name)}</text>`,
        `<text x="${legX + legW}" y="${y + 11}" text-anchor="end" font-size="13.5" font-weight="700" fill="${theme.secondary}">${entry.pct}%</text>`,
        miniBar,
        `</g>`,
      ].join('');
    })
    .join('');

  const css = `
    .wsq{transform-box:fill-box;transform-origin:center;opacity:1;transform:scale(1);animation:wafflePop 12s cubic-bezier(.2,.9,.3,1) infinite both;}
    .leg-row{opacity:1;transform:translateX(0);animation:legIn 12s ease-out infinite both;}
    @keyframes wafflePop{
      0%{opacity:0;transform:scale(0.2);}
      3.5%{opacity:1;transform:scale(1.1);}
      6%{opacity:1;transform:scale(1);}
      82%{opacity:1;transform:scale(1);}
      88%{opacity:0;transform:scale(0.25);}
      100%{opacity:0;transform:scale(0.2);}
    }
    @keyframes legIn{
      0%{opacity:0;transform:translateX(8px);}
      6%{opacity:1;transform:translateX(0);}
      82%{opacity:1;transform:translateX(0);}
      88%{opacity:0;transform:translateX(4px);}
      100%{opacity:0;transform:translateX(8px);}
    }
  `;

  const body = [
    cardFrame(W, H, theme, 18),
    sectionHeader(W, '04 / LANGUAGES', '1 square = 1%', theme, { isSample }),
    `<g>${baseSquares.join('')}</g>`,
    `<g>${filledSquares.join('')}</g>`,
    legendMarkup,
    `<text x="34" y="${H - 18}" font-size="11" fill="${theme.secondary}">10×10 grid · 1 square = 1% of public code</text>`,
  ].join('');

  return assembleSvg({
    width: W,
    height: H,
    slotWidth: 640,
    offsetX: 10,
    title: `Top Languages — ${entries.map((e) => `${e.name} ${e.pct}%`).join(', ')}`,
    css,
    body,
    buildFontCss,
  });
}

/* ============================================================================
 * 6. STREAK CARD (1280 x 336) — Full year graph + sequential longest streak
 * ============================================================================ */
function levelToSquareIndex(level, count) {
  if (count <= 0 || level === 'NONE') return 0;
  if (level === 'FIRST_QUARTILE') return 1;
  if (level === 'SECOND_QUARTILE') return 2;
  if (level === 'THIRD_QUARTILE') return 3;
  if (level === 'FOURTH_QUARTILE') return 4;
  return Math.min(4, Math.max(1, Math.ceil(count / 3)));
}

async function renderStreakCard(config, githubData, isSample, mode, buildFontCss) {
  const W = 1280;
  const H = 336;
  const theme = config.colors[mode];
  const weeks = (githubData.calendar?.weeks || []).slice(-53);
  const streaks = computeStreaks(weeks);
  const totalContribs = githubData.calendar?.totalContributions ?? streaks.total;

  // Map longest streak dates -> 0-based chronological index
  const longestIndexByDate = new Map();
  streaks.longest.dates.forEach((date, idx) => longestIndexByDate.set(date, idx));
  const longestLen = streaks.longest.dates.length;
  const streakStep = Math.min(0.065, 1.35 / Math.max(1, longestLen));

  const gridX = 68;
  const gridY = 114;
  const sq = 13;
  const gap = 3.2;
  const pitch = sq + gap;

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthLabels = [];
  let prevMonth = -1;
  let lastLabelX = -100;

  const baseRects = [];
  const activeRects = [];
  const streakHiRects = [];

  const hiFill = theme.highlightFill || theme.squares[4];
  const hiStroke = theme.highlightStroke || theme.text;

  weeks.forEach((week, col) => {
    const x = (gridX + col * pitch).toFixed(1);
    const firstDay = week[0];
    if (firstDay?.date) {
      const m = Number(firstDay.date.slice(5, 7)) - 1;
      const lx = gridX + col * pitch;
      if (m !== prevMonth && lx - lastLabelX >= 44) {
        monthLabels.push(
          `<text x="${lx.toFixed(1)}" y="${gridY - 12}" font-size="11" fill="${theme.secondary}">${MONTHS[m]}</text>`
        );
        prevMonth = m;
        lastLabelX = lx;
      }
    }

    week.forEach((day, row) => {
      const y = +(gridY + row * pitch).toFixed(1);
      baseRects.push(`<use href="#cs" x="${+x}" y="${y}"/>`);

      const lvl = levelToSquareIndex(day.level, day.count);
      if (lvl > 0) {
        const colDelay = (col * 0.02 + row * 0.006).toFixed(2);
        activeRects.push(
          `<rect class="cal" x="${+x}" y="${y}" width="${sq}" height="${sq}" rx="2.6" fill="${theme.squares[lvl]}" style="animation-delay:${colDelay}s"/>`
        );
      }

      if (longestIndexByDate.has(day.date)) {
        const sIdx = longestIndexByDate.get(day.date);
        const sDelay = (1.3 + sIdx * streakStep).toFixed(2);
        streakHiRects.push(
          `<rect class="stk" x="${+(Number(x) - 0.6).toFixed(1)}" y="${+(y - 0.6).toFixed(1)}" width="${+(sq + 1.2).toFixed(1)}" height="${+(sq + 1.2).toFixed(1)}" rx="3" fill="${hiFill}" stroke="${hiStroke}" stroke-width="1.3" style="animation-delay:${sDelay}s"/>`
        );
      }
    });
  });

  // Weekday labels
  const dayLabels = [
    { row: 1, text: 'Mon' },
    { row: 3, text: 'Wed' },
    { row: 5, text: 'Fri' },
  ]
    .map(
      (d) =>
        `<text x="34" y="${(gridY + d.row * pitch + 10.5).toFixed(1)}" font-size="10.5" fill="${theme.secondary}">${d.text}</text>`
    )
    .join('');

  // Legend below graph
  const legY = gridY + 7 * pitch + 28;
  const legSquares = theme.squares
    .map(
      (col, i) =>
        `<rect x="${108 + i * 17}" y="${legY - 10}" width="12" height="12" rx="2.4" fill="${col}"/>`
    )
    .join('');

  // Right side 3 stacked metric panels
  const panelX = 958;
  const panelW = W - panelX - 34;
  const totalRange = `${formatShortDate(streaks.rangeStart, true)} – ${formatShortDate(streaks.rangeEnd, true)}`;
  const curRange =
    streaks.current.count > 0
      ? `${formatShortDate(streaks.current.start)} – ${formatShortDate(streaks.current.end)}`
      : 'No active streak';
  const bestRange =
    streaks.longest.count > 0
      ? `${formatShortDate(streaks.longest.start)} – ${formatShortDate(streaks.longest.end)}`
      : '—';

  const statPanels = [
    {
      label: 'TOTAL CONTRIBUTIONS',
      value: formatNumber(totalContribs),
      sub: totalRange,
      highlight: false,
      delay: '0.25s',
    },
    {
      label: 'CURRENT STREAK',
      value: `${streaks.current.count} ${streaks.current.count === 1 ? 'day' : 'days'}`,
      sub: curRange,
      highlight: false,
      delay: '0.50s',
    },
    {
      label: 'LONGEST STREAK',
      value: `${streaks.longest.count} ${streaks.longest.count === 1 ? 'day' : 'days'}`,
      sub: bestRange,
      highlight: true,
      delay: '1.65s',
    },
  ]
    .map((p, idx) => {
      const py = 80 + idx * 78;
      const borderCol = p.highlight ? theme.squares[3] : theme.border;
      const valueCol = p.highlight ? theme.squares[mode === 'dark' ? 4 : 3] : theme.text;
      return [
        `<g class="stat-card" style="animation-delay:${p.delay}">`,
        `<rect x="${panelX}" y="${py}" width="${panelW}" height="68" rx="10" fill="${theme.squares[0]}" stroke="${borderCol}" stroke-width="${p.highlight ? '1.5' : '1'}"/>`,
        `<text x="${panelX + 16}" y="${py + 20}" font-size="10.5" font-weight="700" letter-spacing="1" fill="${theme.secondary}">${escapeXml(p.label)}</text>`,
        `<text x="${panelX + 16}" y="${py + 44}" font-size="20" font-weight="700" fill="${valueCol}">${escapeXml(p.value)}</text>`,
        `<text x="${panelX + panelW - 14}" y="${py + 58}" text-anchor="end" font-size="10.5" fill="${theme.secondary}">${escapeXml(p.sub)}</text>`,
        `</g>`,
      ].join('');
    })
    .join('');

  const css = `
    .cal,.stk{transform-box:fill-box;transform-origin:center;}
    .cal{opacity:1;transform:scale(1);animation:calPop 12s cubic-bezier(.2,.9,.3,1) infinite both;}
    .stk{opacity:1;transform:scale(1);animation:streakLit 12s cubic-bezier(.2,.9,.3,1) infinite both;}
    .stat-card{opacity:1;animation:panelFade 12s ease-out infinite both;}
    @keyframes calPop{
      0%{opacity:0;transform:scale(0.2);}
      3.5%{opacity:1;transform:scale(1.1);}
      6%{opacity:1;transform:scale(1);}
      85%{opacity:1;transform:scale(1);}
      90%{opacity:0;transform:scale(0.3);}
      100%{opacity:0;transform:scale(0.2);}
    }
    @keyframes streakLit{
      0%{opacity:0;transform:scale(0.25);}
      3%{opacity:1;transform:scale(1.32);}
      6.5%{opacity:1;transform:scale(1);}
      74%{opacity:1;transform:scale(1);}
      80%{opacity:0;transform:scale(0.3);}
      100%{opacity:0;transform:scale(0.25);}
    }
    @keyframes panelFade{
      0%{opacity:0;transform:translateY(6px);}
      6%{opacity:1;transform:translateY(0);}
      84%{opacity:1;transform:translateY(0);}
      90%{opacity:0;transform:translateY(4px);}
      100%{opacity:0;transform:translateY(6px);}
    }
  `;

  const body = [
    `<defs><rect id="cs" width="${sq}" height="${sq}" rx="2.6"/></defs>`,
    cardFrame(W, H, theme, 18),
    sectionHeader(W, '05 / STREAK', 'Past 52 weeks · Longest streak lights up day by day', theme, {
      isSample,
    }),
    monthLabels.join(''),
    dayLabels,
    `<g fill="${theme.squares[0]}">${baseRects.join('')}</g>`,
    `<g>${activeRects.join('')}</g>`,
    `<g>${streakHiRects.join('')}</g>`,
    // Legend
    `<text x="68" y="${legY}" font-size="11" fill="${theme.secondary}">Less</text>`,
    legSquares,
    `<text x="198" y="${legY}" font-size="11" fill="${theme.secondary}">More</text>`,
    `<rect x="268" y="${legY - 10}" width="12" height="12" rx="2.6" fill="${hiFill}" stroke="${hiStroke}" stroke-width="1.2"/>`,
    `<text x="288" y="${legY}" font-size="11" fill="${theme.secondary}">Longest streak (${streaks.longest.count}d)</text>`,
    // Right divider & stats
    `<line x1="942" y1="74" x2="942" y2="${H - 26}" stroke="${theme.border}" stroke-width="1"/>`,
    statPanels,
  ].join('');

  return assembleSvg({
    width: W,
    height: H,
    title: `Contribution Streak — ${formatNumber(totalContribs)} total, ${streaks.current.count} day current, ${streaks.longest.count} day longest`,
    css,
    body,
    buildFontCss,
  });
}

/* ============================================================================
 * 6B. ACTIVITY TREND CARD (1280 x 324) — 30-day commit/activity curve + 12-month bars
 * ============================================================================ */
function buildMonotonePath(points, minY, maxY) {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;

  const parts = [`M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`];
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const midX = (p0.x + p1.x) / 2;
    const c1y = Math.max(minY, Math.min(maxY, p0.y));
    const c2y = Math.max(minY, Math.min(maxY, p1.y));
    parts.push(
      `C ${midX.toFixed(1)} ${c1y.toFixed(1)}, ${midX.toFixed(1)} ${c2y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`
    );
  }
  return parts.join(' ');
}

async function renderActivityTrendCard(config, githubData, isSample, mode, buildFontCss) {
  const W = 1280;
  const H = 336;
  const theme = config.colors[mode];
  const isDark = mode === 'dark';
  const weeks = githubData.calendar?.weeks || [];

  const trend = computeRecentDailyTrend(weeks, 30);
  const monthly = computeMonthlyTotals(weeks);

  // Left panel: 30-day activity line & area graph
  const plotX = 68;
  const plotY = 124;
  const plotW = 744;
  const plotH = 152;
  const bottomY = plotY + plotH;

  const rawMax = Math.max(4, trend.peak.count);
  const yMax = Math.ceil(rawMax / 2) * 2;
  const yMid = Math.round(yMax / 2);

  const lineColor = isDark ? theme.squares[4] : theme.squares[3];
  const nodePeakStroke = theme.peakStroke || theme.text;

  const days = trend.days;
  const stepX = days.length > 1 ? plotW / (days.length - 1) : plotW;
  const points = days.map((d, idx) => {
    const x = plotX + idx * stepX;
    const ratio = yMax > 0 ? d.count / yMax : 0;
    const y = bottomY - ratio * plotH;
    return { x, y, date: d.date, count: d.count, idx };
  });

  const curvePath = buildMonotonePath(points, plotY, bottomY);
  const areaPath =
    points.length > 0
      ? `${curvePath} L ${points[points.length - 1].x.toFixed(1)} ${bottomY} L ${points[0].x.toFixed(1)} ${bottomY} Z`
      : '';

  // Y gridlines (0, mid, max)
  const gridLines = [
    { val: yMax, y: plotY },
    { val: yMid, y: plotY + plotH / 2 },
    { val: 0, y: bottomY },
  ]
    .map(
      (g) =>
        `<line x1="${plotX}" y1="${g.y}" x2="${plotX + plotW}" y2="${g.y}" stroke="${theme.border}" stroke-width="1" ${g.val > 0 ? 'stroke-dasharray="4 4"' : ''}/>` +
        `<text x="${plotX - 10}" y="${g.y + 4}" text-anchor="end" font-size="10.5" fill="${theme.secondary}">${g.val}</text>`
    )
    .join('');

  // X date labels every ~5-6 days
  const xTickIndices =
    days.length >= 6
      ? [0, 6, 12, 18, 24, days.length - 1]
      : days.map((_, i) => i);
  const xTicks = [...new Set(xTickIndices)]
    .map((i) => {
      const p = points[i];
      if (!p) return '';
      const anchor = i === 0 ? 'start' : i === days.length - 1 ? 'end' : 'middle';
      return `<text x="${p.x.toFixed(1)}" y="${bottomY + 20}" text-anchor="${anchor}" font-size="10.5" fill="${theme.secondary}">${escapeXml(formatShortDate(p.date))}</text>`;
    })
    .join('');

  // Square data points along the 30-day curve
  const nodesMarkup = points
    .map((p) => {
      const isPeak = p.idx === trend.peak.index && trend.peak.count > 0;
      const sz = isPeak ? 9 : 6.4;
      const delay = (0.15 + (p.idx / Math.max(1, points.length - 1)) * 1.45).toFixed(2);
      const fill = isPeak ? theme.squares[4] : p.count > 0 ? lineColor : theme.squares[0];
      const stroke = isPeak ? nodePeakStroke : theme.card;
      return `<rect class="pt" x="${(p.x - sz / 2).toFixed(1)}" y="${(p.y - sz / 2).toFixed(1)}" width="${sz}" height="${sz}" rx="${isPeak ? '2.2' : '1.6'}" fill="${fill}" stroke="${stroke}" stroke-width="${isPeak ? '1.4' : '1'}" style="animation-delay:${delay}s"/>`;
    })
    .join('');

  // Peak callout pill above the peak day (guaranteed clear gap below y=82 sub-header)
  let peakCallout = '';
  if (trend.peak.count > 0 && points[trend.peak.index]) {
    const pp = points[trend.peak.index];
    const label = `Peak ${trend.peak.count} · ${formatShortDate(trend.peak.date)}`;
    const pillW = Math.round(label.length * 6.8 + 18);
    const pillX = Math.max(plotX, Math.min(plotX + plotW - pillW, pp.x - pillW / 2));
    const pillY = Math.max(94, Math.min(plotY - 28, pp.y - 30));
    const delay = (0.3 + (pp.idx / Math.max(1, points.length - 1)) * 1.45).toFixed(2);
    peakCallout = [
      `<g class="peak-pill" style="animation-delay:${delay}s">`,
      `<rect x="${pillX.toFixed(1)}" y="${pillY.toFixed(1)}" width="${pillW}" height="21" rx="5" fill="${theme.squares[0]}" stroke="${lineColor}" stroke-width="1"/>`,
      `<text x="${(pillX + pillW / 2).toFixed(1)}" y="${(pillY + 14).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${theme.text}">${escapeXml(label)}</text>`,
      `</g>`,
    ].join('');
  }

  // Right panel: 12-month stacked square velocity columns
  const mStartX = 870;
  const mBaseY = bottomY;
  const mMaxBlocks = 8;
  const mBlkW = 22;
  const mBlkH = 14;
  const mGapY = 5;
  const mPitchX = 32;
  const mMax = Math.max(1, monthly.maxCount);

  const monthBaseUses = [];
  const monthActiveRects = [];
  const monthLabels = [];

  monthly.months.forEach((m, idx) => {
    const cx = mStartX + idx * mPitchX;
    const isPeakM = m.key === monthly.peakMonth.key && m.count > 0;
    const filled =
      m.count <= 0 ? 0 : Math.max(1, Math.min(mMaxBlocks, Math.round((m.count / mMax) * mMaxBlocks)));

    for (let tier = 0; tier < mMaxBlocks; tier += 1) {
      const by = mBaseY - (tier + 1) * (mBlkH + mGapY);
      monthBaseUses.push(`<use href="#mb" x="${cx}" y="${by}"/>`);
      if (tier < filled) {
        const shadeIdx = isPeakM
          ? Math.min(4, 2 + Math.floor((tier / Math.max(1, mMaxBlocks - 1)) * 2.5))
          : Math.min(4, 1 + Math.floor((tier / Math.max(1, mMaxBlocks - 1)) * 3));
        const delay = (0.2 + idx * 0.085 + tier * 0.045).toFixed(2);
        monthActiveRects.push(
          `<rect class="mblk" x="${cx}" y="${by}" width="${mBlkW}" height="${mBlkH}" rx="2.6" fill="${theme.squares[shadeIdx]}" style="animation-delay:${delay}s"/>`
        );
      }
    }

    monthLabels.push(
      `<text x="${cx + mBlkW / 2}" y="${mBaseY + 20}" text-anchor="middle" font-size="10" font-weight="${isPeakM ? '700' : '400'}" fill="${isPeakM ? lineColor : theme.secondary}">${escapeXml(m.label)}</text>`
    );
  });

  const css = `
    .curve{stroke-dasharray:1000;stroke-dashoffset:0;animation:curveDraw 12s cubic-bezier(.25,.85,.3,1) infinite both;}
    .area{opacity:1;animation:areaFade 12s ease-out infinite both;}
    .pt,.mblk{transform-box:fill-box;transform-origin:center;}
    .pt{opacity:1;transform:scale(1);animation:ptPop 12s cubic-bezier(.2,.9,.3,1) infinite both;}
    .peak-pill{opacity:1;animation:pillShow 12s ease-out infinite both;}
    .mblk{opacity:1;transform:translateY(0);animation:mDrop 12s cubic-bezier(.2,.9,.3,1) infinite both;}
    @keyframes curveDraw{
      0%{stroke-dashoffset:1000;}
      16%{stroke-dashoffset:0;}
      85%{stroke-dashoffset:0;}
      92%{stroke-dashoffset:1000;}
      100%{stroke-dashoffset:1000;}
    }
    @keyframes areaFade{
      0%,6%{opacity:0;}
      18%{opacity:1;}
      85%{opacity:1;}
      91%{opacity:0;}
      100%{opacity:0;}
    }
    @keyframes ptPop{
      0%{opacity:0;transform:scale(0.2);}
      4%{opacity:1;transform:scale(1.2);}
      7%{opacity:1;transform:scale(1);}
      84%{opacity:1;transform:scale(1);}
      90%{opacity:0;transform:scale(0.25);}
      100%{opacity:0;transform:scale(0.2);}
    }
    @keyframes pillShow{
      0%{opacity:0;transform:translateY(4px);}
      6%{opacity:1;transform:translateY(0);}
      84%{opacity:1;transform:translateY(0);}
      90%{opacity:0;transform:translateY(4px);}
      100%{opacity:0;transform:translateY(4px);}
    }
    @keyframes mDrop{
      0%{opacity:0;transform:translateY(-14px);}
      4.5%{opacity:1;transform:translateY(1px);}
      7.5%{opacity:1;transform:translateY(0);}
      84%{opacity:1;transform:translateY(0);}
      90%{opacity:0;transform:translateY(6px);}
      100%{opacity:0;transform:translateY(-14px);}
    }
  `;

  const body = [
    `<defs>`,
    `<rect id="mb" width="${mBlkW}" height="${mBlkH}" rx="2.6"/>`,
    `<linearGradient id="area-grad" x1="0" y1="0" x2="0" y2="1">`,
    `<stop offset="0%" stop-color="${lineColor}" stop-opacity="${isDark ? '0.32' : '0.24'}"/>`,
    `<stop offset="100%" stop-color="${lineColor}" stop-opacity="0.02"/>`,
    `</linearGradient>`,
    `</defs>`,
    cardFrame(W, H, theme, 18),
    sectionHeader(W, '06 / ACTIVITY GRAPH', '30-day commit curve & 12-month velocity', theme, {
      isSample,
    }),
    // Left sub-header
    `<text x="${plotX}" y="82" font-size="11" font-weight="700" letter-spacing="1" fill="${theme.secondary}">LAST 30 DAYS</text>`,
    `<text x="${plotX + plotW}" y="82" text-anchor="end" font-size="11.5" fill="${theme.secondary}">${formatNumber(trend.total)} contributions · avg ${trend.avgPerDay.toFixed(1)}/day</text>`,
    gridLines,
    areaPath ? `<path class="area" d="${areaPath}" fill="url(#area-grad)"/>` : '',
    curvePath
      ? `<path class="curve" d="${curvePath}" pathLength="1000" fill="none" stroke="${lineColor}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`
      : '',
    nodesMarkup,
    peakCallout,
    xTicks,
    // Divider
    `<line x1="844" y1="74" x2="844" y2="${H - 24}" stroke="${theme.border}" stroke-width="1"/>`,
    // Right sub-header
    `<text x="${mStartX}" y="82" font-size="11" font-weight="700" letter-spacing="1" fill="${theme.secondary}">12-MONTH VELOCITY</text>`,
    `<text x="${W - 34}" y="82" text-anchor="end" font-size="11.5" fill="${theme.secondary}">Peak: ${escapeXml(monthly.peakMonth.label)} (${formatNumber(monthly.peakMonth.count)})</text>`,
    `<g fill="${theme.squares[0]}" opacity="0.55">${monthBaseUses.join('')}</g>`,
    `<g>${monthActiveRects.join('')}</g>`,
    monthLabels.join(''),
    `<text x="${plotX}" y="${H - 14}" font-size="10.5" fill="${theme.secondary}">Daily activity timeline built from GitHub contribution history</text>`,
  ].join('');

  return assembleSvg({
    width: W,
    height: H,
    title: `Commit & Activity Graph — ${trend.total} contributions in last 30 days, peak month ${monthly.peakMonth.label}`,
    css,
    body,
    buildFontCss,
  });
}

/* ============================================================================
 * 6C. WEEKLY RHYTHM CARD (630 x 324, Half Width) — Sun..Sat square bars
 * ============================================================================ */
async function renderWeeklyRhythmCard(config, githubData, isSample, mode, buildFontCss) {
  const W = 630;
  const H = 324;
  const theme = config.colors[mode];
  const isDark = mode === 'dark';
  const weekly = computeWeekdayTotals(githubData.calendar?.weeks || []);

  const startY = 82;
  const rowGap = 30;
  const barX = 82;
  const sqCount = 20;
  const sqSize = 15.5;
  const sqPitch = 19.6;
  const maxCount = Math.max(1, weekly.maxCount);
  const accentText = theme.squares[isDark ? 4 : 3];

  const baseUses = [];
  const rowsMarkup = [];

  weekly.rows.forEach((row, rIdx) => {
    const y = startY + rIdx * rowGap;
    const isBest = row.dow === weekly.busiest.dow && row.count > 0;
    const filled =
      row.count <= 0 ? 0 : Math.max(1, Math.min(sqCount, Math.round((row.count / maxCount) * sqCount)));

    const filledSquares = [];
    for (let c = 0; c < sqCount; c += 1) {
      const sx = +(barX + c * sqPitch).toFixed(1);
      baseUses.push(`<use href="#ws" x="${sx}" y="${y}"/>`);
      if (c < filled) {
        const shadeIdx = isBest
          ? Math.min(4, 2 + Math.floor((c / Math.max(1, sqCount - 1)) * 2.5))
          : Math.min(4, 1 + Math.floor((c / Math.max(1, sqCount - 1)) * 3.1));
        const delay = (0.1 + rIdx * 0.085 + c * 0.028).toFixed(2);
        filledSquares.push(
          `<rect class="rsq" x="${sx}" y="${y}" width="${sqSize}" height="${sqSize}" rx="3" fill="${theme.squares[shadeIdx]}" style="animation-delay:${delay}s"/>`
        );
      }
    }

    rowsMarkup.push(
      `<text x="34" y="${y + 12}" font-size="12.5" font-weight="700" fill="${isBest ? accentText : theme.secondary}">${escapeXml(row.label)}</text>`,
      filledSquares.join(''),
      `<text x="${W - 34}" y="${y + 12}" text-anchor="end" font-size="12" font-weight="${isBest ? '700' : '400'}" fill="${isBest ? theme.text : theme.secondary}">${escapeXml(formatNumber(row.count))} (${row.pct}%)</text>`
    );
  });

  const css = `
    .rsq{transform-box:fill-box;transform-origin:center;opacity:1;transform:scale(1);animation:rPop 12s cubic-bezier(.2,.9,.3,1) infinite both;}
    @keyframes rPop{
      0%{opacity:0;transform:scale(0.2);}
      4%{opacity:1;transform:scale(1.12);}
      7%{opacity:1;transform:scale(1);}
      84%{opacity:1;transform:scale(1);}
      90%{opacity:0;transform:scale(0.25);}
      100%{opacity:0;transform:scale(0.2);}
    }
  `;

  const footerText =
    weekly.total > 0
      ? `Most active: ${weekly.busiest.fullLabel} (${formatNumber(weekly.busiest.count)} · ${weekly.busiest.pct}%)`
      : 'No recorded contributions in this period';

  const body = [
    `<defs><rect id="ws" width="${sqSize}" height="${sqSize}" rx="3"/></defs>`,
    cardFrame(W, H, theme, 18),
    sectionHeader(W, '07 / WEEKLY RHYTHM', 'By day of week', theme, { isSample }),
    `<g fill="${theme.squares[0]}" opacity="0.65">${baseUses.join('')}</g>`,
    rowsMarkup.join(''),
    `<text x="34" y="${H - 16}" font-size="11" fill="${theme.secondary}">${escapeXml(footerText)}</text>`,
  ].join('');

  return assembleSvg({
    width: W,
    height: H,
    slotWidth: 640,
    offsetX: 0,
    title: `Weekly Activity Rhythm — ${footerText}`,
    css,
    body,
    buildFontCss,
  });
}

/* ============================================================================
 * 6D. ACTIVITY MIX CARD (630 x 324, Half Width) — 4-axis radar + breakdown
 * ============================================================================ */
async function renderActivityMixCard(config, githubData, isSample, mode, buildFontCss) {
  const W = 630;
  const H = 324;
  const theme = config.colors[mode];
  const isDark = mode === 'dark';
  const mix = computeActivityMix(githubData);

  // Left half: 4-axis diamond radar chart
  const cx = 156;
  const cy = 184;
  const R = 66;
  const accentStroke = isDark ? theme.squares[4] : theme.squares[3];

  const rings = [0.25, 0.5, 0.75, 1]
    .map((scale) => {
      const r = R * scale;
      const pts = `${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}`;
      return `<polygon points="${pts}" fill="none" stroke="${theme.border}" stroke-width="1"/>`;
    })
    .join('');

  const axes = [
    `<line x1="${cx}" y1="${cy - R}" x2="${cx}" y2="${cy + R}" stroke="${theme.border}" stroke-width="1"/>`,
    `<line x1="${cx - R}" y1="${cy}" x2="${cx + R}" y2="${cy}" stroke="${theme.border}" stroke-width="1"/>`,
  ].join('');

  // Order in computeActivityMix: [0]=Commits (top), [1]=Reviews (right), [2]=Issues (bottom), [3]=Pull Requests (left)
  const dirs = [
    { dx: 0, dy: -1, lx: cx, ly: cy - R - 11, anchor: 'middle', short: 'Commits' },
    { dx: 1, dy: 0, lx: cx + R + 10, ly: cy + 4, anchor: 'start', short: 'Reviews' },
    { dx: 0, dy: 1, lx: cx, ly: cy + R + 19, anchor: 'middle', short: 'Issues' },
    { dx: -1, dy: 0, lx: cx - R - 10, ly: cy + 4, anchor: 'end', short: 'PRs' },
  ];

  const polyPoints = [];
  const vertexRects = [];
  const axisLabels = [];

  mix.items.forEach((item, idx) => {
    const dir = dirs[idx];
    const ratio = item.radarRatio ?? 0.08;
    const vx = cx + dir.dx * R * ratio;
    const vy = cy + dir.dy * R * ratio;
    polyPoints.push(`${vx.toFixed(1)},${vy.toFixed(1)}`);

    const delay = (0.35 + idx * 0.14).toFixed(2);
    vertexRects.push(
      `<rect class="vtx" x="${(vx - 4.5).toFixed(1)}" y="${(vy - 4.5).toFixed(1)}" width="9" height="9" rx="2.2" fill="${accentStroke}" stroke="${theme.card}" stroke-width="1.5" style="animation-delay:${delay}s"/>`
    );
    axisLabels.push(
      `<text x="${dir.lx}" y="${dir.ly}" text-anchor="${dir.anchor}" font-size="11" font-weight="700" fill="${theme.secondary}">${escapeXml(dir.short)}</text>`
    );
  });

  // Right half: 4 breakdown rows with mini square progress bars
  const listOrder = [0, 3, 2, 1]; // Display order: Commits, Pull Requests, Issues, Reviews
  const rowColors =
    theme.mixColors ||
    [theme.squares[4], theme.squares[3], theme.squares[2], theme.squares[1]];

  const listX = 332;
  const listW = W - listX - 34;
  const listStartY = 92;
  const listRowGap = 51;
  const miniCount = 18;
  const miniPitch = 14.5;

  const listMarkup = listOrder
    .map((itemIdx, pos) => {
      const item = mix.items[itemIdx];
      const y = listStartY + pos * listRowGap;
      const color = rowColors[pos];
      const filled =
        item.count <= 0 ? 0 : Math.max(1, Math.round((item.pct / 100) * miniCount));

      const bars = Array.from({ length: miniCount }, (_, b) => {
        const bx = +(listX + b * miniPitch).toFixed(1);
        const by = y + 17;
        const base = `<rect x="${bx}" y="${by}" width="11" height="8" rx="2" fill="${theme.squares[0]}"/>`;
        if (b >= filled) return base;
        const delay = (0.2 + pos * 0.16 + b * 0.03).toFixed(2);
        return `${base}<rect class="bsq" x="${bx}" y="${by}" width="11" height="8" rx="2" fill="${color}" style="animation-delay:${delay}s"/>`;
      }).join('');

      const pctLabel = item.count > 0 && item.pct === 0 ? '&lt;1%' : `${item.pct}%`;
      return [
        `<rect x="${listX}" y="${y}" width="11" height="11" rx="2.6" fill="${color}"/>`,
        `<text x="${listX + 18}" y="${y + 10}" font-size="12.5" font-weight="700" fill="${theme.text}">${escapeXml(item.label)}</text>`,
        `<text x="${listX + listW}" y="${y + 10}" text-anchor="end" font-size="12" font-weight="700" fill="${theme.secondary}">${escapeXml(formatNumber(item.count))} · ${pctLabel}</text>`,
        bars,
      ].join('');
    })
    .join('');

  const css = `
    .radar{transform-box:fill-box;transform-origin:center;opacity:1;transform:scale(1);animation:radarGrow 12s cubic-bezier(.2,.9,.3,1) infinite both;}
    .vtx,.bsq{transform-box:fill-box;transform-origin:center;}
    .vtx{opacity:1;transform:scale(1);animation:vtxPop 12s cubic-bezier(.2,.9,.3,1) infinite both;}
    .bsq{opacity:1;transform:scale(1);animation:bPop 12s cubic-bezier(.2,.9,.3,1) infinite both;}
    @keyframes radarGrow{
      0%{opacity:0;transform:scale(0.15);}
      10%{opacity:1;transform:scale(1.04);}
      14%{opacity:1;transform:scale(1);}
      85%{opacity:1;transform:scale(1);}
      91%{opacity:0;transform:scale(0.2);}
      100%{opacity:0;transform:scale(0.15);}
    }
    @keyframes vtxPop{
      0%{opacity:0;transform:scale(0.2);}
      5%{opacity:1;transform:scale(1.2);}
      9%{opacity:1;transform:scale(1);}
      85%{opacity:1;transform:scale(1);}
      91%{opacity:0;transform:scale(0.2);}
      100%{opacity:0;transform:scale(0.2);}
    }
    @keyframes bPop{
      0%{opacity:0;transform:scale(0.2);}
      4%{opacity:1;transform:scale(1.1);}
      7%{opacity:1;transform:scale(1);}
      84%{opacity:1;transform:scale(1);}
      90%{opacity:0;transform:scale(0.25);}
      100%{opacity:0;transform:scale(0.2);}
    }
  `;

  const reposCreated = Math.max(0, Number(githubData?.activityBreakdown?.reposCreated) || 0);
  const calendarTotal =
    githubData?.activityBreakdown?.calendarTotal ??
    githubData?.calendar?.totalContributions ??
    mix.total + reposCreated;
  const mixFooter =
    reposCreated > 0
      ? `Log-scaled radar · ${formatNumber(mix.total)} + ${formatNumber(reposCreated)} repos = ${formatNumber(calendarTotal)} total`
      : `Log-scaled radar · ${formatNumber(mix.total)} tracked contributions`;

  const body = [
    cardFrame(W, H, theme, 18),
    sectionHeader(W, '08 / ACTIVITY MIX', '12m breakdown · PRs, Issues, Reviews', theme, {
      isSample,
    }),
    rings,
    axes,
    `<polygon class="radar" points="${polyPoints.join(' ')}" fill="${accentStroke}" fill-opacity="${isDark ? '0.28' : '0.22'}" stroke="${accentStroke}" stroke-width="2.2" stroke-linejoin="round"/>`,
    vertexRects.join(''),
    axisLabels.join(''),
    `<line x1="308" y1="74" x2="308" y2="${H - 36}" stroke="${theme.border}" stroke-width="1"/>`,
    listMarkup,
    `<text x="34" y="${H - 16}" font-size="10.5" fill="${theme.secondary}">${escapeXml(mixFooter)}</text>`,
  ].join('');

  return assembleSvg({
    width: W,
    height: H,
    slotWidth: 640,
    offsetX: 10,
    title: `Activity Mix — ${mix.items.map((i) => `${i.label} ${i.pct}%`).join(', ')}`,
    css,
    body,
    buildFontCss,
  });
}

/* ============================================================================
 * 6E. SNAKE HEADING CARD (1280 x 84)
 * ============================================================================ */
async function renderSnakeHeadingCard(config, mode, buildFontCss) {
  const W = 1280;
  const H = 84;
  const theme = config.colors[mode];

  const stripCount = 24;
  const stripX = 412;
  const stripY = 35;
  const stripRects = Array.from({ length: stripCount }, (_, i) => {
    const shade = theme.squares[1 + (i % 4)];
    const delay = (i * 0.055).toFixed(2);
    return [
      `<rect x="${stripX + i * 18}" y="${stripY}" width="13" height="13" rx="3" fill="${theme.squares[0]}"/>`,
      `<rect class="ssq" x="${stripX + i * 18}" y="${stripY}" width="13" height="13" rx="3" fill="${shade}" style="animation-delay:${delay}s"/>`,
    ].join('');
  }).join('');

  const css = `
    .ssq{transform-box:fill-box;transform-origin:center;opacity:1;transform:scale(1);animation:snakeStrip 12s cubic-bezier(.2,.9,.3,1) infinite both;}
    @keyframes snakeStrip{
      0%{opacity:0;transform:scale(0.25);}
      4.5%{opacity:1;transform:scale(1.1);}
      7.5%{opacity:1;transform:scale(1);}
      85%{opacity:1;transform:scale(1);}
      90%{opacity:0;transform:scale(0.3);}
      100%{opacity:0;transform:scale(0.25);}
    }
  `;

  const body = [
    cardFrame(W, H, theme, 16),
    `<rect x="34" y="34" width="14" height="14" rx="3.2" fill="${theme.squares[3]}"/>`,
    `<text x="60" y="47" font-size="16" font-weight="700" letter-spacing="1.4" fill="${theme.text}">09 / CONTRIBUTION SNAKE</text>`,
    stripRects,
    `<text x="${W - 34}" y="46" text-anchor="end" font-size="12.5" fill="${theme.secondary}">#00FF41 · updated every 6h from output branch</text>`,
  ].join('');

  return assembleSvg({
    width: W,
    height: H,
    title: 'Contribution Snake — Animated contribution graph path',
    css,
    body,
    buildFontCss,
  });
}

/* ============================================================================
 * 7A. PROJECTS HEADING CARD (1280 x 84)
 * ============================================================================ */
async function renderProjectsHeadingCard(config, mode, buildFontCss) {
  const W = 1280;
  const H = 84;
  const theme = config.colors[mode];
  const count = (config.projects || []).length;

  const stripCount = 28;
  const stripX = 336;
  const stripY = 35;
  const stripRects = Array.from({ length: stripCount }, (_, i) => {
    const shade = theme.squares[1 + (i % 4)];
    const delay = (i * 0.045).toFixed(2);
    return [
      `<rect x="${stripX + i * 18}" y="${stripY}" width="13" height="13" rx="3" fill="${theme.squares[0]}"/>`,
      `<rect class="psq" x="${stripX + i * 18}" y="${stripY}" width="13" height="13" rx="3" fill="${shade}" style="animation-delay:${delay}s"/>`,
    ].join('');
  }).join('');

  const css = `
    .psq{transform-box:fill-box;transform-origin:center;opacity:1;transform:scale(1);animation:stripPop 12s cubic-bezier(.2,.9,.3,1) infinite both;}
    @keyframes stripPop{
      0%{opacity:0;transform:scale(0.25);}
      4.5%{opacity:1;transform:scale(1.1);}
      7.5%{opacity:1;transform:scale(1);}
      85%{opacity:1;transform:scale(1);}
      90%{opacity:0;transform:scale(0.3);}
      100%{opacity:0;transform:scale(0.25);}
    }
  `;

  const body = [
    cardFrame(W, H, theme, 16),
    `<rect x="34" y="34" width="14" height="14" rx="3.2" fill="${theme.squares[3]}"/>`,
    `<text x="60" y="47" font-size="16" font-weight="700" letter-spacing="1.4" fill="${theme.text}">10 / PROJECTS</text>`,
    stripRects,
    `<text x="${W - 34}" y="46" text-anchor="end" font-size="12.5" fill="${theme.secondary}">${count} repositories · select a card to open</text>`,
  ].join('');

  return assembleSvg({
    width: W,
    height: H,
    title: 'Featured Projects',
    css,
    body,
    buildFontCss,
  });
}

/* ============================================================================
 * 7B. PROJECT CARD (630 x 236, Half Width) — Individual clickable repo card
 * ============================================================================ */
async function renderProjectCard(project, index, config, githubData, isSample, mode, buildFontCss) {
  const W = 630;
  const H = 236;
  const theme = config.colors[mode];
  const liveMeta =
    !isSample && githubData?.projectsMeta
      ? githubData.projectsMeta[String(project.name || '').toLowerCase()]
      : null;
  const langName = liveMeta?.language || project.language;
  const langColor = LANGUAGE_DOT_COLORS[langName] || theme.squares[3];
  const descLines = wrapLines(project.description, 66, 2);
  const tags = (project.tags || []).slice(0, 3);
  const duration = '12';

  let metaBadge = '';
  if (!isSample && githubData?.projectsMeta) {
    const starsLabel = `${liveMeta?.stars ?? 0} ${(liveMeta?.stars ?? 0) === 1 ? 'star' : 'stars'}`;
    const forksLabel = `${liveMeta?.forks ?? 0} ${(liveMeta?.forks ?? 0) === 1 ? 'fork' : 'forks'}`;
    const metaLabel = liveMeta
      ? `${starsLabel} · ${forksLabel}${liveMeta.pushedAt ? ` · ${formatShortDate(liveMeta.pushedAt)}` : ''}`
      : 'Private repo';
    metaBadge = `<text x="${W - 94}" y="35" text-anchor="end" font-size="11" fill="${theme.secondary}">${escapeXml(metaLabel)}</text>`;
  }

  // Top decorative 8-square progress bar (signature contribution-graph detail)
  const topSquares = Array.from({ length: 8 }, (_, i) => {
    const shade = theme.squares[1 + ((i + index) % 4)];
    const delay = (i * 0.08).toFixed(2);
    return [
      `<rect x="${34 + i * 16}" y="24" width="11" height="11" rx="2.4" fill="${theme.squares[0]}"/>`,
      `<rect class="tsq" x="${34 + i * 16}" y="24" width="11" height="11" rx="2.4" fill="${shade}" style="animation-delay:${delay}s"/>`,
    ].join('');
  }).join('');

  // Repo index + arrow badge top right
  const badgeNum = String(index + 1).padStart(2, '0');

  // Tag pills bottom right
  let tagCursorX = 200;
  const tagMarkup = tags
    .map((tag, tIdx) => {
      const tw = Math.round(tag.length * 7.6 + 22);
      const tx = tagCursorX;
      tagCursorX += tw + 10;
      const delay = (0.45 + tIdx * 0.14).toFixed(2);
      return [
        `<g class="tag-pill" style="animation-delay:${delay}s">`,
        `<rect x="${tx}" y="178" width="${tw}" height="28" rx="6" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1"/>`,
        `<text x="${tx + tw / 2}" y="196.5" text-anchor="middle" font-size="11.5" font-weight="700" fill="${theme.secondary}">${escapeXml(tag)}</text>`,
        `</g>`,
      ].join('');
    })
    .join('');

  const descMarkup = descLines
    .map(
      (line, lIdx) =>
        `<text x="34" y="${124 + lIdx * 23}" font-size="13.5" fill="${theme.secondary}">${escapeXml(line)}</text>`
    )
    .join('');

  const css = `
    .tsq,.tag-pill{transform-box:fill-box;transform-origin:center;}
    .tsq{opacity:1;transform:scale(1);animation:topPop ${duration}s cubic-bezier(.2,.9,.3,1) infinite both;}
    .tag-pill{opacity:1;transform:scale(1);animation:pillPop ${duration}s cubic-bezier(.2,.9,.3,1) infinite both;}
    @keyframes topPop{
      0%{opacity:0;transform:scale(0.2);}
      5%{opacity:1;transform:scale(1.12);}
      8%{opacity:1;transform:scale(1);}
      83%{opacity:1;transform:scale(1);}
      89%{opacity:0;transform:scale(0.3);}
      100%{opacity:0;transform:scale(0.2);}
    }
    @keyframes pillPop{
      0%{opacity:0;transform:scale(0.85);}
      6%{opacity:1;transform:scale(1);}
      83%{opacity:1;transform:scale(1);}
      89%{opacity:0;transform:scale(0.88);}
      100%{opacity:0;transform:scale(0.85);}
    }
  `;

  // Simple crisp square-folder/repo line icon
  const repoIcon = `<g transform="translate(34, 65)" fill="none" stroke="${theme.squares[mode === 'dark' ? 4 : 3]}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="16" height="20" rx="3"/><line x1="6.5" y1="2" x2="6.5" y2="22"/><line x1="10" y1="8" x2="14.5" y2="8"/><line x1="10" y1="12.5" x2="14.5" y2="12.5"/></g>`;

  const body = [
    cardFrame(W, H, theme, 18),
    topSquares,
    metaBadge,
    `<rect x="${W - 82}" y="20" width="48" height="24" rx="6" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1"/>`,
    `<text x="${W - 58}" y="36" text-anchor="middle" font-size="11.5" font-weight="700" fill="${theme.secondary}">${badgeNum} ↗</text>`,
    repoIcon,
    `<text x="64" y="83" font-size="19" font-weight="700" fill="${theme.text}">${escapeXml(project.name)}</text>`,
    descMarkup,
    `<line x1="34" y1="164" x2="${W - 34}" y2="164" stroke="${theme.border}" stroke-width="1"/>`,
    // Language dot + name
    `<rect x="34" y="185" width="13" height="13" rx="3.2" fill="${langColor}"/>`,
    `<text x="56" y="196.5" font-size="13" font-weight="700" fill="${theme.text}">${escapeXml(langName)}</text>`,
    tagMarkup,
  ].join('');

  return assembleSvg({
    width: W,
    height: H,
    slotWidth: 640,
    offsetX: index % 2 === 0 ? 0 : 10,
    title: `${project.name} — ${project.description} (${langName})`,
    css,
    body,
    buildFontCss,
  });
}

/* ============================================================================
 * 8. LINK BUTTON CARDS (308 inside 320 slot = 1280 total, 16px even gaps)
 * ============================================================================ */
async function renderLinkCard(link, index, config, mode, buildFontCss) {
  const W = 308;
  const H = 96;
  const theme = config.colors[mode];
  const iconColor = mode === 'dark' ? theme.squares[4] : theme.squares[3];
  const duration = '12';

  // Decorative 2x3 mini square accent on the far right
  const miniSquares = [];
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < 2; c += 1) {
      const i = r * 2 + c;
      const sx = W - 40 + c * 11;
      const sy = 32 + r * 11;
      const shade = theme.squares[1 + ((i + index) % 4)];
      const delay = (0.1 + i * 0.1).toFixed(2);
      miniSquares.push(
        `<rect x="${sx}" y="${sy}" width="8" height="8" rx="1.8" fill="${theme.squares[0]}"/>`,
        `<rect class="lsq" x="${sx}" y="${sy}" width="8" height="8" rx="1.8" fill="${shade}" style="animation-delay:${delay}s"/>`
      );
    }
  }

  const iconSvg = renderIconSvg(link.icon || link.label, {
    x: 34,
    y: 35,
    size: 26,
    color: iconColor,
  });

  const css = `
    .lsq,.icon-tile{transform-box:fill-box;transform-origin:center;}
    .lsq{opacity:1;transform:scale(1);animation:linkSq ${duration}s cubic-bezier(.2,.9,.3,1) infinite both;}
    .icon-tile{opacity:1;transform:scale(1);animation:iconPop ${duration}s cubic-bezier(.2,.9,.3,1) infinite both;}
    @keyframes linkSq{
      0%{opacity:0;transform:scale(0.2);}
      5%{opacity:1;transform:scale(1.15);}
      9%{opacity:1;transform:scale(1);}
      85%{opacity:1;transform:scale(1);}
      91%{opacity:0;transform:scale(0.25);}
      100%{opacity:0;transform:scale(0.2);}
    }
    @keyframes iconPop{
      0%{opacity:0;transform:scale(0.82);}
      6%{opacity:1;transform:scale(1.03);}
      9%{opacity:1;transform:scale(1);}
      88%{opacity:1;transform:scale(1);}
      93%{opacity:0;transform:scale(0.86);}
      100%{opacity:0;transform:scale(0.82);}
    }
  `;

  const body = [
    cardFrame(W, H, theme, 16),
    `<g class="icon-tile">`,
    `<rect x="20" y="21" width="54" height="54" rx="12" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1"/>`,
    iconSvg,
    `</g>`,
    `<text x="90" y="45" font-size="16" font-weight="700" fill="${theme.text}">${escapeXml(link.label)}</text>`,
    `<text x="90" y="65" font-size="11.5" fill="${theme.secondary}">${escapeXml(link.handle)}</text>`,
    miniSquares.join(''),
  ].join('');

  return assembleSvg({
    width: W,
    height: H,
    slotWidth: 320,
    offsetX: index * 4,
    title: `${link.label} — ${link.handle}`,
    css,
    body,
    buildFontCss,
  });
}

/* ============================================================================
 * 9. FOOTER CARD (1280 x 116) — git push origin main -> bar -> Everything up-to-date
 * ============================================================================ */
async function renderFooterCard(config, githubData, isSample, mode, buildFontCss) {
  const W = 1280;
  const H = 116;
  const theme = config.colors[mode];
  const updatedStamp = formatUpdatedStamp(githubData, isSample);

  const barCount = 30;
  const barX = 338;
  const barY = 50;
  const sq = 15;
  const pitch = 19;

  const trackRects = [];
  const fillRects = [];

  for (let i = 0; i < barCount; i += 1) {
    const x = barX + i * pitch;
    trackRects.push(
      `<rect x="${x}" y="${barY}" width="${sq}" height="${sq}" rx="3.2" fill="${theme.squares[0]}"/>`
    );
    const shadeIdx = 1 + Math.min(3, Math.floor((i / barCount) * 4));
    const delay = (0.3 + i * 0.068).toFixed(2);
    fillRects.push(
      `<rect class="fsq" x="${x}" y="${barY}" width="${sq}" height="${sq}" rx="3.2" fill="${theme.squares[shadeIdx]}" style="animation-delay:${delay}s"/>`
    );
  }

  const doneDelay = (0.3 + barCount * 0.068 + 0.1).toFixed(2);
  const accentText = theme.squares[mode === 'dark' ? 4 : 3];

  const css = `
    .fsq,.done-msg{transform-box:fill-box;transform-origin:center;}
    .fsq{opacity:1;transform:scale(1);animation:barFill 12s cubic-bezier(.2,.9,.3,1) infinite both;}
    .done-msg{opacity:1;transform:translateX(0);animation:doneReveal 12s ease-out infinite both;}
    @keyframes barFill{
      0%{opacity:0;transform:scale(0.2);}
      3.5%{opacity:1;transform:scale(1.15);}
      6.5%{opacity:1;transform:scale(1);}
      84%{opacity:1;transform:scale(1);}
      90%{opacity:0;transform:scale(0.25);}
      100%{opacity:0;transform:scale(0.2);}
    }
    @keyframes doneReveal{
      0%{opacity:0;transform:translateX(-8px);}
      6%{opacity:1;transform:translateX(0);}
      76%{opacity:1;transform:translateX(0);}
      82%{opacity:0;transform:translateX(4px);}
      100%{opacity:0;transform:translateX(-8px);}
    }
  `;

  const body = [
    cardFrame(W, H, theme, 18),
    `<text x="38" y="63" font-size="16" font-weight="700" fill="${accentText}">$</text>`,
    `<text x="58" y="63" font-size="16" font-weight="700" fill="${theme.text}">git push origin main</text>`,
    `<g>${trackRects.join('')}</g>`,
    `<g>${fillRects.join('')}</g>`,
    `<g class="done-msg" style="animation-delay:${doneDelay}s">`,
    `<rect x="944" y="42" width="298" height="32" rx="8" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1"/>`,
    `<rect x="958" y="53" width="10" height="10" rx="2.4" fill="${accentText}"/>`,
    `<text x="978" y="63" font-size="14.5" font-weight="700" fill="${theme.text}">Everything up-to-date</text>`,
    `</g>`,
    `<text x="${W - 38}" y="97" text-anchor="end" font-size="10.5" fill="${theme.secondary}">${escapeXml(updatedStamp)} · auto-refreshed every 2h</text>`,
  ].join('');

  return assembleSvg({
    width: W,
    height: H,
    title: 'git push origin main — Everything up-to-date',
    css,
    body,
    buildFontCss,
  });
}

/* ============================================================================
 * README.md GENERATOR
 * ============================================================================ */
function pictureTag(name, alt, width) {
  return `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg" /><source media="(prefers-color-scheme: light)" srcset="profile/cards/${name}-light.svg" /><img src="profile/cards/${name}-light.svg" alt="${escapeXml(alt)}" width="${width}" /></picture>`;
}

function linkedPicture(url, name, alt, width) {
  return `<a href="${escapeXml(url)}">${pictureTag(name, alt, width)}</a>`;
}

function snakePictureTag(username) {
  const darkUrl = `https://raw.githubusercontent.com/${username}/${username}/output/snake-dark.svg`;
  const lightUrl = `https://raw.githubusercontent.com/${username}/${username}/output/snake.svg`;
  const alt = `Animated contribution snake following @${username} GitHub activity`;
  return `<picture><source media="(prefers-color-scheme: dark)" srcset="${darkUrl}" /><source media="(prefers-color-scheme: light)" srcset="${lightUrl}" /><img src="${lightUrl}" alt="${escapeXml(alt)}" width="100%" /></picture>`;
}

function buildReadme(config, githubData, isSample) {
  const projects = (config.projects || []).slice(0, 4);
  const links = (config.links || []).slice(0, 4);
  const updatedStamp = formatUpdatedStamp(githubData, isSample);
  const emailLink = links.find((l) => l.id === 'email' || String(l.url).startsWith('mailto:'));
  const emailAddress = emailLink ? String(emailLink.url).replace(/^mailto:/, '') : '';
  const portfolioUrl = 'https://n24dtcn021.w3spaces.com/';
  const allReposUrl = `https://github.com/${config.username}?tab=repositories`;

  // Flush slot math: 640*2 = 1280 (49.9% safe), 320*4 = 1280 (24.9% safe); zero whitespace inside rows prevents stray link underlines and mobile wrapping
  const projectRow1 = projects
    .slice(0, 2)
    .map((p, i) =>
      linkedPicture(p.url, `project-${i + 1}`, `${p.name}: ${p.description} (${p.language})`, '49.9%')
    )
    .join('');

  const projectRow2 = projects
    .slice(2, 4)
    .map((p, i) =>
      linkedPicture(p.url, `project-${i + 3}`, `${p.name}: ${p.description} (${p.language})`, '49.9%')
    )
    .join('');

  const linksRow = links
    .map((l) =>
      linkedPicture(l.url, `link-${l.id}`, `${l.label} (${l.handle})`, '24.9%')
    )
    .join('');

  const projectsTextList = projects
    .map((p) => `- [${p.name}](${p.url}) (${p.language}): ${p.description}`)
    .join('\n');

  const quickContacts = [
    `<strong>${escapeXml(config.fullName)}</strong> (@${escapeXml(config.username)})`,
    `<a href="${escapeXml(portfolioUrl)}">Portfolio</a>`,
    `<a href="${escapeXml(allReposUrl)}">All Repositories</a>`,
    ...links
      .filter((l) => l.id !== 'github' && l.id !== 'email')
      .map((l) => `<a href="${escapeXml(l.url)}">${escapeXml(l.label)}</a>`),
    emailAddress ? `<a href="mailto:${escapeXml(emailAddress)}">${escapeXml(emailAddress)}</a>` : '',
  ]
    .filter(Boolean)
    .join(' &middot; ');

  return [
    `<!-- Auto-generated by profile/render.mjs from profile/config.json. Edit profile/config.json instead. -->`,
    ``,
    `<p align="center">${pictureTag('header', `${config.shortName} — ${config.role}, ${config.location}`, '100%')}</p>`,
    ``,
    `<p align="center">${pictureTag('about', `About ${config.fullName} presented as a git log graph`, '100%')}</p>`,
    ``,
    `<p align="center">${pictureTag('stack', `Tech stack: ${(config.stack || []).map((t) => t.name).join(', ')}`, '100%')}</p>`,
    ``,
    `<p align="center">${pictureTag('stats', `GitHub stats for @${config.username}: commits, pull requests, issues, stars, and repositories`, '49.9%')}${pictureTag('languages', `Top programming languages for @${config.username} on a 10x10 percentage grid`, '49.9%')}</p>`,
    ``,
    `<p align="center">${pictureTag('streak', `Past 12 months contribution calendar and longest streak for @${config.username}`, '100%')}</p>`,
    ``,
    `<p align="center">${pictureTag('activity-trend', `30-day commit and activity graph plus 12-month contribution velocity for @${config.username}`, '100%')}</p>`,
    ``,
    `<p align="center">${pictureTag('weekly-rhythm', `Contributions by day of week (Sunday to Saturday) for @${config.username}`, '49.9%')}${pictureTag('activity-mix', `Contribution breakdown radar across commits, pull requests, issues, and code reviews for @${config.username}`, '49.9%')}</p>`,
    ``,
    `<p align="center">${pictureTag('snake-heading', `Contribution snake animation for @${config.username}`, '100%')}</p>`,
    ``,
    `<p align="center">${snakePictureTag(config.username)}</p>`,
    ``,
    `<p align="center">${pictureTag('projects-heading', `Featured projects by @${config.username}`, '100%')}</p>`,
    ``,
    `<p align="center">${projectRow1}</p>`,
    ``,
    `<p align="center">${projectRow2}</p>`,
    ``,
    `<p align="center">${linksRow}</p>`,
    ``,
    `<p align="center">${pictureTag('footer', `git push origin main — Everything up-to-date`, '100%')}</p>`,
    ``,
    `<p align="center"><sub>${quickContacts}</sub></p>`,
    ``,
    `<details>`,
    `<summary><strong>Plain-text profile summary (searchable / copy-paste)</strong></summary>`,
    ``,
    `- **Name:** ${config.fullName} (\`@${config.username}\`)`,
    `- **Role:** ${config.role}`,
    `- **Location:** ${config.location}`,
    emailAddress ? `- **Email:** ${emailAddress}` : '',
    `- **Portfolio:** ${portfolioUrl}`,
    `- **GitHub Repositories:** ${allReposUrl}`,
    `- **Stats refreshed:** every 2h by GitHub Actions (${updatedStamp})`,
    `- **Tech Stack:** ${(config.stack || []).map((t) => t.name).join(', ')}`,
    ``,
    `**Featured Projects**`,
    projectsTextList,
    ``,
    `**Links**`,
    ...links.map((l) => `- ${l.label}: ${l.url}`),
    ``,
    `</details>`,
    ``,
  ]
    .filter((line, i, arr) => !(line === '' && arr[i - 1] === ''))
    .join('\n');
}

/* ============================================================================
 * MAIN ENTRYPOINT
 * ============================================================================ */
async function main() {
  const config = JSON.parse(await readFile(CONFIG_PATH, 'utf8'));

  let githubData;
  let isSample = false;
  if (existsSync(DATA_PATH)) {
    githubData = JSON.parse(await readFile(DATA_PATH, 'utf8'));
    isSample = false;
  } else {
    githubData = buildSampleGithubData(config.username);
    isSample = true;
    console.log('No profile/data/github.json found — rendering data cards with "Sample data" label.');
  }

  const photoPath = resolve(ROOT, config.photo?.path || 'profile/avatar.jpg');
  const [portraitMatrix, buildFontCss] = await Promise.all([
    buildPortraitMatrix(photoPath, config.photo?.crop),
    createFontSubsetter(FONT_REGULAR, FONT_BOLD),
  ]);

  await mkdir(CARDS_DIR, { recursive: true });

  const tasks = [];
  for (const mode of ['light', 'dark']) {
    tasks.push({
      file: `header-${mode}.svg`,
      promise: renderHeaderCard(config, portraitMatrix, mode, buildFontCss),
    });
    tasks.push({
      file: `about-${mode}.svg`,
      promise: renderAboutCard(config, mode, buildFontCss),
    });
    tasks.push({
      file: `stack-${mode}.svg`,
      promise: renderStackCard(config, mode, buildFontCss),
    });
    tasks.push({
      file: `stats-${mode}.svg`,
      promise: renderStatsCard(config, githubData, isSample, mode, buildFontCss),
    });
    tasks.push({
      file: `languages-${mode}.svg`,
      promise: renderLanguagesCard(config, githubData, isSample, mode, buildFontCss),
    });
    tasks.push({
      file: `streak-${mode}.svg`,
      promise: renderStreakCard(config, githubData, isSample, mode, buildFontCss),
    });
    tasks.push({
      file: `activity-trend-${mode}.svg`,
      promise: renderActivityTrendCard(config, githubData, isSample, mode, buildFontCss),
    });
    tasks.push({
      file: `weekly-rhythm-${mode}.svg`,
      promise: renderWeeklyRhythmCard(config, githubData, isSample, mode, buildFontCss),
    });
    tasks.push({
      file: `activity-mix-${mode}.svg`,
      promise: renderActivityMixCard(config, githubData, isSample, mode, buildFontCss),
    });
    tasks.push({
      file: `snake-heading-${mode}.svg`,
      promise: renderSnakeHeadingCard(config, mode, buildFontCss),
    });
    tasks.push({
      file: `projects-heading-${mode}.svg`,
      promise: renderProjectsHeadingCard(config, mode, buildFontCss),
    });

    (config.projects || []).slice(0, 4).forEach((project, idx) => {
      tasks.push({
        file: `project-${idx + 1}-${mode}.svg`,
        promise: renderProjectCard(project, idx, config, githubData, isSample, mode, buildFontCss),
      });
    });

    (config.links || []).slice(0, 4).forEach((link, idx) => {
      tasks.push({
        file: `link-${link.id}-${mode}.svg`,
        promise: renderLinkCard(link, idx, config, mode, buildFontCss),
      });
    });

    tasks.push({
      file: `footer-${mode}.svg`,
      promise: renderFooterCard(config, githubData, isSample, mode, buildFontCss),
    });
  }

  const rendered = await Promise.all(
    tasks.map(async (t) => ({ file: t.file, svg: await t.promise }))
  );

  await Promise.all(
    rendered.map(({ file, svg }) => writeFile(resolve(CARDS_DIR, file), `${svg}\n`, 'utf8'))
  );

  const readme = buildReadme(config, githubData, isSample);
  await writeFile(README_PATH, readme, 'utf8');

  console.log(
    `Rendered ${rendered.length} SVG cards (${rendered.length / 2} light + ${rendered.length / 2} dark) into profile/cards/ and updated README.md.`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
