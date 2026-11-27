// Default portfolio content. This seeds the live content store on the server
// (/var/lib/celeste-admin/content.json) the first time the admin API starts;
// after that, edits made on /admin are the source of truth and this file is
// only used for the static fallback build.
//
// Text fields support inline Markdown (see shared/render.mjs), including
// {{downloads:<modrinth-slug>}} for live Modrinth download counts.
// Private repos describe what they do and the skills involved only.

import type { Content } from "../../shared/render.mjs";
import modrinth from "./modrinth.json";

type ModrinthEntry = { title: string; type: string; downloads: number; url: string; icon: string | null };
const modrinthProjects = modrinth.projects as Record<string, ModrinthEntry>;

export function mr(slug: string): ModrinthEntry {
  const entry = modrinthProjects[slug];
  if (!entry) throw new Error(`Modrinth project "${slug}" missing from modrinth.json; run npm run fetch:data`);
  return entry;
}

/** Download counts at build time; the server keeps these live. */
export const buildDownloads: Record<string, number> = Object.fromEntries(
  Object.entries(modrinthProjects).map(([slug, project]) => [slug, project.downloads]),
);

const base = { live: false, hidden: false, icon: null, note: "", banner: null } as const;

export const defaultContent: Content = {
  version: 1,
  revision: 0,
  updatedAt: "1970-01-01T00:00:00.000Z",
  sections: [
    {
      id: "cosmiq",
      projects: [
        {
          ...base,
          id: "cosmiq",
          name: "Cosmiq",
          summary: "A cosmetics platform for Minecraft Java: accessories, capes, particles and emotes, visible to other players on any server.",
          visibility: "none",
          icon: mr("cosmiq").icon,
          highlights: [
            "Fabric mod on Modrinth for 17 Minecraft versions",
            "Version-independent Java engine for cosmetics, emotes and UI",
            "Next.js platform: marketplace, wardrobe and creator tools",
          ],
          stack: ["Java", "Fabric", "TypeScript", "Next.js", "PostgreSQL", "Three.js"],
          links: [
            { label: "Modrinth · {{downloads:cosmiq}}", href: mr("cosmiq").url },
            { label: "Cosmiq-GG", href: "https://github.com/CosmiqGG/Cosmiq-GG" },
            { label: "Cosmiq Creator", href: "https://github.com/CosmiqGG/cosmiq-cosmetic-creator" },
          ],
          banner: {
            kicker: "I'm the founder and lead developer of",
            title: "Cosmiq",
            cta: "cosmiq.gg",
            url: "https://cosmiq.gg",
            image: "",
            accent: "#7e57ff",
          },
        },
      ],
    },
    {
      id: "minecraft",
      projects: [
        {
          ...base,
          id: "celeste-create-hell",
          name: "Celeste Create Hell: REFORGED",
          summary: "A Create modpack where nothing is infinite. {{downloads:celeste-create-hell}} downloads.",
          visibility: "public",
          icon: mr("celeste-create-hell").icon,
          highlights: [
            "About 348 mods, managed with packwiz",
            "Players' installs update themselves on every launch",
            "Custom Java pre-launch fixes for GPUs and restarts",
          ],
          stack: ["packwiz", "Java", "Python", "NeoForge"],
          links: [
            { label: "Modrinth", href: mr("celeste-create-hell").url },
            { label: "GitHub", href: "https://github.com/CelesteRed/Celeste-Create-Hell" },
          ],
        },
        {
          ...base,
          id: "floor-is-lava",
          name: "Floor is Lava",
          summary: "A Paper minigame: the lava rises, last one standing wins.",
          visibility: "public",
          highlights: [
            "Gamemode voting, Juggernaut kits and border deathmatch",
            "Hologram leaderboards and winner NPCs",
            "Bedrock players supported through Floodgate",
          ],
          stack: ["Java", "Paper", "Maven"],
          links: [{ label: "GitHub", href: "https://github.com/CelesteRed/Floor-is-Lava" }],
        },
        {
          ...base,
          id: "unsent-project-mc",
          name: "Unsent Project MC",
          summary: "Anonymous messages, turned into in-game map art.",
          visibility: "public",
          highlights: [
            "Renders text onto maps with a custom font",
            "Word filter plus optional OpenAI moderation",
            "CI builds on GitHub Actions",
          ],
          stack: ["Java", "Paper", "OpenAI API"],
          links: [{ label: "GitHub", href: "https://github.com/CelesteRed/Unsent-Project-MC" }],
        },
        {
          ...base,
          id: "convergence-rtp",
          name: "ConvergenceRTP",
          summary: "Random safe teleports for players leaving an SMP lobby.",
          visibility: "private",
          highlights: [
            "Pre-finds landing spots so teleports are instant",
            "Filters out unsafe blocks and biomes",
            "Optional Multiverse and LuckPerms hooks",
          ],
          stack: ["Java", "Paper", "Gradle"],
          links: [],
        },
        {
          ...base,
          id: "mc-chameleon",
          name: "MC Chameleon",
          summary: "Hide and seek where hiders paint themselves into walls.",
          visibility: "private",
          highlights: [
            "Turns a player's skin into a crude wall drawing",
            "Display entities with a hidden hitbox for seekers",
            "First-phase prototype of Meccha Chameleon",
          ],
          stack: ["Java", "Paper"],
          links: [],
        },
      ],
    },
    {
      id: "web",
      projects: [
        {
          ...base,
          id: "minecraft-buddy-widgets",
          name: "Minecraft Buddy Widgets",
          summary: "Minecraft players as live widgets for any website, like the one up top.",
          visibility: "public",
          highlights: [
            "3D Avatar Peek in Three.js that follows the cursor",
            "Pixel-art Chibi Buddy with 41 animations",
            "In-browser banner editor with GIF export",
          ],
          stack: ["TypeScript", "Three.js", "Vite"],
          links: [{ label: "GitHub", href: "https://github.com/CelesteRed/Minecraft-Buddy-Widgets" }],
        },
        {
          ...base,
          id: "mcstyle",
          name: "McStyle",
          summary: "A designer for Minecraft rank prefixes and gradients.",
          visibility: "public",
          live: true,
          highlights: [
            "Live preview that renders text the way Minecraft does",
            "Real-time style sharing over WebSockets",
            "Deployed with Docker behind Cloudflare Tunnel",
          ],
          stack: ["React", "Express", "WebSockets"],
          links: [
            { label: "Site", href: "https://mcstyle.notceleste.xyz/" },
            { label: "GitHub", href: "https://github.com/CelesteRed/McStyle" },
          ],
        },
        {
          ...base,
          id: "beezu-buzz",
          name: "beezu.buzz",
          summary: "A website for a Minecraft animator.",
          visibility: "private",
          live: true,
          highlights: ["Garden theme with an animated mascot", "Built-in music player", "React front end with a Next.js API"],
          stack: ["React", "Next.js"],
          links: [{ label: "Site", href: "https://beezu.buzz" }],
        },
        {
          ...base,
          id: "sylve-love",
          name: "sylve.love",
          summary: "A personal site for a friend.",
          visibility: "public",
          live: true,
          highlights: ["Emojis you can grab and throw", "Falling petals drawn on Canvas", "Configured from a single file"],
          stack: ["TypeScript", "Canvas"],
          links: [
            { label: "Site", href: "https://sylve.love/" },
            { label: "GitHub", href: "https://github.com/CelesteRed/sylve.love" },
          ],
        },
        {
          ...base,
          id: "ruko-digital",
          name: "ruko.digital",
          summary: "A content creator's personal site.",
          visibility: "private",
          live: true,
          highlights: ["Guestbook and visitor counter", "Admin panel for moderation", "Profile picture and banner synced from Discord"],
          stack: ["React", "Next.js"],
          links: [{ label: "Site", href: "https://ruko.digital/" }],
        },
      ],
    },
    {
      id: "hosting",
      projects: [
        {
          ...base,
          id: "celeste-planets",
          name: "Celeste Planets",
          summary: "An indie game-server hosting service I built and run.",
          visibility: "private",
          live: true,
          highlights: [
            "Automated server setup through the Pterodactyl API",
            "Stripe billing with wallets and subscriptions",
            "Discord bot for support tickets",
          ],
          stack: ["TypeScript", "Next.js", "PostgreSQL", "Stripe"],
          links: [{ label: "Site", href: "https://host.celeste.red" }],
        },
        {
          ...base,
          id: "starie",
          name: "Starie (Discord Fish Audio TTS)",
          summary: "A Discord bot that reads chat aloud in voice channels.",
          visibility: "fork",
          note: "Fork of averatec0773's bot; I've since written most of the current code.",
          highlights: [
            "Fixed silent playback under Discord's voice encryption",
            "Mixer that overlaps replies smoothly",
            "Per-user voices and auto-speak channels",
          ],
          stack: ["Python", "discord.py", "SQLite"],
          links: [
            { label: "GitHub", href: "https://github.com/CelesteRed/discord-fishaudio-TTS" },
            { label: "Upstream", href: "https://github.com/averatec0773/discord-fishaudio-TTS" },
          ],
        },
        {
          ...base,
          id: "user-last-online",
          name: "UserLastOnline",
          summary: "Shows admins when Pterodactyl panel users were last seen.",
          visibility: "private",
          highlights: [
            "Laravel middleware records last-seen times",
            "Login history kept in its own table",
            "Paginated admin view built on a single query",
          ],
          stack: ["PHP", "Laravel"],
          links: [],
        },
      ],
    },
    {
      id: "games",
      projects: [
        {
          ...base,
          id: "lava-escape",
          name: "Lava Escape",
          summary: "A Roblox game: mine, build and climb away from rising lava.",
          visibility: "private",
          highlights: ["Procedural maps from seeds, with caves and ores", "Tuned to run well on mobile", "Code kept in git through Rojo"],
          stack: ["Luau", "Roblox", "Rojo"],
          links: [],
        },
        {
          ...base,
          id: "dungeon-fixer",
          name: "Dungeon Fixer",
          summary: "My first Godot game, made for a January 2025 game jam.",
          visibility: "private",
          highlights: ["Built in Godot 4 with GDScript", "Player character with movement and sprites", "Tiled dungeon level, finished within the jam"],
          stack: ["Godot", "GDScript"],
          links: [],
        },
      ],
    },
  ],
};

/** Small Modrinth datapacks and resource packs, shown as chips. */
export const modrinthExtras = [
  "sylves-galaxy-gui",
  "no-more-template-crafting",
  "celeste-create-rebalanced",
  "thinair-soul-rebalance",
  "amethyst-gravity-sculkified",
  "more-annoying-template-crafting",
  "create-balanced-coins-deco-plus-molten",
  "creategunsmith-rebalance",
  "harder-aeronautics-recipe",
].map((slug) => ({ slug, ...mr(slug) }));

export const skills: { group: string; items: string[] }[] = [
  { group: "Languages", items: ["Java", "TypeScript", "JavaScript", "Python", "Rust", "Luau", "PHP", "GDScript", "mcfunction"] },
  { group: "Minecraft", items: ["Fabric", "NeoForge", "Paper", "Velocity", "Datapacks", "Resource packs", "Blockbench", "packwiz"] },
  { group: "Web", items: ["Next.js", "React", "Astro", "Three.js", "Node.js", "Express", "Hono", "Tailwind", "WebSockets"] },
  { group: "Data & infra", items: ["PostgreSQL", "Drizzle", "Stripe", "Docker", "nginx", "Linux", "Cloudflare", "Pterodactyl", "GitHub Actions"] },
];
