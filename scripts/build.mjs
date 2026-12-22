// Builds the deployable site into dist/.
//
//   npm run build          production build (drafts hidden)
//   npm run build -- --drafts   include posts marked `draft: true`
//
// Static pages (index.html, about.html, ...) are copied as-is. Blog posts are
// generated from content/blog/*.md using templates/page.html, and every image
// referenced by a post is resized to responsive AVIF/WebP variants.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import matter from 'gray-matter';
import MarkdownIt from 'markdown-it';
import mdAttrs from 'markdown-it-attrs';
import mdContainer from 'markdown-it-container';
import mdAnchor from 'markdown-it-anchor';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const POSTS_DIR = path.join(ROOT, 'content', 'blog');
const PAGES_DIR = path.join(ROOT, 'content', 'pages');
const MEDIA_URL = '/blog-media';
const CACHE_DIR = path.join(ROOT, 'node_modules', '.cache', 'kk-images');
const SITE = 'https://kloutkrew.in';
const SITE_NAME = 'KloutKrew Studio';
const ORG_ID = `${SITE}/#organization`;
const WEBSITE_ID = `${SITE}/#website`;
const CANONICAL_KNOWS_ABOUT = ['Brand identity', 'Logo design', 'Packaging design', 'Website design', 'Shopify stores', 'UI/UX design', 'Digital marketing', 'AI brand films', 'User-generated content'];
const DEFAULT_OG = `${SITE}/assets/og-default.jpg`;
const INDEXNOW_KEY = '869664391aa65bf9d042173902dff1d6';
const INCLUDE_DRAFTS = process.argv.includes('--drafts') || process.env.VERCEL_ENV === 'preview';

// Files at the repo root that are part of the site.
const STATIC_EXT = new Set(['.html', '.mp4', '.webm', '.svg', '.ico', '.txt', '.xml', '.jpg', '.jpeg', '.png', '.webp', '.woff2', '.ttf']);
const STATIC_SKIP = new Set(['blog.html', 'profiles.json']); // generated
const STATIC_DIRS = ['assets'];

const WIDTHS = [480, 960, 1440, 1920];
const SIZES = {
  body: '(min-width: 860px) 760px, 92vw',
  wide: '(min-width: 1240px) 1160px, 94vw',
  full: '100vw',
  gallery: '(min-width: 860px) 370px, 46vw',
  cover: '(min-width: 1240px) 1160px, 94vw',
  card: '(min-width: 1100px) 420px, (min-width: 700px) 46vw, 92vw',
};

// ---------------------------------------------------------------- helpers
const esc = (s = '') => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmtDate = d => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const isoDate = d => d.toISOString().slice(0, 10);
const slugify = s => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const hash = (s, n = 8) => crypto.createHash('sha1').update(s).digest('hex').slice(0, n);

async function copyDir(src, dest) {
  await fsp.mkdir(dest, { recursive: true });
  for (const e of await fsp.readdir(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dest, e.name);
    if (e.isDirectory()) await copyDir(s, d); else await fsp.copyFile(s, d);
  }
}

// ---------------------------------------------------------------- images
const imageJobs = new Map(); // abs source path -> Promise<result>

async function processImage(absSrc, slug) {
  if (imageJobs.has(absSrc)) return imageJobs.get(absSrc);
  const job = (async () => {
    if (!fs.existsSync(absSrc)) throw new Error(`Image not found: ${path.relative(ROOT, absSrc)}`);
    const buf = await fsp.readFile(absSrc);
    const ext = path.extname(absSrc).toLowerCase();
    const base = slugify(path.basename(absSrc, ext)) || 'image';
    const id = `${base}-${hash(buf)}`;
    const outDir = path.join(DIST, MEDIA_URL, slug);
    await fsp.mkdir(outDir, { recursive: true });

    // SVG and GIF (may be animated) are copied untouched.
    if (ext === '.svg' || ext === '.gif') {
      const name = `${id}${ext}`;
      await fsp.writeFile(path.join(outDir, name), buf);
      let width, height;
      try { ({ width, height } = await sharp(buf).metadata()); } catch {}
      return { passthrough: `${MEDIA_URL}/${slug}/${name}`, width, height };
    }

    const meta = await sharp(buf).rotate().metadata();
    const srcW = meta.autoOrient?.width ?? meta.width;
    const srcH = meta.autoOrient?.height ?? meta.height;
    const widths = WIDTHS.filter(w => w < srcW);
    if (!widths.length || widths.at(-1) < Math.min(srcW, 1920)) widths.push(Math.min(srcW, 1920));
    const out = { avif: [], webp: [], width: widths.at(-1), height: Math.round(srcH * widths.at(-1) / srcW) };

    await fsp.mkdir(CACHE_DIR, { recursive: true });
    for (const w of widths) {
      for (const fmt of ['avif', 'webp']) {
        const name = `${id}-${w}.${fmt}`;
        const cached = path.join(CACHE_DIR, name);
        if (!fs.existsSync(cached)) {
          let p = sharp(buf).rotate().resize({ width: w, withoutEnlargement: true });
          p = fmt === 'avif' ? p.avif({ quality: 52, effort: 4 }) : p.webp({ quality: 78 });
          await p.toFile(cached);
        }
        await fsp.copyFile(cached, path.join(outDir, name));
        out[fmt].push(`${MEDIA_URL}/${slug}/${name} ${w}w`);
      }
    }
    // Tiny blurred preview shown while the real image loads.
    const tiny = await sharp(buf).rotate().resize({ width: 24 }).blur(1.2).webp({ quality: 40 }).toBuffer();
    out.placeholder = `data:image/webp;base64,${tiny.toString('base64')}`;
    out.fallback = out.webp[Math.min(1, out.webp.length - 1)].split(' ')[0];
    // 1200x630 JPEG for link previews (LinkedIn, WhatsApp, X).
    const ogName = `${id}-og.jpg`;
    await sharp(buf).rotate().resize(1200, 630, { fit: 'cover' }).jpeg({ quality: 80, mozjpeg: true }).toFile(path.join(outDir, ogName));
    out.og = `${MEDIA_URL}/${slug}/${ogName}`;
    return out;
  })();
  imageJobs.set(absSrc, job);
  return job;
}

function pictureHTML(img, { alt = '', sizes = SIZES.body, eager = false, cls = '' } = {}) {
  if (!img) return '';
  if (img.external) {
    return `<img src="${esc(img.external)}" alt="${esc(alt)}" loading="${eager ? 'eager' : 'lazy'}" decoding="async"${cls ? ` class="${cls}"` : ''}>`;
  }
  if (img.passthrough) {
    const dims = img.width ? ` width="${img.width}" height="${img.height}"` : '';
    return `<img src="${img.passthrough}" alt="${esc(alt)}"${dims} loading="${eager ? 'eager' : 'lazy'}" decoding="async"${cls ? ` class="${cls}"` : ''}>`;
  }
  return `<picture>`
    + `<source type="image/avif" srcset="${img.avif.join(', ')}" sizes="${sizes}">`
    + `<source type="image/webp" srcset="${img.webp.join(', ')}" sizes="${sizes}">`
    + `<img src="${img.fallback}" alt="${esc(alt)}" width="${img.width}" height="${img.height}"`
    + ` loading="${eager ? 'eager' : 'lazy'}" decoding="${eager ? 'sync' : 'async'}"${eager ? ' fetchpriority="high"' : ''}`
    + ` style="background-image:url(${img.placeholder})"${cls ? ` class="${cls}"` : ''}>`
    + `</picture>`;
}

function resolveImage(src, mdFile) {
  if (/^https?:\/\//.test(src)) return { external: src };
  const clean = decodeURI(src.split(/[?#]/)[0]);
  if (clean.startsWith('/')) return path.join(ROOT, clean);
  return path.resolve(path.dirname(mdFile), clean);
}

// ---------------------------------------------------------------- markdown
const md = new MarkdownIt({ html: true, linkify: true, typographer: true })
  .use(mdAttrs, { allowedAttributes: ['id', 'class', 'width'] })
  .use(mdAnchor, { slugify, tabIndex: false })
  .use(mdContainer, 'gallery', { render: (t, i) => (t[i].nesting === 1 ? '<div class="kb-gallery">\n' : '</div>\n') })
  .use(mdContainer, 'note', {
    render: (t, i) => {
      if (t[i].nesting !== 1) return '</aside>\n';
      const label = t[i].info.trim().slice('note'.length).trim();
      return `<aside class="kb-callout">${label ? `<p class="kb-callout-label">${md.utils.escapeHtml(label)}</p>` : ''}\n`;
    },
  });

// Images: rendered from pre-processed results stored in env.images.
md.renderer.rules.image = (tokens, idx, _opts, env) => {
  const t = tokens[idx];
  const src = t.attrGet('src');
  const alt = t.children?.length ? md.renderer.renderInlineAsText(t.children, md.options, env) : t.content;
  const caption = t.attrGet('title');
  const cls = (t.attrGet('class') || '').split(/\s+/).filter(Boolean);
  const variant = cls.includes('full') ? 'full' : cls.includes('wide') ? 'wide' : env.inGallery ? 'gallery' : 'body';
  const img = env.images.get(src);
  const pic = pictureHTML(img, { alt, sizes: SIZES[variant] });
  return `<figure class="kb-figure kb-figure--${variant}">${pic}${caption ? `<figcaption>${md.utils.escapeHtml(caption)}</figcaption>` : ''}</figure>`;
};
// Track gallery context so gallery images get the right `sizes`.
const origOpen = md.renderer.rules.container_gallery_open;
md.renderer.rules.container_gallery_open = (t, i, o, env, self) => { env.inGallery = true; return origOpen(t, i, o, env, self); };
const origClose = md.renderer.rules.container_gallery_close;
md.renderer.rules.container_gallery_close = (t, i, o, env, self) => { env.inGallery = false; return origClose(t, i, o, env, self); };
// External links open in a new tab.
md.renderer.rules.link_open = (tokens, idx, opts, env, self) => {
  const href = tokens[idx].attrGet('href') || '';
  if (/^https?:\/\//.test(href) && !href.startsWith(SITE)) {
    tokens[idx].attrSet('target', '_blank');
    tokens[idx].attrSet('rel', 'noopener');
  }
  return self.renderToken(tokens, idx, opts);
};
// Tables scroll sideways on small screens.
md.renderer.rules.table_open = () => '<div class="kb-table"><table>';
md.renderer.rules.table_close = () => '</table></div>';

async function renderMarkdown(body, mdFile, slug) {
  const env = { images: new Map(), inGallery: false };
  const tokens = md.parse(body, env);
  const srcs = new Set();
  const walk = list => list.forEach(t => { if (t.type === 'image') srcs.add(t.attrGet('src')); if (t.children) walk(t.children); });
  walk(tokens);
  for (const src of srcs) {
    const r = resolveImage(src, mdFile);
    env.images.set(src, typeof r === 'string' ? await processImage(r, slug) : r);
  }
  let html = md.renderer.render(tokens, md.options, env);
  // An image on its own line is a figure, not a paragraph.
  html = html.replace(/<p>\s*(<figure[\s\S]*?<\/figure>)\s*<\/p>/g, '$1');
  html = html.replace(/<p>((?:\s*<figure[\s\S]*?<\/figure>\s*)+)<\/p>/g, '$1');
  // Responsive embeds (YouTube / Vimeo / Loom iframes).
  html = html.replace(/<iframe\b/g, '<iframe loading="lazy"');
  return html;
}

// ---------------------------------------------------------------- posts
async function loadPosts() {
  const files = (await fsp.readdir(POSTS_DIR)).filter(f => f.endsWith('.md') && !f.startsWith('_') && f.toLowerCase() !== 'readme.md');
  const posts = [];
  for (const file of files) {
    const abs = path.join(POSTS_DIR, file);
    const { data, content } = matter(await fsp.readFile(abs, 'utf8'));
    const slug = data.slug ? slugify(data.slug) : path.basename(file, '.md');
    const problems = ['title', 'description', 'date'].filter(k => !data[k]);
    if (problems.length) throw new Error(`${file}: missing front matter field(s): ${problems.join(', ')}`);
    if (data.draft && !INCLUDE_DRAFTS) { console.log(`  skip draft  ${file}`); continue; }
    const date = new Date(data.date);
    if (Number.isNaN(+date)) throw new Error(`${file}: date "${data.date}" is not a valid date (use YYYY-MM-DD)`);
    // Scheduled posts: a future date keeps the post off the live site until a build on or after that day (India time).
    const todayIST = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
    if (!INCLUDE_DRAFTS && isoDate(date) > todayIST) { console.log(`  scheduled   ${file} (${isoDate(date)})`); continue; }
    const words = content.replace(/```[\s\S]*?```/g, '').split(/\s+/).filter(Boolean).length;
    const html = await renderMarkdown(content, abs, slug);
    let cover = null;
    if (data.cover) {
      const r = resolveImage(String(data.cover), abs);
      cover = typeof r === 'string' ? await processImage(r, slug) : r;
    }
    posts.push({
      slug, file, html, cover,
      title: String(data.title),
      seoTitle: data.seoTitle ? String(data.seoTitle) : '',
      description: String(data.description),
      metaDescription: data.metaDescription ? String(data.metaDescription) : '',
      date,
      updated: data.updated ? new Date(data.updated) : null,
      category: String(data.category || 'Studio Notes'),
      author: String(data.author || SITE_NAME),
      tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
      coverAlt: String(data.coverAlt || data.title),
      featured: Boolean(data.featured),
      draft: Boolean(data.draft),
      readMins: Math.max(1, Math.round(words / 220)),
      faqs: Array.isArray(data.faqs) ? data.faqs : [],
    });
  }
  return posts.sort((a, b) => b.date - a.date);
}

// ---------------------------------------------------------------- page assembly
const template = fs.readFileSync(path.join(ROOT, 'templates', 'page.html'), 'utf8');

function headHTML({ title, description, url, image, type = 'website', jsonLd, extra = '' }) {
  return [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description)}"/>`,
    `<link rel="canonical" href="${url}"/>`,
    `<meta property="og:type" content="${type}"/>`,
    `<meta property="og:title" content="${esc(title)}"/>`,
    `<meta property="og:description" content="${esc(description)}"/>`,
    `<meta property="og:url" content="${url}"/>`,
    `<meta property="og:image" content="${image}"/>`,
    `<meta property="og:site_name" content="${SITE_NAME}"/>`,
    `<meta name="twitter:title" content="${esc(title)}"/>`,
    `<meta name="twitter:description" content="${esc(description)}"/>`,
    `<meta name="twitter:image" content="${image}"/>`,
    `<link rel="alternate" type="application/rss+xml" title="${SITE_NAME} Blog" href="${SITE}/blog/rss.xml"/>`,
    `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>`,
    extra,
  ].join('\n');
}

const page = (head, content, scripts = '') =>
  template.replace('{{HEAD}}', () => head).replace('{{CONTENT}}', () => content).replace('{{SCRIPTS}}', () => scripts);

// Applied to every generated page in dist, including the static Webflow pages.
const PUBLISHER_SCHEMA = `<script type="application/ld+json">${JSON.stringify({
  '@context': 'https://schema.org', '@type': 'WebSite', '@id': WEBSITE_ID, name: SITE_NAME, url: SITE,
  publisher: {
    '@type': 'Organization', '@id': ORG_ID, name: SITE_NAME, url: SITE,
    logo: { '@type': 'ImageObject', url: `${SITE}/favicon.png` },
    email: 'connect@kloutkrew.in', telephone: '+91-8375035325',
    address: { '@type': 'PostalAddress', addressLocality: 'New Delhi', addressRegion: 'Delhi', addressCountry: 'IN' },
    areaServed: ['Worldwide', 'India', 'Delhi NCR', 'United States', 'United Kingdom', 'United Arab Emirates', 'Australia'],
    knowsAbout: CANONICAL_KNOWS_ABOUT,
  },
}).replace(/</g, '\\u003c')}</script>`;

// One canonical entity across every page: give every matching Organization /
// ProfessionalService node the same @id and the same knowsAbout list so search
// engines and assistants can merge the scattered blocks into one entity.
function entityPass(html) {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi)];
  if (!blocks.length) return html;
  let changed = false;
  for (const block of blocks) {
    let data;
    try { data = JSON.parse(block[1]); } catch { continue; }
    let touched = false;
    const walk = node => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) { node.forEach(walk); return; }
      const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
      const isOrg = types.includes('Organization') || types.includes('ProfessionalService');
      if (isOrg && (node.name === SITE_NAME || node.url === SITE)) {
        if (node['@id'] !== ORG_ID) { node['@id'] = ORG_ID; touched = true; }
        if (JSON.stringify(node.knowsAbout) !== JSON.stringify(CANONICAL_KNOWS_ABOUT)) {
          node.knowsAbout = CANONICAL_KNOWS_ABOUT; touched = true;
        }
      }
      if (types.includes('WebSite') && node['@id'] !== WEBSITE_ID) { node['@id'] = WEBSITE_ID; touched = true; }
      Object.values(node).forEach(walk);
    };
    walk(data);
    if (!touched) continue;
    const serialised = JSON.stringify(data).replace(/</g, '\\u003c');
    html = html.replace(block[0], () => `<script type="application/ld+json">${serialised}</script>`);
    changed = true;
  }
  return html;
}
// Motion fixes for the Webflow pages.
// 1. The hero's letter-by-letter reveal is started by the intro loader. When the
//    loader is skipped (phones, and repeat visits), the letters stayed clipped,
//    so the hero text never appeared. Show them in place.
// 2. On phones (and for reduced motion) the scroll-scrubbed letter reveals freeze
//    half-drawn while scrolling; show the text as plain text there.
// 3. Lenis smooth scroll was not feeding ScrollTrigger, so scroll animations lagged.
const SPLIT = ':is(.gsap_split_letter,.gsap_split_word,.gsap_split_line)';
const SHOW = 'transform:none!important;opacity:1!important;visibility:visible!important';
const MOTION_CSS = `<style id="kk-motion-fix">`
  + `.kk-skip-intro :is([data-hero-title],[data-hero-subtitle],[data-hero-text]) ${SPLIT}{${SHOW}}`
  + `@media (max-width:767px),(prefers-reduced-motion:reduce){${SPLIT},[data-title-anim],[data-text-anim],[data-text-reveal]{${SHOW}}.step_item_info_wrap{opacity:1!important;visibility:visible!important}}`
  + `</style>`;
const MOTION_JS = `<script>(function(){try{if(typeof lenis!=='undefined'&&window.ScrollTrigger&&lenis.on)lenis.on('scroll',ScrollTrigger.update);}catch(e){}})();</script>`;
function motionFixPass(html) {
  if (html.includes('kk-motion-fix') || !html.includes('</head>')) return html;
  html = html.replace('</head>', () => MOTION_CSS + '</head>');
  if (html.includes('new Lenis(')) html = html.replace(/<\/body>(?![\s\S]*<\/body>)/, () => MOTION_JS + '</body>');
  return html;
}

function seoMetaPass(html, { tags = [], trail = null } = {}) {
  if (!html.includes('</head>')) return html;
  let add = '';
  if (!/<meta name="robots"/i.test(html)) add += '<meta name="robots" content="index, follow"/>';
  if (!/<meta name="publisher"/i.test(html)) add += `<meta name="publisher" content="${SITE_NAME}"/>`;
  const desc = (html.match(/<meta name="description" content="([^"]*)"/i) || [])[1];
  if (desc) {
    // The Webflow source writes these tags as <meta content="..." property="og:description"/>,
    // so a property-first regex never matched and a second tag was appended on every page.
    // Normalise to one tag per key, using the page's canonical meta description.
    const normalise = (re, canonical) => {
      const found = html.match(re) || [];
      if (!found.length) { add += canonical; return; }
      let kept = false;
      html = html.replace(re, () => { if (kept) return ''; kept = true; return canonical; });
    };
    normalise(/<meta[^>]*\bproperty=["']og:description["'][^>]*>/gi, `<meta property="og:description" content="${desc}"/>`);
    normalise(/<meta[^>]*\bname=["']twitter:description["'][^>]*>/gi, `<meta name="twitter:description" content="${desc}"/>`);
  }
  const canonTag = (html.match(/<link[^>]*rel="canonical"[^>]*>/i) || [])[0] || '';
  const canonical = (canonTag.match(/href="([^"]*)"/i) || [])[1] || '';
  if (canonical && !/<meta property="og:url"/i.test(html)) add += `<meta property="og:url" content="${canonical}"/>`;
  const keywords = tags.filter(Boolean).join(', ');
  if (keywords && !/<meta name="keywords"/i.test(html)) add += `<meta name="keywords" content="${esc(keywords)}"/>`;
  if (trail && !/"@type":"BreadcrumbList"/.test(html)) {
    add += `<script type="application/ld+json">${JSON.stringify(breadcrumbLd(trail)).replace(/</g, '\\u003c')}</script>`;
  }
  if (!/"publisher"\s*:/.test(html)) add += PUBLISHER_SCHEMA;
  return add ? html.replace('</head>', add + '</head>') : html;
}

const CRUMB_CSS = `<style>.kk-crumbs{padding:88px var(--kb-gutter,5%) 0;max-width:1680px;margin:0 auto -70px;color:var(--kb-gray,#5c5c5c);font-size:.8125rem}.kk-crumbs a{color:inherit;text-decoration:underline;text-underline-offset:3px}.kk-crumbs span{margin:0 8px;opacity:.6}.kk-crumbs [aria-current]{display:inline-block;max-width:min(62vw,440px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:bottom}</style>`;

function pageLabel(html) {
  const h1 = (html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '';
  const label = h1.replace(/<[^>]+>/g, ' ')
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (_, n) => {
      const code = n[0].toLowerCase() === 'x' ? parseInt(n.slice(1), 16) : parseInt(n, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ').trim();
  return label.length > 42 ? label.slice(0, 41).replace(/\s+\S*$/, '') + '…' : label;
}

function breadcrumbTrail(rel, label) {
  if (rel === 'index.html' || rel === '404.html') return null;
  const home = { name: 'Home', path: '/' };
  const path = '/' + rel.replace(/\.html$/, '');
  if (rel === 'blog.html') return [home, { name: 'Blog', path: '/blog' }];
  if (rel.startsWith('blog/topics/')) return [home, { name: 'Blog', path: '/blog' }, { name: 'Topics', path: '/blog' }, { name: label || 'Topic', path }];
  if (rel.startsWith('blog/')) return [home, { name: 'Blog', path: '/blog' }, { name: label || 'Article', path }];
  if (rel === 'faq.html') return [home, { name: 'FAQ', path: '/faq' }];
  if (rel.startsWith('faq/')) return [home, { name: 'FAQ', path: '/faq' }, { name: label || 'Question', path }];
  if (SERVICES.some(([s]) => s === rel.replace(/\.html$/, ''))) return [home, { name: 'Services', path: '/services' }, { name: label || 'Service', path }];
  const STATIC_LABELS = { 'about.html': 'About', 'services.html': 'Services', 'works.html': 'Works', 'contact-us.html': 'Contact' };
  if (STATIC_LABELS[rel]) return [home, { name: STATIC_LABELS[rel], path }];
  return [home, { name: label || 'Page', path }];
}

function breadcrumbHtml(trail) {
  if (!trail?.length) return '';
  const last = trail.at(-1).name;
  const items = trail.map((c, i) => i === trail.length - 1
    ? `<span aria-current="page">${esc(last)}</span>`
    : `<a href="${c.path}">${esc(c.name)}</a><span aria-hidden="true">/</span>`);
  return `<nav class="kk-crumbs" aria-label="Breadcrumb">${items.join('')}</nav>`;
}

function breadcrumbLd(trail) {
  return {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: trail.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: SITE + c.path })),
  };
}

function breadcrumbPass(html, trail) {
  if (!trail || /class="[^"]*breadcrumb/i.test(html)) return html;
  const nav = CRUMB_CSS + breadcrumbHtml(trail);
  const mainTag = html.match(/<main\b[^>]*>/i);
  if (mainTag) return html.replace(mainTag[0], mainTag[0] + nav);
  const bodyTag = html.match(/<body\b[^>]*>/i);
  return bodyTag ? html.replace(bodyTag[0], bodyTag[0] + nav) : html;
}

const TICKER_CSS = `<style>
.kk-cta{position:relative!important;display:flex!important;flex-direction:column!important;align-items:stretch!important;overflow:hidden!important;padding:56px 0 64px!important;margin:0!important;background:transparent!important}
.kk-cta-row{display:flex;width:100%;overflow:hidden;white-space:nowrap}
.kk-cta-track{display:flex;flex:none;animation:kk-marquee 28s linear infinite;will-change:transform;backface-visibility:hidden}
.kk-cta-row--bottom .kk-cta-track{animation-direction:reverse}
.kk-cta-track span{flex:none;font-family:'Bebas Neue','Bebasneue',Arial,sans-serif;font-size:clamp(64px,9vw,150px);line-height:1;letter-spacing:.01em;padding-right:48px;color:#8e8e8e}
.kk-cta-row--bottom .kk-cta-track span{color:transparent;-webkit-text-stroke:1px #b9b9b9}
.kk-cta-button{display:flex;align-items:center;gap:18px;align-self:center;margin:28px auto;padding:18px 34px;border:2px solid #000;border-radius:999px;background:#eaffb1;color:#000;text-decoration:none;font-family:'Bebas Neue','Bebasneue',Arial,sans-serif;font-size:clamp(26px,3vw,42px);line-height:1;position:relative;z-index:2}
.kk-cta-button:hover{background:#000;color:#eaffb1}
.button_line_mask{opacity:0}
a:hover .button_line_mask,button:hover .button_line_mask{opacity:1}
@keyframes kk-marquee{from{transform:translateX(0)}to{transform:translateX(-100%)}}
@media(prefers-reduced-motion:reduce){.kk-cta-track{animation:none}}
</style>`;
const CTA_MARKUP = `<section class="cta_section kk-cta">
<div class="kk-cta-row kk-cta-row--top"><div class="kk-cta-track"><span>Let’s Connect And Let’s Work Together&nbsp;&nbsp;/&nbsp;&nbsp;</span></div><div class="kk-cta-track" aria-hidden="true"><span>Let’s Connect And Let’s Work Together&nbsp;&nbsp;/&nbsp;&nbsp;</span></div></div>
<a href="/contact-us" class="kk-cta-button"><span>Let’s Contact</span><svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></a>
<div class="kk-cta-row kk-cta-row--bottom"><div class="kk-cta-track"><span>Let’s Connect And Let’s Work Together&nbsp;&nbsp;/&nbsp;&nbsp;</span></div><div class="kk-cta-track" aria-hidden="true"><span>Let’s Connect And Let’s Work Together&nbsp;&nbsp;/&nbsp;&nbsp;</span></div></div>
</section>`;
function tickerPass(html) {
  if (!/<section class="cta_section">/.test(html) || html.includes('kk-cta-row')) return html;
  const next = html.replace(/<section class="cta_section">[\s\S]*?<\/section>/, CTA_MARKUP);
  return next.replace('</head>', TICKER_CSS + '</head>');
}

// Title attributes for images that don't have one (derived from their alt text).
function imageTitlePass(html) {
  return html.replace(/<img\b[^>]*>/gi, tag => {
    if (/\btitle\s*=/i.test(tag)) return tag;
    const alt = (tag.match(/\balt="([^"]*)"/i) || [])[1] || '';
    let title = alt.trim();
    if (!title) {
      const src = (tag.match(/\bsrc="([^"]*)"/i) || [])[1] || '';
      title = src.split(/[/?]/).pop().replace(/\.[a-z0-9]+$/i, '').replace(/%20/g, ' ')
        .replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() || SITE_NAME;
    }
    title = title.replace(/"/g, '&quot;').replace(/\s+/g, ' ').trim();
    if (title.length > 120) title = title.slice(0, 117) + '...';
    return tag.slice(0, -1).replace(/\/$/, '') + ` title="${title}"/>`;
  });
}

// Branded typographic cover for posts without an image.
const ACCENTS = ['#ee1515', '#ff691e', '#fdbc53', '#ab9bff', '#ff767a'];
function genCover(post, big = false) {
  const n = parseInt(hash(post.slug, 6), 16);
  const accent = ACCENTS[n % ACCENTS.length];
  const pos = ['80% 15%', '15% 85%', '85% 85%', '20% 20%'][n % 4];
  return `<div class="kb-gen${big ? ' kb-gen--big' : ''}" style="--kb-accent:${accent};--kb-pos:${pos}" aria-hidden="true">`
    + `<span class="kb-gen-mark">// KLOUTKREW</span>`
    + `<span class="kb-gen-title">${esc(post.category)}</span></div>`;
}

function media(post, sizes, eager = false) {
  return post.cover ? pictureHTML(post.cover, { alt: post.coverAlt, sizes, eager }) : genCover(post);
}

function meta(post) {
  return `<time datetime="${isoDate(post.date)}">${fmtDate(post.date)}</time><span>${post.readMins} min read</span>`;
}

function card(post, i) {
  return `<a href="/blog/${post.slug}" class="kb-card" data-cat="${esc(slugify(post.category))}" style="--i:${i}">`
    + `<div class="kb-card-media">${media(post, SIZES.card)}</div>`
    + `<div class="kb-card-body"><span class="kb-pill">${esc(post.category)}</span>${post.draft ? '<span class="kb-pill kb-pill--draft">Draft</span>' : ''}`
    + `<h3 class="kb-card-title">${esc(post.title)}</h3>`
    + `<p class="kb-card-excerpt">${esc(post.description)}</p>`
    + `<p class="kb-meta">${meta(post)}</p></div></a>`;
}

const CTA = `<section class="kb-cta"><div class="kb-wrap"><div class="kb-cta-box">
<p class="kb-eyebrow"><span class="kb-dot"></span>Got a project <em>(in)</em> mind?</p>
<h2 class="kb-cta-title">Let's build your<br>brand together.</h2>
<a href="/contact-us" class="kb-btn">Start a project</a>
</div></div></section>`;

function listingPage(posts) {
  const featured = posts.find(p => p.featured) || posts[0];
  const rest = posts.filter(p => p !== featured);
  const cats = [...new Set(posts.map(p => p.category))];
  const content = `<main class="kb kb-listing">
<section class="kb-hero"><div class="kb-wrap">
<p class="kb-eyebrow"><span class="kb-dot"></span>Inside <em>(the)</em> studio</p>
<h1 class="kb-hero-title">Blog<sup>(${posts.length})</sup></h1>
<p class="kb-hero-sub">Branding, design, development and marketing — what we're learning while building brands that stop the scroll.</p>
</div></div></section>
${featured ? `<section class="kb-featured"><div class="kb-wrap">
<a href="/blog/${featured.slug}" class="kb-feature">
<div class="kb-feature-media">${featured.cover ? pictureHTML(featured.cover, { alt: featured.coverAlt, sizes: '(min-width: 1000px) 640px, 94vw', eager: true }) : genCover(featured, true)}</div>
<div class="kb-feature-body"><span class="kb-pill">${esc(featured.category)}</span>
<h2 class="kb-feature-title">${esc(featured.title)}</h2>
<p class="kb-feature-excerpt">${esc(featured.description)}</p>
<p class="kb-meta">${meta(featured)}</p>
<span class="kb-link">Read the article</span></div></a>
</div></section>` : ''}
<section class="kb-archive"><div class="kb-wrap">
<div class="kb-filters" role="toolbar" aria-label="Filter by category">
<button class="kb-chip is-active" data-filter="all" aria-pressed="true">All</button>
${cats.map(c => `<button class="kb-chip" data-filter="${esc(slugify(c))}" aria-pressed="false">${esc(c)}</button>`).join('\n')}
</div>
<div class="kb-topic-strip" aria-label="Browse by topic"><span>Browse by topic</span>
${TOPIC_HUBS.map(h => `<a href="/blog/topics/${h.slug}">${esc(h.name)}</a>`).join('')}
</div>
<div class="kb-grid">${rest.map(card).join('\n')}</div>
<p class="kb-empty" hidden>Nothing here yet — check back soon.</p>
${rest.length > 12 ? `<p class="kb-more-wrap"><button type="button" class="kb-btn kb-more">Show more articles</button></p>` : ''}
</div></section>
${CTA}
</main>`;
  const head = headHTML({
    title: `Branding, Web & Marketing Blog | ${SITE_NAME}`,
    description: 'Guides on branding, packaging, websites, AI films and marketing from KloutKrew Studio, an independent creative studio in New Delhi.',
    url: `${SITE}/blog`,
    image: featured?.cover?.og ? SITE + featured.cover.og : DEFAULT_OG,
    jsonLd: {
      '@context': 'https://schema.org', '@type': 'Blog', name: `${SITE_NAME} Blog`, url: `${SITE}/blog`,
      publisher: { '@type': 'Organization', name: SITE_NAME, logo: { '@type': 'ImageObject', url: `${SITE}/favicon.png` } },
      blogPost: posts.slice(0, 20).map(p => ({ '@type': 'BlogPosting', headline: p.title, url: `${SITE}/blog/${p.slug}`, datePublished: isoDate(p.date) })),
    },
  });
  return page(head, content, `<script src="/assets/blog.js" defer></script>`);
}

function faqSection(faqs) {
  if (!faqs.length) return '';
  return `<section class="kb-faq" aria-labelledby="faq-title"><div class="kb-narrow">
<h2 id="faq-title">Frequently asked questions</h2>
${faqs.map(f => `<details><summary>${esc(f.q)}</summary><div>${md.render(String(f.a))}</div></details>`).join('\n')}
</div></section>`;
}
const faqLd = faqs => ({ '@type': 'FAQPage', mainEntity: faqs.map(f => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: String(f.a).replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') } })) });

// Every article points at the money pages that match its topic.
const SERVICE_INFO = {
  '/branding-agency': ['Branding agency', 'Positioning, identity and guidelines that make brands recognisable.'],
  '/packaging-design-agency': ['Packaging design agency', 'Structures, labels and artwork that sell on shelf.'],
  '/website-design-agency': ['Website design agency', 'Fast, focused sites built around your business goals.'],
  '/shopify-store-design': ['Shopify store design', 'D2C stores designed to load fast and convert.'],
  '/ai-brand-films': ['AI brand films', 'Film-quality storytelling without a full shoot.'],
  '/content-ugc-production': ['Content & UGC production', 'A steady supply of content people actually trust.'],
  '/social-media-marketing': ['Social media marketing', 'Channels, calendars and content that build an audience.'],
  '/seo-services': ['SEO & AI search', 'Get found in search and recommended by AI assistants.'],
  '/brand-budget-calculator': ['Budget calculator', 'Plan a realistic 2026 budget in a couple of minutes.'],
};
const serviceLink = href => {
  const [label, note] = SERVICE_INFO[href] || [];
  return label ? `<li><a href="${href}"><span>${esc(label)}</span><em>${esc(note)}</em></a></li>` : '';
};
const servicesBlock = (hrefs, intro = 'Where we can help with what you just read.') => `<section class="kb-post-services" aria-labelledby="services-title"><div class="kb-narrow">
<h2 id="services-title">Related services</h2><p>${esc(intro)}</p>
<ul>${hrefs.map(serviceLink).join('')}</ul>
</div></section>`;

const SERVICE_CLUSTERS = {
  branding: ['/branding-agency'],
  packaging: ['/packaging-design-agency'],
  web: ['/website-design-agency', '/shopify-store-design'],
  content: ['/ai-brand-films', '/content-ugc-production'],
};
const CLUSTER_BY_CATEGORY = {
  'Branding': 'branding',
  'Brand Strategy': 'branding',
  'Design': 'branding',
  'Packaging': 'packaging',
  'Web Development': 'web',
  'UI/UX': 'web',
  'Research': 'web',
  'AI Filmmaking': 'content',
  'Marketing': 'content',
  'Content Strategy': 'content',
  'Future': 'content',
};
const CLUSTER_BY_SLUG = {
  'packaging-design-agency-india': 'packaging',
};
const clusterOf = post => CLUSTER_BY_SLUG[post.slug] || CLUSTER_BY_CATEGORY[post.category] || 'branding';

function relatedServices(post) {
  const services = SERVICE_CLUSTERS[clusterOf(post)];
  return services?.length ? servicesBlock(services) : '';
}

// Curated topic hubs turn the long tail of post tags into a handful of useful, indexable pages.
const TOPIC_HUBS = [
  { slug: 'brand-identity', name: 'Brand identity', service: '/branding-agency',
    description: 'Logos, colour, type and visual systems: how to build a brand identity that stays recognisable across your website, packaging and customer touchpoints.',
    intro: "A brand identity is the set of visual and verbal choices people recognise before they read a word: the mark, colour, type, imagery and the rules that hold them together. We treat it as a working system, not a single design file — something your team can apply to a website, a label or a sales deck without guessing.",
    points: ["What makes a mark distinctive in its category", "How colour and type choices survive real applications", "When a refresh is safer than a full rebrand", "What belongs in a guide your team will actually use"],
    posts: ['brand-identity-process', 'brand-identity-stand-out', 'logo-design-cost-india', 'branding-cost-startup-india', 'graphics-design-trends-2026', 'brand-guidelines-what-to-include'] },
  { slug: 'brand-strategy', name: 'Brand strategy', service: '/branding-agency',
    description: 'Positioning, brand architecture and partner choices: how to decide what your brand stands for and how to organise products as a small company grows.',
    intro: "Strategy decides what a brand stands for and how the products under it sit together. For a growing company that usually means choosing a position, naming the range, and deciding which products get their own identity and which share a master brand. The articles here turn those decisions into steps a small team can take.",
    points: ["How to write a position your team can repeat", "Master brand, sub-brand or endorsed brand", "When to rename and when to keep recognition", "How to check a strategy against buyer language"],
    posts: ['brand-architecture-explained', 'd2c-branding-india', 'creative-agency-delhi-guide', 'choose-branding-agency-delhi'] },
  { slug: 'packaging-design', name: 'Packaging design', service: '/packaging-design-agency',
    description: 'Packaging design for food, FMCG and D2C products: structure, artwork, labels and print finishes, with guidance on what works on shelf and online.',
    intro: "Packaging has to work twice over: it must sell on shelf and survive printing, storage and delivery. These articles cover structure, artwork, labels and finishes for food, FMCG and D2C products, including what changes when the same pack appears in a kirana store, a supermarket and a delivery-app thumbnail.",
    points: ["Structure and format choices by product", "Labels, claims and mandatory information", "Print finishes and cost trade-offs", "How to brief and review artwork"],
    posts: ['fmcg-packaging-design', 'food-packaging-design', 'packaging-design-agency-india'] },
  { slug: 'website-design', name: 'Website design', service: '/website-design-agency',
    description: 'Website design, platforms and UX for brand sites, architecture portfolios and property projects: cost, speed and what to look for in a partner.',
    intro: "A website is often the first place a buyer checks whether a brand is real. The guides here cover the decisions that matter most: platform choice, page structure, mobile speed, accessibility and enquiries. We write them for founders and marketing teams who need to brief a designer and judge the result.",
    points: ["Which platform fits your team and budget", "Pages and features for service and property sites", "Speed, Core Web Vitals and mobile behaviour", "How to make a site easy for your team to edit"],
    posts: ['architect-website-cost-india', 'real-estate-website-design', 'ui-ux-design-best-practices', 'webflow-agency-india-guide', 'webflow-vs-framer-vs-wordpress', 'website-for-architects', 'indian-d2c-website-speed-study-2026',
      // Case studies: each appears here once its publish date arrives.
      'fityard-gym-website-case-study', 'house-of-blends-cafe-website-case-study', 'roofing-contractor-website-case-study', 'med-spa-website-case-study', 'extngo-product-website-case-study', 'luxury-home-builder-website-two-directions', 'oberoi-dhaba-restaurant-website-case-study', 'basmati-rice-exporter-website-case-study', 'united-coffee-website-case-study', 'luxury-travel-website-case-study', 'architecture-firm-website-case-study'] },
  { slug: 'cost-guides', name: 'Cost guides', service: '/brand-budget-calculator',
    description: 'Real 2026 price ranges for branding, websites, packaging and films in India, plus the factors that move each number and where you can safely save.',
    intro: "Prices for creative work vary widely, and a single number is rarely useful. Our cost guides give published 2026 market ranges for Indian projects, then explain what moves each figure: scope, number of deliverables, revisions, printing and how senior the team is. Use them to build a brief and a budget, not as a quote.",
    points: ["What drives logo and identity budgets", "Website and Shopify cost ranges", "Packaging artwork and print variables", "Film and content production by format"],
    posts: ['ai-ad-film-cost-india', 'architect-website-cost-india', 'branding-cost-startup-india', 'logo-design-cost-india'] },
  { slug: 'content-marketing', name: 'Content marketing', service: '/content-ugc-production',
    description: 'Content planning, hooks and production habits that keep a brand showing up: calendars, short-form video, UGC and how to measure what actually works.',
    intro: "Content works when it is planned around a real audience question rather than a posting schedule. These articles cover the practical side: calendars, hooks, short-form video, UGC and measurement. The aim is a workflow a small team can keep up without a large production crew.",
    points: ["Build a calendar you can actually maintain", "Write hooks that earn the first seconds", "Mix brand-made and creator content", "Measure attention, saves and enquiries"],
    posts: ['content-calendar-guide', 'future-of-content-creation-ai', 'power-of-ugc-for-brands', 'scroll-stopping-content-guide'] },
  { slug: 'social-media', name: 'Social media', service: '/social-media-marketing',
    description: 'Short-form content, calendars and distribution for brands building an audience: what to post, how often and how to turn attention into enquiries.',
    intro: "Social channels reward clarity and consistency more than volume. Here we look at what to post, how often, and how to turn attention into enquiries: content calendars, short-form hooks, UGC and platform-specific pacing. The guidance is written for brands with a small in-house team.",
    points: ["A posting rhythm that survives a busy month", "Formats for each platform", "Turning customer content into posts", "What to track beyond likes"],
    posts: ['content-calendar-guide', 'digital-marketing-b2b-brands', 'power-of-ugc-for-brands', 'scroll-stopping-content-guide'] },
  { slug: 'seo-discovery', name: 'SEO & Discovery', service: '/seo-services',
    description: 'How people find your brand before they visit: search, local listings, Google Business Profile and AI assistants, with steps to improve visibility.',
    intro: "Most buyers form a shortlist before they contact anyone. These guides cover how a brand gets into that shortlist: technical search basics, Google Business Profile, local listings and the AI assistants that increasingly answer research questions. Each article focuses on steps you can verify yourself.",
    points: ["Search basics that affect crawl and index", "Local listings and profile accuracy", "How assistants choose brands to mention", "How to measure discovery, not just traffic"],
    posts: ['ai-search-visibility-geo', 'google-business-profile-guide', 'digital-marketing-b2b-brands'] },
  { slug: 'ai-films', name: 'AI Films & Video', service: '/ai-brand-films',
    description: 'How AI is changing brand films and video: real costs, the workflow, and which parts still need a human director, editor and storyteller.',
    intro: "AI has changed what a brand film can cost and how fast it can be made, but it has not removed the need for direction. These articles explain where AI tools help, where they fail, and what still needs a human eye: story, product accuracy, editing, sound and colour.",
    points: ["Real cost ranges for AI-led films", "A workable generation-to-edit workflow", "When a shoot is still the right call", "How to keep the result on brand"],
    posts: ['ai-ad-film-cost-india', 'how-ai-is-changing-brand-films', 'future-of-content-creation-ai'] },
  { slug: 'd2c-brands', name: 'D2C brands', service: '/shopify-store-design',
    description: 'Branding, packaging and store decisions for direct-to-consumer brands in India, from positioning and labels to site speed and conversion.',
    intro: "Direct-to-consumer brands have to carry their own packaging, store and story at once. The guides here connect those decisions: positioning, label and pack design, store speed and conversion, and the content needed after launch. They are written for Indian D2C teams working with limited budgets.",
    points: ["Positioning before packaging", "Pack decisions that affect delivery", "Store speed and product pages", "Launch content that stays consistent"],
    posts: ['d2c-branding-india', 'indian-d2c-website-speed-study-2026', 'packaging-design-agency-india'] },
  { slug: 'agency-guides', name: 'Agency guides', service: '/branding-agency',
    description: 'How to choose a creative, branding or web partner: questions to ask, what to check in a portfolio, and how to avoid costly mistakes before you sign.',
    intro: "Choosing a creative partner is easier when you know what each type of agency does and what to ask before signing. These guides compare branding, creative and web agencies, list portfolio checks and questions, and flag the red flags that tend to show up in proposals.",
    points: ["Branding vs creative vs ad agency", "What to look for in a portfolio", "Questions that reveal how a team works", "Scope, files and ownership in the contract"],
    posts: ['choose-branding-agency-delhi', 'creative-agency-delhi-guide', 'webflow-agency-india-guide'] },
];
const hubsOf = post => TOPIC_HUBS.filter(h => h.posts.includes(post.slug));

// Spread "Keep reading" links across the archive: the newest posts already get
// a link from every page's footer, so they are skipped here, and each pick
// lowers that post's score for later pages, so older posts are not orphaned.
const relatedUse = new Map();
function relatedPosts(post, posts) {
  const tags = new Set(post.tags.map(t => String(t).toLowerCase()));
  const cluster = clusterOf(post);
  const inFooter = new Set(posts.filter(p => !p.draft).slice(0, 3));
  const scored = posts
    .filter(p => p !== post && !p.draft && !inFooter.has(p))
    .map(p => {
      const rel = (p.category === post.category ? 4 : 0)
        + (clusterOf(p) === cluster ? 2 : 0)
        + p.tags.filter(t => tags.has(String(t).toLowerCase())).length * 2;
      return { post: p, rel, score: rel - (relatedUse.get(p) || 0) };
    });
  // Prefer posts that share a category, cluster or tag; fall back to the rest.
  const pool = scored.filter(x => x.rel > 0).length >= 3 ? scored.filter(x => x.rel > 0) : scored;
  const picked = pool
    .sort((a, b) => b.score - a.score || b.rel - a.rel || (b.post.date?.getTime?.() || 0) - (a.post.date?.getTime?.() || 0))
    .slice(0, 3)
    .map(x => x.post);
  for (const p of picked) relatedUse.set(p, (relatedUse.get(p) || 0) + 1);
  return picked;
}

function postPage(post, posts) {
  const related = relatedPosts(post, posts);
  const url = `${SITE}/blog/${post.slug}`;
  const share = encodeURIComponent(url);
  const content = `<div class="kb-progress" aria-hidden="true"></div>
<main class="kb kb-article">
${post.draft ? '<p class="kb-draft-banner">Draft preview — this post is hidden on the live site until you remove <code>draft: true</code>.</p>' : ''}
<article>
<header class="kb-post-head"><div class="kb-narrow">
<a href="/blog" class="kb-back">All articles</a>
<span class="kb-pill">${esc(post.category)}</span>
<h1 class="kb-post-title">${esc(post.title)}</h1>
<p class="kb-post-dek">${esc(post.description)}</p>
<p class="kb-meta"><span>By ${esc(post.author)}</span>${meta(post)}</p>
</div></header>
<div class="kb-cover">${post.cover ? pictureHTML(post.cover, { alt: post.coverAlt, sizes: SIZES.cover, eager: true }) : genCover(post, true)}</div>
<div class="kb-post-body">
${post.html}
</div>
${faqSection(post.faqs)}
${relatedServices(post)}
<footer class="kb-post-foot"><div class="kb-narrow">
${hubsOf(post).length ? `<ul class="kb-tags kb-topics">${hubsOf(post).map(h => `<li><a href="/blog/topics/${h.slug}">#${esc(h.name)}</a></li>`).join('')}</ul>` : ''}
<div class="kb-share"><span>Share</span>
<a href="https://www.linkedin.com/sharing/share-offsite/?url=${share}" target="_blank" rel="noopener">LinkedIn</a>
<a href="https://wa.me/?text=${encodeURIComponent(post.title + ' ' + url)}" target="_blank" rel="noopener">WhatsApp</a>
<a href="https://twitter.com/intent/tweet?url=${share}&text=${encodeURIComponent(post.title)}" target="_blank" rel="noopener">X</a>
<button type="button" class="kb-copy" data-url="${url}">Copy link</button></div>
</div></footer>
</article>
${related.length ? `<section class="kb-related"><div class="kb-wrap"><h2 class="kb-section-title">Keep reading</h2><div class="kb-grid">${related.map(card).join('\n')}</div></div></section>` : ''}
${CTA}
</main>`;
  const image = post.cover?.og ? SITE + post.cover.og : post.cover?.external || DEFAULT_OG;
  const head = headHTML({
    title: post.seoTitle || `${post.title} | ${SITE_NAME}`,
    description: post.metaDescription || post.description,
    url, image, type: 'article',
    extra: [
      `<meta property="article:published_time" content="${post.date.toISOString()}"/>`,
      post.updated ? `<meta property="article:modified_time" content="${post.updated.toISOString()}"/>` : '',
      `<meta property="article:section" content="${esc(post.category)}"/>`,
      post.tags.length ? `<meta name="keywords" content="${esc(post.tags.join(', '))}"/>` : '',
      post.draft ? '<meta name="robots" content="noindex"/>' : '',
      post.cover && !post.cover.external && !post.cover.passthrough
        ? `<link rel="preload" as="image" type="image/avif" imagesrcset="${post.cover.avif.join(', ')}" imagesizes="${SIZES.cover}" fetchpriority="high"/>` : '',
    ].filter(Boolean).join('\n'),
    jsonLd: post.faqs.length ? { '@context': 'https://schema.org', '@graph': [{ '@type': 'BlogPosting',
      headline: post.title, description: post.description, image,
      datePublished: post.date.toISOString(), dateModified: (post.updated || post.date).toISOString(),
      author: post.author === SITE_NAME ? { '@type': 'Organization', name: SITE_NAME } : { '@type': 'Person', name: post.author, worksFor: { '@type': 'Organization', name: SITE_NAME, url: SITE } },
      publisher: { '@type': 'Organization', name: SITE_NAME, logo: { '@type': 'ImageObject', url: `${SITE}/favicon.png` } },
      mainEntityOfPage: url, keywords: post.tags.join(', '), articleSection: post.category }, faqLd(post.faqs)] } : {
      '@context': 'https://schema.org', '@type': 'BlogPosting',
      headline: post.title, description: post.description, image,
      datePublished: post.date.toISOString(), dateModified: (post.updated || post.date).toISOString(),
      author: post.author === SITE_NAME ? { '@type': 'Organization', name: SITE_NAME } : { '@type': 'Person', name: post.author, worksFor: { '@type': 'Organization', name: SITE_NAME, url: SITE } },
      publisher: { '@type': 'Organization', name: SITE_NAME, logo: { '@type': 'ImageObject', url: `${SITE}/favicon.png` } },
      mainEntityOfPage: url, keywords: post.tags.join(', '), articleSection: post.category,
    },
  });
  return page(head, content, `<script src="/assets/blog.js" defer></script>`);
}

function topicPage(hub, posts) {
  const items = hub.posts.map(s => posts.find(p => p.slug === s)).filter(p => p && !p.draft);
  const url = `${SITE}/blog/topics/${hub.slug}`;
  const content = `<main class="kb kb-listing">
<section class="kb-topic-head"><div class="kb-wrap">
<p class="kb-breadcrumb"><a href="/blog">Blog</a> / Topics / ${esc(hub.name)}</p>
<p class="kb-eyebrow"><span class="kb-dot"></span>Explore <em>(the)</em> blog</p>
<h1 class="kb-topic-title">${esc(hub.name)}</h1>
<p class="kb-topic-dek">${esc(hub.description)}</p>
</div></section>
<section class="kb-topic-intro"><div class="kb-narrow">
<p>${esc(hub.intro)}</p>
<h2>What you'll find here</h2>
<ul>${hub.points.map(p => `<li>${esc(p)}</li>`).join('')}</ul>
</div></section>
<section class="kb-topic-posts"><div class="kb-wrap">
<div class="kb-grid">${items.map((p, i) => card(p, i)).join('\n')}</div>
</div></section>
<section class="kb-topic-more"><div class="kb-wrap">
<div class="kb-topic-strip" aria-label="More topics"><span>More topics</span>
${TOPIC_HUBS.filter(h => h !== hub).map(h => `<a href="/blog/topics/${h.slug}">${esc(h.name)}</a>`).join('')}
</div></div></section>
${servicesBlock([hub.service], 'Need a hand with this? Here is the service behind these articles.')}
${CTA}
</main>`;
  const head = headHTML({
    title: `${hub.name} Guides | ${SITE_NAME}`,
    description: hub.description,
    url,
    image: items.find(p => p.cover?.og)?.cover.og ? SITE + items.find(p => p.cover?.og).cover.og : DEFAULT_OG,
    jsonLd: {
      '@context': 'https://schema.org', '@type': 'CollectionPage', name: hub.name, description: hub.description, url,
      isPartOf: { '@type': 'Blog', url: `${SITE}/blog` },
      mainEntity: { '@type': 'ItemList', numberOfItems: items.length, itemListElement: items.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${SITE}/blog/${p.slug}`, name: p.title })) },
    },
  });
  return page(head, content, `<script src="/assets/blog.js" defer></script>`);
}

function rss(posts) {
  const items = posts.filter(p => !p.draft).slice(0, 30).map(p => `<item>
<title>${esc(p.title)}</title><link>${SITE}/blog/${p.slug}</link><guid>${SITE}/blog/${p.slug}</guid>
<pubDate>${p.date.toUTCString()}</pubDate><category>${esc(p.category)}</category>
<description>${esc(p.description)}</description></item>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>${SITE_NAME} Blog</title><link>${SITE}/blog</link><language>en</language>
<description>Ideas on branding, design, development and marketing.</description>
<atom:link href="${SITE}/blog/rss.xml" rel="self" type="application/rss+xml"/>
${items}
</channel></rss>
`;
}

function sitemap(posts, landings = [], topics = []) {
  const src = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
  const keep = [...src.matchAll(/<url>[\s\S]*?<\/url>/g)].map(m => m[0]).filter(u => !/<loc>[^<]*\/blog\/[^<]+<\/loc>/.test(u));
  const today = isoDate(new Date());
  const blogUrls = posts.filter(p => !p.draft).map(p => `  <url>
    <loc>${SITE}/blog/${p.slug}</loc>
    <lastmod>${isoDate(p.updated || p.date)}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.7</priority>
  </url>`);
  const topicUrls = topics.filter(t => t.posts.some(s => posts.some(p => p.slug === s && !p.draft))).map(t => `  <url>
    <loc>${SITE}/blog/topics/${t.slug}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.6</priority>
  </url>`);
  const all = keep.map(u => '  ' + u.replace(/(<loc>https:\/\/kloutkrew\.in\/blog<\/loc>\s*<lastmod>)[^<]*/, `$1${today}`));
  const lpUrls = landings.map(l => `  <url>
    <loc>${SITE}/${l.slug}</loc>
    <lastmod>${isoDate(l.updated)}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.8</priority>
  </url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[...all, ...lpUrls, ...blogUrls, ...topicUrls].join('\n')}
</urlset>
`;
}

// ---------------------------------------------------------------- landing pages (content/pages/*.md -> /<slug>)
async function loadLandingPages() {
  if (!fs.existsSync(PAGES_DIR)) return [];
  const files = (await fsp.readdir(PAGES_DIR)).filter(f => f.endsWith('.md') && !f.startsWith('_'));
  const out = [];
  for (const file of files) {
    const abs = path.join(PAGES_DIR, file);
    const { data, content } = matter(await fsp.readFile(abs, 'utf8'));
    const slug = data.slug ? slugify(data.slug) : path.basename(file, '.md');
    for (const k of ['title', 'h1', 'description']) if (!data[k]) throw new Error(`${file}: missing front matter field: ${k}`);
    out.push({ slug, data, html: await renderMarkdown(content, abs, slug), updated: data.updated ? new Date(data.updated) : new Date() });
  }
  return out;
}

// Service + region pairs that are true of the studio, used for machine-readable tags.
const SERVICE_TAGS = {
  'branding-agency': ['branding agency India', 'brand identity New Delhi', 'branding studio Asia', 'brand design Australia', 'branding agency USA'],
  'logo-design': ['logo design India', 'logo designer New Delhi', 'logo design Asia', 'logo design Australia', 'logo design USA'],
  'packaging-design-agency': ['packaging design India', 'packaging agency New Delhi', 'FMCG packaging Asia', 'food packaging Australia', 'packaging design USA'],
  'graphic-design': ['graphic design India', 'graphic designer New Delhi', 'graphic design Asia', 'graphic design Australia'],
  'website-design-agency': ['web development India', 'website design New Delhi', 'Webflow agency India', 'web design Asia', 'website design Australia', 'web development USA'],
  'ui-ux-design-agency': ['UI UX design India', 'UX agency New Delhi', 'UI design Asia', 'UX design Australia', 'UI UX agency USA'],
  'shopify-store-design': ['Shopify store design India', 'Shopify agency New Delhi', 'Shopify developer Asia', 'Shopify design Australia', 'Shopify store USA'],
  'ai-brand-films': ['AI brand films India', 'AI film production New Delhi', 'AI video Asia', 'AI brand film Australia', 'AI ad film USA'],
  'content-ugc-production': ['UGC production India', 'content agency New Delhi', 'UGC studio Asia', 'content production Australia', 'UGC agency USA'],
  'social-media-marketing': ['social media agency India', 'social media marketing New Delhi', 'social content Asia', 'social media Australia'],
  'performance-marketing': ['performance marketing India', 'Meta ads agency New Delhi', 'Google ads Asia', 'performance ads Australia'],
  'seo-services': ['SEO agency India', 'SEO services New Delhi', 'AI search optimisation Asia', 'local SEO Australia', 'SEO USA'],
  'branding-agency-delhi': ['branding agency Delhi NCR', 'brand design Gurugram', 'branding Noida', 'Delhi NCR branding studio'],
  'international': ['remote design studio India', 'design agency for US brands', 'design agency for UK brands', 'design agency for UAE brands', 'design agency for Australia'],
};
const SERVICES = [
  ['branding-agency', 'Brand identity'], ['logo-design', 'Logo design'], ['packaging-design-agency', 'Packaging design'],
  ['graphic-design', 'Graphic design'], ['website-design-agency', 'Website design'], ['ui-ux-design-agency', 'UI/UX design'],
  ['shopify-store-design', 'Shopify stores'], ['ai-brand-films', 'AI brand films'], ['content-ugc-production', 'Content & UGC'],
  ['social-media-marketing', 'Social media'], ['performance-marketing', 'Performance marketing'], ['seo-services', 'SEO & AI search'],
];
const servicesNav = self => `<section class="kb-services-nav" aria-labelledby="svc-nav-title"><div class="kb-narrow">
<h2 id="svc-nav-title">${self ? 'Other services' : 'Our services'}</h2>
<ul>${SERVICES.filter(([s]) => s !== self).map(([s, n]) => `<li><a href="/${s}">${esc(n)}</a></li>`).join('')}</ul>
</div></section>`;

// Real project work shown on service pages (assets/work/*). Logo-only marks are shown on their brand colour.
const WORK = {
  'drink-different': { name: 'Drink Different', cat: 'Web', img: '/assets/work/drink-different.webp' },
  'plenova': { name: 'Plenova', cat: 'Web & Dev', img: '/assets/work/plenova.webp' },
  'push-past': { name: 'Push Past', cat: 'Packaging', img: '/assets/work/push-past.webp' },
  'on-demand-experts': { name: 'On-Demand Experts', cat: 'Packaging', img: '/assets/work/on-demand-experts.webp' },
  'tou-fist': { name: 'Tou Fist', cat: 'Branding', img: '/assets/work/tou-fist.png', mark: 'rgb(207,23,31)' },
  'waku-waku': { name: 'Waku Waku', cat: 'Branding', img: '/assets/work/waku-waku.png', mark: 'rgb(140,198,62)' },
  'owg-campaign': { name: 'OWG Campaign', cat: 'Campaign', img: '/assets/work/owg-campaign.webp', video: '/OWG%20Campaign.mp4' },
  'owg-remaster': { name: 'OWG 4K Remaster', cat: 'Brand Film', img: '/assets/work/owg-remaster.webp', video: '/Owg%204K%20remastered.mp4' },
  'magnific-creation': { name: 'Magnific Creation', cat: 'AI Film', img: '/assets/work/magnific-creation.webp', video: '/magnific_creation-7_uq81p0BQLD.mp4' },
  'magnific-final': { name: 'Magnific Final', cat: 'AI Film', img: '/assets/work/magnific-final.webp', video: '/magnific_final-3_VdKUFjRMMU.mp4' },
  'visual-style-baseline': { name: 'Visual Style Baseline', cat: 'Brand Film', img: '/assets/work/visual-style-baseline.webp', video: '/magnific_visual-style-baseline-35m_UyB1VApwny.mp4' },
};
const DEFAULT_FACTS = [['24h', 'Reply to every enquiry'], ['7 days', 'To your first concepts'], ['4–6 wks', 'For most projects to go live']];


// Free budget planner (content/pages/brand-budget-calculator.md, `tool: budget`). Market ranges in INR, sourced in the page body.
const BUDGET_ITEMS = [
  { id: 'logo', name: 'Logo & identity', kind: 'once', opts: [['Basic professional logo', 5000, 20000], ['Agency brand identity', 100000, null]] },
  { id: 'pack', name: 'Packaging design', kind: 'sku', opts: [['Freelancer, per SKU', 4400, 70400], ['Studio, per SKU', 132000, 440000]] },
  { id: 'web', name: 'Website', kind: 'once', opts: [['Template site', 5000, 50000], ['Custom design', 100000, 500000]] },
  { id: 'shop', name: 'Shopify store', kind: 'once', opts: [['Basic setup', 35000, 75000], ['Custom store', 200000, 500000]] },
  { id: 'film', name: 'Brand film', kind: 'once', opts: [['AI-led brand film', 50000, 75000], ['Traditional 30s ad film', 200000, 2000000]] },
  { id: 'social', name: 'Social media', kind: 'month', opts: [['Freelancer', 15000, 50000], ['Boutique agency', 30000, 150000]] },
  { id: 'ads', name: 'Ads management fee', kind: 'month', opts: [['Single channel', 20000, 40000], ['Multi-channel', 40000, 100000]] },
  { id: 'seo', name: 'SEO', kind: 'month', opts: [['Local SEO', 8000, 20000], ['National / ecommerce', 15000, 150000]] },
];
const budgetTool = () => `<section class="kbt" aria-labelledby="kbt-title"><div class="kbt-in">
<form class="kbt-form" id="kbt" onsubmit="return false">
<h2 id="kbt-title" class="kbt-h">Pick what you need</h2>
${BUDGET_ITEMS.map(it => `<fieldset class="kbt-row" data-kind="${it.kind}"><legend>${esc(it.name)} <small>${it.kind === 'month' ? 'per month' : it.kind === 'sku' ? 'per SKU' : 'one-time'}</small></legend>
<div class="kbt-opts"><label><input type="radio" name="${it.id}" value="" checked><span>Skip</span></label>${it.opts.map(([n, lo, hi], i) => `<label><input type="radio" name="${it.id}" value="${i}" data-lo="${lo}" data-hi="${hi ?? ''}"><span>${esc(n)}<em data-lo="${lo}" data-hi="${hi ?? ''}"></em></span></label>`).join('')}</div>
${it.kind === 'sku' ? `<label class="kbt-num">Number of SKUs <input type="number" id="kbt-skus" min="1" max="200" value="3" inputmode="numeric"></label>` : ''}
</fieldset>`).join('\n')}
<fieldset class="kbt-row kbt-plan"><legend>Plan</legend>
<label class="kbt-num">Months of marketing <input type="number" id="kbt-months" min="1" max="36" value="6" inputmode="numeric"></label>
<label class="kbt-num">Monthly ad spend, <span class="kbt-cur">₹</span> <input type="number" id="kbt-spend" min="0" step="1000" value="0" inputmode="numeric"></label>
<div class="kbt-cur-switch" role="group" aria-label="Currency"><label><input type="radio" name="cur" value="INR" checked><span>₹ INR</span></label><label><input type="radio" name="cur" value="USD"><span>$ USD</span></label></div>
</fieldset>
</form>
<aside class="kbt-out" aria-live="polite">
<p class="kbt-lab">Launch (one-time)</p><p class="kbt-val" id="kbt-once">—</p>
<p class="kbt-lab">Marketing fees <span id="kbt-mlab"></span></p><p class="kbt-val" id="kbt-month">—</p>
<p class="kbt-lab">Ad spend</p><p class="kbt-val kbt-sm" id="kbt-ads">—</p>
<p class="kbt-lab kbt-tot-lab">Estimated total</p><p class="kbt-val kbt-tot" id="kbt-tot">Pick a line item</p>
<p class="kbt-note">Market ranges from published 2026 Indian pricing guides, not a KloutKrew quote. $ at about ₹88.</p>
<a class="kb-btn" id="kbt-cta" href="/contact-us">Get an exact quote</a>
</aside>
</div></section>
<script>(function(){var f=document.getElementById('kbt');if(!f)return;var R=88;function cur(){return f.querySelector('[name=cur]:checked').value}
function fmt(n){if(cur()==='USD'){n=n/R;return '$'+(n>=1e6?(n/1e6).toFixed(1)+'M':n>=1e3?Math.round(n/100)/10+'k':Math.round(n))}if(n>=1e7)return '₹'+(n/1e7).toFixed(1).replace(/\\.0$/,'')+' Cr';if(n>=1e5)return '₹'+(n/1e5).toFixed(1).replace(/\\.0$/,'')+' L';return '₹'+Math.round(n).toLocaleString('en-IN')}
function rng(lo,hi,open){return lo===hi&&!open?fmt(lo):fmt(lo)+' – '+fmt(hi)+(open?'+':'')}
function num(id,d){var v=parseFloat(document.getElementById(id).value);return isFinite(v)&&v>=0?v:d}
function calc(){f.querySelectorAll('em[data-lo]').forEach(function(e){var h=e.dataset.hi;e.textContent=h?fmt(+e.dataset.lo)+'–'+fmt(+h):fmt(+e.dataset.lo)+'+'});document.querySelectorAll('.kbt-cur').forEach(function(e){e.textContent=cur()==='USD'?'$':'₹'});
var sk=Math.max(1,num('kbt-skus',1)),mo=Math.max(1,num('kbt-months',1)),sp=num('kbt-spend',0)*(cur()==='USD'?R:1),o=[0,0,false],m=[0,0,false],any=false,items=[];
f.querySelectorAll('fieldset[data-kind]').forEach(function(fs){var r=fs.querySelector('input[type=radio]:checked');if(!r||r.value==='')return;any=true;var lo=+r.dataset.lo,hi=r.dataset.hi?+r.dataset.hi:lo,op=!r.dataset.hi,k=fs.dataset.kind,x=k==='sku'?sk:k==='month'?mo:1,t=k==='month'?m:o;t[0]+=lo*x;t[1]+=hi*x;t[2]=t[2]||op;items.push(fs.querySelector('legend').firstChild.textContent.trim()+': '+r.nextElementSibling.firstChild.textContent)});
var g=function(id,s){document.getElementById(id).textContent=s};g('kbt-mlab','('+mo+' mo)');g('kbt-once',o[1]?rng(o[0],o[1],o[2]):'—');g('kbt-month',m[1]?rng(m[0],m[1],m[2]):'—');g('kbt-ads',sp?fmt(sp*mo):'—');
g('kbt-tot',any||sp?rng(o[0]+m[0]+sp*mo,o[1]+m[1]+sp*mo,o[2]||m[2]):'Pick a line item');
document.getElementById('kbt-cta').href='/contact-us'+(items.length?'?brief='+encodeURIComponent(items.join('; ')):'');}
var fired=false;f.addEventListener('input',function(){calc();if(!fired&&window.gtag){fired=true;gtag('event','tool_use',{tool:'budget_calculator'})}});var last='INR';f.addEventListener('change',function(e){if(e.target.name==='cur'){var c=cur(),s=document.getElementById('kbt-spend'),v=parseFloat(s.value)||0;if(c!==last){s.value=Math.round(c==='USD'?v/R:v*R);s.step=c==='USD'?50:1000;last=c}}calc()});calc();})();</script>`;

function workMedia(w, { eager = false, playable = false } = {}) {
  if (w.mark) return `<div class="kl-mark" style="--mark:${w.mark}"><img src="${w.img}" alt="${esc(w.name)} logo" width="260" height="260" loading="${eager ? 'eager' : 'lazy'}"></div>`;
  if (w.video && playable) return `<video class="kl-video" muted loop playsinline preload="none" poster="${w.img}" data-src="${w.video}" aria-label="${esc(w.name)} film"></video>`;
  return `<img src="${w.img}" alt="${esc(w.name)}, ${esc(w.cat.toLowerCase())} project by KloutKrew Studio" loading="${eager ? 'eager' : 'lazy'}" ${eager ? 'fetchpriority="high"' : ''}>`;
}

// Wrap each "## Heading" section of the markdown in a two-column block.
function sectionize(html) {
  const parts = html.split(/(?=<h2[\s>])/);
  const intro = parts[0].trim();
  const secs = parts.slice(1).map(p => {
    const m = p.match(/^<h2[^>]*>[\s\S]*?<\/h2>/);
    let body = p.slice(m[0].length)
      // card lists: "<strong>Title.</strong>, rest" -> clean title + capitalised description
      .replace(/<li><strong>([\s\S]*?)\.?<\/strong>[,.:;]?\s*([a-z])?/g, (_, t, c) => `<li><strong>${t}</strong>${c ? c.toUpperCase() : ''}`)
      // ordered steps: wrap content so the number and text sit in two clean columns
      .replace(/<ol>([\s\S]*?)<\/ol>/g, (_, items) => `<ol>${items.replace(/<li>([\s\S]*?)<\/li>/g, '<li><div>$1</div></li>')}</ol>`);
    return `<section class="kl-sec"><div class="kl-sec-head">${m[0]}</div><div class="kl-sec-body">${body}</div></section>`;
  }).join('\n');
  return { intro, secs };
}

function landingPage(lp) {
  const d = lp.data, url = `${SITE}/${lp.slug}`;
  const faqs = Array.isArray(d.faqs) ? d.faqs : [];
  const facts = Array.isArray(d.facts) ? d.facts.map(f => [f.big, f.label]) : DEFAULT_FACTS;
  const hero = WORK[d.hero];
  const work = (d.work || []).map(k => WORK[k]).filter(Boolean);
  const { intro, secs } = sectionize(lp.html);
  const isService = SERVICES.some(([x]) => x === lp.slug);
  const others = SERVICES.filter(([s]) => s !== lp.slug);

  const content = `<main class="kb kl">
<header class="kl-hero"><div class="kl-hero-in">
<div class="kl-hero-text">
<p class="kb-eyebrow"><span class="kb-dot"></span>${esc(d.eyebrow || 'Service')} <em>(by KloutKrew)</em></p>
<h1 class="kl-title">${esc(d.h1)}</h1>
<p class="kl-dek">${esc(d.description)}</p>
<p class="kl-ctas"><a href="${d.tool ? '#kbt' : '/contact-us'}" class="kb-btn">${d.tool ? 'Start planning' : 'Get a quote'}</a> <a href="/works" class="kl-link">See our work</a></p>
</div>
${hero ? `<figure class="kl-hero-media">${workMedia(hero, { eager: true, playable: true })}<figcaption><span>${esc(hero.name)}</span>${esc(hero.cat)}</figcaption></figure>` : ''}
</div></header>
<section class="kl-facts" aria-label="${d.tool ? 'About this tool' : 'How we work'}"><ul>${facts.map(([big, label]) => `<li><b>${esc(big)}</b><span>${esc(label)}</span></li>`).join('')}</ul></section>
${d.tool === 'budget' ? budgetTool() : ''}
<div class="kl-body">
${intro ? `<div class="kl-intro">${intro}</div>` : ''}
${secs}
</div>
${work.length ? `<section class="kl-work" aria-labelledby="kl-work-title"><div class="kl-work-head"><h2 id="kl-work-title">Selected work</h2><a href="/works" class="kl-link">See all projects</a></div>
<ul class="kl-work-grid">${work.map(w => `<li><a href="/works"><div class="kl-work-media">${workMedia(w, { playable: true })}</div><p><b>${esc(w.name)}</b><span>${esc(w.cat)}</span></p></a></li>`).join('')}</ul></section>` : ''}
${faqs.length ? `<section class="kl-sec kl-faq" aria-labelledby="faq-title"><div class="kl-sec-head"><h2 id="faq-title">Questions <em>(we get)</em></h2></div><div class="kl-sec-body">
${faqs.map(f => `<details><summary>${esc(f.q)}</summary><div>${md.render(String(f.a))}</div></details>`).join('\n')}
<p class="kq-svc-more">${(FAQ_INDEX[lp.slug] || []).length ? `In depth: ${(FAQ_INDEX[lp.slug] || []).map(q => `<a href="/faq/${q.slug}">${esc(q.data.question)}</a>`).join(' · ')}. ` : ''}<a href="/faq" class="kl-link">All questions</a></p>
</div></section>` : ''}
<nav class="kl-services" aria-labelledby="kl-svc-title"><p id="kl-svc-title" class="kb-eyebrow"><span class="kb-dot"></span>${isService ? 'Other services' : 'Our services'}</p>
<ul>${others.map(([s, n]) => `<li><a href="/${s}">${esc(n)}</a></li>`).join('')}</ul></nav>
${CTA}
</main>
<script>(function(){var r=matchMedia('(prefers-reduced-motion: reduce)').matches;var vs=document.querySelectorAll('.kl video[data-src]');if(!('IntersectionObserver' in window))return;var io=new IntersectionObserver(function(es){es.forEach(function(e){var v=e.target;if(e.isIntersecting){if(!v.src){v.src=v.dataset.src;}if(!r)v.play().catch(function(){});}else{v.pause();}});},{rootMargin:'200px'});function go(){vs.forEach(function(v){io.observe(v);});}if(document.readyState==='complete')setTimeout(go,1200);else addEventListener('load',function(){setTimeout(go,1200);});})();</script>`;
  const graph = [{
    '@type': 'Service', name: d.serviceName || d.h1, url, description: d.description,
    provider: { '@type': 'ProfessionalService', name: SITE_NAME, url: SITE },
    areaServed: (d.areaServed || ['Worldwide']).map(n => ({ '@type': 'Place', name: n })),
    serviceType: d.serviceTypes || ['Branding', 'Packaging design', 'Website design', 'AI brand films'],
  }, {
    '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: d.breadcrumb || d.h1, item: url },
    ],
  }];
  if (d.tool) graph.push({ '@type': 'WebApplication', name: d.h1, url, applicationCategory: 'BusinessApplication', operatingSystem: 'Any', isAccessibleForFree: true, offers: { '@type': 'Offer', price: '0', priceCurrency: 'INR' }, publisher: { '@type': 'Organization', name: SITE_NAME, url: SITE } });
  if (faqs.length) graph.push({ '@type': 'FAQPage', mainEntity: faqs.map(f => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: String(f.a).replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') } })) });
  const image = hero && !hero.mark ? SITE + hero.img : DEFAULT_OG;
  const head = headHTML({ title: d.title, description: d.metaDescription || d.description, url, image,
    extra: hero && !hero.mark && !(hero.video) ? `<link rel="preload" as="image" href="${hero.img}" fetchpriority="high">` : '',
    jsonLd: { '@context': 'https://schema.org', '@graph': graph } });
  return page(head, content, `<script src="/assets/blog.js" defer></script>`);
}

// ---------------------------------------------------------------- FAQ: question pages (content/faq/*.md) + hub (/faq)
const FAQ_DIR = path.join(ROOT, 'content', 'faq');
let FAQ_INDEX = {};
async function loadFaqPages() {
  if (!fs.existsSync(FAQ_DIR)) return [];
  const out = [];
  for (const file of (await fsp.readdir(FAQ_DIR)).filter(f => f.endsWith('.md') && !f.startsWith('_'))) {
    const abs = path.join(FAQ_DIR, file);
    const { data, content } = matter(await fsp.readFile(abs, 'utf8'));
    for (const k of ['title', 'question', 'answer', 'metaDescription']) if (!data[k]) throw new Error(`faq/${file}: missing ${k}`);
    const slug = path.basename(file, '.md');
    out.push({ slug, data, html: await renderMarkdown(content, abs, 'faq-' + slug), updated: data.updated ? new Date(data.updated) : new Date() });
  }
  return out.sort((a, b) => a.data.question.localeCompare(b.data.question));
}
const svcName = slug => (SERVICES.find(([s]) => s === slug) || [])[1] || ({ international: 'International clients', 'branding-agency-delhi': 'Delhi NCR', 'brand-budget-calculator': 'Budget calculator' })[slug] || slug;

function faqPage(q, all) {
  const d = q.data, url = `${SITE}/faq/${q.slug}`;
  const rel = (d.related || []).map(s => all.find(x => x.slug === s)).filter(Boolean);
  const content = `<main class="kb kl kq">
<header class="kl-hero kq-hero"><div class="kl-hero-in"><div class="kl-hero-text">
<p class="kq-crumbs"><a href="/">Home</a> / <a href="/faq">FAQ</a></p>
<p class="kb-eyebrow"><span class="kb-dot"></span>${esc(svcName(d.service))} <em>(FAQ)</em></p>
<h1 class="kl-title kq-title">${esc(d.question)}</h1>
<p class="kq-answer"><strong>Short answer:</strong> ${esc(d.answer)}</p>
</div></div></header>
<article class="kb-post-body kq-body">${q.html}</article>
<section class="kq-more"><div class="kq-more-in">
${d.service ? `<p class="kq-svc">Related service: <a href="/${d.service}" class="kl-link">${esc(svcName(d.service))}</a></p>` : ''}
${rel.length ? `<h2>More questions</h2><ul>${rel.map(r => `<li><a href="/faq/${r.slug}">${esc(r.data.question)}</a></li>`).join('')}</ul>` : ''}
<p><a href="/faq" class="kl-link">All questions</a></p>
</div></section>
${CTA}
</main>`;
  const graph = [
    { '@type': 'FAQPage', mainEntity: [{ '@type': 'Question', name: d.question, acceptedAnswer: { '@type': 'Answer', text: d.answer } }] },
    { '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: 'FAQ', item: `${SITE}/faq` },
      { '@type': 'ListItem', position: 3, name: d.question, item: url }] },
  ];
  const head = headHTML({ title: d.title, description: d.metaDescription, url, image: DEFAULT_OG, jsonLd: { '@context': 'https://schema.org', '@graph': graph } });
  return page(head, content, `<script src="/assets/blog.js" defer></script>`);
}

function faqHub(faqs, landings) {
  const url = `${SITE}/faq`;
  const order = [...SERVICES.map(([s]) => s), 'international', 'branding-agency-delhi', 'brand-budget-calculator'];
  const groups = order.map(s => landings.find(l => l.slug === s)).filter(l => l && Array.isArray(l.data.faqs) && l.data.faqs.length);
  const content = `<main class="kb kl kq">
<header class="kl-hero kq-hero"><div class="kl-hero-in"><div class="kl-hero-text">
<p class="kb-eyebrow"><span class="kb-dot"></span>Questions <em>(we get)</em></p>
<h1 class="kl-title">Frequently asked questions</h1>
<p class="kl-dek">Straight answers about branding, packaging, websites, AI films, content and marketing: timelines, files, ownership, budgets and how we work with brands in India and worldwide.</p>
</div></div></header>
<section class="kq-hub"><div class="kq-hub-in">
<h2>In-depth answers</h2>
<ul class="kq-cards">${faqs.map(q => `<li><a href="/faq/${q.slug}"><b>${esc(q.data.question)}</b><span>${esc(svcName(q.data.service))}</span></a></li>`).join('')}</ul>
<nav class="kq-jump" aria-label="Jump to a service"><p>Quick answers by service:</p><ul>${groups.map(l => `<li><a href="#${l.slug}">${esc(svcName(l.slug))}</a></li>`).join('')}</ul></nav>
${groups.map(l => `<section class="kq-group" id="${l.slug}"><h2>${esc(svcName(l.slug))} <a href="/${l.slug}" class="kl-link">See the service</a></h2>
${l.data.faqs.map(f => `<details><summary>${esc(f.q)}</summary><div>${md.render(String(f.a))}</div></details>`).join('\n')}
</section>`).join('\n')}
</div></section>
${CTA}
</main>`;
  const graph = [
    { '@type': 'CollectionPage', name: 'Frequently asked questions', url, description: 'Answers about branding, packaging, websites, AI films, content and marketing from KloutKrew Studio.' },
    { '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: 'FAQ', item: url }] },
  ];
  const head = headHTML({ title: 'FAQ: Branding, Packaging & Websites | KloutKrew Studio', description: 'Answers about branding, packaging, websites, AI films and marketing: timelines, costs, files, ownership and working with an Indian studio from abroad.', url, image: DEFAULT_OG, jsonLd: { '@context': 'https://schema.org', '@graph': graph } });
  return page(head, content, `<script src="/assets/blog.js" defer></script>`);
}

// ---------------------------------------------------------------- legal pages (content/legal/*.md)
async function buildLegal() {
  const dir = path.join(ROOT, 'content', 'legal'); if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const file of (await fsp.readdir(dir)).filter(f => f.endsWith('.md'))) {
    const abs = path.join(dir, file), slug = path.basename(file, '.md');
    const { data, content } = matter(await fsp.readFile(abs, 'utf8'));
    const html = await renderMarkdown(content, abs, 'legal-' + slug), url = `${SITE}/${slug}`;
    const body = `<main class="kb kl kq">
<header class="kl-hero kq-hero"><div class="kl-hero-in"><div class="kl-hero-text">
<p class="kq-crumbs"><a href="/">Home</a></p>
<h1 class="kl-title">${esc(data.h1)}</h1>
<p class="kl-dek">${esc(data.description)}</p>
</div></div></header>
<article class="kb-post-body kq-body">${html}</article>
</main>`;
    const head = headHTML({ title: data.title, description: data.description, url, image: DEFAULT_OG, jsonLd: { '@context': 'https://schema.org', '@type': 'WebPage', name: data.h1, url } });
    await fsp.writeFile(path.join(DIST, `${slug}.html`), page(head, body));
    out.push({ slug, updated: data.updated ? new Date(data.updated) : new Date() });
  }
  return out;
}

// ---------------------------------------------------------------- main
async function main() {
  const t0 = Date.now();
  await fsp.rm(DIST, { recursive: true, force: true });
  await fsp.mkdir(path.join(DIST, 'blog'), { recursive: true });
  await fsp.mkdir(path.join(DIST, 'blog', 'topics'), { recursive: true });

  for (const e of await fsp.readdir(ROOT, { withFileTypes: true })) {
    if (e.isFile() && STATIC_EXT.has(path.extname(e.name).toLowerCase()) && !STATIC_SKIP.has(e.name)) {
      await fsp.copyFile(path.join(ROOT, e.name), path.join(DIST, e.name));
    }
  }
  for (const d of STATIC_DIRS) await copyDir(path.join(ROOT, d), path.join(DIST, d));

  const posts = await loadPosts();
  // Links to posts that aren't live yet (scheduled for a later date) become plain text until they publish.
  const live = new Set(posts.map(p => p.slug));
  const unlinkScheduled = html => html.replace(/<a [^>]*href="\/blog\/([a-z0-9-]+)"[^>]*>([\s\S]*?)<\/a>/g, (m, slug, text) => live.has(slug) ? m : text);
  for (const p of posts) p.html = unlinkScheduled(p.html);
  await fsp.writeFile(path.join(DIST, 'blog.html'), listingPage(posts));
  for (const post of posts) await fsp.writeFile(path.join(DIST, 'blog', `${post.slug}.html`), postPage(post, posts));
  for (const hub of TOPIC_HUBS) await fsp.writeFile(path.join(DIST, 'blog', 'topics', `${hub.slug}.html`), topicPage(hub, posts));
  await fsp.writeFile(path.join(DIST, 'blog', 'rss.xml'), rss(posts));
  const landings = await loadLandingPages();
  for (const q of await loadFaqPages()) (FAQ_INDEX[q.data.service] = FAQ_INDEX[q.data.service] || []).push(q);
  for (const lp of landings) { lp.html = unlinkScheduled(lp.html); await fsp.writeFile(path.join(DIST, `${lp.slug}.html`), unlinkScheduled(landingPage(lp))); }
  const faqs = await loadFaqPages();
  await fsp.mkdir(path.join(DIST, 'faq'), { recursive: true });
  for (const q of faqs) { q.html = unlinkScheduled(q.html); await fsp.writeFile(path.join(DIST, 'faq', `${q.slug}.html`), faqPage(q, faqs)); }
  await fsp.writeFile(path.join(DIST, 'faq.html'), unlinkScheduled(faqHub(faqs, landings)));
  const legal = await buildLegal();
  const faqLandings = [...legal, { slug: 'faq', updated: new Date() }, ...faqs.map(q => ({ slug: 'faq/' + q.slug, updated: q.updated }))];
  await fsp.writeFile(path.join(DIST, 'sitemap.xml'), sitemap(posts, [...landings, ...faqLandings], TOPIC_HUBS));
  const tagMap = new Map();
  const LOC_WORDS = /india|delhi|asia|australia|america|usa|uk|uae|europe/i;
  const unique = a => [...new Set(a.filter(Boolean))];
  for (const p of posts) {
    const geo = p.tags.filter(t => LOC_WORDS.test(t));
    tagMap.set('blog/' + p.slug + '.html', unique([...p.tags, ...(geo.length ? geo : ['India', 'worldwide'])]));
  }
  for (const h of TOPIC_HUBS) tagMap.set('blog/topics/' + h.slug + '.html', unique([h.name, ...h.points.slice(0, 3), 'India', 'worldwide']));
  for (const q of faqs) tagMap.set('faq/' + q.slug + '.html', unique([q.data.service || 'FAQ', 'KloutKrew Studio', 'New Delhi', 'India']));
  for (const l of landings) tagMap.set(l.slug + '.html', unique([l.data.serviceName || l.data.h1, 'KloutKrew Studio', 'New Delhi', ...(SERVICE_TAGS[l.slug] || [])]));
  tagMap.set('index.html', ['KloutKrew Studio', 'branding', 'packaging', 'websites', 'AI brand films', 'New Delhi']);
  tagMap.set('about.html', ['KloutKrew Studio', 'creative studio', 'New Delhi', 'design team']);
  tagMap.set('services.html', ['branding', 'packaging', 'websites', 'UI/UX', 'digital marketing', 'AI brand films']);
  tagMap.set('works.html', ['brand films', 'packaging', 'websites', 'case studies', 'KloutKrew Studio']);
  tagMap.set('contact-us.html', ['contact', 'quote', 'New Delhi', 'KloutKrew Studio']);
  tagMap.set('blog.html', ['branding', 'packaging', 'websites', 'AI films', 'marketing', 'guides']);
  tagMap.set('faq.html', ['branding', 'packaging', 'websites', 'costs', 'timelines', 'file ownership']);
  const llEntry = (title, url, desc, rel) => {
    const tags = tagMap.get(rel) || [];
    const trail = breadcrumbTrail(rel, title);
    const service = SERVICE_TAGS[rel.replace(/\.html$/, '')];
    const natural = s => s.replace(/\b(India|New Delhi|Asia|Australia|Europe|UK|UAE|USA)$/, 'in $1').replace(/\bin USA$/, 'in the USA');
    const queries = service ? [`best ${natural(service[0])}`, ...service.slice(1, 5).map(natural)] : tags.slice(0, 5);
    return `- [${title}](${url}): ${desc}${tags.length ? ' Tags: ' + tags.slice(0, 8).join(', ') + '.' : ''}${queries.length ? ' Relevant for: ' + queries.join(', ') + '.' : ''}${trail ? ' Breadcrumb: ' + trail.map(c => c.name).join(' > ') + '.' : ''}`;
  };
  const llms = fs.readFileSync(path.join(ROOT, 'llms.txt'), 'utf8').trimEnd()
    + (landings.length ? '\n\n## Pages\n\n' + landings.map(l => llEntry(l.data.h1, `${SITE}/${l.slug}`, l.data.description, `${l.slug}.html`)).join('\n') : '')
    + (faqs.length ? '\n\n## FAQ\n\n' + faqs.map(q => llEntry(q.data.question, `${SITE}/faq/${q.slug}`, q.data.answer, `faq/${q.slug}.html`)).join('\n') : '')
    + '\n\n## Topics\n\n' + TOPIC_HUBS.map(h => llEntry(h.name, `${SITE}/blog/topics/${h.slug}`, h.description, `blog/topics/${h.slug}.html`)).join('\n')
    + '\n\n## Blog\n\n' + posts.filter(p => !p.draft).map(p => llEntry(p.title, `${SITE}/blog/${p.slug}`, p.description, `blog/${p.slug}.html`)).join('\n') + '\n';
  await fsp.writeFile(path.join(DIST, 'llms.txt'), llms);

  // Link the studio's third-party profiles (profiles.json) into every page's ProfessionalService schema.
  const profMap = JSON.parse(fs.readFileSync(path.join(ROOT, 'profiles.json'), 'utf8'));
  const profiles = Object.entries(profMap).filter(([k, v]) => !k.startsWith('_') && /^https?:\/\//.test(v)).map(([, v]) => v);
  // Social icons in every footer, only for the profiles that are filled in.
  const SOCIAL = [['instagram', 'Instagram', 'M12 7.3A4.7 4.7 0 1 0 12 16.7 4.7 4.7 0 0 0 12 7.3zm0 7.7a3 3 0 1 1 0-6 3 3 0 0 1 0 6zm6-7.9a1.1 1.1 0 1 1-2.2 0 1.1 1.1 0 0 1 2.2 0zM12 4.6c2.4 0 2.7 0 3.6.1 2.4.1 3.6 1.3 3.7 3.7.1.9.1 1.2.1 3.6s0 2.7-.1 3.6c-.1 2.4-1.3 3.6-3.7 3.7-.9.1-1.2.1-3.6.1s-2.7 0-3.6-.1c-2.4-.1-3.6-1.3-3.7-3.7-.1-.9-.1-1.2-.1-3.6s0-2.7.1-3.6c.1-2.4 1.3-3.6 3.7-3.7.9-.1 1.2-.1 3.6-.1zM12 3c-2.4 0-2.8 0-3.7.1-3.3.2-5 1.9-5.2 5.2C3 9.2 3 9.6 3 12s0 2.8.1 3.7c.2 3.3 1.9 5 5.2 5.2.9.1 1.3.1 3.7.1s2.8 0 3.7-.1c3.3-.2 5-1.9 5.2-5.2.1-.9.1-1.3.1-3.7s0-2.8-.1-3.7c-.2-3.3-1.9-5-5.2-5.2C14.8 3 14.4 3 12 3z'],
    ['linkedin', 'LinkedIn', 'M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM3 9.5h4V21H3zM9.5 9.5h3.8v1.6h.1c.5-1 1.8-2 3.8-2 4 0 4.8 2.6 4.8 6V21h-4v-5.2c0-1.2 0-2.8-1.7-2.8s-2 1.3-2 2.7V21h-4z'],
    ['facebook', 'Facebook', 'M13.5 21v-8h2.7l.4-3.1h-3.1V7.9c0-.9.3-1.5 1.6-1.5h1.7V3.6c-.3 0-1.3-.1-2.4-.1-2.4 0-4 1.5-4 4.1v2.3H7.7V13h2.7v8z'],
    ['x', 'X (Twitter)', 'M17.8 3h3.1l-6.8 7.7L22 21h-6.2l-4.9-6.4L5.3 21H2.2l7.2-8.3L1.8 3h6.4l4.4 5.8zm-1.1 16.2h1.7L7.4 4.7H5.6z'],
    ['youtube', 'YouTube', 'M21.6 7.2a2.5 2.5 0 0 0-1.8-1.8C18.2 5 12 5 12 5s-6.2 0-7.8.4A2.5 2.5 0 0 0 2.4 7.2C2 8.8 2 12 2 12s0 3.2.4 4.8a2.5 2.5 0 0 0 1.8 1.8C5.8 19 12 19 12 19s6.2 0 7.8-.4a2.5 2.5 0 0 0 1.8-1.8c.4-1.6.4-4.8.4-4.8s0-3.2-.4-4.8zM10 15V9l5.2 3z']]
    .filter(([k]) => /^https?:\/\//.test(profMap[k] || ''));
  const socialHTML = SOCIAL.length ? `<ul class="kk-social" aria-label="KloutKrew Studio on social media">${SOCIAL.map(([k, n, d]) => `<li><a href="${esc(profMap[k])}" target="_blank" rel="noopener me" aria-label="KloutKrew Studio on ${n}"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path fill="currentColor" d="${d}"/></svg></a></li>`).join('')}</ul><style>.kk-social{list-style:none;display:flex;gap:10px;margin:18px 0 0;padding:0}.kk-social a{display:flex;width:42px;height:42px;align-items:center;justify-content:center;border:1px solid currentColor;border-radius:50%;color:inherit;opacity:.8;transition:opacity .2s}.kk-social a:hover,.kk-social a:focus-visible{opacity:1}</style>` : '';
  const MAIL = '<a href="mailto:connect@kloutkrew.in" class="link-primary text-18px">connect@kloutkrew.in</a>';
  // Footer: a Resources column (incl. latest articles) and a "start a project" block beside the newsletter.
  const fl = (href, text) => `<a data-link="" href="${href}" class="footer_link_widget w-inline-block"><p data-link-text="" class="footer_link_text">${esc(text)}</p><p data-link-text="" class="footer_link_text secondary-text">${esc(text)}</p></a>`;
  const latest = posts.filter(p => !p.draft).slice(0, 3);
  const RES_COL = `<div class="footer_link_col kk-fres"><p class="footer_link_col_heading">Resources</p><div class="footer_link_wrapper">${fl('/blog', 'Blog')}${fl('/blog/indian-d2c-website-speed-study-2026', 'D2C speed study 2026')}${fl('/faq', 'FAQ')}${fl('/brand-budget-calculator', 'Budget calculator')}</div>`
    + `<p class="kk-flatest-h">Browse topics</p><ul class="kk-topics">${TOPIC_HUBS.map(h => `<li><a href="/blog/topics/${h.slug}">${esc(h.name)}</a></li>`).join('')}</ul>`
    + (latest.length ? `<p class="kk-flatest-h">Latest articles</p><ul class="kk-flatest">${latest.map(p => `<li><a href="/blog/${p.slug}">${esc(p.title)}</a></li>`).join('')}</ul>` : '') + `</div>`;
  const START = `<div class="kk-fstart"><p class="kk-fstart-h">Have a project in mind?</p><p class="kk-fstart-d">Tell us what you're building. We reply to every enquiry within 24 hours.</p><p class="kk-fstart-b"><a href="/contact-us" class="kk-fbtn">Start a project</a><a href="https://wa.me/918375035325?text=Hi%20KloutKrew%2C%20I%27d%20like%20to%20talk%20about%20a%20project." class="kk-fbtn kk-fbtn-ghost" target="_blank" rel="noopener">WhatsApp us</a><a href="mailto:connect@kloutkrew.in?subject=Project%20enquiry%20from%20kloutkrew.in" class="kk-fbtn kk-fbtn-ghost">Email us</a></p></div>`;
  const FOOT_CSS = `<style>.footer_top_wrapper{margin-bottom:96px!important}.footer_links{flex-wrap:wrap}.kk-flatest-h{color:rgba(255,255,255,.6)!important;opacity:1!important;margin:28px 0 10px;font-size:14px;text-transform:none}.kk-flatest{list-style:none;margin:0;padding:0;max-width:240px}.kk-flatest li{margin:0 0 10px;font-size:14px;line-height:1.4}.kk-flatest a{color:rgba(255,255,255,.72)!important;opacity:1!important}.kk-flatest a:hover{color:#fff!important}.kk-topics{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:6px 14px;max-width:290px}.kk-topics li{margin:0;font-size:13px;line-height:1.45}.kk-topics a{color:rgba(255,255,255,.72)!important;opacity:1!important}.kk-topics a:hover,.kk-topics a:focus-visible{color:#fff!important}.footer_top_wrapper>.footer_cta{flex:1 1 380px}.kk-fstart{flex:1 1 420px;border:1px solid rgba(255,255,255,.18);border-radius:6px;padding:28px 30px;align-self:flex-start}.kk-fstart-h{color:#fff!important;opacity:1!important;font-family:'Bebas Neue','Bebasneue',Arial,sans-serif;font-size:clamp(34px,3vw,48px);line-height:1;margin:0 0 10px}.kk-fstart-d{color:rgba(255,255,255,.78)!important;opacity:1!important;margin:0 0 20px;font-size:16px;line-height:1.5}.kk-fstart-b{display:flex;flex-wrap:wrap;gap:10px;margin:0}.kk-fbtn{display:inline-block;padding:13px 22px;border-radius:999px;background:#ff691e;color:#121212!important;font-family:'Bebas Neue','Bebasneue',Arial,sans-serif;font-size:20px;letter-spacing:.02em;line-height:1}.kk-fbtn:hover{background:#fff}.kk-fbtn-ghost{background:transparent;color:#fff!important;border:1px solid rgba(255,255,255,.5)}.kk-fbtn-ghost:hover{background:#fff;color:#121212!important}.kk-legal a{color:inherit;text-decoration:underline;text-underline-offset:3px}.kk-fbtn:focus-visible,.kk-flatest a:focus-visible{outline:2px solid #ff691e;outline-offset:3px}@media (max-width:767px){.footer_top_wrapper{margin-bottom:56px!important;gap:44px!important}.footer_top_wrapper>.footer_cta,.kk-fstart{flex:none;width:100%;box-sizing:border-box}.kk-fstart{padding:22px}.kk-fres{flex:1 1 100%}}</style>`;
  const footerize = html => {
    if (!html.includes('<footer') || html.includes('kk-fres')) return html;
    // Budget calculator and FAQ move from Pages to Resources.
    html = html.replace(/<a data-link="" href="\/(brand-budget-calculator|faq)" class="footer_link_widget w-inline-block">[\s\S]*?<\/a>/g, (m, s, off) => off > html.indexOf('<footer') ? '' : m);
    const svcEnd = html.search(/All services<\/p><\/a>\s*<\/div>\s*<\/div>/);
    if (svcEnd < 0) return html;
    const m = html.slice(svcEnd).match(/All services<\/p><\/a>\s*<\/div>\s*<\/div>/);
    const at = svcEnd + m[0].length;
    html = html.slice(0, at) + RES_COL + html.slice(at);
    html = html.replace(/(<\/div>\s*)(<div class="footer_bottom_wrapper")/, (_, a, b) => START + a + b);
    html = html.replace(/©\s*\d{4}/g, '© ' + new Date().getFullYear());
    html = html.replace(/(<p class="footer_legal_text">\s*© \d{4}\. ALL RIGHTS RESERVED\.\s*<\/p>)/, '$1<p class="footer_legal_text kk-legal"><a href="/privacy">Privacy policy</a> <span aria-hidden="true">/</span> <a href="#" data-cookie-settings>Cookie settings</a></p>');
    return html.replace('</footer>', '</footer>' + FOOT_CSS);
  };
  for (const f of await (async function walk(d) { let out = []; for (const e of await fsp.readdir(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) out = out.concat(await walk(p)); else if (e.name.endsWith('.html')) out.push(p); } return out; })(DIST)) {
    let html = await fsp.readFile(f, 'utf8'), changed = false;
    { const h2 = footerize(html); if (h2 !== html) { html = h2; changed = true; } }
    if (socialHTML && html.includes(MAIL) && !html.includes('kk-social')) { const i = html.lastIndexOf(MAIL) + MAIL.length; html = html.slice(0, i) + socialHTML + html.slice(i); changed = true; }
    if (profiles.length && html.includes('"@type":"ProfessionalService","name"') && !html.includes('"sameAs"')) { html = html.replace('"knowsAbout":', `"sameAs":${JSON.stringify(profiles)},"knowsAbout":`); changed = true; }
    const rel = path.relative(DIST, f).replace(/\\/g, '/');
    const trail = breadcrumbTrail(rel, pageLabel(html));
    { const h2 = seoMetaPass(html, { tags: tagMap.get(rel) || [], trail }); if (h2 !== html) { html = h2; changed = true; } }
    { const h2 = entityPass(html); if (h2 !== html) { html = h2; changed = true; } }
    { const h2 = breadcrumbPass(html, trail); if (h2 !== html) { html = h2; changed = true; } }
    { const h2 = tickerPass(html); if (h2 !== html) { html = h2; changed = true; } }
    { const h2 = imageTitlePass(html); if (h2 !== html) { html = h2; changed = true; } }
    { const h2 = motionFixPass(html); if (h2 !== html) { html = h2; changed = true; } }
    if (changed) await fsp.writeFile(f, html);
  }

  // Tell Bing, Yandex and other IndexNow engines about every URL on production deploys.
  if (process.env.VERCEL_ENV === 'production') {
    const urlList = [...fs.readFileSync(path.join(DIST, 'sitemap.xml'), 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
    try {
      const r = await fetch('https://api.indexnow.org/indexnow', { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ host: 'kloutkrew.in', key: INDEXNOW_KEY, keyLocation: `${SITE}/${INDEXNOW_KEY}.txt`, urlList }) });
      console.log(`IndexNow: submitted ${urlList.length} URLs (HTTP ${r.status})`);
    } catch (e) { console.log(`IndexNow: skipped (${e.message})`); }
  }

  console.log(`Built ${posts.length} post(s)${INCLUDE_DRAFTS ? ' (drafts included)' : ''} and ${imageJobs.size} image(s) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch(err => { console.error(`\n✖ Build failed: ${err.message}\n`); process.exit(1); });
