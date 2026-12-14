# The RatPool blog

Every post is one file in this folder. The site's build turns it into a page
at ratpool.example/blog (scripts/blog.mjs), and it is live a few minutes after it
is pushed.

## A new post

Name the file after its day and its address, in small letters with dashes:

    2026-11-02-why-rats.md   ->   ratpool.example/blog/why-rats/

Start it with its details between two `---` lines, then write:

    ---
    title: Why rats
    description: One sentence. It shows under the title, in the list and in link previews.
    date: 2026-11-02
    author: Lawrence Oyebanji
    cover: images/why-rats.jpg
    cover_alt: What the picture shows, for readers who cannot see it
    ---

    The first paragraph.

    ## A section

    More text, a [link](https://x.com/Ratpoolxyz), **bold**, *italic*.

    ![What the picture shows](images/arena.jpg "A caption under it")

    > A quote, set apart.

- `title` and `description` are needed; `date` comes from the file name if
  left out (add a time, `2026-11-03 20:00`, to order two posts of one day);
  `author` is Lawrence Oyebanji if left out.
- `cover` is optional. Without one, link previews use the site's arena picture.
- Pictures go in `blog/images/`. Wide ones (16:9, about 1600 x 900) look best.
- `draft: true` keeps a post off the site. `node scripts/blog.mjs --drafts`
  after a site build shows drafts on this machine only.

## Checking before pushing

    pnpm build                         # in site/: the landing and the blog
    node scripts/blog.mjs --drafts     # optional: drafts too
    python -m http.server 4330 -d dist

Then open http://localhost:4330/blog/.

## Covers, diagrams and social graphics

Each post has a designed cover: a page in `blog/covers/<post>.html` built
from the game's art and fonts. Diagrams are HTML inside the post (the
`diagram`, `flow`, `versus` and `split` styles in blog.css). After a site
build, from the repository root:

    node scripts/blog-graphics.mjs <post>

writes the blog's cover to `blog/images/<post>.jpg`, and to "RatPool Blog
Graphics/<post>/" on the Desktop: the cover for X (1600x900), Instagram
(1080x1350) and stories (1080x1920), and each diagram as a 1080x1350 card.
In `medium/` there: every picture in reading order, 1400 wide, with a note of
where each goes, for posting the article on Medium. For another site, name it:
`--for Paragraph` writes the same set to `paragraph/`.
