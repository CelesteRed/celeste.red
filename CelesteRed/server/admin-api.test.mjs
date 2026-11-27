// End-to-end tests for the live backend against fake Discord and Modrinth APIs.
// Run: npm test   (Node 22+ for the built-in WebSocket client)

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { liveMarkers } from "../shared/render.mjs";

const API_PORT = 18790;
const FAKE_PORT = 18799;
const ORIGIN = `http://127.0.0.1:${API_PORT}`;
const ADMIN_ID = "111111111111111111";
const OTHER_ID = "222222222222222222";
const THIRD_ID = "333333333333333333";

// ---------- fixtures ----------

const dir = mkdtempSync(join(tmpdir(), "celeste-admin-test-"));
const webRoot = join(dir, "web");
const project = (id, overrides = {}) => ({
  id,
  name: id,
  summary: `${id} summary`,
  visibility: "public",
  live: false,
  hidden: false,
  icon: null,
  note: "",
  highlights: ["one", "two", "three"],
  stack: ["Java"],
  links: [],
  banner: null,
  ...overrides,
});
const seed = {
  content: {
    version: 1,
    revision: 0,
    updatedAt: "1970-01-01T00:00:00.000Z",
    sections: [
      { id: "cosmiq", projects: [project("cosmiq", { summary: "Modpack {{downloads:celeste-create-hell}} downloads" })] },
      { id: "web", projects: [project("visible-site"), project("secret-site", { hidden: true, name: "Secret Site" })] },
    ],
  },
  downloads: { "celeste-create-hell": 100, cosmiq: 50 },
};
writeFileSync(join(dir, "seed.json"), JSON.stringify(seed));
const sectionIds = ["cosmiq", "minecraft", "web", "hosting", "games"];
const template = `<!doctype html><html><body>${sectionIds.map((id) => `<div data-live-section="${id}">${liveMarkers(id, "STALE")}</div>`).join("")}<span class="dl-live" data-dl="celeste-create-hell">0</span><span class="dl-live" data-dl-total>0</span></body></html>`;
await import("node:fs/promises").then(({ mkdir }) => mkdir(webRoot, { recursive: true }));
writeFileSync(join(webRoot, "index.html"), template);

// ---------- fake Discord + Modrinth ----------

const tokens = { admin: "tok-admin", stranger: "tok-stranger" };
const users = {
  "tok-admin": { id: ADMIN_ID, username: "celestered", global_name: "Celeste", avatar: "abc" },
  "tok-stranger": { id: OTHER_ID, username: "someone", global_name: null, avatar: null },
  "tok-third": { id: THIRD_ID, username: "third", global_name: "Third", avatar: null },
};
tokens.third = "tok-third";
// Fake Mojang: Steve has a custom skin (served by the fake texture server), Notch has none.
const players = {
  steve: { id: "8667ba71b85a4004af54457a9734eed7", name: "Steve", skin: "aa11bb22cc33dd44ee55" },
  notch: { id: "069a79f444e94726a5befca90e38aaf5", name: "Notch", skin: null },
};
const skinPng = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]),
  Buffer.from("IHDR"),
  Buffer.from([0, 0, 0, 64, 0, 0, 0, 64, 8, 6, 0, 0, 0]),
  Buffer.alloc(64),
]);
let modpackDownloads = 1574;
let lastTokenRequest = null;
const fake = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks).toString();
  res.setHeader("content-type", "application/json");
  if (req.url === "/discord/oauth2/token" && req.method === "POST") {
    lastTokenRequest = new URLSearchParams(body);
    const token = tokens[lastTokenRequest.get("code")];
    if (!token || lastTokenRequest.get("client_secret") !== "test-secret-value-123") {
      res.statusCode = 400;
      return res.end(JSON.stringify({ error: "invalid_grant" }));
    }
    return res.end(JSON.stringify({ access_token: token, token_type: "Bearer" }));
  }
  if (req.url === "/discord/users/@me") {
    const user = users[(req.headers.authorization || "").replace("Bearer ", "")];
    res.statusCode = user ? 200 : 401;
    return res.end(JSON.stringify(user ?? {}));
  }
  if (req.url === "/modrinth/user/CelesteRed/projects") return res.end(JSON.stringify([{ slug: "celeste-create-hell", downloads: modpackDownloads }]));
  if (req.url.startsWith("/modrinth/projects?ids=")) return res.end(JSON.stringify([{ slug: "cosmiq", downloads: 781 }]));
  const profile = req.url.match(/^\/mojang\/users\/profiles\/minecraft\/(\w+)$/);
  if (profile) {
    const player = players[profile[1].toLowerCase()];
    res.statusCode = player ? 200 : 404;
    return res.end(JSON.stringify(player ? { id: player.id, name: player.name } : {}));
  }
  const session = req.url.match(/^\/session\/session\/minecraft\/profile\/(\w+)$/);
  if (session) {
    const player = Object.values(players).find((candidate) => candidate.id === session[1]);
    const textures = player?.skin ? { SKIN: { url: `http://textures.minecraft.net/texture/${player.skin}`, metadata: { model: "slim" } } } : {};
    const value = Buffer.from(JSON.stringify({ textures })).toString("base64");
    return res.end(JSON.stringify({ id: player.id, name: player.name, properties: [{ name: "textures", value }] }));
  }
  if (req.url.startsWith("/textures/texture/")) {
    res.setHeader("content-type", "image/png");
    return res.end(skinPng);
  }
  res.statusCode = 404;
  res.end("{}");
});

let api;
let logs = "";

before(async () => {
  await new Promise((resolve) => fake.listen(FAKE_PORT, "127.0.0.1", resolve));
  api = spawn(process.execPath, [new URL("./admin-api.mjs", import.meta.url).pathname], {
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(API_PORT),
      PUBLIC_ORIGIN: ORIGIN,
      DISCORD_CLIENT_ID: "1575762632529420370",
      DISCORD_CLIENT_SECRET: "test-secret-value-123",
      DISCORD_REDIRECT_URI: "https://celeste.red/admin",
      ADMIN_DISCORD_IDS: ADMIN_ID,
      SESSION_SECRET: "x".repeat(64),
      DISCORD_API: `http://127.0.0.1:${FAKE_PORT}/discord`,
      MODRINTH_API: `http://127.0.0.1:${FAKE_PORT}/modrinth`,
      STATS_INTERVAL_MS: "300",
      CONTENT_FILE: join(dir, "state", "content.json"),
      SEED_FILE: join(dir, "seed.json"),
      UPLOAD_DIR: join(dir, "state", "uploads"),
      USERS_FILE: join(dir, "state", "users.json"),
      SKIN_DIR: join(dir, "state", "skins"),
      MOJANG_API: `http://127.0.0.1:${FAKE_PORT}/mojang`,
      MOJANG_SESSION_API: `http://127.0.0.1:${FAKE_PORT}/session`,
      PLAYERDB_API: `http://127.0.0.1:${FAKE_PORT}/playerdb`,
      MINECRAFT_TEXTURE_ORIGIN: `http://127.0.0.1:${FAKE_PORT}/textures`,
      WEB_ROOT: webRoot,
      INSECURE_COOKIES: "1",
      LOGIN_RATE_LIMIT: "1000",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  api.stderr.on("data", (chunk) => (logs += chunk));
  await new Promise((resolve, reject) => {
    api.stdout.on("data", (chunk) => String(chunk).includes("listening") && resolve());
    api.on("exit", (code) => reject(new Error(`admin-api exited (${code}): ${logs}`)));
  });
});

after(() => {
  api?.kill();
  fake.close();
});

// ---------- helpers ----------

const url = (path) => `${ORIGIN}${path}`;
const cookieValue = (response, name) => {
  for (const line of response.headers.getSetCookie()) {
    const match = line.match(new RegExp(`^${name}=([^;]*)`));
    if (match) return decodeURIComponent(match[1]);
  }
  return null;
};

async function login(code = "admin", flow = "admin") {
  const start = await fetch(url(`/api/auth/login?flow=${flow}`), { redirect: "manual" });
  const state = new URL(start.headers.get("location")).searchParams.get("state");
  const stateCookie = cookieValue(start, "cr_oauth_state");
  const response = await fetch(url("/api/auth/callback"), {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, cookie: `cr_oauth_state=${stateCookie}` },
    body: JSON.stringify({ code, state }),
  });
  return { response, state, stateCookie, start, session: cookieValue(response, "cr_session") };
}

let adminSession;
async function admin(path, { method = "GET", body, origin = ORIGIN, type = "application/json", session } = {}) {
  adminSession ??= (await login()).session;
  const headers = { cookie: `cr_session=${session ?? adminSession}`, origin };
  if (body !== undefined) headers["content-type"] = type;
  return fetch(url(path), { method, headers, body: body === undefined ? undefined : type === "application/json" ? JSON.stringify(body) : body });
}

/** Same as admin(), for any signed-in visitor. */
const as = (session, path, options = {}) => admin(path, { ...options, session });

/** WebSocket client that records messages and can wait for the next one of a type. */
function live({ origin = ORIGIN, session } = {}) {
  const headers = { origin };
  if (session) headers.cookie = `cr_session=${session}`;
  const socket = new WebSocket(`ws://127.0.0.1:${API_PORT}/api/live`, { headers });
  const messages = [];
  const waiters = [];
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    messages.push(message);
    for (const waiter of [...waiters]) {
      if (waiter.match(message)) {
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve(message);
      }
    }
  };
  const next = (match, timeoutMs = 3000) =>
    new Promise((resolve, reject) => {
      const found = messages.find((message) => match(message) && !message.seen);
      if (found) {
        found.seen = true;
        return resolve(found);
      }
      waiters.push({ match, resolve: (message) => ((message.seen = true), resolve(message)) });
      setTimeout(() => reject(new Error("timed out waiting for message")), timeoutMs);
    });
  const opened = new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error("websocket failed"));
  });
  return { socket, messages, next, opened };
}

const ssr = () => fetch(url("/__ssr/")).then((response) => response.text());

// ---------- auth ----------

test("login redirects to Discord with the right redirect URI per flow, and a state", async () => {
  for (const [flow, redirect] of [["admin", "https://celeste.red/admin"], ["user", "https://celeste.red/login"]]) {
    const response = await fetch(url(`/api/auth/login?flow=${flow}`), { redirect: "manual" });
    assert.equal(response.status, 302);
    const location = new URL(response.headers.get("location"));
    assert.equal(location.origin + location.pathname, "https://discord.com/oauth2/authorize");
    assert.equal(location.searchParams.get("client_id"), "1575762632529420370");
    assert.equal(location.searchParams.get("redirect_uri"), redirect);
    assert.equal(location.searchParams.get("scope"), "identify");
    assert.equal(cookieValue(response, "cr_oauth_state"), `${flow}.${location.searchParams.get("state")}`);
  }
});

test("callback rejects a forged state and cross-origin requests", async () => {
  const start = await fetch(url("/api/auth/login"), { redirect: "manual" });
  const state = new URL(start.headers.get("location")).searchParams.get("state");
  const stateCookie = cookieValue(start, "cr_oauth_state");
  const forged = await fetch(url("/api/auth/callback"), {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, cookie: `cr_oauth_state=${stateCookie}` },
    body: JSON.stringify({ code: "admin", state: "forged" }),
  });
  assert.equal(forged.status, 400);
  const crossOrigin = await fetch(url("/api/auth/callback"), {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://evil.example", cookie: `cr_oauth_state=${stateCookie}` },
    body: JSON.stringify({ code: "admin", state }),
  });
  assert.equal(crossOrigin.status, 403);
});

test("the admin flow refuses non-admins; the user flow signs anyone in", async () => {
  const refused = await login("stranger", "admin");
  assert.equal(refused.response.status, 403);
  assert.deepEqual(await refused.response.json(), { error: "not_admin", id: OTHER_ID });
  assert.equal(refused.session, null);

  const visitor = await login("stranger", "user");
  assert.equal(visitor.response.status, 200);
  assert.equal(lastTokenRequest.get("redirect_uri"), "https://celeste.red/login");
  const body = await visitor.response.json();
  assert.equal(body.admin, false);
  assert.equal(body.profile, null);
  assert.ok(visitor.session);
  // A visitor session has no admin rights.
  assert.equal((await as(visitor.session, "/api/admin/content")).status, 403);
  assert.equal((await as(visitor.session, "/api/admin/users")).status, 403);
});

test("the admin signs in; tampered cookies are rejected", async () => {
  const { response, session } = await login();
  assert.equal(response.status, 200);
  assert.equal(lastTokenRequest.get("redirect_uri"), "https://celeste.red/admin");
  const me = await fetch(url("/api/auth/me"), { headers: { cookie: `cr_session=${session}` } });
  assert.deepEqual(await me.json(), { id: ADMIN_ID, username: "celestered", name: "Celeste", avatar: "abc", admin: true });
  const [payload, signature] = session.split(".");
  const forged = Buffer.from(JSON.stringify({ id: ADMIN_ID, exp: 9999999999 })).toString("base64url");
  for (const bad of [`${forged}.${signature}`, `${payload}.AAAA`, "garbage"]) {
    assert.equal((await fetch(url("/api/auth/me"), { headers: { cookie: `cr_session=${bad}` } })).status, 401);
  }
});

test("logout clears the session cookie", async () => {
  const response = await fetch(url("/api/auth/logout"), { method: "POST", headers: { origin: ORIGIN } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("set-cookie"), /cr_session=;.*Max-Age=0/);
});

// ---------- rendering + live ----------

test("the homepage is server-rendered from live content without hidden projects", async () => {
  const html = await ssr();
  assert.doesNotMatch(html, /STALE/);
  assert.match(html, /data-project="visible-site"/);
  assert.doesNotMatch(html, /secret-site|Secret Site/);
  assert.match(html, /<!--live:minecraft--><!--\/live:minecraft-->/);
});

test("WebSocket: rejects other origins, sends sections and stats on connect", async () => {
  const evil = new WebSocket(`ws://127.0.0.1:${API_PORT}/api/live`, { headers: { origin: "https://evil.example" } });
  await new Promise((resolve) => (evil.onerror = evil.onclose = resolve));
  assert.notEqual(evil.readyState, WebSocket.OPEN);

  const client = live();
  await client.opened;
  const sections = await client.next((message) => message.type === "sections");
  assert.match(sections.sections.web, /visible-site/);
  assert.doesNotMatch(JSON.stringify(sections), /secret-site/);
  const stats = await client.next((message) => message.type === "stats");
  assert.equal(typeof stats.downloads["celeste-create-hell"], "number");
  client.socket.close();
});

test("Modrinth download changes are pushed live and rendered", async () => {
  const client = live();
  await client.opened;
  modpackDownloads = 2600;
  const stats = await client.next((message) => message.type === "stats" && message.downloads["celeste-create-hell"] === 2600);
  assert.equal(stats.downloads.cosmiq, 781);
  const html = await ssr();
  assert.match(html, /<span class="dl-live" data-dl="celeste-create-hell">2.6k<\/span>/);
  assert.match(html, /data-dl-total>3.4k</);
  client.socket.close();
});

// ---------- admin ----------

test("admin endpoints need a session and same-origin writes", async () => {
  assert.equal((await fetch(url("/api/admin/content"))).status, 401);
  const content = await admin("/api/admin/content");
  assert.equal(content.status, 200);
  const body = await content.json();
  assert.ok(body.content.sections.find((section) => section.id === "web").projects.some((p) => p.id === "secret-site"));
  const crossOrigin = await admin("/api/admin/projects/visible-site/hidden", { method: "POST", body: { hidden: true }, origin: "https://evil.example" });
  assert.equal(crossOrigin.status, 403);
});

test("editing a project validates input, saves, and pushes to visitors live", async () => {
  const client = live();
  await client.opened;
  await client.next((message) => message.type === "sections");

  const bad = await admin("/api/admin/projects/visible-site", { method: "PUT", body: project("visible-site", { links: [{ label: "x", href: "javascript:alert(1)" }] }) });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /Link 1 URL/);
  const tooMany = await admin("/api/admin/projects/visible-site", { method: "PUT", body: project("visible-site", { highlights: ["1", "2", "3", "4"] }) });
  assert.equal(tooMany.status, 400);

  const edited = project("visible-site", {
    name: "Visible Site",
    highlights: ["**Bold** point", "Second with [a link](https://example.com)", "{{downloads:cosmiq}} downloads"],
    banner: { kicker: "Featured", title: "Big *news*", cta: "Visit", url: "https://example.com", image: "", accent: "#ff0000" },
    unknownField: "dropped",
  });
  const response = await admin("/api/admin/projects/visible-site", { method: "PUT", body: edited });
  assert.equal(response.status, 200);
  const saved = await response.json();
  assert.equal(saved.project.unknownField, undefined);
  assert.equal(saved.revision, 1);

  const pushed = await client.next((message) => message.type === "sections" && message.revision === 1);
  assert.match(pushed.sections.web, /<strong>Bold<\/strong> point/);
  assert.match(pushed.sections.web, /<a href="https:\/\/example.com" rel="noopener" target="_blank">a link<\/a>/);
  assert.match(pushed.sections.web, /class="banner"[^>]*--banner-accent: #ff0000/);
  assert.match(await ssr(), /Big <em>news<\/em>/);

  const stored = JSON.parse(readFileSync(join(dir, "state", "content.json"), "utf8"));
  assert.equal(stored.revision, 1);
  client.socket.close();
});

test("hiding and revealing a project updates the site live", async () => {
  const client = live();
  await client.opened;
  const hide = await admin("/api/admin/projects/visible-site/hidden", { method: "POST", body: { hidden: true } });
  assert.equal(hide.status, 200);
  const hidden = await client.next((message) => message.type === "sections" && !message.sections.web.includes("visible-site"));
  assert.equal(hidden.sections.web, "");
  assert.doesNotMatch(await ssr(), /visible-site/);

  const reveal = await admin("/api/admin/projects/secret-site/hidden", { method: "POST", body: { hidden: false } });
  assert.equal(reveal.status, 200);
  await client.next((message) => message.type === "sections" && message.sections.web.includes("secret-site"));
  assert.match(await ssr(), /Secret Site/);
  assert.equal((await admin("/api/admin/projects/nope/hidden", { method: "POST", body: { hidden: true } })).status, 404);
  client.socket.close();
});

test("uploads accept real images only and banners can use them", async () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
  const ok = await admin("/api/admin/uploads", { method: "POST", body: png, type: "image/png" });
  assert.equal(ok.status, 200);
  const { url: imageUrl } = await ok.json();
  assert.match(imageUrl, /^\/uploads\/[0-9a-f]{24}\.png$/);
  assert.ok(existsSync(join(dir, "state", "uploads", imageUrl.split("/").pop())));

  const html = await admin("/api/admin/uploads", { method: "POST", body: Buffer.from("<script>alert(1)</script>"), type: "image/png" });
  assert.equal(html.status, 415);
  const big = await admin("/api/admin/uploads", { method: "POST", body: Buffer.alloc(3 * 1024 * 1024 + 10), type: "image/png" });
  assert.equal(big.status, 413);

  const withImage = await admin("/api/admin/projects/secret-site", {
    method: "PUT",
    body: project("secret-site", { name: "Secret Site", banner: { kicker: "", title: "Pic", cta: "", url: "", image: imageUrl, accent: "#123456" } }),
  });
  assert.equal(withImage.status, 200);
  assert.match(await ssr(), new RegExp(`--banner-image: url\\(&#39;${imageUrl.replace(/[./]/g, "\\$&")}&#39;\\)`));
  const external = await admin("/api/admin/projects/secret-site", {
    method: "PUT",
    body: project("secret-site", { banner: { title: "x", image: "https://evil.example/a.png" } }),
  });
  assert.equal(external.status, 400);
});

// ---------- visitor accounts + presence ----------

test("visitors link a Minecraft name; skins are fetched, names are unique", async () => {
  const { session } = await login("stranger", "user");
  const before = await (await as(session, "/api/account")).json();
  assert.equal(before.profile, null);

  const invalid = await as(session, "/api/account/ign", { method: "POST", body: { ign: "no spaces!" } });
  assert.equal(invalid.status, 400);
  const unknown = await as(session, "/api/account/ign", { method: "POST", body: { ign: "nobody_here" } });
  assert.equal(unknown.status, 404);
  const crossOrigin = await as(session, "/api/account/ign", { method: "POST", body: { ign: "steve" }, origin: "https://evil.example" });
  assert.equal(crossOrigin.status, 403);

  const linked = await as(session, "/api/account/ign", { method: "POST", body: { ign: "steve" } });
  assert.equal(linked.status, 200);
  const { profile } = await linked.json();
  assert.equal(profile.ign, "Steve");
  assert.equal(profile.model, "slim");
  assert.match(profile.skin, /^\/skins\/8667ba71b85a4004af54457a9734eed7\.png\?v=[0-9a-f]{10}$/);
  assert.ok(existsSync(join(dir, "state", "skins", "8667ba71b85a4004af54457a9734eed7.png")));
  assert.equal(profile.id, undefined, "no Discord id in the public profile");

  const third = (await login("third", "user")).session;
  const taken = await as(third, "/api/account/ign", { method: "POST", body: { ign: "Steve" } });
  assert.equal(taken.status, 409);
  const noSkin = await as(third, "/api/account/ign", { method: "POST", body: { ign: "Notch" } });
  assert.equal((await noSkin.json()).profile.skin, null);
});

test("buddy messages are plain text, length-checked, and limited to known states", async () => {
  const { session } = await login("stranger", "user");
  const tooLong = await as(session, "/api/account/messages", { method: "PUT", body: { messages: { click: "x".repeat(81) } } });
  assert.equal(tooLong.status, 400);
  const saved = await as(session, "/api/account/messages", {
    method: "PUT",
    body: { messages: { click: "  hi\u0000 <b>there</b>\n\n friend ", throw: "wheee", unknown: "dropped", walk: "" } },
  });
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).profile.messages, { click: "hi <b>there</b> friend", throw: "wheee" });
});

test("presence: only signed-in visitors with a buddy who are online right now", async () => {
  const stranger = (await login("stranger", "user")).session;
  const watcher = live();
  await watcher.opened;
  const initial = await watcher.next((message) => message.type === "presence");
  assert.ok(!initial.users.some((user) => user.ign === "Steve"), "offline users are not shown");

  const steveTab = live({ session: stranger });
  await steveTab.opened;
  const hello = await steveTab.next((message) => message.type === "hello");
  const joined = await watcher.next((message) => message.type === "presence" && message.users.some((user) => user.ign === "Steve"));
  const steve = joined.users.find((user) => user.ign === "Steve");
  assert.equal(hello.you, steve.pid);
  assert.deepEqual(Object.keys(steve).sort(), ["ign", "messages", "model", "pid", "skin"]);
  assert.equal(steve.messages.throw, "wheee");

  // Editing messages updates everyone live.
  await as(stranger, "/api/account/messages", { method: "PUT", body: { messages: { click: "updated!" } } });
  await watcher.next((message) => message.type === "presence" && message.users.find((user) => user.ign === "Steve")?.messages.click === "updated!");

  steveTab.socket.close();
  await watcher.next((message) => message.type === "presence" && !message.users.some((user) => user.ign === "Steve"));
  watcher.socket.close();
});

test("admins can ban and clear visitors; banned visitors vanish and can't sign in", async () => {
  const stranger = (await login("stranger", "user")).session;
  const list = await (await admin("/api/admin/users")).json();
  const entry = list.users.find((user) => user.id === OTHER_ID);
  assert.equal(entry.ign, "Steve");

  const watcher = live();
  await watcher.opened;
  const steveTab = live({ session: stranger });
  await steveTab.opened;
  await watcher.next((message) => message.type === "presence" && message.users.some((user) => user.ign === "Steve"));

  assert.equal((await admin(`/api/admin/users/${OTHER_ID}`, { method: "POST", body: { clearMessages: true } })).status, 200);
  await watcher.next((message) => message.type === "presence" && Object.keys(message.users.find((user) => user.ign === "Steve")?.messages ?? { x: 1 }).length === 0);

  assert.equal((await admin(`/api/admin/users/${OTHER_ID}`, { method: "POST", body: { banned: true } })).status, 200);
  await watcher.next((message) => message.type === "presence" && !message.users.some((user) => user.ign === "Steve"));
  await new Promise((resolve) => (steveTab.socket.readyState === WebSocket.CLOSED ? resolve() : (steveTab.socket.onclose = resolve)));
  assert.equal((await as(stranger, "/api/account")).status, 401, "existing session stops working");
  const relogin = await login("stranger", "user");
  assert.equal(relogin.response.status, 403);
  assert.equal((await relogin.response.json()).error, "banned");

  await admin(`/api/admin/users/${OTHER_ID}`, { method: "POST", body: { banned: false } });
  assert.equal((await login("stranger", "user")).response.status, 200);
  watcher.socket.close();
});

test("visitors can delete their account", async () => {
  const third = (await login("third", "user")).session;
  const deleted = await as(third, "/api/account", { method: "DELETE" });
  assert.equal(deleted.status, 200);
  assert.match(deleted.headers.get("set-cookie"), /cr_session=;.*Max-Age=0/);
  const list = await (await admin("/api/admin/users")).json();
  assert.ok(!list.users.some((user) => user.id === THIRD_ID));
});
