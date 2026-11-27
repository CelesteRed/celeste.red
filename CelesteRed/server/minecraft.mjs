// Minecraft profile + skin look-ups (Mojang first, playerdb.co as a fallback).
// Skins are downloaded once, validated, and served from this site so the
// browser never talks to third parties (CSP img-src 'self').

import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const IGN_PATTERN = /^[A-Za-z0-9_]{3,16}$/;
const TEXTURE_URL = /^https?:\/\/textures\.minecraft\.net\/texture\/[0-9a-f]{16,128}$/;
const MAX_SKIN_BYTES = 64 * 1024;
const USER_AGENT = "CelesteRed/celeste.red (+https://celeste.red)";

export class PlayerNotFound extends Error {
  status = 404;
}

async function getJson(url, fetchImpl) {
  const response = await fetchImpl(url, { headers: { accept: "application/json", "user-agent": USER_AGENT }, signal: AbortSignal.timeout(8000) });
  if (response.status === 204 || response.status === 404) return null;
  if (!response.ok) throw new Error(`${new URL(url).host}: HTTP ${response.status}`);
  return response.json();
}

function decodeTextures(properties) {
  const property = (properties ?? []).find((entry) => entry?.name === "textures");
  if (!property?.value) return {};
  try {
    return JSON.parse(Buffer.from(property.value, "base64").toString("utf8")).textures ?? {};
  } catch {
    return {};
  }
}

const compactUuid = (value) => String(value ?? "").toLowerCase().replaceAll("-", "");

/**
 * @returns {Promise<{ name: string, uuid: string, skinUrl: string | null, model: "wide" | "slim" }>}
 */
export async function lookupPlayer(name, { mojangApi = "https://api.mojang.com", sessionApi = "https://sessionserver.mojang.com", playerDbApi = "https://playerdb.co/api", fetchImpl = fetch } = {}) {
  if (!IGN_PATTERN.test(name)) throw Object.assign(new Error("That isn't a valid Minecraft name (3-16 letters, digits or _)"), { status: 400 });
  try {
    const profile = await getJson(`${mojangApi}/users/profiles/minecraft/${encodeURIComponent(name)}`, fetchImpl);
    if (!profile?.id) throw new PlayerNotFound(`No Minecraft player called "${name}"`);
    const session = await getJson(`${sessionApi}/session/minecraft/profile/${profile.id}`, fetchImpl);
    const skin = decodeTextures(session?.properties).SKIN;
    return { name: profile.name, uuid: compactUuid(profile.id), skinUrl: skin?.url ?? null, model: skin?.metadata?.model === "slim" ? "slim" : "wide" };
  } catch (error) {
    if (error instanceof PlayerNotFound) throw error;
    // Mojang rate-limited or down: try playerdb.co.
    const body = await getJson(`${playerDbApi}/player/minecraft/${encodeURIComponent(name)}`, fetchImpl);
    const player = body?.data?.player;
    if (!player?.id) throw new PlayerNotFound(`No Minecraft player called "${name}"`);
    const skin = decodeTextures(player.properties).SKIN;
    return { name: player.username, uuid: compactUuid(player.id), skinUrl: skin?.url ?? null, model: skin?.metadata?.model === "slim" ? "slim" : "wide" };
  }
}

/** Read a PNG's size from its IHDR chunk; null if it isn't a PNG. */
export function pngSize(buffer) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(signature) || buffer.toString("ascii", 12, 16) !== "IHDR") return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

/**
 * Download a skin into `dir`/<uuid>.png.
 * @returns {Promise<string | null>} short content hash for cache busting, or
 *   null for players without a custom skin (the browser then draws a default one)
 */
export async function saveSkin({ uuid, skinUrl }, dir, { textureOrigin = "https://textures.minecraft.net", fetchImpl = fetch } = {}) {
  if (!skinUrl) return null;
  const url = skinUrl.replace(/^http:/, "https:");
  if (!TEXTURE_URL.test(url)) throw new Error("unexpected skin URL");
  // textureOrigin only differs in tests (a fake texture server).
  const response = await fetchImpl(url.replace("https://textures.minecraft.net", textureOrigin), { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`skin download failed (${response.status})`);
  const data = Buffer.from(await response.arrayBuffer());
  const size = data && data.length <= MAX_SKIN_BYTES ? pngSize(data) : null;
  if (!size || size.width !== 64 || (size.height !== 64 && size.height !== 32)) throw new Error("skin isn't a 64×64 or 64×32 PNG");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, `${uuid}.png`), data, { mode: 0o644 });
  return createHash("sha1").update(data).digest("hex").slice(0, 10);
}
