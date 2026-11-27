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
`state` cookie, and only allowlisted Discord user IDs get admin rights (checked on every request). Sessions are a
signed, HttpOnly cookie (14 days); Discord's access token is never stored.

Signed in, you can hide/reveal projects (eye button), edit name, summary, the three bullet points, note, tech tags,
links and tag, and add, edit or remove a banner (text, link, accent colour, uploaded background image). Text fields
take inline Markdown: `**bold**`, `*italic*`, `~~strike~~`, `` `code` ``, `[text](https://…)`, plus
`{{downloads:<modrinth-slug>}}` / `{{downloads:total}}` for live download counters. The preview is exactly what
visitors will see; "Save & publish" puts it live. The **Visitors with buddies** list lets you clear someone's messages
or ban them (their buddy disappears, their open tabs are disconnected and they can't sign in again).

Set or rotate the Discord client secret and the admin allowlist with:

```bash
npm run discord-secret    # hidden prompt; the secret goes over SSH stdin into /etc/celeste-admin/env
```

The Discord app must list both `https://celeste.red/admin` and `https://celeste.red/login` as redirect URIs.

## Visitor buddies

Anyone can sign in with Discord ("Sign in with Discord to bring your Minecraft buddy" on the homepage, returning via
`/login`) and pick their Minecraft name. The backend looks the player up (Mojang, playerdb.co as a fallback), downloads
and validates the skin into `/var/lib/celeste-admin/skins/` (served at `/skins/`), and stores the account in
`/var/lib/celeste-admin/users.json`. Each Minecraft name can belong to one account; names aren't verified as owned.

While a signed-in visitor has the site open, their pixel-art chibi (Minecraft Buddy Widgets' composer) is shown to
everyone online: it walks along the top of the card, climbs the card's sides, can be clicked, grabbed and thrown, and
anything that falls off the bottom drops back in from the top (`src/scripts/buddies.ts`). Positions are simulated in
each visitor's browser; who is online comes over the `/api/live` WebSocket. Owners can set a short plain-text message
per state (clicked, picked up, thrown, hard landing, and now and then while walking, climbing or standing).

## Age

The intro shows Celeste's age (`src/lib/age.ts`: born May 2005, the age goes up on May 1st). During May, a visitor's
first visit plays a rolling-number animation from last year's age to this year's, with confetti; the `cr_bday_seen`
cookie remembers it was shown that year.
