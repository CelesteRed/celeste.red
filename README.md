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
```

- **Content:** projects, highlights and skills are in `src/data/projects.ts`. Private repos are described there without
  source links or infrastructure details.
- **Live numbers:** `npm run fetch:data` refreshes the GitHub contribution heatmap and Modrinth download counts/icons
  (`src/data/*.json`, `public/img/modrinth/`). It uses `$GITHUB_TOKEN` or your `gh` login.
- **Skin / icons:** replace `public/img/celeste-skin.png`, then `npm run make:icons` rebuilds the favicon and social image.

## Deploying

The site is served by nginx on the `sxber` VPS from `/var/www/celeste.red/current`, behind Cloudflare.

```bash
npm run deploy                 # build, upload a new release, switch to it (keeps the last 5)
npm run deploy -- --setup      # first run: also installs nginx and the admin API service
```

Rolling back means pointing `/var/www/celeste.red/current` at an older folder in `releases/` and reloading nginx.

## Admin login (`/admin`)

`celeste.red/admin` shows a 3×3 puzzle; the right sequence (in `src/scripts/admin.ts`) reveals "Login with Discord".
The puzzle only hides the button. The real gate is `server/admin-api.mjs`, a small dependency-free Node service on the
VPS (`celeste-admin.service`, `127.0.0.1:8790`, behind nginx at `/api/`). It does the Discord OAuth2 code exchange
with a CSRF `state` cookie, admits only allowlisted Discord user IDs, and sets a signed, HttpOnly session cookie
(7 days). Discord's access token is never stored.

Set or rotate the Discord client secret and the admin allowlist with:

```bash
npm run discord-secret    # hidden prompt; the secret goes over SSH stdin into /etc/celeste-admin/env
```

The Discord app must list `https://celeste.red/admin` as a redirect URI. `npm run test:admin-api` runs the login
flow against a fake Discord.
