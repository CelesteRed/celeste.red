// Portfolio content. Private repos describe what they do and the skills
// involved only: no source links, no infrastructure or business details.

import modrinth from "./modrinth.json";

export type Visibility = "public" | "private" | "fork";

export type Link = { label: string; href: string };

export type Project = {
  name: string;
  /** Plain-English one-liner. */
  summary: string;
  visibility: Visibility;
  /** Shown as a LIVE tag when the project has a public site. */
  live?: boolean;
  /** Resume-worthy specifics. */
  highlights: string[];
  stack: string[];
  links: Link[];
  icon?: string;
  /** Extra line under the summary, e.g. credit for upstream work. */
  note?: string;
};

type ModrinthEntry = { title: string; type: string; downloads: number; url: string; icon: string | null };
const projects = modrinth.projects as Record<string, ModrinthEntry>;

export function mr(slug: string): ModrinthEntry {
  const entry = projects[slug];
  if (!entry) throw new Error(`Modrinth project "${slug}" missing from modrinth.json; run npm run fetch:data`);
  return entry;
}

export const formatDownloads = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(n));

const cosmiq = mr("cosmiq");
const createHell = mr("celeste-create-hell");

export const cosmiqProject = {
  url: "https://cosmiq.gg",
  modrinth: cosmiq,
  publicRepo: "https://github.com/CosmiqGG/Cosmiq-GG",
  creatorRepo: "https://github.com/CosmiqGG/cosmiq-cosmetic-creator",
  blockbenchPr: "https://github.com/JannisX11/blockbench-plugins/pull/965",
  guides: "https://guides.cosmiq.gg",
  highlights: [
    "Shipped the Cosmiq client mod on Modrinth for Fabric across 17 Minecraft versions (1.21 to 26.3). Cosmetics, emotes and particles sync between players on ordinary servers, with nothing installed server-side.",
    "Designed a version-independent Java runtime: animation and cosmetic engines, a custom UI framework (Lumen) with an in-game layout editor, a verified asset cache and a versioned protocol. Each Minecraft version gets its own adapter layer.",
    "Built most of the cosmiq.gg platform in Next.js and TypeScript: marketplace, wardrobe with live 3D previews, creator uploads and moderation, Microsoft/Minecraft sign-in, real-time presence over WebSockets, and 11 languages.",
    "Built the creator pipeline: a Blockbench plugin with a custom .cosmiq package format and multi-actor emote rigs, a Java/OpenGL preview and validation app, and JSON Schema contracts shared by the mod, the web app and the tools.",
    "Also wrote Paper/Velocity plugins for the Cosmiq server network (Hardcore, Battle Royale, Rust-style raiding) and prototyped a Rust (Tokio, QUIC) relay so players can host worlds from their own machine.",
  ],
  stack: ["Java", "Fabric", "Gradle", "GLSL", "TypeScript", "Next.js", "React", "PostgreSQL", "Drizzle", "Three.js", "WebSockets", "Rust", "Blockbench"],
};

export const minecraft: Project[] = [
  {
    name: "Celeste Create Hell: REFORGED",
    summary: `A Create-focused NeoForge modpack where nothing is infinite. About ${formatDownloads(createHell.downloads)} downloads on Modrinth.`,
    visibility: "public",
    icon: createHell.icon ?? undefined,
    highlights: [
      "Maintains about 348 mods with packwiz. Players' installs update themselves from GitHub on every launch (unsup + Relauncher), so fixes ship without a reinstall.",
      "Wrote a Java ModLauncher transformation service that runs before Minecraft loads. It repairs the restart command Sodium breaks on NVIDIA, enables Generational ZGC, picks the high-performance GPU on laptops with two GPUs, and fails safe.",
      "Python release tooling that builds the .mrpack files, plus balance datapacks written in mcfunction.",
    ],
    stack: ["packwiz", "Java", "Python", "mcfunction", "NeoForge"],
    links: [
      { label: "Modrinth", href: createHell.url },
      { label: "GitHub", href: "https://github.com/CelesteRed/Celeste-Create-Hell" },
    ],
  },
  {
    name: "Floor is Lava",
    summary: "A Paper minigame plugin: the lava rises, players vote on gamemodes, and the last one standing wins.",
    visibility: "public",
    highlights: [
      "45-class plugin covering lobby and round flow, phased lava speed, gamemode voting with Juggernaut kits, and a shrinking-border deathmatch.",
      "Arena search with chunk and bounds caching, and a custom chunk generator for the void lobby world.",
      "Hologram leaderboards, winner NPCs, Bedrock support through Floodgate, and live config editing in game.",
    ],
    stack: ["Java", "Paper", "Maven", "DecentHolograms", "Geyser"],
    links: [{ label: "GitHub", href: "https://github.com/CelesteRed/Floor-is-Lava" }],
  },
  {
    name: "Unsent Project MC",
    summary: "The Unsent Project in Minecraft: anonymous messages become in-game map art.",
    visibility: "public",
    highlights: [
      "Draws messages onto map items with a custom font and text contrast that adapts to the background.",
      "Two moderation layers: a word filter, then optional asynchronous OpenAI moderation that rejects the message if the check can't finish.",
      "Checks recipient names against several Minecraft APIs in turn with caching. CI builds on GitHub Actions.",
    ],
    stack: ["Java 25", "Paper", "OpenAI API", "GitHub Actions"],
    links: [{ label: "GitHub", href: "https://github.com/CelesteRed/Unsent-Project-MC" }],
  },
  {
    name: "ConvergenceRTP",
    summary: "A Paper plugin that drops players at a random safe spot when they leave an SMP lobby.",
    visibility: "private",
    highlights: [
      "Finds safe landing spots ahead of time in the background, so most teleports are instant. Unsafe blocks and biomes are filtered out.",
      "Optional Multiverse and LuckPerms hooks; the plugin works cleanly without them.",
    ],
    stack: ["Java 25", "Paper", "Gradle"],
    links: [],
  },
  {
    name: "MC Chameleon",
    summary: "A prototype of Meccha Chameleon in Minecraft: hiders paint themselves into the wall.",
    visibility: "private",
    highlights: [
      "Turns a player's skin into a deliberately crude map drawing, pinned to the wall with display entities and an invisible hitbox for seekers to click.",
    ],
    stack: ["Java 25", "Paper"],
    links: [],
  },
];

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

export const web: Project[] = [
  {
    name: "Minecraft Buddy Widgets",
    summary: "Embeddable widgets that bring a Minecraft player to life on any website. He's the one peeking over this card.",
    visibility: "public",
    highlights: [
      "Avatar Peek: a 3D player in Three.js. The head follows the cursor, Just Expressions eyes blink, clicking pets it, and it wears Cosmiq .bbmodel accessories.",
      "Crisp pixel art in 3D: a custom texture-sampling shader, supersampling and alpha-to-coverage, with motion running on a fixed 20 Hz simulation.",
      "Chibi Buddy: a 2D pixel-art renderer with 41 animations and HD skins, plus an in-browser banner editor that exports GIFs. Unit tested with Vitest.",
    ],
    stack: ["TypeScript", "Three.js", "WebGL", "Vite", "Vitest", "Node.js"],
    links: [{ label: "GitHub", href: "https://github.com/CelesteRed/Minecraft-Buddy-Widgets" }],
  },
  {
    name: "McStyle",
    summary: "A design tool for Minecraft rank prefixes and gradients, for servers running LuckPerms and TAB.",
    visibility: "public",
    live: true,
    highlights: [
      "Live preview that looks like Minecraft: Mojangles font, shadows, obfuscated text, and a parser for & codes and <#hex> gradients.",
      "Real-time community style sharing over WebSockets, deployed with Docker (nginx + Node) behind Cloudflare Tunnel.",
    ],
    stack: ["React 19", "Vite", "Express", "WebSockets", "Docker"],
    links: [
      { label: "Site", href: "https://mcstyle.notceleste.xyz/" },
      { label: "GitHub", href: "https://github.com/CelesteRed/McStyle" },
    ],
  },
  {
    name: "beezu.buzz",
    summary: "A website for a Minecraft animator, with a garden theme, an animated mascot and a music player.",
    visibility: "private",
    live: true,
    highlights: [
      "Component-based React site backed by a separate Next.js API (quotes), plus a redirect from a second domain.",
    ],
    stack: ["React", "Vite", "Next.js", "TypeScript"],
    links: [{ label: "Site", href: "https://beezu.buzz" }],
  },
  {
    name: "sylve.love",
    summary: "A personal site for a friend, with emojis you can grab and throw, and falling petals.",
    visibility: "public",
    live: true,
    highlights: ["DVD-screensaver-style emoji physics, a Canvas petal renderer and a cursor sparkle effect, all configured from one file."],
    stack: ["TypeScript", "Canvas", "esbuild"],
    links: [
      { label: "Site", href: "https://sylve.love/" },
      { label: "GitHub", href: "https://github.com/CelesteRed/sylve.love" },
    ],
  },
  {
    name: "ruko.digital",
    summary: "A content creator's personal site with a guestbook, visitor counter and admin panel.",
    visibility: "private",
    live: true,
    highlights: ["Next.js API with rate limiting and a CORS allowlist; the profile picture and banner sync from Discord every hour."],
    stack: ["React", "Next.js", "Discord API"],
    links: [{ label: "Site", href: "https://ruko.digital/" }],
  },
];

export const infra: Project[] = [
  {
    name: "Celeste Planets",
    summary: "An indie game-server hosting service I built and run myself.",
    visibility: "private",
    live: true,
    highlights: [
      "Automated the server lifecycle (create, suspend, hibernate, resize, delete) through the Pterodactyl panel API.",
      "Billing with Stripe deposits and subscriptions, a credit wallet, coupons and shared servers, modelled in PostgreSQL with Drizzle migrations.",
      "Discord bot for support tickets, with consent-based staff access, ratings and transcripts, and Discord-to-panel account linking.",
      "Marketing site in Next.js with a 3D solar system built in react-three-fiber.",
    ],
    stack: ["TypeScript", "Next.js", "Three.js", "Hono", "PostgreSQL", "Stripe", "discord.js", "Docker", "Pterodactyl"],
    links: [{ label: "Site", href: "https://host.celeste.red" }],
  },
  {
    name: "Starie (Discord Fish Audio TTS)",
    summary: "A Discord bot that reads chat aloud in voice channels using Fish Audio's streaming TTS. It runs 24/7 on my VPS.",
    visibility: "fork",
    note: "Forked from averatec0773's bot, which supplied the core. I've since written most of the current code.",
    highlights: [
      "Found and fixed silent voice playback: Discord's DAVE encryption keys never became ready, so clients dropped every packet. Fix sent upstream.",
      "Built a conversation mixer that overlaps replies with fades and ducking, synthesizing the next line while the current one plays.",
      "Added per-user voices, auto-speak channels, shortcuts, offline auto-correct, a SQLite usage log, per-server config and an owner gate for new servers, all with tests.",
    ],
    stack: ["Python", "discord.py", "WebSockets", "Opus", "SQLite", "pytest", "systemd"],
    links: [
      { label: "GitHub", href: "https://github.com/CelesteRed/discord-fishaudio-TTS" },
      { label: "Upstream", href: "https://github.com/averatec0773/discord-fishaudio-TTS" },
    ],
  },
  {
    name: "UserLastOnline",
    summary: "A Pterodactyl panel extension that shows each user's last-seen time and login history to admins.",
    visibility: "private",
    highlights: [
      "Laravel middleware and migrations for a login log; the paginated admin view counts logins in one subquery instead of one query per user.",
    ],
    stack: ["PHP", "Laravel", "Blade", "Blueprint"],
    links: [],
  },
];

export const games: Project[] = [
  {
    name: "Lava Escape",
    summary: "A Roblox survival game: mine, build and climb to escape the rising lava.",
    visibility: "private",
    highlights: [
      "Client/server service layout, and a procedural map generator with seeded, reproducible rounds, caves and ores.",
      "Tuned for mobile by only rendering exposed terrain. The code lives in git through Rojo.",
    ],
    stack: ["Luau", "Roblox", "Rojo"],
    links: [],
  },
  {
    name: "Dungeon Fixer",
    summary: "My first Godot game: a little dungeon janitor game made for a January 2025 game jam.",
    visibility: "private",
    highlights: [],
    stack: ["Godot 4", "GDScript"],
    links: [],
  },
];

export const skills: { group: string; items: string[] }[] = [
  { group: "Languages", items: ["Java", "TypeScript", "JavaScript", "Python", "Rust", "Luau", "PHP", "GDScript", "mcfunction"] },
  { group: "Minecraft", items: ["Fabric", "NeoForge", "Paper", "Velocity", "Datapacks", "Resource packs", "Blockbench", "packwiz"] },
  { group: "Web", items: ["Next.js", "React", "Astro", "Three.js", "Node.js", "Express", "Hono", "Tailwind", "WebSockets"] },
  { group: "Data & infra", items: ["PostgreSQL", "Drizzle", "Stripe", "Docker", "nginx", "Linux", "Cloudflare", "Pterodactyl", "GitHub Actions"] },
];
