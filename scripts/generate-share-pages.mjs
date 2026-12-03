// Pre-renders a real HTML file for every public page.
//
// Search engines and link-preview crawlers (Facebook, X, WhatsApp, iMessage)
// read the HTML they are served and mostly do not run JavaScript. A single-page
// app returns the same empty index.html for every route, so every page looked
// like a blank copy of the home page. This writes, for each sermon, preacher,
// series and top-level page, the identical app bundle plus that page's own
// title, description, canonical address, Open Graph tags, text and links.
// public/.htaccess serves each file at the page's normal address.
//
// Runs after `vite build` (needs dist/index.html), so these files are created
// after the service-worker precache manifest is written and never bloat it.

import { createClient } from '@supabase/supabase-js';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = Object.fromEntries(
  readFileSync(join(root, '.env'), 'utf8')
    .split('\n')
    .filter((l) => l.includes('=') && !l.trim().startsWith('#'))
    .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()])
);
const sb = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY);

const SITE = 'https://gracesermons.org';
const HIDDEN = new Set(['__meta__']);

// --- share image ------------------------------------------------------------
// Mirrors fallbackCover() in src/lib/images.ts so a sermon's preview picture
// matches the artwork already shown on its card. Ids are read from that file so
// the two cannot drift apart.
const imagesSrc = readFileSync(join(root, 'src/lib/images.ts'), 'utf8');
const poolBlock = imagesSrc.slice(
  imagesSrc.indexOf('const CARD_FALLBACKS'),
  imagesSrc.indexOf('].map((id)')
);
const POOL = [...poolBlock.matchAll(/'([0-9]+-[0-9a-f]+)'/g)].map((m) => m[1]);
if (POOL.length === 0) throw new Error('could not read CARD_FALLBACKS from images.ts');

function shareImage(sermon) {
  if (sermon.cover_image) return sermon.cover_image;
  let hash = 0;
  for (let i = 0; i < sermon.id.length; i++) hash = (hash * 31 + sermon.id.charCodeAt(i)) | 0;
  const id = POOL[Math.abs(hash) % POOL.length];
  // 1200x630 is the size Facebook and X render at full width.
  return `https://images.unsplash.com/photo-${id}?w=1200&h=630&q=80&auto=format&fit=crop`;
}

// --- formatting -------------------------------------------------------------
const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function formatDate(date) {
  if (!date || date.startsWith('1970-')) return 'Archive';
  const iso = date.slice(0, 10);
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

function formatDuration(sec) {
  if (!sec) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.round(sec % 60);
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
}

// --- head injection ---------------------------------------------------------
function buildHead({ title, description, url, image, audio, duration, jsonLd, noindex }) {
  const tags = [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description)}" />`,
  ];
  if (noindex) tags.push(`<meta name="robots" content="noindex" />`);
  if (url) {
    tags.push(
      `<link rel="canonical" href="${esc(url)}" />`,
      `<meta property="og:site_name" content="Grace Sermons" />`,
      `<meta property="og:type" content="website" />`,
      `<meta property="og:url" content="${esc(url)}" />`,
      `<meta property="og:title" content="${esc(title)}" />`,
      `<meta property="og:description" content="${esc(description)}" />`,
      `<meta property="og:image" content="${esc(image)}" />`,
      `<meta property="og:image:width" content="1200" />`,
      `<meta property="og:image:height" content="630" />`,
      `<meta name="twitter:card" content="summary_large_image" />`,
      `<meta name="twitter:title" content="${esc(title)}" />`,
      `<meta name="twitter:description" content="${esc(description)}" />`,
      `<meta name="twitter:image" content="${esc(image)}" />`
    );
  }
  if (audio) {
    tags.push(`<meta property="og:audio" content="${esc(audio)}" />`);
    tags.push(`<meta property="og:audio:type" content="audio/mpeg" />`);
  }
  if (duration) tags.push(`<meta property="music:duration" content="${duration}" />`);
  if (jsonLd) {
    // "<" is escaped so text from the library can never close the script tag.
    tags.push(
      `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>`
    );
  }
  return tags.map((t) => '    ' + t).join('\n');
}

const template = readFileSync(join(root, 'dist/index.html'), 'utf8');
const DEFAULT_IMAGE =
  'https://images.unsplash.com/photo-1506905925346-21bda4d32df4?w=1200&h=630&q=80&auto=format&fit=crop';

// Plain-HTML copy of the page, placed inside #root. Search engines read it
// without running JavaScript and follow its links; React replaces it with the
// real app the moment the bundle loads, so visitors see it for an instant at
// most. Inline styles keep that instant tidy.
const NAV = [
  ['/', 'Home'],
  ['/sermons', 'Sermons'],
  ['/music', 'Music'],
  ['/hymns', 'Hymns'],
  ['/devotional', 'Devotional'],
  ['/bible', 'Bible'],
  ['/support', 'Support'],
];
function shell(inner) {
  const nav = NAV.map(([href, label]) => `<a href="${href}" style="color:#1b4332;margin-right:16px">${label}</a>`).join('');
  return (
    `<div style="max-width:960px;margin:0 auto;padding:24px 16px;font-family:Inter,system-ui,sans-serif;color:#1c1917;line-height:1.6">` +
    `<nav style="margin-bottom:24px"><a href="/" style="color:#1b4332;font-weight:700;margin-right:24px">Grace Sermons</a>${nav}</nav>` +
    `<main>${inner}</main></div>`
  );
}

function render(meta, body = '') {
  // Strip the generic title/description so crawlers see exactly one of each.
  let html = template
    .replace(/\s*<title>[\s\S]*?<\/title>/, '')
    .replace(/\s*<meta\s+name="description"[\s\S]*?\/>/, '');
  html = html.replace('</head>', `${buildHead({ image: DEFAULT_IMAGE, ...meta })}\n  </head>`);
  if (body) {
    if (!html.includes('<div id="root"></div>')) throw new Error('template has no empty #root');
    html = html.replace('<div id="root"></div>', `<div id="root">${shell(body)}</div>`);
  }
  return html;
}

function write(rel, html) {
  const file = join(root, 'dist', rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
}

// --- fetch ------------------------------------------------------------------
const [
  { data: allSermons, error: se },
  { data: pastors, error: pe },
  { data: series, error: xe },
] = await Promise.all([
  sb
    .from('sermons')
    .select('id,title,topic,date,duration,description,scripture,audio_url,cover_image,pastor_id,series_id,created_at,play_count')
    .order('date', { ascending: false }),
  sb.from('pastors').select('id,name,church,location,bio').order('name'),
  sb.from('sermon_series').select('id,title,description,pastor_id'),
]);
if (se || pe || xe) throw new Error((se ?? pe ?? xe).message);

const pastorById = Object.fromEntries(pastors.map((p) => [p.id, p]));
const seriesById = Object.fromEntries(series.map((s) => [s.id, s]));
const pastorName = (s) => pastorById[s.pastor_id]?.name ?? 'Grace Sermons';
const MUSIC = new Set(['Special Music', 'Instrumental Hymn']);
const visible = allSermons.filter((s) => !HIDDEN.has(s.topic));
// The library proper: what the Sermons page lists and the sitemap carries.
const library = visible.filter((s) => !MUSIC.has(s.topic));

const sermonLink = (s) => {
  const bits = [pastorName(s), formatDate(s.date), formatDuration(s.duration)].filter(Boolean);
  return `<li><a href="/sermon/${s.id}" style="color:#1b4332">${esc(s.title)}</a> <span style="color:#78716c">— ${esc(bits.join(' · '))}</span></li>`;
};
const list = (items) => `<ul style="padding-left:20px">${items.map(sermonLink).join('')}</ul>`;
const h1 = (t) => `<h1 style="font-family:Fraunces,Georgia,serif;font-size:32px;line-height:1.2;color:#143326;margin:0 0 8px">${esc(t)}</h1>`;
const h2 = (t) => `<h2 style="font-family:Fraunces,Georgia,serif;font-size:22px;color:#143326;margin:28px 0 8px">${esc(t)}</h2>`;
const p = (t) => (t ? `<p>${esc(t)}</p>` : '');
const iso8601 = (sec) => (sec ? `PT${Math.floor(sec / 3600)}H${Math.floor((sec % 3600) / 60)}M${Math.round(sec % 60)}S` : undefined);

// --- sermon pages -----------------------------------------------------------
for (const s of visible) {
  const preacher = pastorName(s);
  const bits = [preacher, formatDate(s.date), formatDuration(s.duration)].filter(Boolean);
  const description = [bits.join(' · '), (s.description ?? '').trim()].filter(Boolean).join(' — ').slice(0, 300);
  const url = `${SITE}/sermon/${s.id}`;
  const inSeries = s.series_id ? seriesById[s.series_id] : null;
  const pool = MUSIC.has(s.topic) ? [] : library;
  const more = (inSeries
    ? pool.filter((x) => x.series_id === s.series_id)
    : pool.filter((x) => x.pastor_id === s.pastor_id)
  )
    .filter((x) => x.id !== s.id)
    .slice(0, 12);

  const dated = s.date && !s.date.startsWith('1970-') ? s.date.slice(0, 10) : undefined;
  const jsonLd = s.audio_url
    ? {
        '@context': 'https://schema.org',
        '@type': 'AudioObject',
        name: s.title,
        description,
        url,
        contentUrl: s.audio_url,
        encodingFormat: 'audio/mpeg',
        duration: iso8601(s.duration),
        uploadDate: (s.created_at ?? '').slice(0, 10) || undefined,
        datePublished: dated,
        thumbnailUrl: shareImage(s),
        author: { '@type': 'Person', name: preacher },
        publisher: { '@type': 'Organization', name: 'Grace Sermons', url: SITE },
      }
    : null;

  const body =
    h1(s.title) +
    `<p><a href="/pastor/${s.pastor_id}" style="color:#2d5a3d;font-weight:600">${esc(preacher)}</a>` +
    `<span style="color:#78716c"> · ${esc([formatDate(s.date), formatDuration(s.duration)].filter(Boolean).join(' · '))}</span></p>` +
    (s.scripture ? `<p><strong>Scripture:</strong> ${esc(s.scripture)}</p>` : '') +
    (inSeries ? `<p>Part of the series <a href="/series/${inSeries.id}" style="color:#1b4332">${esc(inSeries.title)}</a>.</p>` : '') +
    p((s.description ?? '').trim()) +
    (s.audio_url ? `<audio controls preload="none" src="${esc(s.audio_url)}" style="width:100%;margin:12px 0"></audio>` : '') +
    (more.length ? h2(inSeries ? 'More in this series' : `More from ${preacher}`) + list(more) : '') +
    `<p><a href="/sermons" style="color:#1b4332">Browse the whole sermon library</a></p>`;

  write(
    `sermon/${s.id}.html`,
    render({ title: s.title, description, url, image: shareImage(s), audio: s.audio_url, duration: s.duration || null, jsonLd }, body)
  );
}

// --- preacher pages ---------------------------------------------------------
let preacherPages = 0;
const activePastors = [];
for (const pastor of pastors) {
  const theirs = library.filter((s) => s.pastor_id === pastor.id);
  if (theirs.length === 0) continue;
  activePastors.push({ ...pastor, count: theirs.length });
  const where = [pastor.church, pastor.location].filter(Boolean).join(', ');
  const description = `${theirs.length} ${theirs.length === 1 ? 'sermon' : 'sermons'} by ${pastor.name}${where ? ` (${where})` : ''}, free to stream and download on Grace Sermons.`.slice(0, 300);
  const body = h1(pastor.name) + p(where) + p((pastor.bio ?? '').trim()) + h2(`Sermons (${theirs.length})`) + list(theirs);
  write(
    `pastor/${pastor.id}.html`,
    render({ title: `${pastor.name} — Sermons | Grace Sermons`, description, url: `${SITE}/pastor/${pastor.id}` }, body)
  );
  preacherPages++;
}

// --- series pages -----------------------------------------------------------
for (const sr of series) {
  const parts = library.filter((s) => s.series_id === sr.id).sort((a, b) => a.date.localeCompare(b.date));
  const by = pastorById[sr.pastor_id]?.name;
  const description = ((sr.description ?? '').trim() || `A ${parts.length}-part sermon series${by ? ` by ${by}` : ''} on Grace Sermons.`).slice(0, 300);
  const body = h1(sr.title) + (by ? `<p><a href="/pastor/${sr.pastor_id}" style="color:#2d5a3d;font-weight:600">${esc(by)}</a></p>` : '') + p((sr.description ?? '').trim()) + h2(`Messages (${parts.length})`) + list(parts);
  write(`series/${sr.id}.html`, render({ title: `${sr.title} — Sermon Series | Grace Sermons`, description, url: `${SITE}/series/${sr.id}` }, body));
}

// --- top-level pages --------------------------------------------------------
const preacherList =
  `<ul style="padding-left:20px;columns:2">` +
  activePastors.map((x) => `<li><a href="/pastor/${x.id}" style="color:#1b4332">${esc(x.name)}</a> <span style="color:#78716c">(${x.count})</span></li>`).join('') +
  `</ul>`;
const seriesList = series.length
  ? `<ul style="padding-left:20px">${series.map((x) => `<li><a href="/series/${x.id}" style="color:#1b4332">${esc(x.title)}</a></li>`).join('')}</ul>`
  : '';
const newest = [...library].sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? '')).slice(0, 12);
const popular = [...library].sort((a, b) => (b.play_count ?? 0) - (a.play_count ?? 0)).slice(0, 10);

const HOME = {
  title: 'Grace Sermons — He Must Increase',
  description: 'Christ-exalting Baptist sermons, devotionals, and worship — free to listen, anytime.',
  url: `${SITE}/`,
  jsonLd: { '@context': 'https://schema.org', '@type': 'WebSite', name: 'Grace Sermons', url: `${SITE}/` },
};
const homeBody =
  h1('Hear the Word. Grow in Grace.') +
  p(`Baptist preaching, daily devotionals, and worship — ${library.length} sermons from ${activePastors.length} preachers, gathered in one place and free to listen, anywhere you are.`) +
  h2('Recently Added') + list(newest) +
  h2('Most Played') + list(popular) +
  (seriesList ? h2('Sermon Series') + seriesList : '') +
  h2('Preachers') + preacherList;
write('index.html', render(HOME, homeBody));

const PAGES = [
  {
    path: 'sermons',
    title: 'Sermon Library — Grace Sermons',
    description: 'Browse hundreds of Baptist sermons by preacher, series, and topic. Free to stream and download.',
    body:
      h1('Sermon Library') +
      p(`${library.length} Baptist sermons, free to stream and download.`) +
      (seriesList ? h2('Series') + seriesList : '') +
      h2('Preachers') + preacherList +
      h2('All Sermons') + list(library),
  },
  {
    path: 'music',
    title: 'Worship Music & Instrumental Hymns — Grace Sermons',
    description: 'Special music from our services and royalty-free instrumental hymns — piano, strings, and guitar arrangements.',
    body:
      h1('Music') +
      p('Special music from services and instrumental arrangements of the great hymns of the faith.') +
      h2('Special Music') + list(visible.filter((s) => s.topic === 'Special Music')) +
      h2('Instrumental Hymns') + list(visible.filter((s) => s.topic === 'Instrumental Hymn').sort((a, b) => a.title.localeCompare(b.title))),
  },
  {
    path: 'hymns',
    title: 'Hymns — Grace Sermons',
    description: 'Hymns of the faith with the words on screen — sing along anytime.',
    body: h1('Hymns') + p('Hymn videos from Hidden Track Hymnal, with the words on screen so you can sing along.'),
  },
  {
    path: 'devotional',
    title: 'Daily Devotional — Grace Sermons',
    description: 'Morning and evening devotional readings from C.H. Spurgeon to anchor your walk each day.',
    body: h1('Morning & Evening') + p('A daily devotional reading from C.H. Spurgeon for every morning and evening of the year.'),
  },
  {
    path: 'bible',
    title: 'Read the Bible (KJV) — Grace Sermons',
    description: 'Read the King James Bible online, book by book and chapter by chapter.',
    body: h1('Read the Bible') + p('The King James Version, book by book and chapter by chapter.'),
  },
  {
    path: 'reach',
    title: 'Gospel Reach Map — Grace Sermons',
    description: 'See the countries where Grace Sermons messages are being heard around the world.',
    body: h1('Gospel Reach Map') + p('A map of the countries where Grace Sermons messages are being heard.'),
  },
  {
    path: 'support',
    title: 'Support Grace Sermons',
    description: 'Give a one-time or monthly gift to help keep Christ-exalting preaching free for everyone.',
    body: h1('Support') + p('Every gift helps keep these sermons free for everyone. Give once or monthly, securely through Stripe.'),
  },
];
for (const pg of PAGES) {
  write(`pages/${pg.path}.html`, render({ title: pg.title, description: pg.description, url: `${SITE}/${pg.path}` }, pg.body));
}

// --- shells -----------------------------------------------------------------
// app.html: the bare app with no canonical, for routes that have no page of
// their own yet (a sermon uploaded since the last build, the admin page).
write('app.html', render({ title: HOME.title, description: HOME.description }));
// 404.html: served with a 404 status for addresses that do not exist.
write(
  '404.html',
  render(
    { title: 'Page not found — Grace Sermons', description: 'This page could not be found.', noindex: true },
    h1('Page not found') + `<p>That page does not exist. <a href="/" style="color:#1b4332">Go to the home page</a> or <a href="/sermons" style="color:#1b4332">browse the sermon library</a>.</p>`
  )
);

console.log(
  `pages: ${visible.length} sermons, ${preacherPages} preachers, ${series.length} series, ${PAGES.length + 1} top-level, 2 shells`
);
