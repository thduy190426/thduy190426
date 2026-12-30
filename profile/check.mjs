import { readdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const CARDS_DIR = resolve(ROOT, 'profile', 'cards');
const README_PATH = resolve(ROOT, 'README.md');

/**
 * Compute responsive layout metrics for a card from its viewBox and README width %.
 */
export function inspectCardResponsive(file, svg, readme) {
  const vbMatch = svg.match(/viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/);
  const vbW = vbMatch ? Number(vbMatch[1]) : 1280;
  const vbH = vbMatch ? Number(vbMatch[2]) : 0;

  const fontSizes = [...svg.matchAll(/font-size="(\d+(?:\.\d+)?)"/g)].map((m) => Number(m[1]));
  const minFont = fontSizes.length > 0 ? Math.min(...fontSizes) : 0;

  const widthMatch = readme.match(
    new RegExp(`src="profile/cards/${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*width="([^"]+)"`)
  );
  const widthAttr = widthMatch ? widthMatch[1] : '100%';
  const widthPct = widthAttr.endsWith('%') ? Number(widthAttr.slice(0, -1)) / 100 : 1;

  // Render scales on GitHub Desktop (~896px), Tablet (~608px inner), and Mobile (~358px inner)
  const scaleDesktop = (896 * widthPct) / vbW;
  const scaleTablet = (608 * widthPct) / vbW;
  const scaleMobile = (358 * widthPct) / vbW;

  const pxDesktop = minFont * scaleDesktop;
  const pxTablet = minFont * scaleTablet;
  const pxMobile = minFont * scaleMobile;

  let status = 'OK';
  if (pxMobile < 5.5) status = 'Small on mobile (pinch/zoom)';
  else if (pxMobile < 8) status = 'Compact on mobile';

  return {
    card: file.replace(/-light\.svg$/, ''),
    vbW,
    vbH,
    widthAttr,
    minFont,
    pxDesktop: Number(pxDesktop.toFixed(1)),
    pxTablet: Number(pxTablet.toFixed(1)),
    pxMobile: Number(pxMobile.toFixed(1)),
    status,
  };
}

/**
 * Lightweight strict XML tag balance + attribute check (no external parser dependency).
 */
function validateXmlWellFormed(svg, filename) {
  const errors = [];
  if (!svg.trim().startsWith('<svg ') || !svg.trim().endsWith('</svg>')) {
    errors.push('Must start with <svg ...> and end with </svg>');
  }

  const stripped = svg
    .replace(/<style>[\s\S]*?<\/style>/g, '<style/>')
    .replace(/<title>[\s\S]*?<\/title>/g, '<title/>')
    .replace(/<!--[\s\S]*?-->/g, '');

  const badAmp = stripped.match(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/g);
  if (badAmp) {
    errors.push(`Found ${badAmp.length} unescaped "&" character(s)`);
  }

  const tagRe = /<\/?([a-zA-Z][\w:-]*)(\s[^<>]*?)?(\/?)>/g;
  const stack = [];
  let m;
  while ((m = tagRe.exec(stripped)) !== null) {
    const full = m[0];
    const name = m[1];
    const selfClosing = m[3] === '/';
    const isClosing = full.startsWith('</');
    if (selfClosing) continue;
    if (isClosing) {
      if (stack.length === 0) {
        errors.push(`Unexpected closing tag </${name}>`);
      } else {
        const top = stack.pop();
        if (top !== name) {
          errors.push(`Mismatched closing tag </${name}> (expected </${top}>)`);
        }
      }
    } else {
      stack.push(name);
    }
  }
  if (stack.length > 0) {
    errors.push(`Unclosed tag(s): ${stack.join(', ')}`);
  }

  if (/<script\b/i.test(svg)) errors.push('Forbidden <script> tag found');
  if (/\son[a-z]+\s*=/i.test(svg)) errors.push('Forbidden inline event handler found');
  if (/:hover\b/i.test(svg)) errors.push('Forbidden :hover selector found');
  if (/<foreignObject\b/i.test(svg)) errors.push('Forbidden <foreignObject> tag found');
  if (/https?:\/\/(?!www\.w3\.org\/2000\/svg)/i.test(svg)) {
    errors.push('Forbidden external http(s) URL found inside SVG');
  }
  if (!/@font-face\{[^}]*data:font\/woff2;base64,/i.test(svg)) {
    errors.push('Missing embedded base64 WOFF2 JetBrains Mono @font-face');
  }
  if (!/@media\(prefers-reduced-motion:reduce\)/i.test(svg)) {
    errors.push('Missing prefers-reduced-motion: reduce rule');
  }
  if (!/@keyframes\s+/i.test(svg)) {
    errors.push('Missing CSS @keyframes animation');
  }

  return errors.map((e) => `${filename}: ${e}`);
}

async function main() {
  const files = (await readdir(CARDS_DIR)).filter((f) => f.endsWith('.svg')).sort();
  if (files.length === 0) {
    throw new Error('No SVG cards found in profile/cards/. Run `npm run render` first.');
  }

  const readme = await readFile(README_PATH, 'utf8');
  const allErrors = [];
  const responsiveRows = [];
  let totalBytes = 0;

  for (const file of files) {
    const content = await readFile(resolve(CARDS_DIR, file), 'utf8');
    totalBytes += Buffer.byteLength(content, 'utf8');
    allErrors.push(...validateXmlWellFormed(content, file));
    if (file.endsWith('-light.svg')) {
      responsiveRows.push(inspectCardResponsive(file, content, readme));
    }
  }

  const lightFiles = files.filter((f) => f.endsWith('-light.svg'));
  const darkFiles = files.filter((f) => f.endsWith('-dark.svg'));
  if (lightFiles.length !== darkFiles.length) {
    allErrors.push(`Light/dark card count mismatch: ${lightFiles.length} light vs ${darkFiles.length} dark`);
  }
  for (const lf of lightFiles) {
    const expectedDark = lf.replace(/-light\.svg$/, '-dark.svg');
    if (!darkFiles.includes(expectedDark)) {
      allErrors.push(`Missing dark counterpart for ${lf}`);
    }
  }

  for (const file of files) {
    if (!readme.includes(`profile/cards/${file}`)) {
      allErrors.push(`README.md does not reference profile/cards/${file}`);
    }
  }

  const imgTags = readme.match(/<img\b[^>]*>/g) || [];
  for (const tag of imgTags) {
    if (!/\balt="[^"]+"/i.test(tag)) {
      allErrors.push(`README.md <img> missing non-empty alt attribute: ${tag}`);
    }
  }

  // Ensure snake embed, searchable email text, and zero stray underline whitespace inside <a>
  if (!readme.includes('output/snake-dark.svg') || !readme.includes('output/snake.svg')) {
    allErrors.push('README.md missing light/dark contribution snake <picture> embed');
  }
  if (!readme.includes('<details>') || !readme.includes('duyhoangtran2006@gmail.com')) {
    allErrors.push('README.md missing searchable <details> summary or plain-text email');
  }
  if (/\s+<\/a>/.test(readme)) {
    allErrors.push('README.md contains whitespace before </a> (causes blue underline artifacts)');
  }
  const footerLight = await readFile(resolve(CARDS_DIR, 'footer-light.svg'), 'utf8');
  if (!/(Updated |Sample data)/.test(footerLight) || !footerLight.includes('every 2h')) {
    allErrors.push('footer-light.svg missing freshness timestamp / refresh cadence label');
  }
  const snakeHeading = await readFile(resolve(CARDS_DIR, 'snake-heading-light.svg'), 'utf8');
  if (!snakeHeading.includes('every 6h')) {
    allErrors.push('snake-heading-light.svg does not match 6h snake refresh schedule');
  }

  if (allErrors.length > 0) {
    console.error('SVG validation failed:');
    for (const err of allErrors) console.error(`  - ${err}`);
    process.exit(1);
  }

  console.log(
    `PASS: All ${files.length} SVG cards (${lightFiles.length} light + ${darkFiles.length} dark, ${(
      totalBytes / 1024
    ).toFixed(1)} KB total) are valid XML, GitHub-compliant, and linked in README.md.`
  );

  // Responsive check matrix for 1280/640/320 cards across desktop, tablet, and mobile viewports
  console.log('\nResponsive Check Matrix (rendered min font-size at GitHub widths):');
  console.log(
    'Card'.padEnd(20) +
      'viewBox'.padEnd(11) +
      'Width'.padEnd(8) +
      'SVG min'.padEnd(9) +
      '896px'.padEnd(8) +
      '640px'.padEnd(8) +
      '390px'.padEnd(8) +
      'Note'
  );
  console.log('-'.repeat(94));
  for (const r of responsiveRows) {
    console.log(
      r.card.padEnd(20) +
        `${r.vbW}x${r.vbH}`.padEnd(11) +
        r.widthAttr.padEnd(8) +
        `${r.minFont}px`.padEnd(9) +
        `${r.pxDesktop}px`.padEnd(8) +
        `${r.pxTablet}px`.padEnd(8) +
        `${r.pxMobile}px`.padEnd(8) +
        r.status
    );
  }
}

const isEntrypoint = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
