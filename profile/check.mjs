import { readdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const CARDS_DIR = resolve(ROOT, 'profile', 'cards');
const README_PATH = resolve(ROOT, 'README.md');

/**
 * Lightweight strict XML tag balance + attribute check (no external parser dependency).
 */
function validateXmlWellFormed(svg, filename) {
  const errors = [];
  if (!svg.trim().startsWith('<svg ') || !svg.trim().endsWith('</svg>')) {
    errors.push('Must start with <svg ...> and end with </svg>');
  }

  // Strip <style> and <title> text bodies before tag-stack check
  const stripped = svg
    .replace(/<style>[\s\S]*?<\/style>/g, '<style/>')
    .replace(/<title>[\s\S]*?<\/title>/g, '<title/>')
    .replace(/<!--[\s\S]*?-->/g, '');

  // Check unescaped ampersands outside valid entities
  const badAmp = stripped.match(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/g);
  if (badAmp) {
    errors.push(`Found ${badAmp.length} unescaped "&" character(s)`);
  }

  // Tag balance check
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

  // GitHub SVG image compliance rules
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

  const allErrors = [];
  let totalBytes = 0;

  for (const file of files) {
    const content = await readFile(resolve(CARDS_DIR, file), 'utf8');
    totalBytes += Buffer.byteLength(content, 'utf8');
    allErrors.push(...validateXmlWellFormed(content, file));
  }

  // Verify light/dark symmetry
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

  // Verify README references all cards and every <img> has alt text
  const readme = await readFile(README_PATH, 'utf8');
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
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
