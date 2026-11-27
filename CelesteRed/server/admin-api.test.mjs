// End-to-end tests for admin-api.mjs against a fake Discord API.
// Run: npm run test:admin-api   (Node 18+, no dependencies)

import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";

const API_PORT = 18790;
const DISCORD_PORT = 18799;
const ORIGIN = `http://127.0.0.1:${API_PORT}`;
const ADMIN_ID = "111111111111111111";
const OTHER_ID = "222222222222222222";

// Fake Discord: code "admin" belongs to the admin, "stranger" to someone else.
const tokens = { admin: "tok-admin", stranger: "tok-stranger" };
const users = {
  "tok-admin": { id: ADMIN_ID, username: "celestered", global_name: "Celeste", avatar: "abc" },
  "tok-stranger": { id: OTHER_ID, username: "someone", global_name: null, avatar: null },
};
let lastTokenRequest = null;
const discord = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks).toString();
  res.setHeader("content-type", "application/json");
  if (req.url === "/oauth2/token" && req.method === "POST") {
    lastTokenRequest = new URLSearchParams(body);
    const token = tokens[lastTokenRequest.get("code")];
    if (!token || lastTokenRequest.get("client_secret") !== "test-secret-value-123") {
      res.statusCode = 400;
      return res.end(JSON.stringify({ error: "invalid_grant" }));
    }
    return res.end(JSON.stringify({ access_token: token, token_type: "Bearer" }));
  }
  if (req.url === "/users/@me") {
    const user = users[(req.headers.authorization || "").replace("Bearer ", "")];
    if (!user) {
      res.statusCode = 401;
      return res.end("{}");
    }
    return res.end(JSON.stringify(user));
  }
  res.statusCode = 404;
  res.end("{}");
});

let api;

before(async () => {
  await new Promise((resolve) => discord.listen(DISCORD_PORT, "127.0.0.1", resolve));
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
      DISCORD_API: `http://127.0.0.1:${DISCORD_PORT}`,
      INSECURE_COOKIES: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise((resolve, reject) => {
    api.stdout.on("data", (chunk) => String(chunk).includes("listening") && resolve());
    api.on("exit", (code) => reject(new Error(`admin-api exited (${code})`)));
  });
});

after(() => {
  api?.kill();
  discord.close();
});

const url = (path) => `${ORIGIN}${path}`;
const cookieValue = (response, name) => {
  const header = response.headers.getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""];
  for (const line of header.flatMap((h) => h.split(/,(?=\s*\w+=)/))) {
    const match = line.match(new RegExp(`${name}=([^;]*)`));
    if (match) return decodeURIComponent(match[1]);
  }
  return null;
};

async function login() {
  const response = await fetch(url("/api/auth/login"), { redirect: "manual" });
  assert.equal(response.status, 302);
  const location = new URL(response.headers.get("location"));
  const state = cookieValue(response, "cr_oauth_state");
  return { location, state };
}

function callback(body, { state, origin = ORIGIN } = {}) {
  return fetch(url("/api/auth/callback"), {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie: state ? `cr_oauth_state=${state}` : "" },
    body: JSON.stringify(body),
  });
}

test("login redirects to Discord with the app's client, redirect URI and a state", async () => {
  const { location, state } = await login();
  assert.equal(location.origin + location.pathname, "https://discord.com/oauth2/authorize");
  assert.equal(location.searchParams.get("client_id"), "1575762632529420370");
  assert.equal(location.searchParams.get("redirect_uri"), "https://celeste.red/admin");
  assert.equal(location.searchParams.get("scope"), "identify");
  assert.ok(state && state.length >= 24);
  assert.equal(location.searchParams.get("state"), state);
});

test("callback rejects a state that doesn't match the cookie", async () => {
  const { state } = await login();
  const response = await callback({ code: "admin", state: "forged" }, { state });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "bad_state");
});

test("callback rejects cross-origin requests", async () => {
  const { state } = await login();
  const response = await callback({ code: "admin", state }, { state, origin: "https://evil.example" });
  assert.equal(response.status, 403);
});

test("a non-admin Discord account is refused and gets no session", async () => {
  const { state } = await login();
  const response = await callback({ code: "stranger", state }, { state });
  assert.equal(response.status, 403);
  const body = await response.json();
  assert.equal(body.error, "not_admin");
  assert.equal(body.id, OTHER_ID);
  assert.equal(cookieValue(response, "cr_admin"), null);
});

test("the admin signs in, sees /me, and a tampered cookie is rejected", async () => {
  const { state } = await login();
  const response = await callback({ code: "admin", state }, { state });
  assert.equal(response.status, 200);
  assert.equal(lastTokenRequest.get("redirect_uri"), "https://celeste.red/admin");
  const session = cookieValue(response, "cr_admin");
  assert.ok(session);

  const me = await fetch(url("/api/auth/me"), { headers: { cookie: `cr_admin=${session}` } });
  assert.equal(me.status, 200);
  assert.deepEqual(await me.json(), { id: ADMIN_ID, username: "celestered", name: "Celeste", avatar: "abc" });

  const [payload, signature] = session.split(".");
  const forged = Buffer.from(JSON.stringify({ id: ADMIN_ID, exp: 9999999999, username: "x", name: "x" })).toString("base64url");
  for (const bad of [`${forged}.${signature}`, `${payload}.AAAA`, "garbage"]) {
    const rejected = await fetch(url("/api/auth/me"), { headers: { cookie: `cr_admin=${bad}` } });
    assert.equal(rejected.status, 401, `accepted ${bad}`);
  }
});

test("me without a session is 401 and logout clears the cookie", async () => {
  assert.equal((await fetch(url("/api/auth/me"))).status, 401);
  const response = await fetch(url("/api/auth/logout"), { method: "POST", headers: { origin: ORIGIN } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("set-cookie"), /cr_admin=;.*Max-Age=0/);
});
