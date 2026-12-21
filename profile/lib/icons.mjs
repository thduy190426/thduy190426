import * as simpleIcons from 'simple-icons';

// Pre-build a slug -> icon lookup map from simple-icons for O(1) resolution
const bySlug = new Map();
for (const value of Object.values(simpleIcons)) {
  if (value && typeof value === 'object' && typeof value.slug === 'string' && typeof value.path === 'string') {
    bySlug.set(value.slug.toLowerCase(), value);
  }
}

// Explicit aliases for common config names -> simple-icons slugs
const SLUG_ALIASES = {
  c: 'c',
  'c++': 'cplusplus',
  cpp: 'cplusplus',
  cplusplus: 'cplusplus',
  java: 'openjdk',
  openjdk: 'openjdk',
  python: 'python',
  py: 'python',
  javascript: 'javascript',
  js: 'javascript',
  typescript: 'typescript',
  ts: 'typescript',
  html: 'html5',
  html5: 'html5',
  css: 'css',
  css3: 'css',
  react: 'react',
  tailwind: 'tailwindcss',
  tailwindcss: 'tailwindcss',
  node: 'nodedotjs',
  nodejs: 'nodedotjs',
  'node.js': 'nodedotjs',
  nodedotjs: 'nodedotjs',
  mysql: 'mysql',
  git: 'git',
  github: 'github',
  figma: 'figma',
  postman: 'postman',
  bootstrap: 'bootstrap',
  instagram: 'instagram',
  gmail: 'gmail',
  docker: 'docker',
  postgresql: 'postgresql',
  mongodb: 'mongodb',
  nextjs: 'nextdotjs',
  vue: 'vuedotjs',
  svelte: 'svelte',
  rust: 'rust',
  go: 'go',
  linux: 'linux',
};

// Clean 24x24 geometric line icons for logos absent from simple-icons
const LINE_ICONS = {
  csharp: [
    '<path d="M11.5 6.8A5.4 5.4 0 0 0 4 12a5.4 5.4 0 0 0 7.5 5.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    '<line x1="15" y1="8" x2="14" y2="16" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    '<line x1="19" y1="8" x2="18" y2="16" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    '<line x1="12.8" y1="10.5" x2="20.2" y2="10.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    '<line x1="12.4" y1="13.8" x2="19.8" y2="13.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  ].join(''),
  vscode: [
    '<path d="M16.5 3.5L20.5 5.4V18.6L16.5 20.5L7.8 13.5L4.6 16L3.2 14.9L6.1 12L3.2 9.1L4.6 8L7.8 10.5L16.5 3.5Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    '<path d="M16.5 8.2L11.5 12L16.5 15.8V8.2Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
  ].join(''),
  linkedin: [
    '<rect x="3" y="3" width="18" height="18" rx="3.5" fill="none" stroke="currentColor" stroke-width="1.8"/>',
    '<line x1="8" y1="10.5" x2="8" y2="16.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    '<rect x="7.1" y="6.8" width="1.8" height="1.8" rx="0.5" fill="currentColor"/>',
    '<path d="M12 16.5V12.5A2.2 2.2 0 0 1 16.4 12.5V16.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    '<line x1="12" y1="10.5" x2="12" y2="16.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  ].join(''),
  email: [
    '<rect x="2.8" y="5" width="18.4" height="14" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/>',
    '<path d="M3.6 6.4L12 12.6L20.4 6.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  ].join(''),
  mail: [
    '<rect x="2.8" y="5" width="18.4" height="14" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/>',
    '<path d="M3.6 6.4L12 12.6L20.4 6.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  ].join(''),
  fallback: [
    '<rect x="3" y="4" width="18" height="16" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/>',
    '<path d="M9.5 9.2L6.8 12L9.5 14.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    '<path d="M14.5 9.2L17.2 12L14.5 14.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  ].join(''),
};

/**
 * Render an icon inside a translated/scaled SVG <g> from a 24x24 viewBox.
 */
export function renderIconSvg(iconKey, { x, y, size, color }) {
  const key = String(iconKey || '').trim().toLowerCase();
  const scale = size / 24;

  // Check explicit line-icon overrides first (for icons removed from simple-icons or colliding slugs like csharp)
  if (LINE_ICONS[key]) {
    const markup = LINE_ICONS[key].replaceAll('currentColor', color);
    return `<g transform="translate(${x.toFixed(2)}, ${y.toFixed(2)}) scale(${scale.toFixed(4)})">${markup}</g>`;
  }

  const slug = SLUG_ALIASES[key] ?? key.replace(/[^a-z0-9]/g, '');
  const icon = bySlug.get(slug);
  if (icon) {
    return `<g transform="translate(${x.toFixed(2)}, ${y.toFixed(2)}) scale(${scale.toFixed(4)})"><path d="${icon.path}" fill="${color}"/></g>`;
  }

  const fallback = LINE_ICONS.fallback.replaceAll('currentColor', color);
  return `<g transform="translate(${x.toFixed(2)}, ${y.toFixed(2)}) scale(${scale.toFixed(4)})">${fallback}</g>`;
}
