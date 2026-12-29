import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import subsetFont from 'subset-font';

export function escapeXml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function shortCommitHash(text) {
  return createHash('sha1').update(String(text)).digest('hex').slice(0, 7);
}

export function hashSeed(text) {
  const buf = createHash('sha256').update(String(text)).digest();
  return buf.readUInt32BE(0);
}

export function formatNumber(n) {
  const num = Number(n) || 0;
  return num.toLocaleString('en-US');
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatShortDate(iso, includeYear = false) {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  const base = `${MONTHS[m - 1]} ${String(d).padStart(2, '0')}`;
  return includeYear ? `${base}, ${y}` : base;
}

export function wrapLines(text, maxChars, maxLines = 2) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  let truncated = false;

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else if (lines.length < maxLines - 1) {
      if (current) lines.push(current);
      current = word;
    } else {
      truncated = true;
      break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }

  if (truncated && lines.length > 0) {
    const last = lines[lines.length - 1].replace(/[.,;:\s]+$/, '');
    lines[lines.length - 1] =
      last.length > maxChars - 3 ? `${last.slice(0, maxChars - 3).trimEnd()}...` : `${last}...`;
  }
  return lines;
}

/**
 * Load JetBrains Mono Regular and Bold TTF buffers once and subset per SVG card
 * to only the exact glyphs rendered inside that card.
 */
export async function createFontSubsetter(regularPath, boldPath) {
  const [regularBuf, boldBuf] = await Promise.all([readFile(regularPath), readFile(boldPath)]);
  const cache = new Map();

  async function subsetToDataUri(buf, weight, chars) {
    const unique = [...new Set([...chars])].sort().join('');
    if (!unique) return '';
    const cacheKey = `${weight}:${unique}`;
    if (cache.has(cacheKey)) return cache.get(cacheKey);

    const woff2 = await subsetFont(buf, unique, { targetFormat: 'woff2' });
    const b64 = Buffer.from(woff2).toString('base64');
    const css = `@font-face{font-family:'JetBrains Mono';font-style:normal;font-weight:${weight};src:url(data:font/woff2;base64,${b64}) format('woff2');}`;
    cache.set(cacheKey, css);
    return css;
  }

  return async function buildFontCss({ regular = '', bold = '' }) {
    const parts = [];
    if (regular) parts.push(await subsetToDataUri(regularBuf, 400, regular));
    if (bold) parts.push(await subsetToDataUri(boldBuf, 700, bold));
    return parts.join('');
  };
}

/**
 * Extract all visible text characters inside <text> and <tspan> nodes of an SVG body
 * so the embedded JetBrains Mono font is strictly subsetted to characters actually used.
 */
export function extractTextBuckets(svgBody) {
  const regular = new Set();
  const bold = new Set();

  const textTagRe = /<text\b([^>]*)>([\s\S]*?)<\/text>/g;
  let match;
  while ((match = textTagRe.exec(svgBody)) !== null) {
    const attrs = match[1];
    const inner = match[2]
      .replace(/<[^>]+>/g, '')
      .replaceAll('&amp;', '&')
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&quot;', '"')
      .replaceAll('&#39;', "'");
    const isBold = /font-weight="(700|600|bold)"|class="[^"]*\b(bold|title|num|heading|val)\b/i.test(attrs);
    const target = isBold ? bold : regular;
    for (const ch of inner) {
      target.add(ch);
    }
    // Also check if inner tspans override weight
    const tspanRe = /<tspan\b([^>]*)>([\s\S]*?)<\/tspan>/g;
    let tMatch;
    while ((tMatch = tspanRe.exec(match[2])) !== null) {
      const tAttrs = tMatch[1];
      const tInner = tMatch[2]
        .replaceAll('&amp;', '&')
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&quot;', '"')
        .replaceAll('&#39;', "'");
      const tBold = /font-weight="(700|600|bold)"|class="[^"]*\b(bold|title|num|heading|val)\b/i.test(tAttrs);
      const tTarget = tBold ? bold : target;
      for (const ch of tInner) tTarget.add(ch);
    }
  }

  return {
    regular: [...regular].join(''),
    bold: [...bold].join(''),
  };
}

export async function assembleSvg({
  width,
  height,
  title,
  css,
  body,
  buildFontCss,
  slotWidth = width,
  offsetX = 0,
}) {
  const buckets = extractTextBuckets(body);
  const fontCss = await buildFontCss(buckets);
  const content = offsetX ? `<g transform="translate(${offsetX}, 0)">${body}</g>` : body;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${slotWidth}" height="${height}" viewBox="0 0 ${slotWidth} ${height}" role="img" aria-label="${escapeXml(title)}">`,
    `<title>${escapeXml(title)}</title>`,
    `<style>`,
    fontCss,
    `text{font-family:'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,monospace;}`,
    css,
    `@media(prefers-reduced-motion:reduce){*{animation:none !important;transition:none !important;}.motion-only{opacity:0 !important;display:none !important;}}`,
    `</style>`,
    content,
    `</svg>`,
  ].join('\n');
}
