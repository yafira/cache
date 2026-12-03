# roadmap

where cache could go next. what's built today is in the [readme](../README.md), and the longer history is in [build notes](build-notes.md).

## positioning

Pinterest is for discovery. Are.na is for archives. Cosmos is for collecting. Milanote is for planning.
Figma/FigJam is for collaboration.

**cache is a browser window that becomes a personal visual thinking space.**

Not a board you build toward a finished state — a room you keep walking back into. Open it, hit paste, it's already there.

Cache is a creative workspace for collecting, arranging, and crafting ideas without the friction of traditional design tools.

## tech stack (planned)

this starter uses hand-rolled canvas logic as a proof of concept.

**Frontend:** Next.js, React, TypeScript. Styling is plain CSS Modules (`CacheBoard.module.css`)
— no Tailwind, no build-time class generation. Next.js supports CSS Modules natively with zero
config, so there's no PostCSS/Tailwind toolchain to maintain.

**Canvas:** [tldraw](https://tldraw.dev) — infinite canvas SDK with pan/zoom/select/resize/rotate/
undo built in. Define custom shape types for image, embed, color, and text cards, and layer the
existing style panel on top of tldraw's shape/selection events instead of hand-rolling drag and
resize math (which is what `CacheBoard.jsx` currently does, for a dependency-free demo).

**Database:** Supabase (Postgres + Storage) — bundles DB, file storage, and auth in one project,
which matters most for shipping v1 fast without wiring together three separate services. It's vanilla
Postgres underneath, so nothing's locked in if this needs to move to Neon + Drizzle later for more
schema control.

**Storage:** Supabase Storage (S3-compatible underneath; Cloudflare R2 is the fallback if storage
needs move off Supabase specifically)

**Auth:** Better Auth over Clerk — this app's core UX is "no account required, optional save later"
via a guest board id + edit token (see below). Better Auth lives in the same Postgres as everything
else, so "upgrade this guest board to my account" is a plain database write. Clerk ships faster but
fits a more auth-first product, and bills per monthly active user.

**Link unfurling:** one `/api/unfurl` route. Check the pasted URL against known patterns first
(YouTube oEmbed, Spotify oEmbed, GitHub's REST API — all CORS-friendly and callable straight from
the browser with zero backend), and fall back to server-side `og:image` / `og:title` scraping for
anything else. Instagram is worth flagging now: their thumbnails are locked down without official
API access/business verification, so plan for a plain link card there rather than promising a
thumbnail.

## v2 ideas

- **stashes**: folders of patches. a `stashes` table (id, name, owner) with a `patch_id -> stash_id` foreign key
- **a history of past patches**: thumbnails of everything you've made, each save its own row instead of one overwritten key
- **real share links**: a `boards` table, a random board id plus an edit token, so links become `/b/{id}` with no size ceiling
- **real image storage**: Supabase Storage instead of base64 inside the board json
- **accounts, later**: the guest edit token is what makes "save it later" possible without signing up first
- **connections between pieces**: lines and flows, once the paste → style → export loop is proven
- **freeform shape drawing**: an actual brush tool, beyond the rect, blob, and flower presets
