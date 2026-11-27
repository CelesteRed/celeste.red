// Visitor accounts: Discord identity -> Minecraft IGN, skin and buddy messages.
// Stored in users.json (atomic writes, serialised like the content store).

import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { ValidationError } from "./content.mjs";

/** Buddy states a visitor can attach a message to (shown in a speech bubble). */
export const MESSAGE_STATES = ["click", "grab", "throw", "land", "walk", "climb", "idle"];
export const MAX_MESSAGE = 80;

/** Plain text only: no control characters, collapsed whitespace, length-capped. */
export function cleanMessage(value, field) {
  const text = String(value ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length > MAX_MESSAGE) throw new ValidationError(`${field} is too long (max ${MAX_MESSAGE} characters)`);
  return text;
}

export function cleanMessages(input) {
  if (!input || typeof input !== "object") throw new ValidationError("messages must be an object");
  const messages = {};
  for (const state of MESSAGE_STATES) {
    const text = cleanMessage(input[state], `Message for "${state}"`);
    if (text) messages[state] = text;
  }
  return messages;
}

export class UserStore {
  constructor(file) {
    this.file = file;
    this.users = {};
    this.queue = Promise.resolve();
  }

  async load() {
    for (const file of [this.file, `${this.file}.bak`]) {
      try {
        const data = JSON.parse(await readFile(file, "utf8"));
        this.users = data && typeof data.users === "object" ? data.users : {};
        return this;
      } catch (error) {
        if (error.code !== "ENOENT") console.warn(`admin-api: can't use ${file}: ${error.message}`);
      }
    }
    this.users = {};
    return this;
  }

  async write() {
    await mkdir(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify({ version: 1, users: this.users }, null, 2)}\n`, { mode: 0o640 });
    await readFile(this.file)
      .then((old) => writeFile(`${this.file}.bak`, old, { mode: 0o640 }))
      .catch(() => {});
    await rename(tmp, this.file);
  }

  get(id) {
    return this.users[id] ?? null;
  }

  byUuid(uuid) {
    return Object.values(this.users).find((user) => user.uuid === uuid) ?? null;
  }

  list() {
    return Object.values(this.users);
  }

  /** Apply a change to one user (created if missing) and persist. Writes are serialised. */
  update(id, change) {
    const run = this.queue.then(async () => {
      const now = new Date().toISOString();
      const current = this.users[id] ?? { id, pid: randomBytes(6).toString("hex"), createdAt: now, messages: {}, banned: false };
      const next = change(structuredClone(current));
      if (next === null) {
        delete this.users[id];
      } else {
        next.updatedAt = now;
        this.users[id] = next;
      }
      await this.write();
      return next;
    });
    this.queue = run.catch(() => {});
    return run;
  }
}

/** What every visitor may see about a live user (no Discord identifiers). */
export function publicProfile(user) {
  return {
    pid: user.pid,
    ign: user.ign,
    model: user.model === "slim" ? "slim" : "wide",
    skin: user.skinHash ? `/skins/${user.uuid}.png?v=${user.skinHash}` : null,
    messages: user.messages ?? {},
  };
}
