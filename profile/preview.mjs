import { readdir, readFile } from 'node:fs/promises';
import http from 'node:http';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { inspectCardResponsive } from './check.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const CARDS_DIR = resolve(ROOT, 'profile', 'cards');
const README_PATH = resolve(ROOT, 'README.md');
const PORT = Number(process.env.PORT || 4321);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
};

function renderModeHtml(readmeRaw, mode) {
  const cleaned = readmeRaw.replace(/<!--[\s\S]*?-->/g, '');
  let html = cleaned.replace(/<picture>[\s\S]*?<img([^>]+)\/>\s*<\/picture>/g, (_, attrs) => {
    let updated = attrs.replace(
      /src="profile\/cards\/([^"]+)-(light|dark)\.svg"/,
      `src="/profile/cards/$1-${mode}.svg"`
    );
    updated = updated.replace(
      /src="https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/output\/snake(?:-dark)?\.svg"/,
      `src="https://raw.githubusercontent.com/$1/$2/output/${mode === 'dark' ? 'snake-dark.svg' : 'snake.svg'}"`
    );
    return `<img${updated}/>`;
  });

  // Render the plain-text Markdown summary list inside <details> into simple HTML for accurate local preview
  html = html.replace(/<details>([\s\S]*?)<\/details>/g, (_, inner) => {
    const rendered = inner
      .replace(/^- \*\*([^*]+)\*\* (.*)$/gm, '<li><strong>$1</strong> $2</li>')
      .replace(/^- \[([^\]]+)\]\(([^)]+)\)(.*)$/gm, '<li><a href="$2">$1</a>$3</li>')
      .replace(/^- (.*)$/gm, '<li>$1</li>')
      .replace(/^\*\*([^*]+)\*\*$/gm, '<p class="summary-h"><strong>$1</strong></p>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/(<li>[\s\S]*?<\/li>(?:\n<li>[\s\S]*?<\/li>)*)/g, '<ul>$1</ul>');
    return `<details>${rendered}</details>`;
  });

  return html;
}

function buildResponsiveTableHtml(rows) {
  const body = rows
    .map((r) => {
      const badgeClass =
        r.status === 'OK' ? 'ok' : r.status.startsWith('Compact') ? 'warn' : 'small';
      return `<tr>
        <td><code>${r.card}</code></td>
        <td>${r.vbW}&times;${r.vbH}</td>
        <td>${r.widthAttr}</td>
        <td>${r.minFont}px</td>
        <td>${r.pxDesktop}px</td>
        <td>${r.pxTablet}px</td>
        <td>${r.pxMobile}px</td>
        <td><span class="pill ${badgeClass}">${r.status}</span></td>
      </tr>`;
    })
    .join('');

  return `<section class="viewport vp-matrix">
    <div class="vp-header">
      <span>Responsive Audit Table (1280px / 640px / 320px Cards)</span>
      <span>Min rendered font size at Desktop / Tablet / Mobile</span>
    </div>
    <div class="matrix-wrap">
      <table>
        <thead>
          <tr>
            <th>Card</th>
            <th>viewBox</th>
            <th>README width</th>
            <th>SVG min</th>
            <th>Desktop (896px)</th>
            <th>Tablet (640px)</th>
            <th>Mobile (390px)</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>${body}</tbody>
      </table>
      <p class="matrix-note">Note: GitHub strips custom CSS in READMEs, so 1280px cards remain inline and scale proportionally on narrow screens. Use the viewport buttons above to inspect actual legibility at 896px, 640px, and 390px. Plain-text &lt;details&gt; summary below the footer ensures mobile readability and copy-paste access.</p>
    </div>
  </section>`;
}

function buildPreviewHtml(readmeRaw, responsiveRows) {
  const lightBody = renderModeHtml(readmeRaw, 'light');
  const darkBody = renderModeHtml(readmeRaw, 'dark');
  const matrixHtml = buildResponsiveTableHtml(responsiveRows);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>GitHub Profile README Preview — Light, Dark &amp; Responsive</title>
  <style>
    :root {
      --bar-bg: #111318;
      --bar-border: #252932;
      --bar-text: #e6edf3;
      --bar-muted: #8b949e;
      --accent: #00ff41;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
      background: #1b1f24;
      color: #e6edf3;
    }
    header.toolbar {
      position: sticky;
      top: 0;
      z-index: 20;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 24px;
      background: var(--bar-bg);
      border-bottom: 1px solid var(--bar-border);
    }
    .toolbar h1 {
      margin: 0;
      font-size: 14px;
      font-weight: 600;
      letter-spacing: 0.3px;
    }
    .toolbar .meta {
      font-size: 12px;
      color: var(--bar-muted);
    }
    .control-groups {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
    }
    .controls {
      display: flex;
      gap: 6px;
    }
    .controls button {
      appearance: none;
      border: 1px solid #30363d;
      background: #21262d;
      color: #e6edf3;
      padding: 6px 11px;
      border-radius: 6px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .controls button.active {
      background: var(--accent);
      border-color: var(--accent);
      color: #07140b;
    }
    main {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 32px;
      padding: 28px 16px 64px;
    }
    section.viewport {
      width: 100%;
      max-width: 960px;
      border-radius: 12px;
      overflow: hidden;
      border: 1px solid #30363d;
      box-shadow: 0 12px 36px rgba(0, 0, 0, 0.32);
      transition: max-width 0.18s ease;
    }
    section.viewport.vp-tablet { max-width: 640px; }
    section.viewport.vp-mobile { max-width: 390px; }
    section.viewport.hidden { display: none; }
    section.vp-matrix { max-width: 960px !important; background: #0d1117; }
    .vp-header {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      padding: 10px 18px;
      font-size: 12px;
      font-weight: 600;
      border-bottom: 1px solid rgba(127,127,127,0.2);
    }
    .vp-light { background: #ffffff; color: #1f2328; }
    .vp-light .vp-header { background: #f6f8fa; color: #1f2328; border-bottom-color: #d0d7de; }
    .vp-light a { color: #0969da; }
    .vp-dark { background: #0d1117; color: #e6edf3; }
    .vp-dark .vp-header { background: #161b22; color: #e6edf3; border-bottom-color: #30363d; }
    .vp-dark a { color: #58a6ff; }
    .gh-readme {
      width: 100%;
      max-width: 896px;
      margin: 0 auto;
      padding: 20px 16px 28px;
      font-size: 14px;
      line-height: 1.5;
    }
    .gh-readme p {
      margin: 0 0 10px;
      line-height: 0;
      text-align: center;
    }
    .gh-readme p sub {
      display: inline-block;
      line-height: 1.5;
      font-size: 12px;
    }
    .gh-readme a { text-decoration: none; }
    .gh-readme img {
      max-width: 100%;
      height: auto;
      vertical-align: top;
      display: inline-block;
    }
    .gh-readme details {
      margin-top: 12px;
      padding: 10px 14px;
      border: 1px solid rgba(127,127,127,0.3);
      border-radius: 8px;
      text-align: left;
      font-size: 13px;
    }
    .gh-readme details summary { cursor: pointer; }
    .gh-readme details ul { margin: 8px 0; padding-left: 20px; }
    .gh-readme details .summary-h { text-align: left; line-height: 1.4; margin: 10px 0 4px; }
    .matrix-wrap { padding: 14px 18px 18px; overflow-x: auto; }
    .matrix-wrap table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12px;
      text-align: left;
    }
    .matrix-wrap th, .matrix-wrap td {
      padding: 7px 10px;
      border-bottom: 1px solid #21262d;
      white-space: nowrap;
    }
    .matrix-wrap th { color: #8b949e; font-weight: 600; }
    .matrix-note { margin: 12px 0 0; font-size: 12px; color: #8b949e; line-height: 1.45; }
    .pill {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
    }
    .pill.ok { background: rgba(0,255,65,0.16); color: #00ff41; }
    .pill.warn { background: rgba(210,153,34,0.2); color: #e3b341; }
    .pill.small { background: rgba(248,81,73,0.18); color: #ff7b72; }
  </style>
</head>
<body>
  <header class="toolbar">
    <div>
      <h1>GitHub Profile README Preview (@thduy190426)</h1>
      <div class="meta">Flush 100% / 49.9% / 24.9% grid · #00FF41 theme · Pure SVG + CSS keyframes</div>
    </div>
    <div class="control-groups">
      <div class="controls" aria-label="Color mode">
        <button id="btn-both" class="active" type="button">Light &amp; Dark</button>
        <button id="btn-light" type="button">Light only</button>
        <button id="btn-dark" type="button">Dark only</button>
      </div>
      <div class="controls" aria-label="Viewport width">
        <button id="vp-desktop" class="active" type="button">Desktop 896px</button>
        <button id="vp-tablet" type="button">Tablet 640px</button>
        <button id="vp-mobile" type="button">Mobile 390px</button>
      </div>
    </div>
  </header>

  <main>
    <section id="sec-light" class="viewport vp-light">
      <div class="vp-header">
        <span>GitHub Light Mode (#FFFFFF canvas)</span>
        <span class="vp-label">Width: 896px</span>
      </div>
      <article class="gh-readme">
        ${lightBody}
      </article>
    </section>

    <section id="sec-dark" class="viewport vp-dark">
      <div class="vp-header">
        <span>GitHub Dark Mode (#0D1117 canvas)</span>
        <span class="vp-label">Width: 896px</span>
      </div>
      <article class="gh-readme">
        ${darkBody}
      </article>
    </section>

    ${matrixHtml}
  </main>

  <script>
    const secLight = document.getElementById('sec-light');
    const secDark = document.getElementById('sec-dark');
    const labels = document.querySelectorAll('.vp-label');
    const modeBtns = {
      both: document.getElementById('btn-both'),
      light: document.getElementById('btn-light'),
      dark: document.getElementById('btn-dark'),
    };
    const vpBtns = {
      desktop: document.getElementById('vp-desktop'),
      tablet: document.getElementById('vp-tablet'),
      mobile: document.getElementById('vp-mobile'),
    };
    function setMode(mode) {
      secLight.classList.toggle('hidden', mode === 'dark');
      secDark.classList.toggle('hidden', mode === 'light');
      Object.entries(modeBtns).forEach(([k, btn]) => btn.classList.toggle('active', k === mode));
    }
    function setViewport(vp) {
      [secLight, secDark].forEach((el) => {
        el.classList.toggle('vp-tablet', vp === 'tablet');
        el.classList.toggle('vp-mobile', vp === 'mobile');
      });
      const text = vp === 'mobile' ? 'Width: 390px' : vp === 'tablet' ? 'Width: 640px' : 'Width: 896px';
      labels.forEach((l) => (l.textContent = text));
      Object.entries(vpBtns).forEach(([k, btn]) => btn.classList.toggle('active', k === vp));
    }
    Object.entries(modeBtns).forEach(([k, btn]) => btn.addEventListener('click', () => setMode(k)));
    Object.entries(vpBtns).forEach(([k, btn]) => btn.addEventListener('click', () => setViewport(k)));
  </script>
</body>
</html>`;
}

async function loadResponsiveRows(readmeRaw) {
  const files = (await readdir(CARDS_DIR)).filter((f) => f.endsWith('-light.svg')).sort();
  return Promise.all(
    files.map(async (f) => {
      const svg = await readFile(resolve(CARDS_DIR, f), 'utf8');
      return inspectCardResponsive(f, svg, readmeRaw);
    })
  );
}

const server = http.createServer(async (req, res) => {
  try {
    const urlPath = new URL(req.url || '/', `http://127.0.0.1:${PORT}`).pathname;
    if (urlPath === '/' || urlPath === '/index.html') {
      const readme = await readFile(README_PATH, 'utf8');
      const rows = await loadResponsiveRows(readme);
      res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' });
      res.end(buildPreviewHtml(readme, rows));
      return;
    }

    if (urlPath.startsWith('/profile/cards/') && urlPath.endsWith('.svg')) {
      const safeRel = urlPath.replace(/^\/+/, '');
      const full = resolve(ROOT, safeRel);
      if (!full.startsWith(resolve(ROOT, 'profile', 'cards'))) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      const data = await readFile(full);
      res.writeHead(200, {
        'Content-Type': MIME[extname(full)] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      res.end(data);
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  } catch (err) {
    res.writeHead(500);
    res.end(`Server error: ${err.message}`);
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Preview server running at http://127.0.0.1:${PORT}/`);
});
