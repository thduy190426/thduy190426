import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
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

function renderModeHtml(readmeHtml, mode) {
  // Strip HTML comments and rewrite <picture> blocks into direct <img> for explicit light/dark side-by-side preview
  const cleaned = readmeHtml.replace(/<!--[\s\S]*?-->/g, '');
  return cleaned.replace(/<picture>[\s\S]*?<img([^>]+)\/>\s*<\/picture>/g, (_, attrs) => {
    const updated = attrs.replace(
      /src="profile\/cards\/([^"]+)-(light|dark)\.svg"/,
      `src="/profile/cards/$1-${mode}.svg"`
    );
    return `<img${updated}/>`;
  });
}

function buildPreviewHtml(readmeRaw) {
  const lightBody = renderModeHtml(readmeRaw, 'light');
  const darkBody = renderModeHtml(readmeRaw, 'dark');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>GitHub Profile README Preview — Light &amp; Dark</title>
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
    .controls {
      display: flex;
      gap: 8px;
    }
    .controls button {
      appearance: none;
      border: 1px solid #30363d;
      background: #21262d;
      color: #e6edf3;
      padding: 6px 12px;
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
      gap: 36px;
      padding: 28px 20px 64px;
    }
    section.viewport {
      width: 100%;
      max-width: 960px;
      border-radius: 12px;
      overflow: hidden;
      border: 1px solid #30363d;
      box-shadow: 0 12px 36px rgba(0, 0, 0, 0.32);
    }
    section.viewport.hidden {
      display: none;
    }
    .vp-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 10px 18px;
      font-size: 12px;
      font-weight: 600;
      border-bottom: 1px solid rgba(127,127,127,0.2);
    }
    .vp-light {
      background: #ffffff;
      color: #1f2328;
    }
    .vp-light .vp-header {
      background: #f6f8fa;
      color: #1f2328;
      border-bottom-color: #d0d7de;
    }
    .vp-dark {
      background: #0d1117;
      color: #e6edf3;
    }
    .vp-dark .vp-header {
      background: #161b22;
      color: #e6edf3;
      border-bottom-color: #30363d;
    }
    /* Exact GitHub profile README container width (~896px inner column) */
    .gh-readme {
      width: 100%;
      max-width: 896px;
      margin: 0 auto;
      padding: 24px 16px 32px;
    }
    .gh-readme p {
      margin: 0 0 12px;
      line-height: 1.25;
      text-align: center;
    }
    .gh-readme a {
      text-decoration: none;
      display: inline;
    }
    .gh-readme img {
      max-width: 100%;
      height: auto;
      vertical-align: top;
      border-radius: 6px;
    }
  </style>
</head>
<body>
  <header class="toolbar">
    <div>
      <h1>GitHub Profile README Preview (@thduy190426)</h1>
      <div class="meta">GitHub README width: 896px · Pure SVG + CSS keyframes · Zero JS inside cards</div>
    </div>
    <div class="controls">
      <button id="btn-both" class="active" type="button">Light &amp; Dark</button>
      <button id="btn-light" type="button">Light only</button>
      <button id="btn-dark" type="button">Dark only</button>
    </div>
  </header>

  <main>
    <section id="sec-light" class="viewport vp-light">
      <div class="vp-header">
        <span>GitHub Light Mode (#FFFFFF canvas)</span>
        <span>README width: 896px</span>
      </div>
      <article class="gh-readme">
        ${lightBody}
      </article>
    </section>

    <section id="sec-dark" class="viewport vp-dark">
      <div class="vp-header">
        <span>GitHub Dark Mode (#0D1117 canvas)</span>
        <span>README width: 896px</span>
      </div>
      <article class="gh-readme">
        ${darkBody}
      </article>
    </section>
  </main>

  <script>
    const secLight = document.getElementById('sec-light');
    const secDark = document.getElementById('sec-dark');
    const buttons = {
      both: document.getElementById('btn-both'),
      light: document.getElementById('btn-light'),
      dark: document.getElementById('btn-dark'),
    };
    function setMode(mode) {
      secLight.classList.toggle('hidden', mode === 'dark');
      secDark.classList.toggle('hidden', mode === 'light');
      Object.entries(buttons).forEach(([k, btn]) => btn.classList.toggle('active', k === mode));
    }
    buttons.both.addEventListener('click', () => setMode('both'));
    buttons.light.addEventListener('click', () => setMode('light'));
    buttons.dark.addEventListener('click', () => setMode('dark'));
  </script>
</body>
</html>`;
}

const server = http.createServer(async (req, res) => {
  try {
    const urlPath = new URL(req.url || '/', `http://127.0.0.1:${PORT}`).pathname;
    if (urlPath === '/' || urlPath === '/index.html') {
      const readme = await readFile(README_PATH, 'utf8');
      res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' });
      res.end(buildPreviewHtml(readme));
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
