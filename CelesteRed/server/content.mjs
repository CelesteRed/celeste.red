// Live content store: content.json on disk, validated on every write.

import { copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { MAX_HIGHLIGHTS, SECTION_IDS, safeAccent, safeImage, safeUrl } from "../shared/render.mjs";

export class ValidationError extends Error {
  status = 400;
}

const VISIBILITIES = new Set(["public", "private", "fork", "none"]);
const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

function text(value, field, max, { required = false } = {}) {
  const result = String(value ?? "").replace(/\r\n?/g, "\n").trim();
  if (required && !result) throw new ValidationError(`${field} is required`);
  if (result.length > max) throw new ValidationError(`${field} is too long (max ${max} characters)`);
  return result;
}

function list(value, field, maxItems) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new ValidationError(`${field} must be a list`);
  if (value.length > maxItems) throw new ValidationError(`${field}: at most ${maxItems} items`);
  return value;
}

function banner(input) {
  if (input === null || input === undefined || input === false) return null;
  if (typeof input !== "object") throw new ValidationError("banner must be an object or null");
  const url = text(input.url, "Banner link", 300);
  if (url && !safeUrl(url)) throw new ValidationError("Banner link must start with https://, http://, mailto: or /");
  const image = text(input.image, "Banner image", 200);
  if (image && !safeImage(image)) throw new ValidationError("Banner image must be an uploaded image");
  return {
    kicker: text(input.kicker, "Banner kicker", 120),
    title: text(input.title, "Banner title", 120),
    cta: text(input.cta, "Banner button text", 40),
    url,
    image,
    accent: safeAccent(input.accent),
  };
}

/**
 * Validate and normalise one project. Unknown fields are dropped.
 * @param {any} input
 * @param {string} id
 */
export function normalizeProject(input, id) {
  if (!input || typeof input !== "object") throw new ValidationError("project must be an object");
  if (!ID_PATTERN.test(id)) throw new ValidationError("invalid project id");
  const visibility = String(input.visibility ?? "none");
  if (!VISIBILITIES.has(visibility)) throw new ValidationError("visibility must be public, private, fork or none");
  const icon = input.icon ? safeImage(input.icon) : null;
  if (input.icon && !icon) throw new ValidationError("icon must be an image on this site");

  const highlights = list(input.highlights, "Bullet points", MAX_HIGHLIGHTS)
    .map((item, index) => text(item, `Bullet ${index + 1}`, 200))
    .filter(Boolean);
  const stack = list(input.stack, "Tech tags", 12)
    .map((item) => text(item, "Tech tag", 40))
    .filter(Boolean);
  const links = list(input.links, "Links", 5).map((link, index) => {
    const label = text(link?.label, `Link ${index + 1} label`, 80, { required: true });
    const href = text(link?.href, `Link ${index + 1} URL`, 300, { required: true });
    if (!safeUrl(href)) throw new ValidationError(`Link ${index + 1} URL must start with https://, http://, mailto: or /`);
    return { label, href };
  });

  return {
    id,
    name: text(input.name, "Name", 80, { required: true }),
    summary: text(input.summary, "Summary", 500),
    visibility,
    live: Boolean(input.live),
    hidden: Boolean(input.hidden),
    icon,
    note: text(input.note, "Note", 300),
    highlights,
    stack,
    links,
    banner: banner(input.banner),
  };
}

/** Validate a whole content document (used on load and on every save). */
export function normalizeContent(input) {
  if (!input || typeof input !== "object" || !Array.isArray(input.sections)) throw new ValidationError("content.sections missing");
  const seen = new Set();
  const sections = SECTION_IDS.map((sectionId) => {
    const section = input.sections.find((candidate) => candidate?.id === sectionId) ?? { id: sectionId, projects: [] };
    const projects = list(section.projects, `${sectionId} projects`, 50).map((project) => {
      const id = String(project?.id ?? "");
      if (seen.has(id)) throw new ValidationError(`duplicate project id ${id}`);
      seen.add(id);
      return normalizeProject(project, id);
    });
    return { id: sectionId, projects };
  });
  return {
    version: 1,
    revision: Number.isInteger(input.revision) && input.revision >= 0 ? input.revision : 0,
    updatedAt: typeof input.updatedAt === "string" ? input.updatedAt : new Date(0).toISOString(),
    sections,
  };
}

export class ContentStore {
  /** @param {{ file: string, seedFile: string }} paths */
  constructor({ file, seedFile }) {
    this.file = file;
    this.seedFile = seedFile;
    this.content = null;
    this.seedDownloads = {};
    this.queue = Promise.resolve();
  }

  async load() {
    let seed = null;
    try {
      seed = JSON.parse(await readFile(this.seedFile, "utf8"));
      this.seedDownloads = seed.downloads ?? {};
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    for (const file of [this.file, `${this.file}.bak`]) {
      try {
        this.content = normalizeContent(JSON.parse(await readFile(file, "utf8")));
        if (file !== this.file) console.warn(`admin-api: ${this.file} unreadable, restored from ${file}`);
        return this.content;
      } catch (error) {
        if (error.code !== "ENOENT") console.warn(`admin-api: can't use ${file}: ${error.message}`);
      }
    }
    if (!seed) throw new Error(`no ${this.file} and no seed at ${this.seedFile}`);
    this.content = normalizeContent(seed.content);
    await this.write(this.content);
    return this.content;
  }

  async write(content) {
    await mkdir(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify(content, null, 2)}\n`, { mode: 0o640 });
    await copyFile(this.file, `${this.file}.bak`).catch(() => {});
    await rename(tmp, this.file);
  }

  /** Find a project by id. */
  find(id) {
    for (const section of this.content.sections) {
      const index = section.projects.findIndex((project) => project.id === id);
      if (index !== -1) return { section, index, project: section.projects[index] };
    }
    return null;
  }

  /**
   * Apply a change to one project and persist it. Writes are serialised.
   * @param {string} id
   * @param {(project: any) => any} change returns the new (unvalidated) project
   */
  updateProject(id, change) {
    const run = this.queue.then(async () => {
      const found = this.find(id);
      if (!found) throw Object.assign(new Error("project not found"), { status: 404 });
      const project = normalizeProject(change(structuredClone(found.project)), id);
      const next = structuredClone(this.content);
      next.sections.find((section) => section.id === found.section.id).projects[found.index] = project;
      next.revision = this.content.revision + 1;
      next.updatedAt = new Date().toISOString();
      await this.write(next);
      this.content = next;
      return project;
    });
    this.queue = run.catch(() => {});
    return run;
  }
}
