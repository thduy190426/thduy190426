import sharp from 'sharp';

/**
 * Read a portrait photo, crop tightly around the face, remove plain background
 * into empty squares (level 0), and quantize the foreground face into 7 tone bins (1..7).
 *
 * Returns a 40x40 array of integers:
 *   0   = plain background (rendered as empty contribution square)
 *   1..7 = normalized brightness bin (1 = darkest feature like hair/glasses, 7 = brightest skin highlight)
 *
 * Light mode maps 1 (dark) -> deepest accent shade and 7 (bright) -> lightest shade.
 * Dark mode flips the mapping so 7 (bright) -> luminous bright accent shade and 1 (dark) -> deep shade,
 * ensuring the portrait always reads naturally as a face on both light and dark cards.
 */
export async function buildPortraitMatrix(photoPath, crop = {}) {
  const GRID = 40;
  const image = sharp(photoPath).rotate();
  const meta = await image.metadata();
  const width = meta.width || 1000;
  const height = meta.height || 1000;

  const normLeft = crop.left ?? 0.16;
  const normTop = crop.top ?? 0.22;
  const normSize = crop.size ?? 0.66;

  const size = Math.min(Math.round(width * normSize), width, height);
  const left = Math.max(0, Math.min(width - size, Math.round(width * normLeft)));
  const top = Math.max(0, Math.min(height - size, Math.round(height * normTop)));

  const { data } = await image
    .extract({ left, top, width: size, height: size })
    .resize(GRID, GRID, { fit: 'cover', kernel: sharp.kernel.lanczos3 })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  // 1. Border-connected background flood-fill (protects inner face ellipse)
  const bg = new Uint8Array(GRID * GRID);
  const isBgCandidate = (r, g, b, x, y) => {
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    const dx = (x - 19.5) / 13.2;
    const dy = (y - 19.2) / 15.2;
    if (dx * dx + dy * dy < 0.74) return false;

    const isPlainWall = luma > 186 && sat < 38;
    const isTopCeiling = y < 12 && luma > 162 && sat < 42;
    const isRedFixture = r - g > 52 && r > 125 && (x < 11 || x > 30 || y > 24);
    const isBlueFixture = b - r > 38 && x < 10;
    return isPlainWall || isTopCeiling || isRedFixture || isBlueFixture;
  };

  const queue = [];
  const tryEnqueue = (x, y) => {
    if (x < 0 || x >= GRID || y < 0 || y >= GRID) return;
    const idx = y * GRID + x;
    if (bg[idx]) return;
    const o = idx * 3;
    if (isBgCandidate(data[o], data[o + 1], data[o + 2], x, y)) {
      bg[idx] = 1;
      queue.push(idx);
    }
  };

  for (let x = 0; x < GRID; x += 1) {
    tryEnqueue(x, 0);
    tryEnqueue(x, 1);
  }
  for (let y = 0; y < GRID; y += 1) {
    tryEnqueue(0, y);
    tryEnqueue(GRID - 1, y);
  }

  let head = 0;
  while (head < queue.length) {
    const idx = queue[head++];
    const x = idx % GRID;
    const y = (idx / GRID) | 0;
    tryEnqueue(x + 1, y);
    tryEnqueue(x - 1, y);
    tryEnqueue(x, y + 1);
    tryEnqueue(x, y - 1);
  }

  // 2. Keep only the largest connected foreground component (removes stray corner/pipe pixels)
  const visited = new Uint8Array(GRID * GRID);
  let largestComp = [];
  for (let i = 0; i < GRID * GRID; i += 1) {
    if (bg[i] || visited[i]) continue;
    const comp = [];
    const stack = [i];
    visited[i] = 1;
    while (stack.length > 0) {
      const cur = stack.pop();
      comp.push(cur);
      const cx = cur % GRID;
      const cy = (cur / GRID) | 0;
      const neighbors = [
        [cx + 1, cy],
        [cx - 1, cy],
        [cx, cy + 1],
        [cx, cy - 1],
      ];
      for (const [nx, ny] of neighbors) {
        if (nx < 0 || nx >= GRID || ny < 0 || ny >= GRID) continue;
        const ni = ny * GRID + nx;
        if (!bg[ni] && !visited[ni]) {
          visited[ni] = 1;
          stack.push(ni);
        }
      }
    }
    if (comp.length > largestComp.length) {
      largestComp = comp;
    }
  }

  const fgMask = new Uint8Array(GRID * GRID);
  for (const idx of largestComp) fgMask[idx] = 1;

  // 3. Percentile-normalize foreground luminance and quantize to 7 shades (1..7)
  const fgLumas = [];
  for (let i = 0; i < GRID * GRID; i += 1) {
    if (!fgMask[i]) continue;
    const o = i * 3;
    fgLumas.push(0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2]);
  }
  fgLumas.sort((a, b) => a - b);

  const pLow = fgLumas[Math.floor(fgLumas.length * 0.02)] ?? 0;
  const pHigh = fgLumas[Math.floor(fgLumas.length * 0.98)] ?? 255;
  const span = Math.max(1, pHigh - pLow);

  const matrix = Array.from({ length: GRID }, () => Array(GRID).fill(0));
  for (let y = 0; y < GRID; y += 1) {
    for (let x = 0; x < GRID; x += 1) {
      const idx = y * GRID + x;
      if (!fgMask[idx]) continue;
      const o = idx * 3;
      const luma = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
      // Mild S-curve so facial features (glasses, eyes, brows, lips) separate crisply
      const raw = Math.max(0, Math.min(1, (luma - pLow) / span));
      const curved = Math.pow(raw, 0.92);
      // 1 = darkest pixel (hair/glasses), 7 = brightest pixel (skin highlight)
      matrix[y][x] = Math.min(7, Math.max(1, Math.floor(curved * 7) + 1));
    }
  }

  return matrix;
}
