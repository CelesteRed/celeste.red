#!/usr/bin/env node
// celeste.red live backend. Zero dependencies; Node 18+, behind nginx.
//
// Public
//   GET  /__ssr/                    server-rendered homepage (nginx proxies "/" here)
//   WS   /api/live                  live sections, Modrinth counts, who's online
//   GET  /api/health
// Auth (Discord OAuth2; one session cookie for everyone)
//   GET  /api/auth/login?flow=user|admin   state cookie + redirect to Discord
//   POST /api/auth/callback         {code, state} -> signed session cookie
//   GET  /api/auth/me
//   POST /api/auth/logout
// Accounts (signed in + same-origin)
//   GET    /api/account             Discord identity + buddy profile
//   POST   /api/account/ign         {ign} link a Minecraft account (skin fetched)
//   PUT    /api/account/messages    {messages: {click, grab, throw, land, walk, climb, idle}}
//   DELETE /api/account
// Admin (allowlisted Discord IDs + same-origin)
//   GET  /api/admin/content | PUT /api/admin/projects/:id | POST /api/admin/projects/:id/hidden
//   POST /api/admin/uploads
//   GET  /api/admin/users | POST /api/admin/users/:id {banned?, clearMessages?}
//
// Config (systemd EnvironmentFile): DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET,
// DISCORD_REDIRECT_URI (/admin), DISCORD_LOGIN_REDIRECT_URI (/login),
// ADMIN_DISCORD_IDS, SESSION_SECRET, PUBLIC_ORIGIN, HOST, PORT, plus the paths below.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, realpath, stat, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { fillPage, renderSections } from "../shared/render.mjs";
import { ContentStore } from "./content.mjs";
import { lookupPlayer, saveSkin } from "./minecraft.mjs";
import { startStats } from "./stats.mjs";
import { UserStore, cleanMessages, publicProfile } from "./users.mjs";
import { createHub } from "./ws.mjs";

const env = process.env;
const config = {
  host: env.HOST || "127.0.0.1",
  port: Number(env.PORT || 8790),
  origin: env.PUBLIC_ORIGIN || "https://celeste.red",
  clientId: env.DISCORD_CLIENT_ID || "",
  clientSecret: env.DISCORD_CLIENT_SECRET || "",
  redirectUris: {
    admin: env.DISCORD_REDIRECT_URI || "https://celeste.red/admin",
    user: env.DISCORD_LOGIN_REDIRECT_URI || "https://celeste.red/login",
  },
  admins: new Set((env.ADMIN_DISCORD_IDS || "").split(",").map((id) => id.trim()).filter(Boolean)),
  sessionSecret: env.SESSION_SECRET || "",
  discordApi: env.DISCORD_API || "https://discord.com/api",
  discordAuthorize: env.DISCORD_AUTHORIZE || "https://discord.com/oauth2/authorize",
  secureCookies: env.INSECURE_COOKIES !== "1",
  contentFile: env.CONTENT_FILE || "/var/lib/celeste-admin/content.json",
  usersFile: env.USERS_FILE || "/var/lib/celeste-admin/users.json",
  seedFile: env.SEED_FILE || "/opt/celeste-admin/content.seed.json",
  uploadDir: env.UPLOAD_DIR || "/var/lib/celeste-admin/uploads",
  skinDir: env.SKIN_DIR || "/var/lib/celeste-admin/skins",
  webRoot: env.WEB_ROOT || "/var/www/celeste.red/current",
  modrinthApi: env.MODRINTH_API || "https://api.modrinth.com/v2",
  modrinthUser: env.MODRINTH_USER || "CelesteRed",
  modrinthExtra: (env.MODRINTH_EXTRA ?? "cosmiq").split(",").map((slug) => slug.trim()).filter(Boolean),
  statsIntervalMs: Number(env.STATS_INTERVAL_MS || 60_000),
  minecraft: {
    mojangApi: env.MOJANG_API || "https://api.mojang.com",
    sessionApi: env.MOJANG_SESSION_API || "https://sessionserver.mojang.com",
    playerDbApi: env.PLAYERDB_API || "https://playerdb.co/api",
    textureOrigin: env.MINECRAFT_TEXTURE_ORIGIN || "https://textures.minecraft.net",
  },
  maxBuddies: Number(env.MAX_BUDDIES || 40),
  /** Discord sign-ins per IP per minute (raised only by the test suite). */
  loginRateLimit: Number(env.LOGIN_RATE_LIMIT || 20),
};

const SESSION_COOKIE = "cr_session";
const STATE_COOKIE = "cr_oauth_state";
const SESSION_TTL_S = 14 * 24 * 3600;
const STATE_TTL_S = 600;
const MAX_UPLOAD = 3 * 1024 * 1024;
const FLOWS = new Set(["user", "admin"]);

const missing = [];
if (!config.clientId) missing.push("DISCORD_CLIENT_ID");
if (!config.clientSecret) missing.push("DISCORD_CLIENT_SECRET");
if (config.sessionSecret.length < 32) missing.push("SESSION_SECRET (32+ chars)");
if (missing.length) console.warn(`admin-api: Discord login disabled until configured. Missing: ${missing.join(", ")}`);
if (config.admins.size === 0) console.warn("admin-api: no ADMIN_DISCORD_IDS; /admin login is disabled");

// ---------- helpers ----------

const b64url = (buffer) => Buffer.from(buffer).toString("base64url");
const sign = (value) => createHmac("sha256", config.sessionSecret).update(value).digest("base64url");

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && timingSafeEqual(left, right);
}

function makeSession(user) {
  const payload = b64url(JSON.stringify({ ...user, exp: Math.floor(Date.now() / 1000) + SESSION_TTL_S }));
  return `${payload}.${sign(payload)}`;
}

/** The signed-in Discord user, or null. Banned users are signed out everywhere. */
function readSession(token) {
  if (!token || config.sessionSecret.length < 32) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature || !safeEqual(signature, sign(payload))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof data.exp !== "number" || data.exp < Date.now() / 1000 || typeof data.id !== "string") return null;
    if (users.get(data.id)?.banned) return null;
    return data;
  } catch {
    return null;
  }
}

/** Admin rights are re-checked against the allowlist on every request. */
const isAdmin = (session) => Boolean(session && config.admins.has(session.id));

function parseCookies(header = "") {
  const cookies = {};
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index > 0) {
      try {
        cookies[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        /* ignore malformed cookie */
      }
    }
  }
  return cookies;
}

function cookie(name, value, { maxAge, path = "/", sameSite = "Lax" }) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, `Max-Age=${maxAge}`, "HttpOnly", `SameSite=${sameSite}`];
  if (config.secureCookies) parts.push("Secure");
  return parts.join("; ");
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers });
  res.end(body === undefined ? "" : JSON.stringify(body));
}

async function readBody(req, limit) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error("body too large"), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req, limit = 64 * 1024) {
  try {
    return JSON.parse((await readBody(req, limit)).toString("utf8") || "{}");
  } catch (error) {
    throw Object.assign(new Error("bad JSON"), { status: error.status || 400 });
  }
}

/** Same-origin check for state-changing requests (on top of SameSite cookies). */
const sameOrigin = (req) => req.headers.origin === config.origin;

// Fixed-window limiter per client IP.
const hits = new Map();
function rateLimited(req, bucket, max, windowMs = 60_000) {
  const key = `${bucket}:${req.headers["x-real-ip"] || req.socket.remoteAddress || "?"}`;
  const now = Date.now();
  const entry = hits.get(key);
  if (!entry || now - entry.start > windowMs) {
    hits.set(key, { start: now, count: 1 });
    return false;
  }
  entry.count += 1;
  return entry.count > max;
}
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of hits) if (now - entry.start > 60_000) hits.delete(key);
}, 60_000).unref();

// ---------- live state ----------

const store = new ContentStore({ file: config.contentFile, seedFile: config.seedFile });
await store.load();
const users = await new UserStore(config.usersFile).load();

let stats;
let hub;
let sectionsCache = null;
const sections = () => (sectionsCache ??= renderSections(store.content, { downloads: stats.downloads }));
const sectionsMessage = () => ({ type: "sections", revision: store.content.revision, sections: sections() });
const statsMessage = () => ({ type: "stats", downloads: stats.downloads });

let pageCache = null; // { key, html }
async function renderHomepage() {
  const file = join(await realpath(config.webRoot), "index.html");
  const info = await stat(file);
  const key = `${file}:${info.mtimeMs}:${store.content.revision}`;
  if (pageCache?.key !== key) {
    const template = await readFile(file, "utf8");
    pageCache = { key, html: fillPage(template, sections(), stats.downloads) };
  }
  return pageCache.html;
}

function invalidate() {
  sectionsCache = null;
  pageCache = null;
}

// ---------- presence ----------

/** Discord user id -> open WebSocket count. Only users with a buddy profile are shown. */
const online = new Map();
let lastPresence = "";

function presenceUsers() {
  return [...online.keys()]
    .map((id) => users.get(id))
    .filter((user) => user?.ign && !user.banned)
    .slice(0, config.maxBuddies)
    .map(publicProfile);
}

const presenceMessage = () => ({ type: "presence", users: presenceUsers() });

function broadcastPresence() {
  const message = presenceMessage();
  const json = JSON.stringify(message);
  if (json === lastPresence) return;
  lastPresence = json;
  hub.broadcast(message);
}

/** Tell a user's own tabs which buddy is theirs. */
function sendHello(id) {
  const pid = users.get(id)?.ign ? users.get(id).pid : null;
  for (const client of hub.clients()) if (client.userId === id) client.send(JSON.stringify({ type: "hello", you: pid }));
}

// ---------- Discord ----------

async function exchangeCode(code, redirectUri) {
  const response = await fetch(`${config.discordApi}/oauth2/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: config.clientId,
      client_secret: config.clientSecret,
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw Object.assign(new Error(`token exchange failed (${response.status})`), { status: 400 });
  const token = await response.json();
  if (!token.access_token) throw Object.assign(new Error("no access token"), { status: 400 });
  return token.access_token;
}

async function fetchUser(accessToken) {
  const response = await fetch(`${config.discordApi}/users/@me`, {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw Object.assign(new Error(`user lookup failed (${response.status})`), { status: 502 });
  const user = await response.json();
  return {
    id: String(user.id),
    username: String(user.username ?? ""),
    name: String(user.global_name || user.username || ""),
    avatar: user.avatar ? String(user.avatar) : null,
  };
}

// ---------- uploads ----------

/** Identify an image by its magic bytes; anything else is refused. */
function imageType(buffer) {
  if (buffer.length > 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpg";
  if (buffer.length > 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "webp";
  if (buffer.length > 6 && /^GIF8[79]a$/.test(buffer.toString("ascii", 0, 6))) return "gif";
  return null;
}

// ---------- route guards ----------

function requireUser(req, res, { mutate = false } = {}) {
  const session = readSession(parseCookies(req.headers.cookie)[SESSION_COOKIE]);
  if (!session) {
    send(res, 401, { error: "signed_out" });
    return null;
  }
  if (mutate && !sameOrigin(req)) {
    send(res, 403, { error: "bad_origin" });
    return null;
  }
  return session;
}

function requireAdmin(req, res, options) {
  const session = requireUser(req, res, options);
  if (!session) return null;
  if (!isAdmin(session)) {
    send(res, 403, { error: "not_admin" });
    return null;
  }
  return session;
}

function accountBody(session) {
  const user = users.get(session.id);
  return {
    user: { id: session.id, username: session.username, name: session.name, avatar: session.avatar },
    admin: isAdmin(session),
    profile: user?.ign ? { ...publicProfile(user), messages: user.messages ?? {} } : null,
  };
}

async function contentSaved(project, res) {
  invalidate();
  hub.broadcast(sectionsMessage());
  send(res, 200, { project, revision: store.content.revision });
}

function profileChanged(id) {
  broadcastPresence();
  sendHello(id);
}

// ---------- routes ----------

async function handle(req, res) {
  const url = new URL(req.url, "http://localhost");
  const cookies = parseCookies(req.headers.cookie);
  const route = `${req.method} ${url.pathname}`;

  if (route === "GET /__ssr/") {
    try {
      const html = await renderHomepage();
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(html);
    } catch (error) {
      console.error("admin-api: render failed:", error.message);
      res.writeHead(503, { "content-type": "text/plain" });
      return res.end("render unavailable");
    }
  }

  if (route === "GET /api/health") {
    return send(res, 200, { ok: true, configured: missing.length === 0, revision: store.content.revision, clients: hub.size, online: online.size });
  }

  // ----- auth -----

  if (route === "GET /api/auth/me") {
    const session = readSession(cookies[SESSION_COOKIE]);
    if (!session) return send(res, 401, { error: "signed_out" });
    const { id, username, name, avatar } = session;
    return send(res, 200, { id, username, name, avatar, admin: isAdmin(session) });
  }

  if (route === "GET /api/auth/login") {
    if (missing.length) return send(res, 503, { error: "not_configured" });
    if (rateLimited(req, "login", config.loginRateLimit)) return send(res, 429, { error: "slow_down" });
    const flow = FLOWS.has(url.searchParams.get("flow")) ? url.searchParams.get("flow") : "admin";
    if (flow === "admin" && config.admins.size === 0) return send(res, 503, { error: "not_configured" });
    const state = b64url(randomBytes(24));
    const authorize = new URL(config.discordAuthorize);
    authorize.search = new URLSearchParams({
      client_id: config.clientId,
      response_type: "code",
      redirect_uri: config.redirectUris[flow],
      scope: "identify",
      state,
      prompt: "none",
    }).toString();
    res.writeHead(302, {
      location: authorize.toString(),
      "cache-control": "no-store",
      "set-cookie": cookie(STATE_COOKIE, `${flow}.${state}`, { maxAge: STATE_TTL_S, path: "/api/auth" }),
    });
    return res.end();
  }

  if (route === "POST /api/auth/callback") {
    if (missing.length) return send(res, 503, { error: "not_configured" });
    if (!sameOrigin(req)) return send(res, 403, { error: "bad_origin" });
    if (rateLimited(req, "login", config.loginRateLimit)) return send(res, 429, { error: "slow_down" });
    const clearState = cookie(STATE_COOKIE, "", { maxAge: 0, path: "/api/auth" });
    let body;
    try {
      body = await readJson(req, 4096);
    } catch {
      return send(res, 400, { error: "bad_request" }, { "set-cookie": clearState });
    }
    const { code, state } = body ?? {};
    const [flow, expected] = String(cookies[STATE_COOKIE] ?? "").split(".");
    if (typeof code !== "string" || typeof state !== "string" || !FLOWS.has(flow) || !expected || !safeEqual(state, expected)) {
      return send(res, 400, { error: "bad_state" }, { "set-cookie": clearState });
    }
    const user = await fetchUser(await exchangeCode(code, config.redirectUris[flow]));
    if (users.get(user.id)?.banned) return send(res, 403, { error: "banned" }, { "set-cookie": clearState });
    if (flow === "admin" && !config.admins.has(user.id)) {
      console.warn(`admin-api: refused admin login for Discord user ${user.id}`);
      return send(res, 403, { error: "not_admin", id: user.id }, { "set-cookie": clearState });
    }
    const session = { id: user.id, username: user.username, name: user.name, avatar: user.avatar };
    return send(res, 200, { ...accountBody(session), flow }, {
      "set-cookie": [clearState, cookie(SESSION_COOKIE, makeSession(session), { maxAge: SESSION_TTL_S })],
    });
  }

  if (route === "POST /api/auth/logout") {
    if (!sameOrigin(req)) return send(res, 403, { error: "bad_origin" });
    return send(res, 200, { ok: true }, { "set-cookie": cookie(SESSION_COOKIE, "", { maxAge: 0 }) });
  }

  // ----- accounts -----

  if (route === "GET /api/account") {
    const session = requireUser(req, res);
    if (!session) return;
    return send(res, 200, accountBody(session));
  }

  if (route === "POST /api/account/ign") {
    const session = requireUser(req, res, { mutate: true });
    if (!session) return;
    if (rateLimited(req, "ign", 10)) return send(res, 429, { error: "Too many tries. Wait a minute." });
    const { ign } = await readJson(req, 1024);
    const player = await lookupPlayer(String(ign ?? "").trim(), config.minecraft);
    const owner = users.byUuid(player.uuid);
    if (owner && owner.id !== session.id) return send(res, 409, { error: `${player.name} is already linked to another account` });
    const skinHash = await saveSkin(player, config.skinDir, config.minecraft);
    await users.update(session.id, (user) => ({
      ...user,
      discordName: session.username,
      ign: player.name,
      uuid: player.uuid,
      model: player.model,
      skinHash,
    }));
    profileChanged(session.id);
    return send(res, 200, accountBody(session));
  }

  if (route === "PUT /api/account/messages") {
    const session = requireUser(req, res, { mutate: true });
    if (!session) return;
    if (rateLimited(req, "messages", 30)) return send(res, 429, { error: "Too many saves. Wait a minute." });
    if (!users.get(session.id)?.ign) return send(res, 409, { error: "Pick your Minecraft name first" });
    const { messages } = await readJson(req, 8192);
    const clean = cleanMessages(messages);
    await users.update(session.id, (user) => ({ ...user, messages: clean }));
    profileChanged(session.id);
    return send(res, 200, accountBody(session));
  }

  if (route === "DELETE /api/account") {
    const session = requireUser(req, res, { mutate: true });
    if (!session) return;
    const user = users.get(session.id);
    if (user?.banned) return send(res, 403, { error: "banned" });
    if (user) {
      await users.update(session.id, () => null);
      if (user.uuid) await unlink(join(config.skinDir, `${user.uuid}.png`)).catch(() => {});
    }
    profileChanged(session.id);
    return send(res, 200, { ok: true }, { "set-cookie": cookie(SESSION_COOKIE, "", { maxAge: 0 }) });
  }

  // ----- admin: content -----

  if (route === "GET /api/admin/content") {
    if (!requireAdmin(req, res)) return;
    return send(res, 200, { content: store.content, downloads: stats.downloads });
  }

  const projectRoute = url.pathname.match(/^\/api\/admin\/projects\/([a-z0-9-]{1,64})(\/hidden)?$/);
  if (projectRoute && (req.method === "PUT" || req.method === "POST")) {
    if (!requireAdmin(req, res, { mutate: true })) return;
    if (rateLimited(req, "admin", 120)) return send(res, 429, { error: "slow_down" });
    const [, id, hiddenOnly] = projectRoute;
    const body = await readJson(req);
    if (hiddenOnly && req.method === "POST") {
      if (typeof body.hidden !== "boolean") return send(res, 400, { error: "hidden must be true or false" });
      return contentSaved(await store.updateProject(id, (project) => ({ ...project, hidden: body.hidden })), res);
    }
    if (!hiddenOnly && req.method === "PUT") {
      return contentSaved(await store.updateProject(id, () => body), res);
    }
  }

  if (route === "POST /api/admin/uploads") {
    if (!requireAdmin(req, res, { mutate: true })) return;
    if (rateLimited(req, "upload", 30)) return send(res, 429, { error: "slow_down" });
    const data = await readBody(req, MAX_UPLOAD);
    const type = imageType(data);
    if (!type) return send(res, 415, { error: "Upload a PNG, JPEG, WebP or GIF image" });
    await mkdir(config.uploadDir, { recursive: true });
    const name = `${randomBytes(12).toString("hex")}.${type}`;
    await writeFile(join(config.uploadDir, name), data, { mode: 0o644, flag: "wx" });
    return send(res, 200, { url: `/uploads/${name}` });
  }

  // ----- admin: visitors -----

  if (route === "GET /api/admin/users") {
    if (!requireAdmin(req, res)) return;
    const list = users
      .list()
      .map((user) => ({
        id: user.id,
        discordName: user.discordName ?? "",
        ign: user.ign ?? "",
        banned: Boolean(user.banned),
        messages: user.messages ?? {},
        online: online.has(user.id),
        createdAt: user.createdAt,
      }))
      .sort((a, b) => Number(b.online) - Number(a.online) || String(b.createdAt).localeCompare(String(a.createdAt)));
    return send(res, 200, { users: list });
  }

  const userRoute = url.pathname.match(/^\/api\/admin\/users\/(\d{5,25})$/);
  if (userRoute && req.method === "POST") {
    if (!requireAdmin(req, res, { mutate: true })) return;
    const [, id] = userRoute;
    if (!users.get(id)) return send(res, 404, { error: "not_found" });
    const body = await readJson(req, 1024);
    await users.update(id, (user) => ({
      ...user,
      banned: typeof body.banned === "boolean" ? body.banned : user.banned,
      messages: body.clearMessages ? {} : user.messages,
    }));
    profileChanged(id);
    if (users.get(id).banned) {
      for (const client of hub.clients()) if (client.userId === id) client.close(4003);
    }
    return send(res, 200, { ok: true });
  }

  return send(res, 404, { error: "not_found" });
}

const server = createServer((req, res) => {
  handle(req, res).catch((error) => {
    const status = error.status || 500;
    if (status >= 500) console.error("admin-api:", error.message);
    if (!res.headersSent) send(res, status, { error: status === 500 ? "server_error" : error.message });
    else res.end();
  });
});
server.requestTimeout = 30_000;
server.headersTimeout = 10_000;

hub = createHub(server, {
  path: "/api/live",
  origin: config.origin,
  onConnect(client, req) {
    const session = readSession(parseCookies(req.headers.cookie)[SESSION_COOKIE]);
    client.userId = session?.id ?? null;
    client.send(JSON.stringify(sectionsMessage()));
    client.send(JSON.stringify(statsMessage()));
    if (client.userId) {
      online.set(client.userId, (online.get(client.userId) ?? 0) + 1);
      client.send(JSON.stringify({ type: "hello", you: users.get(client.userId)?.ign ? users.get(client.userId).pid : null }));
    }
    client.send(JSON.stringify(presenceMessage()));
    broadcastPresence();
  },
  onDisconnect(client) {
    if (!client.userId) return;
    const count = (online.get(client.userId) ?? 1) - 1;
    if (count > 0) online.set(client.userId, count);
    else online.delete(client.userId);
    broadcastPresence();
  },
});

stats = startStats({
  api: config.modrinthApi,
  user: config.modrinthUser,
  extra: config.modrinthExtra,
  intervalMs: config.statsIntervalMs,
  initial: store.seedDownloads,
  onChange() {
    invalidate();
    hub.broadcast(statsMessage());
  },
});

server.listen(config.port, config.host, () => {
  console.log(`admin-api listening on ${config.host}:${config.port} (content revision ${store.content.revision}, ${users.list().length} accounts)`);
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    hub.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  });
}
