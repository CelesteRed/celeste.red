// Content used by the static build. Deploys pull the server's live content
// into content.live.json first (scripts/deploy.sh), so the static fallback
// matches what /admin last saved; otherwise the defaults are used.
import type { Content } from "../../shared/render.mjs";
import { buildDownloads, defaultContent } from "./projects";

const live = import.meta.glob<{ default: Content }>("./content.live.json", { eager: true });

export const content: Content = Object.values(live)[0]?.default ?? defaultContent;
export const downloads = buildDownloads;
