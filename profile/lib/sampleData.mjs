/**
 * Deterministic PRNG (Mulberry32) so sample data and random-grid states stay reproducible.
 */
export function createSeededRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function isoDate(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function countToLevel(count) {
  if (count <= 0) return 'NONE';
  if (count <= 2) return 'FIRST_QUARTILE';
  if (count <= 5) return 'SECOND_QUARTILE';
  if (count <= 9) return 'THIRD_QUARTILE';
  return 'FOURTH_QUARTILE';
}

/**
 * Deterministic sample GitHub dataset used ONLY when profile/data/github.json is absent.
 * Cards rendering from this data always display a visible "Sample data" label.
 */
export function buildSampleGithubData(username) {
  const rng = createSeededRng(20260419);
  const end = new Date(Date.UTC(2026, 11, 21)); // Fixed reference date for deterministic renders
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - 364);
  // Align start back to Sunday so columns match GitHub's 7-day calendar layout
  start.setUTCDate(start.getUTCDate() - start.getUTCDay());

  const weeks = [];
  let cursor = new Date(start);
  let totalContributions = 0;

  // Build 53 weeks with a clear realistic longest streak (23 days) and active current streak (6 days)
  const dayIndexStart = Math.floor((end.getTime() - start.getTime()) / 86400000);
  const longestStreakStart = dayIndexStart - 118;
  const longestStreakEnd = longestStreakStart + 22; // 23 consecutive days
  const currentStreakStart = dayIndexStart - 5; // 6 consecutive days ending on `end`

  let dayIdx = 0;
  while (cursor <= end) {
    const week = [];
    for (let dow = 0; dow < 7 && cursor <= end; dow += 1) {
      let count = 0;
      if (dayIdx >= longestStreakStart && dayIdx <= longestStreakEnd) {
        count = 3 + Math.floor(rng() * 9);
      } else if (dayIdx >= currentStreakStart && dayIdx <= dayIndexStart) {
        count = 2 + Math.floor(rng() * 6);
      } else {
        const roll = rng();
        if (roll > 0.48) {
          count = 1 + Math.floor(Math.pow(rng(), 1.6) * 11);
        }
      }

      totalContributions += count;
      week.push({
        date: isoDate(cursor),
        count,
        level: countToLevel(count),
      });
      cursor.setUTCDate(cursor.getUTCDate() + 1);
      dayIdx += 1;
    }
    weeks.push(week);
  }

  return {
    isSample: true,
    username,
    stats: {
      commits: 412,
      pullRequests: 28,
      issues: 19,
      stars: 14,
      repos: 18,
      followers: 24,
    },
    languages: [
      { name: 'TypeScript', color: '#3178C6', size: 382000 },
      { name: 'JavaScript', color: '#F1E05A', size: 244000 },
      { name: 'Java', color: '#B07219', size: 171000 },
      { name: 'Python', color: '#3572A5', size: 108000 },
      { name: 'C++', color: '#F34B7D', size: 65000 },
      { name: 'CSS', color: '#563D7C', size: 30000 },
    ],
    calendar: {
      totalContributions,
      weeks,
    },
  };
}

/**
 * Compute exact total contributions, longest streak (with ordered dates),
 * and current streak (with start/end dates) directly from contribution weeks.
 */
export function computeStreaks(weeks) {
  const days = [];
  for (const week of weeks) {
    for (const day of week) {
      days.push(day);
    }
  }
  if (days.length === 0) {
    return {
      total: 0,
      rangeStart: null,
      rangeEnd: null,
      longest: { count: 0, start: null, end: null, dates: [] },
      current: { count: 0, start: null, end: null },
    };
  }

  let total = 0;
  let best = { count: 0, start: null, end: null, dates: [] };
  let run = { count: 0, start: null, end: null, dates: [] };

  for (const day of days) {
    total += day.count;
    if (day.count > 0) {
      if (run.count === 0) {
        run = { count: 1, start: day.date, end: day.date, dates: [day.date] };
      } else {
        run.count += 1;
        run.end = day.date;
        run.dates.push(day.date);
      }
      if (run.count >= best.count) {
        best = {
          count: run.count,
          start: run.start,
          end: run.end,
          dates: [...run.dates],
        };
      }
    } else {
      run = { count: 0, start: null, end: null, dates: [] };
    }
  }

  // Current streak: check from latest day (allowing today = 0 if yesterday > 0, matching GitHub streak convention)
  let idx = days.length - 1;
  if (days[idx].count === 0 && idx > 0 && days[idx - 1].count > 0) {
    idx -= 1;
  }
  let curCount = 0;
  let curEnd = null;
  let curStart = null;
  while (idx >= 0 && days[idx].count > 0) {
    if (curCount === 0) curEnd = days[idx].date;
    curStart = days[idx].date;
    curCount += 1;
    idx -= 1;
  }

  return {
    total,
    rangeStart: days[0].date,
    rangeEnd: days[days.length - 1].date,
    longest: best,
    current: { count: curCount, start: curStart, end: curEnd },
  };
}

/**
 * Convert raw language byte sizes into exactly 100 integer percentages (10x10 grid = 100 squares)
 * using the largest-remainder (Hamilton) method so totals are guaranteed to sum to 100.
 */
export function apportionLanguages(rawLanguages, maxNamed = 5) {
  const valid = (rawLanguages || []).filter((l) => l && l.name && l.size > 0);
  if (valid.length === 0) {
    return [{ name: 'Code', pct: 100 }];
  }

  const sorted = [...valid].sort((a, b) => b.size - a.size);
  const buckets = sorted.slice(0, maxNamed).map((l) => ({ name: l.name, size: l.size }));
  const restSize = sorted.slice(maxNamed).reduce((sum, l) => sum + l.size, 0);
  if (restSize > 0) {
    buckets.push({ name: 'Other', size: restSize });
  }

  const totalSize = buckets.reduce((sum, b) => sum + b.size, 0);
  const exact = buckets.map((b, i) => {
    const rawPct = (b.size / totalSize) * 100;
    const floorPct = Math.floor(rawPct);
    return { index: i, name: b.name, floorPct, frac: rawPct - floorPct };
  });

  let remaining = 100 - exact.reduce((sum, e) => sum + e.floorPct, 0);
  const byFrac = [...exact].sort((a, b) => b.frac - a.frac);
  for (let i = 0; i < remaining; i += 1) {
    byFrac[i % byFrac.length].floorPct += 1;
  }

  return exact
    .filter((e) => e.floorPct > 0)
    .map((e) => ({ name: e.name, pct: e.floorPct }));
}
