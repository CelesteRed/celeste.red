# Celeste.Red 🃏

The source of [celeste.red](https://celeste.red), Celeste Red's portfolio.

The site lives in [`CelesteRed/`](CelesteRed). It's a static [Astro](https://astro.build) site. The buddy peeking over the
card is [Minecraft Buddy Widgets](https://github.com/CelesteRed/Minecraft-Buddy-Widgets)' Avatar Peek wearing the
CelesteRed skin; clicking his head opens that repo.

## Working on it

```bash
cd CelesteRed
npm install
npm run dev          # http://localhost:4321
npm run build        # type-check + build into dist/
npm test             # renderer unit tests + backend end-to-end tests (Node 22+)
```

- **Content:** project text lives on the server and is edited on `/admin` (see below). `src/data/projects.ts` holds
  the defaults that seed the server the first time; after that, `/admin` is the source of truth. Private repos are
  described without source links or infrastructure details.
- **Live numbers:** `npm run fetch:data` refreshes the GitHub contribution heatmap and the build-time Modrinth counts
  and icons (`src/data/*.json`, `public/img/modrinth/`). On the live site the backend polls Modrinth every minute.
- **Skin / icons:** replace `public/img/celeste-skin.png`, then `npm run make:icons` rebuilds the favicon and social image.

## How the live site works

- `shared/render.mjs` turns content into project cards and banners (inline Markdown, safe by construction). The Astro
  build, the backend and the admin preview all use it, so they always match.
- nginx sends `/` to the backend (`server/admin-api.mjs`), which fills the built `index.html` with the current content
  and download counts. Hidden projects never reach the HTML. If the backend is down, nginx serves the static build.
- Every page opens a WebSocket to `/api/live`. Saving on `/admin` pushes the new sections to every visitor at once,
  and Modrinth download changes are pushed the same way (the "● live" dot in the footer shows the connection).
- Content is stored in `/var/lib/celeste-admin/content.json` (previous version in `content.json.bak`); uploaded
  banner images in `/var/lib/celeste-admin/uploads/`, served at `/uploads/`.

## Deploying

The site is served by nginx on the `sxber` VPS from `/var/www/celeste.red/current`, behind Cloudflare.

```bash
npm run deploy                 # build, upload a new release, switch to it (keeps the last 5)
npm run deploy -- --setup      # first run (or after changing deploy/): also installs nginx + the backend service
```

Rolling back means pointing `/var/www/celeste.red/current` at an older folder in `releases/` and reloading nginx.

## Admin (`/admin`)

`celeste.red/admin` shows a 3×3 puzzle; the right sequence (in `src/scripts/admin.ts`) reveals "Login with Discord".
The puzzle only hides the button. The real gate is the backend: it does the Discord OAuth2 code exchange with a CSRF
`state` cookie, admits only allowlisted Discord user IDs, and sets a signed, HttpOnly session cookie (7 days).
Discord's access token is never stored.

Signed in, you can hide/reveal projects (eye button), edit name, summary, the three bullet points, note, tech tags,
links and tag, and add, edit or remove a banner (text, link, accent colour, uploaded background image). Text fields
take inline Markdown: `**bold**`, `*italic*`, `~~strike~~`, `` `code` ``, `[text](https://…)`, plus
`{{downloads:<modrinth-slug>}}` / `{{downloads:total}}` for live download counters. The preview is exactly what
visitors will see; "Save & publish" puts it live.

Set or rotate the Discord client secret and the admin allowlist with:

```bash
npm run discord-secret    # hidden prompt; the secret goes over SSH stdin into /etc/celeste-admin/env
```

The Discord app must list `https://celeste.red/admin` as a redirect URI.
