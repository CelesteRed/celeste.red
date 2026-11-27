// @ts-check
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://celeste.red",
  output: "static",
  // /admin -> admin.html, so Discord's redirect to https://celeste.red/admin needs no trailing slash.
  build: { inlineStylesheets: "auto", format: "file" },
  vite: {
    // Minecraft Buddy Widgets ships TypeScript source; let Vite compile it with the site.
    optimizeDeps: { exclude: ["minecraft-buddy-widgets"] },
    ssr: { noExternal: ["minecraft-buddy-widgets"] },
    // The lazily loaded buddy chunk is mostly Three.js (~150 kB gzipped); that's expected.
    // assetsInlineLimit 0: never inline scripts, so the CSP can stay `script-src 'self'`.
    build: { chunkSizeWarningLimit: 700, assetsInlineLimit: 0 },
    // `npm run dev` + `npm run admin-api` locally: forward /api to the admin API.
    server: { proxy: { "/api": "http://127.0.0.1:8790" } },
  },
});
