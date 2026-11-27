#!/usr/bin/env node
// celeste.red admin API: Discord OAuth2 login for /admin.
// Zero dependencies; runs on Node 18+ behind nginx (location /api/).
//
//   GET  /api/auth/login     -> sets a state cookie, redirects to Discord
//   POST /api/auth/callback  -> {code, state}: exchanges the code, checks the
//                               allowlist, sets a signed session cookie
//   GET  /api/auth/me        -> the signed-in admin, or 401
//   POST /api/auth/logout    -> clears the session
//
// Config comes from the environment (systemd EnvironmentFile):
//   DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, DISCORD_REDIRECT_URI,
//   ADMIN_DISCORD_IDS (comma-separated user IDs), SESSION_SECRET,
//   PUBLIC_ORIGIN (default https://celeste.red), HOST, PORT.
// The Discord access token is used once to read the user and then dropped.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";

const env = process.env;
const config = {
  host: env.HOST || "127.0.0.1",
  port: Number(env.PORT || 8790),
  origin: env.PUBLIC_ORIGIN || "https://celeste.red",
  clientId: env.DISCORD_CLIENT_ID || "",
  clientSecret: env.DISCORD_CLIENT_SECRET || "",
  redirectUri: env.DISCORD_REDIRECT_URI || "https://celeste.red/admin",
  admins: new Set((env.ADMIN_DISCORD_IDS || "").split(",").map((id) => id.trim()).filter(Boolean)),
  sessionSecret: env.SESSION_SECRET || "",
  discordApi: env.DISCORD_API || "https://discord.com/api",
  discordAuthorize: env.DISCORD_AUTHORIZE || "https://discord.com/oauth2/authorize",
  secureCookies: env.INSECURE_COOKIES !== "1",
};

const SESSION_COOKIE = "cr_admin";
const STATE_COOKIE = "cr_oauth_state";
const SESSION_TTL_S = 7 * 24 * 3600;
const STATE_TTL_S = 600;

const missing = [];
if (!config.clientId) missing.push("DISCORD_CLIENT_ID");
if (!config.clientSecret) missing.push("DISCORD_CLIENT_SECRET");
if (config.sessionSecret.length < 32) missing.push("SESSION_SECRET (32+ chars)");
if (config.admins.size === 0) missing.push("ADMIN_DISCORD_IDS");
if (missing.length) console.warn(`admin-api: not configured yet, login disabled. Missing: ${missing.join(", ")}`);

// ---------- helpers ----------

const b64url = (buffer) => Buffer.from(buffer).toString("base64url");

function sign(value) {
  return createHmac("sha256", config.sessionSecret).update(value).digest("base64url");
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && timingSafeEqual(left, right);
}

function makeSession(user) {
  const payload = b64url(JSON.stringify({ ...user, exp: Math.floor(Date.now() / 1000) + SESSION_TTL_S }));
  return `${payload}.${sign(payload)}`;
}

function readSession(token) {
  if (!token || !config.sessionSecret) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature || !safeEqual(signature, sign(payload))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof data.exp !== "number" || data.exp < Date.now() / 1000) return null;
    // Re-check the allowlist so removing an ID locks that account out at once.
    return config.admins.has(data.id) ? data : null;
  } catch {
    return null;
  }
}

function parseCookies(header = "") {
  const cookies = {};
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index > 0) cookies[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return cookies;
}

function cookie(name, value, { maxAge, path = "/", sameSite = "Lax" }) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, `Max-Age=${maxAge}`, "HttpOnly", `SameSite=${sameSite}`];
  if (config.secureCookies) parts.push("Secure");
  return parts.join("; ");
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...headers,
  });
  res.end(body === undefined ? "" : JSON.stringify(body));
}

async function readJson(req, limit = 4096) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("body too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

/** Same-origin check for state-changing requests (on top of SameSite cookies). */
function sameOrigin(req) {
  const origin = req.headers.origin;
  return origin === config.origin;
}

// Small fixed-window limiter per client IP for the login endpoints.
const hits = new Map();
function rateLimited(req, max = 20, windowMs = 60_000) {
  const ip = req.headers["x-real-ip"] || req.socket.remoteAddress || "?";
  const now = Date.now();
  const entry = hits.get(ip);
  if (!entry || now - entry.start > windowMs) {
    hits.set(ip, { start: now, count: 1 });
    return false;
  }
  entry.count += 1;
  return entry.count > max;
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of hits) if (now - entry.start > 60_000) hits.delete(ip);
}, 60_000).unref();

// ---------- Discord ----------

async function exchangeCode(code) {
  const response = await fetch(`${config.discordApi}/oauth2/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: config.redirectUri,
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

// ---------- routes ----------

async function handle(req, res) {
  const url = new URL(req.url, "http://localhost");
  const cookies = parseCookies(req.headers.cookie);
  const route = `${req.method} ${url.pathname}`;

  if (route === "GET /api/health") return send(res, 200, { ok: true, configured: missing.length === 0 });

  if (route === "GET /api/auth/me") {
    const session = readSession(cookies[SESSION_COOKIE]);
    if (!session) return send(res, 401, { error: "signed_out" });
    const { id, username, name, avatar } = session;
    return send(res, 200, { id, username, name, avatar });
  }

  if (route === "GET /api/auth/login") {
    if (missing.length) return send(res, 503, { error: "not_configured" });
    if (rateLimited(req)) return send(res, 429, { error: "slow_down" });
    const state = b64url(randomBytes(24));
    const authorize = new URL(config.discordAuthorize);
    authorize.search = new URLSearchParams({
      client_id: config.clientId,
      response_type: "code",
      redirect_uri: config.redirectUri,
      scope: "identify",
      state,
      prompt: "none",
    }).toString();
    res.writeHead(302, {
      location: authorize.toString(),
      "cache-control": "no-store",
      "set-cookie": cookie(STATE_COOKIE, state, { maxAge: STATE_TTL_S, path: "/api/auth" }),
    });
    return res.end();
  }

  if (route === "POST /api/auth/callback") {
    if (missing.length) return send(res, 503, { error: "not_configured" });
    if (!sameOrigin(req)) return send(res, 403, { error: "bad_origin" });
    if (rateLimited(req)) return send(res, 429, { error: "slow_down" });
    const clearState = cookie(STATE_COOKIE, "", { maxAge: 0, path: "/api/auth" });
    let body;
    try {
      body = await readJson(req);
    } catch {
      return send(res, 400, { error: "bad_request" }, { "set-cookie": clearState });
    }
    const { code, state } = body ?? {};
    if (typeof code !== "string" || typeof state !== "string" || !cookies[STATE_COOKIE] || !safeEqual(state, cookies[STATE_COOKIE])) {
      return send(res, 400, { error: "bad_state" }, { "set-cookie": clearState });
    }
    const user = await fetchUser(await exchangeCode(code));
    if (!config.admins.has(user.id)) {
      console.warn(`admin-api: refused login for Discord user ${user.id}`);
      return send(res, 403, { error: "not_admin", id: user.id }, { "set-cookie": clearState });
    }
    console.log(`admin-api: admin login ${user.id}`);
    return send(res, 200, { id: user.id, username: user.username, name: user.name, avatar: user.avatar }, {
      "set-cookie": [clearState, cookie(SESSION_COOKIE, makeSession(user), { maxAge: SESSION_TTL_S, sameSite: "Strict" })],
    });
  }

  if (route === "POST /api/auth/logout") {
    if (!sameOrigin(req)) return send(res, 403, { error: "bad_origin" });
    return send(res, 200, { ok: true }, { "set-cookie": cookie(SESSION_COOKIE, "", { maxAge: 0, sameSite: "Strict" }) });
  }

  return send(res, 404, { error: "not_found" });
}

const server = createServer((req, res) => {
  handle(req, res).catch((error) => {
    console.error("admin-api:", error.message);
    if (!res.headersSent) send(res, error.status || 500, { error: "login_failed" });
    else res.end();
  });
});
server.requestTimeout = 15_000;
server.headersTimeout = 10_000;
server.listen(config.port, config.host, () => {
  console.log(`admin-api listening on ${config.host}:${config.port}`);
});

for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => server.close(() => process.exit(0)));
