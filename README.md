# cache

A moodboard tool where you paste, drag, and style inspiration like you actually think.

<i>create a patch ⬩ collect your stash ⬩ keep everything cached!</i>

## screenshots

<!--
  Drop real captures here before this goes anywhere public — right now these are placeholders.
  These four match the actual shotFrame slots in app/case-study/CaseStudyClient.jsx, in the order
  they appear on the page:
  1. Empty patch, cursor mid-paste, first card landing (section 01)
  2. A link card + a PDF file card side by side on the patch (section 02, flow step)
  3. The full patch UI at real size — toolbar, canvas, a real patch in progress (section 05)
  4. The moodboard patch itself, exported from cache (section 05, right after #3)
-->

![empty patch, mid-paste](public/screenshots/01-paste.png)
![link and file cards](public/screenshots/02-link-file-cards.gif)
![full patch at real size](public/screenshots/03-full-patch.png)
![pasting a list of image links at once](public/screenshots/06-paste-many-links.gif)
![arranging the patch as a grid, masonry, scatter, and by color](public/screenshots/07-arrange.gif)

## what it does

- paste anything: images, image links, links (unfurled into cards), text, or a list of urls at once
- drop or upload images and files (pdfs and docs become openable file cards)
- drag, resize, rotate (grab just outside a corner like figma, or use the rotary knob), and style each piece: fill, font, corner radius, opacity, layer order
- color blocks in three shapes: rect, blob, flower
- six preset fonts plus your own uploaded font
- background removal on images, right in the browser
- canvas background as a color, pattern, or image
- arrange the whole patch in one click: grid, masonry, scatter, or by color (plain layout math, no ai)
- pick any group of pieces (shift or cmd-click, or drag a box on the empty patch) or select all, then move, copy, cut, or delete them together; paste works even across tabs, and undo
- autosaves in your browser (IndexedDB), cmd/ctrl+s to save right away
- export as png, pdf, or a self-contained html file, or share a link

the full story of how each of these got built (and broke) is in [docs/build-notes.md](docs/build-notes.md). where it's headed is in [docs/roadmap.md](docs/roadmap.md).

## license note

background removal uses `@imgly/background-removal`, which is AGPL-3.0. that's disclosed on purpose, more on it in the [build notes](docs/build-notes.md).

## running it

```bash
npm install
npm run dev
```

then open http://localhost:3000

## what's in here

- `app/layout.js` — loads Space Grotesk (display) + IBM Plex Mono (everything else), plus four more
  preset fonts (Playfair Display, Inter, Caveat, JetBrains Mono) for the in-app font picker, all via
  `next/font/google` — no external `@import`, no flash of unstyled text
- `app/page.js` — renders the board
- `app/case-study/` — the full write-up of the build (problem, positioning, naming, the cache/CS
  concept, visual direction, real bugs)
- `app/api/unfurl/route.js` — server-side link unfurling (og:title/og:image extraction)
- `app/api/image/route.js` — server-side image fetch, so pasted image links land as real images
- `components/CacheBoard.jsx` — the whole tool: paste-to-add, drag, resize, rotate, per-piece styling
  (fill, font, corner radius, rotation, opacity, layer order), arrange (grid/masonry/scatter/by color),
  canvas background (color/pattern/image), PNG/PDF/HTML export, and a shareable link
- `components/CacheBoard.module.css` — all the styling, as plain CSS Modules (no Tailwind)
- `components/ColorPicker.jsx` — the custom in-app color picker (saturation/hue popover), replacing
  the browser's native color dialog
- `app/globals.css` — a small reset plus the `.fg-brand` class for the display face

## vocabulary

Every tool in this space names its unit of work differently — Figma has files, Are.na has
channels, Notion has pages, Cosmos has clusters. Cache's naming:

| generic term                | cache's word |
| --------------------------- | ------------ |
| board / canvas              | **patch**    |
| folder (a group of patches) | **stash**    |
| saved / saved to database   | **cached**   |

## mobile view with and without floating window

| Mobile View                                           | Demo                                                  |
| ----------------------------------------------------- | ----------------------------------------------------- |
| ![Mobile view 1](/public/screenshots/mobile-view.png) | ![Mobile view 2](/public/screenshots/mobile-view.gif) |

## inspiration

![the moodboard, built inside cache](/public/screenshots/04-braun.png)
![the moodboard, built inside cache](/public/screenshots/04-tag.png)
![the moodboard, built inside cache](/public/screenshots/04-instrument.gif)

## deploying

this is a stock Next.js app, so `vercel deploy` from the project root works with zero config.
