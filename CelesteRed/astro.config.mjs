// @ts-check
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://celeste.red",
  output: "static",
  build: { inlineStylesheets: "auto" },
  vite: {
    // Minecraft Buddy Widgets ships TypeScript source; let Vite compile it with the site.
    optimizeDeps: { exclude: ["minecraft-buddy-widgets"] },
    ssr: { noExternal: ["minecraft-buddy-widgets"] },
    // The lazily loaded buddy chunk is mostly Three.js (~150 kB gzipped); that's expected.
    build: { chunkSizeWarningLimit: 700 },
  },
});
