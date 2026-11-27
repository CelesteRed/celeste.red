// Seed for the admin API's content store, built to dist/content.seed.json and
// shipped to /opt/celeste-admin by scripts/deploy.sh (nginx doesn't serve it).
import type { APIRoute } from "astro";
import { buildDownloads, defaultContent } from "../data/projects";

export const GET: APIRoute = () =>
  new Response(JSON.stringify({ content: defaultContent, downloads: buildDownloads }, null, 2), {
    headers: { "content-type": "application/json" },
  });
