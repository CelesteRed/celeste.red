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
};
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
      WEB_ROOT: webRoot,
      INSECURE_COOKIES: "1",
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

async function login(code = "admin") {
  const start = await fetch(url("/api/auth/login"), { redirect: "manual" });
  const state = cookieValue(start, "cr_oauth_state");
  const response = await fetch(url("/api/auth/callback"), {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, cookie: `cr_oauth_state=${state}` },
    body: JSON.stringify({ code, state }),
  });
  return { response, state, start, session: cookieValue(response, "cr_admin") };
}

let adminSession;
async function admin(path, { method = "GET", body, origin = ORIGIN, type = "application/json", session } = {}) {
  adminSession ??= (await login()).session;
  const headers = { cookie: `cr_admin=${session ?? adminSession}`, origin };
  if (body !== undefined) headers["content-type"] = type;
  return fetch(url(path), { method, headers, body: body === undefined ? undefined : type === "application/json" ? JSON.stringify(body) : body });
}

/** WebSocket client that records messages and can wait for the next one of a type. */
function live({ origin = ORIGIN } = {}) {
  const socket = new WebSocket(`ws://127.0.0.1:${API_PORT}/api/live`, { headers: { origin } });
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

test("login redirects to Discord with the app's client, redirect URI and a state", async () => {
  const response = await fetch(url("/api/auth/login"), { redirect: "manual" });
  assert.equal(response.status, 302);
  const location = new URL(response.headers.get("location"));
  assert.equal(location.origin + location.pathname, "https://discord.com/oauth2/authorize");
  assert.equal(location.searchParams.get("client_id"), "1575762632529420370");
  assert.equal(location.searchParams.get("redirect_uri"), "https://celeste.red/admin");
  assert.equal(location.searchParams.get("scope"), "identify");
  assert.equal(location.searchParams.get("state"), cookieValue(response, "cr_oauth_state"));
});

test("callback rejects a forged state and cross-origin requests", async () => {
  const start = await fetch(url("/api/auth/login"), { redirect: "manual" });
  const state = cookieValue(start, "cr_oauth_state");
  const forged = await fetch(url("/api/auth/callback"), {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, cookie: `cr_oauth_state=${state}` },
    body: JSON.stringify({ code: "admin", state: "forged" }),
  });
  assert.equal(forged.status, 400);
  const crossOrigin = await fetch(url("/api/auth/callback"), {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://evil.example", cookie: `cr_oauth_state=${state}` },
    body: JSON.stringify({ code: "admin", state }),
  });
  assert.equal(crossOrigin.status, 403);
});

test("a non-admin Discord account is refused and gets no session", async () => {
  const { response, session } = await login("stranger");
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "not_admin", id: OTHER_ID });
  assert.equal(session, null);
});

test("the admin signs in; tampered cookies are rejected", async () => {
  const { response, session } = await login();
  assert.equal(response.status, 200);
  assert.equal(lastTokenRequest.get("redirect_uri"), "https://celeste.red/admin");
  const me = await fetch(url("/api/auth/me"), { headers: { cookie: `cr_admin=${session}` } });
  assert.deepEqual(await me.json(), { id: ADMIN_ID, username: "celestered", name: "Celeste", avatar: "abc" });
  const [payload, signature] = session.split(".");
  const forged = Buffer.from(JSON.stringify({ id: ADMIN_ID, exp: 9999999999 })).toString("base64url");
  for (const bad of [`${forged}.${signature}`, `${payload}.AAAA`, "garbage"]) {
    assert.equal((await fetch(url("/api/auth/me"), { headers: { cookie: `cr_admin=${bad}` } })).status, 401);
  }
});

test("logout clears the session cookie", async () => {
  const response = await fetch(url("/api/auth/logout"), { method: "POST", headers: { origin: ORIGIN } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("set-cookie"), /cr_admin=;.*Max-Age=0/);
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
