// The blog at ratpool.example/blog. Each post is one Markdown file in site/blog/,
// turned into a plain page after the site's own build: no server, no
// database, nothing for a reader's browser to run.
//
//   site/blog/2026-11-02-my-post.md   ->   ratpool.example/blog/my-post/
//
//   node scripts/blog.mjs             the blog into dist/ (part of `pnpm build`)
//   node scripts/blog.mjs --drafts    drafts too, for a look on this machine only
//
// Also writes the RSS feed (/blog/feed.xml), and the sitemap and robots.txt
// that point search engines at the site's pages and every post.
// How to write a post: site/blog/README.md.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { marked } from 'marked';

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(SITE, 'blog');
const OUT = path.join(SITE, 'dist');
const ORIGIN = 'https://www.ratpool.example';
const DRAFTS = process.argv.includes('--drafts');
const AUTHOR = 'Lawrence Oyebanji';
const DEFAULT_IMAGE = '/assets/hero/war.jpg';
const WORDS_A_MINUTE = 230;

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const absolute = (u) => (/^https?:\/\//.test(u) ? u : ORIGIN + u);
/** A post's own image ("images/x.jpg") is served from /blog/images/. */
const imageUrl = (u) => (/^(https?:)?\//.test(u) ? u : '/blog/' + u.replace(/^\.\//, ''));
const longDate = (d) =>
  new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const anchor = (text) =>
  text
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/&[a-z0-9#]+;/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

// The text: one title per page (a # inside a post reads as a section), links
// out of the site open in a new tab, a picture on its own line becomes a
// figure with its caption, and pictures load as the reader reaches them.
marked.use({
  gfm: true,
  renderer: {
    heading({ tokens, depth }) {
      const text = this.parser.parseInline(tokens);
      const level = Math.max(2, depth);
      return `<h${level} id="${anchor(text)}">${text}</h${level}>\n`;
    },
    link({ href, title, tokens }) {
      const text = this.parser.parseInline(tokens);
      const out = /^https?:\/\//.test(href) && !href.startsWith(ORIGIN);
      return `<a href="${esc(href)}"${title ? ` title="${esc(title)}"` : ''}${out ? ' target="_blank" rel="noopener"' : ''}>${text}</a>`;
    },
    image({ href, title, text }) {
      return `<img src="${esc(imageUrl(href))}" alt="${esc(text)}" loading="lazy" decoding="async"${title ? ` title="${esc(title)}"` : ''}>`;
    },
    paragraph({ tokens }) {
      const only = tokens.filter((t) => !(t.type === 'text' && !t.text.trim()));
      if (only.length === 1 && only[0].type === 'image') {
        const img = only[0];
        const caption = img.title || '';
        return `<figure><img src="${esc(imageUrl(img.href))}" alt="${esc(img.text)}" loading="lazy" decoding="async">${caption ? `<figcaption>${esc(caption)}</figcaption>` : ''}</figure>\n`;
      }
      return false;
    },
  },
});

/** One post: its details between the --- lines at the top, then the text. */
function readPost(file) {
  const name = /^(\d{4}-\d{2}-\d{2})-([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/.exec(file);
  if (!name) throw new Error(`${file}: name it like 2026-11-02-my-post.md (small letters, numbers and dashes)`);
  const raw = fs.readFileSync(path.join(SRC, file), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const parts = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(raw);
  if (!parts) throw new Error(`${file}: start with the details between two --- lines (site/blog/README.md)`);
  const meta = {};
  for (const line of parts[1].split('\n')) {
    const kv = /^([a-z_]+):\s*(.*?)\s*$/.exec(line);
    if (kv) meta[kv[1]] = kv[2].replace(/^(["'])(.*)\1$/, '$2');
  }
  // A time after the day (2026-11-03 18:30, UTC) orders two posts of one day.
  const when = meta.date || name[1];
  const dated = /^(\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}))?$/.exec(when);
  if (!dated || Number.isNaN(Date.parse(dated[1]))) throw new Error(`${file}: date must look like 2026-11-02, or 2026-11-02 18:30`);
  const date = dated[1];
  if (!meta.title) throw new Error(`${file}: needs a title`);
  if (!meta.description) throw new Error(`${file}: needs a description (one sentence, for the list and link previews)`);
  const text = parts[2].trim();
  // The words a reader reads: not the diagrams' tags or the links' addresses.
  const words = text
    .replace(/<[^>]+>/g, ' ')
    .replace(/\]\([^)]*\)/g, ' ')
    .replace(/[#>*_`[\]()!-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
  return {
    slug: name[2],
    title: meta.title,
    description: meta.description,
    date,
    order: `${date} ${dated[2] ?? '00:00'}`,
    author: meta.author || AUTHOR,
    cover: meta.cover ? imageUrl(meta.cover) : '',
    coverAlt: meta.cover_alt || '',
    draft: meta.draft === 'true',
    minutes: Math.max(1, Math.round(words / WORDS_A_MINUTE)),
    html: marked.parse(text),
  };
}

const head = ({ title, description, url, image, type, extra = '' }) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="theme-color" content="#0b0a09" />
    <meta name="color-scheme" content="dark" />
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(description)}" />
    <link rel="canonical" href="${esc(ORIGIN + url)}" />
    <meta property="og:site_name" content="RatPool" />
    <meta property="og:type" content="${type}" />
    <meta property="og:title" content="${esc(title)}" />
    <meta property="og:description" content="${esc(description)}" />
    <meta property="og:url" content="${esc(ORIGIN + url)}" />
    <meta property="og:image" content="${esc(absolute(image))}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:site" content="@Ratpoolxyz" />
${extra}    <link rel="icon" type="image/png" href="/assets/badge.png" />
    <link rel="alternate" type="application/rss+xml" title="RatPool Blog" href="/blog/feed.xml" />
    <link rel="preload" href="/fonts/anton-400.woff2" as="font" type="font/woff2" crossorigin />
    <link rel="stylesheet" href="/blog/blog.css" />
  </head>
  <body>
    <header class="site-header">
      <div class="wrap">
        <a class="brand" href="/" aria-label="RatPool home"><img src="/assets/badge.png" width="32" height="35" alt="" /> RATPOOL</a>
        <nav class="header-links" aria-label="Blog">
          <a href="/blog/"${type === 'website' ? ' aria-current="page"' : ''}>Blog</a>
          <a class="play" href="/play">Play</a>
        </nav>
      </div>
    </header>
`;

const foot = `    <footer class="site-footer">
      <div class="wrap">
        <span>© ${new Date().getUTCFullYear()} RatPool · <a href="/terms/">Terms</a> · <a href="/privacy/">Privacy</a> · <a href="/delete-account">Delete account</a></span>
        <nav aria-label="RatPool on social media">
          <a href="https://x.com/Ratpoolxyz" target="_blank" rel="noopener">X</a>
          <a href="https://www.tiktok.com/@ratpoolxyz" target="_blank" rel="noopener">TikTok</a>
          <a href="https://www.youtube.com/@ratpoolxyz" target="_blank" rel="noopener">YouTube</a>
          <a href="https://www.instagram.com/ratpoolxyz" target="_blank" rel="noopener">Instagram</a>
          <a href="https://t.me/ratpoolxyz" target="_blank" rel="noopener">Telegram</a>
          <a href="/blog/feed.xml">RSS</a>
        </nav>
      </div>
    </footer>
  </body>
</html>
`;

const meta = (p, withAuthor) =>
  `<p class="meta">${withAuthor ? `<span>By <b class="by">${esc(p.author)}</b></span> · ` : ''}<span><time datetime="${p.date}">${longDate(p.date)}</time></span> · <span>${p.minutes} min read</span></p>`;

function postPage(p) {
  const url = `/blog/${p.slug}/`;
  const image = p.cover || DEFAULT_IMAGE;
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: p.title,
    description: p.description,
    datePublished: p.date,
    author: { '@type': 'Person', name: p.author },
    image: absolute(image),
    mainEntityOfPage: ORIGIN + url,
    publisher: { '@type': 'Organization', name: 'RatPool', logo: { '@type': 'ImageObject', url: ORIGIN + '/assets/badge.png' } },
  };
  const share = `https://x.com/intent/tweet?text=${encodeURIComponent(p.title)}&url=${encodeURIComponent(ORIGIN + url)}&via=Ratpoolxyz`;
  const extra =
    `    <meta property="article:published_time" content="${p.date}" />\n` +
    `    <meta property="article:author" content="${esc(p.author)}" />\n` +
    // A data block for search engines, never run: the site's script rules leave it be.
    `    <script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>\n`;
  return (
    head({ title: `${p.title} · RatPool`, description: p.description, url, image, type: 'article', extra }) +
    `    <main class="wrap">
      <article>
        <header class="post-head">
          <a class="back" href="/blog/">← Blog</a>
          <h1>${esc(p.title)}</h1>
          <p class="standfirst">${esc(p.description)}</p>
          ${meta(p, true)}
        </header>
${p.cover ? `        <figure class="cover"><img src="${esc(p.cover)}" alt="${esc(p.coverAlt)}" width="1600" height="900" fetchpriority="high" /></figure>\n` : ''}        <div class="prose">
${p.html}        </div>
        <footer class="post-foot">
          <a href="${esc(share)}" target="_blank" rel="noopener">Share on X</a>
          <a href="/blog/">All posts</a>
        </footer>
      </article>
      <aside class="cta" aria-label="Play RatPool">
        <p>Small rats. Big trouble. Play free on Solana devnet.</p>
        <a class="play" href="/play">Play RatPool</a>
      </aside>
    </main>
` +
    foot
  );
}

function listPage(posts) {
  const rows = posts
    .map(
      // Every post shows its cover (owner, 2026-11-04): the newest large on
      // top, the rest beside their titles. The whole entry is the link.
      (p, i) => `        <li class="entry${i === 0 ? ' lead' : ''}${p.cover ? ' with-thumb' : ''}">
${p.cover ? `          <img class="thumb" src="${esc(p.cover)}" alt="${esc(p.coverAlt)}" width="1600" height="900"${i ? ' loading="lazy"' : ''} />\n` : ''}          <div class="entry-text">
            ${meta(p, false)}
            <h2><a href="/blog/${p.slug}/">${esc(p.title)}</a></h2>
            <p class="dek">${esc(p.description)}</p>
          </div>
        </li>`,
    )
    .join('\n');
  return (
    head({
      title: 'RatPool Blog',
      description: 'Notes from building RatPool, the skill-based arena shooter on Solana.',
      url: '/blog/',
      image: posts[0]?.cover || DEFAULT_IMAGE,
      type: 'website',
    }) +
    `    <main class="wrap">
      <header class="blog-head">
        <h1>Blog</h1>
        <p>Notes from building RatPool: the game, the arena and the rats in it.</p>
      </header>
${posts.length ? `      <ol class="posts">\n${rows}\n      </ol>` : '      <p class="empty">The first post is on its way.</p>'}
    </main>
` +
    foot
  );
}

const rfc822 = (d) => new Date(d + 'T09:00:00Z').toUTCString();
const feed = (posts) => `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>RatPool Blog</title>
    <link>${ORIGIN}/blog/</link>
    <description>Notes from building RatPool, the skill-based arena shooter on Solana.</description>
    <language>en</language>
${posts
  .map(
    (p) => `    <item>
      <title>${esc(p.title)}</title>
      <link>${ORIGIN}/blog/${p.slug}/</link>
      <guid>${ORIGIN}/blog/${p.slug}/</guid>
      <pubDate>${rfc822(p.date)}</pubDate>
      <description>${esc(p.description)}</description>
    </item>`,
  )
  .join('\n')}
  </channel>
</rss>
`;

/** The site's own pages and every post, for search engines. */
const PAGES = ['/', '/whitepaper/', '/terms/', '/privacy/', '/delete-account', '/responsible-play/', '/blog/'];
const sitemap = (posts) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[...PAGES.map((u) => `  <url><loc>${ORIGIN}${u}</loc></url>`), ...posts.map((p) => `  <url><loc>${ORIGIN}/blog/${p.slug}/</loc><lastmod>${p.date}</lastmod></url>`)].join('\n')}
</urlset>
`;

const write = (rel, text) => {
  const file = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

if (!fs.existsSync(OUT)) throw new Error('dist/ is missing: run the site build first');
const all = fs
  .readdirSync(SRC)
  .filter((f) => f.endsWith('.md') && f !== 'README.md')
  .map(readPost);
const slugs = new Set();
for (const p of all) {
  if (slugs.has(p.slug)) throw new Error(`two posts named ${p.slug}`);
  slugs.add(p.slug);
}
const posts = all.filter((p) => DRAFTS || !p.draft).sort((a, b) => b.order.localeCompare(a.order) || a.slug.localeCompare(b.slug));

fs.rmSync(path.join(OUT, 'blog'), { recursive: true, force: true });
write('blog/index.html', listPage(posts));
for (const p of posts) write(`blog/${p.slug}/index.html`, postPage(p));
write('blog/feed.xml', feed(posts));
fs.copyFileSync(path.join(SRC, 'blog.css'), path.join(OUT, 'blog/blog.css'));
if (fs.existsSync(path.join(SRC, 'images'))) fs.cpSync(path.join(SRC, 'images'), path.join(OUT, 'blog/images'), { recursive: true });
// Drafts never reach the sitemap, even on a look with --drafts.
write('sitemap.xml', sitemap(posts.filter((p) => !p.draft)));
write('robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${ORIGIN}/sitemap.xml\n`);

const hidden = all.length - posts.length;
console.log(`blog: ${posts.length} post(s)${hidden ? `, ${hidden} draft(s) left out` : ''}${DRAFTS ? ' (drafts shown: not for publishing)' : ''}`);
