// Shared HTML renderer for the live portfolio content.
// Used by the Astro build (static fallback), the admin API (server-side render
// and WebSocket updates) and the admin page (live preview), so all three
// always produce identical markup. Plain JS, no dependencies, Node 18+.
//
// Markdown: inline only, safe by construction (everything is HTML-escaped
// first, then a small set of patterns is turned back into tags):
//   **bold**  *italic* / _italic_  ~~strike~~  `code`  [text](https://…)
//   line breaks, and {{downloads:<modrinth-slug>}} / {{downloads:total}}
//   for live Modrinth download counts.

/** @typedef {{ label: string, href: string }} Link */
/** @typedef {{ kicker: string, title: string, cta: string, url: string, image: string, accent: string }} Banner */
/**
 * @typedef {{
 *   id: string, name: string, summary: string,
 *   visibility: "public" | "private" | "fork" | "none",
 *   live: boolean, hidden: boolean, icon: string | null, note: string,
 *   highlights: string[], stack: string[], links: Link[], banner: Banner | null
 * }} Project
 */
/** @typedef {{ id: string, projects: Project[] }} Section */
/** @typedef {{ version: number, revision: number, updatedAt: string, sections: Section[] }} Content */
/** @typedef {{ downloads: Record<string, number> }} RenderContext */

export const SECTION_IDS = ["cosmiq", "minecraft", "web", "hosting", "games"];
export const MAX_HIGHLIGHTS = 3;
export const DEFAULT_ACCENT = "#7e57ff";

const ICONS = {
  github:
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>',
  modrinth:
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.252.004a11.78 11.768 0 0 0-8.92 3.73 11 10.999 0 0 0-2.17 3.11 11.37 11.359 0 0 0-1.16 5.169c0 1.42.17 2.5.6 3.77.24.759.77 1.899 1.17 2.529a12.3 12.298 0 0 0 8.85 5.639c.44.05 2.54.07 2.76.02.2-.04.22.1-.26-1.7l-.36-1.37-1.01-.06a8.5 8.489 0 0 1-5.18-1.8 5.34 5.34 0 0 1-1.3-1.26c0-.05.34-.28.74-.5a37.572 37.545 0 0 1 2.88-1.629c.03 0 .5.45 1.06.98l1 .97 2.07-.43 2.06-.43 1.47-1.47c.8-.8 1.48-1.5 1.48-1.52 0-.09-.42-1.63-.46-1.7-.04-.06-.2-.03-1.02.18-.53.13-1.2.3-1.45.4l-.48.15-.53.53-.53.53-.93.1-.93.07-.52-.5a2.7 2.7 0 0 1-.96-1.7l-.13-.6.43-.57c.68-.9.68-.9 1.46-1.1.4-.1.65-.2.83-.33.13-.099.65-.579 1.14-1.069l.9-.9-.7-.7-.7-.7-1.95.54c-1.07.3-1.96.53-1.97.53-.03 0-2.23 2.48-2.63 2.97l-.29.35.28 1.03c.16.56.3 1.16.31 1.34l.03.3-.34.23c-.37.23-2.22 1.3-2.84 1.63-.36.2-.37.2-.44.1-.08-.1-.23-.6-.32-1.03-.18-.86-.17-2.75.02-3.73a8.84 8.839 0 0 1 7.9-6.93c.43-.03.77-.08.78-.1.06-.17.5-2.999.47-3.039-.01-.02-.1-.02-.2-.03Zm3.68.67c-.2 0-.3.1-.37.38-.06.23-.46 2.42-.46 2.52 0 .04.1.11.22.16a8.51 8.499 0 0 1 2.99 2 8.38 8.379 0 0 1 2.16 3.449 6.9 6.9 0 0 1 .4 2.8c0 1.07 0 1.27-.1 1.73a9.37 9.369 0 0 1-1.76 3.769c-.32.4-.98 1.06-1.37 1.38-.38.32-1.54 1.1-1.7 1.14-.1.03-.1.06-.07.26.03.18.64 2.56.7 2.78l.06.06a12.07 12.058 0 0 0 7.27-9.4c.13-.77.13-2.58 0-3.4a11.96 11.948 0 0 0-5.73-8.578c-.7-.42-2.05-1.06-2.25-1.06Z"/></svg>',
  link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M10 14a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1 1"/><path d="M14 10a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1-1"/></svg>',
};

const VISIBILITY = {
  public: { label: "Public", title: "Open source" },
  private: { label: "Private", title: "Source is private; described here without code" },
  fork: { label: "Fork", title: "Built on someone else's project; see note" },
  none: null,
};

// ---------- escaping and URLs ----------

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** @param {unknown} value */
export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ESCAPES[/** @type {keyof typeof ESCAPES} */ (char)]);
}

function unescapeHtml(value) {
  return value.replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[name]);
}

/** Links may point at http(s), mailto, or a path on this site. Anything else is dropped. */
export function safeUrl(url) {
  const value = String(url ?? "").trim();
  if (/^https?:\/\/[^\s"'<>]+$/i.test(value) || /^mailto:[^\s"'<>]+$/i.test(value) || /^\/(?!\/)[^\s"'<>]*$/.test(value)) return value;
  return null;
}

/** Banner and icon images: only files served by this site. */
export function safeImage(path) {
  const value = String(path ?? "").trim();
  return /^\/(uploads|img)\/[A-Za-z0-9._/-]+\.(png|jpe?g|webp|gif)$/i.test(value) && !value.includes("..") ? value : null;
}

export function safeAccent(color) {
  return /^#[0-9a-f]{6}$/i.test(String(color ?? "")) ? String(color).toLowerCase() : DEFAULT_ACCENT;
}

// ---------- numbers ----------

/** @param {number} n */
export function formatDownloads(n) {
  const value = Number(n) || 0;
  return value >= 1000 ? `${(value / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(value);
}

/** @param {Record<string, number>} downloads */
export function totalDownloads(downloads) {
  return Object.values(downloads ?? {}).reduce((sum, n) => sum + (Number(n) || 0), 0);
}

function downloadSpan(slug, ctx) {
  const key = slug.toLowerCase();
  const value = key === "total" ? totalDownloads(ctx?.downloads) : ctx?.downloads?.[key] ?? 0;
  const attr = key === "total" ? "data-dl-total" : `data-dl="${escapeHtml(key)}"`;
  return `<span class="dl-live" ${attr}>${formatDownloads(value)}</span>`;
}

// ---------- inline markdown ----------

/**
 * Render inline Markdown to safe HTML.
 * @param {unknown} source
 * @param {RenderContext} [ctx]
 */
export function renderInline(source, ctx) {
  const slots = [];
  const hold = (html) => `\u0000${slots.push(html) - 1}\u0000`;
  let text = escapeHtml(String(source ?? "").replace(/\u0000/g, "").trim());

  text = text.replace(/`([^`\n]+)`/g, (_, code) => hold(`<code>${code}</code>`));
  text = text.replace(/\{\{\s*downloads:([a-z0-9_-]+)\s*\}\}/gi, (_, slug) => hold(downloadSpan(slug, ctx)));
  text = text.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (match, label, url) => {
    const href = safeUrl(unescapeHtml(url));
    if (!href) return match;
    return hold(`<a href="${escapeHtml(href)}" rel="noopener" target="_blank">${emphasis(label)}</a>`);
  });
  text = emphasis(text).replace(/\r?\n/g, "<br>");
  // Restore held fragments (links may contain held code/download spans).
  for (let pass = 0; pass < 3 && text.includes("\u0000"); pass += 1) {
    text = text.replace(/\u0000(\d+)\u0000/g, (_, index) => slots[Number(index)] ?? "");
  }
  return text;
}

function emphasis(text) {
  return text
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/~~([^~\n]+)~~/g, "<del>$1</del>")
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?![*\w])/g, "$1<em>$2</em>")
    .replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, "$1<em>$2</em>");
}

/** Plain text of a Markdown string (for title attributes, alt text). */
export function plainText(source, ctx) {
  return renderInline(source, ctx).replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

// ---------- components ----------

function linkIcon(href) {
  if (/^https?:\/\/(www\.)?github\.com\//i.test(href)) return ICONS.github;
  if (/^https?:\/\/(www\.)?modrinth\.com\//i.test(href)) return ICONS.modrinth;
  return "";
}

/**
 * @param {Banner} banner
 * @param {Project} project
 * @param {RenderContext} ctx
 */
export function renderBanner(banner, project, ctx) {
  const href = safeUrl(banner.url);
  const image = safeImage(banner.image);
  const icon = safeImage(project.icon);
  const style = [`--banner-accent: ${safeAccent(banner.accent)}`];
  if (image) style.push(`--banner-image: url('${image}')`);
  const tag = href ? "a" : "div";
  const attrs = href ? ` href="${escapeHtml(href)}" rel="noopener" target="_blank"` : "";
  return (
    `<${tag} class="banner${image ? " banner--image" : ""}"${attrs} style="${escapeHtml(style.join("; "))}">` +
    (icon ? `<img class="banner-icon" src="${escapeHtml(icon)}" alt="" width="56" height="56">` : "") +
    `<span class="banner-text">` +
    (banner.kicker ? `<span class="banner-kicker">${renderInline(banner.kicker, ctx)}</span>` : "") +
    `<span class="banner-title">${renderInline(banner.title || project.name, ctx)}</span>` +
    `</span>` +
    (banner.cta && href ? `<span class="banner-cta">${renderInline(banner.cta, ctx)} →</span>` : "") +
    `</${tag}>`
  );
}

/**
 * @param {Project} project
 * @param {RenderContext} ctx
 */
export function renderProject(project, ctx) {
  const visibility = VISIBILITY[project.visibility] ?? null;
  const icon = !project.banner ? safeImage(project.icon) : null;
  const links = (project.links ?? [])
    .map((link) => ({ ...link, href: safeUrl(link.href) }))
    .filter((link) => link.href && link.label);
  const highlights = (project.highlights ?? []).filter((item) => String(item).trim()).slice(0, MAX_HIGHLIGHTS);
  const stack = (project.stack ?? []).filter((item) => String(item).trim());

  let html = `<article class="project" data-project="${escapeHtml(project.id)}">`;
  if (project.banner) html += renderBanner(project.banner, project, ctx);
  html += `<header class="project-head">`;
  if (icon) html += `<img class="project-icon" src="${escapeHtml(icon)}" alt="" width="28" height="28" loading="lazy">`;
  html += `<h3 class="project-name">${escapeHtml(project.name)}</h3>`;
  if (visibility) html += `<span class="tag tag--${escapeHtml(project.visibility)}" title="${escapeHtml(visibility.title)}">${visibility.label}</span>`;
  if (project.live) html += `<span class="tag tag--live" title="Has a live public site">Live</span>`;
  if (links.length) {
    html += `<nav class="project-links" aria-label="${escapeHtml(project.name)} links">`;
    for (const link of links) {
      html += `<a href="${escapeHtml(link.href)}" rel="noopener" target="_blank">${linkIcon(link.href)}${renderInline(link.label, ctx)}</a>`;
    }
    html += `</nav>`;
  }
  html += `</header>`;
  if (project.summary) html += `<p class="project-summary">${renderInline(project.summary, ctx)}</p>`;
  if (project.note) html += `<p class="project-note">${renderInline(project.note, ctx)}</p>`;
  if (highlights.length) html += `<ul class="project-points">${highlights.map((item) => `<li>${renderInline(item, ctx)}</li>`).join("")}</ul>`;
  if (stack.length) html += `<ul class="project-stack" aria-label="Built with">${stack.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`;
  html += `</article>`;
  return html;
}

/**
 * Cards for the visible projects of one section ("" when all are hidden).
 * @param {Section} section
 * @param {RenderContext} ctx
 */
export function renderSection(section, ctx) {
  return (section?.projects ?? []).filter((project) => !project.hidden).map((project) => renderProject(project, ctx)).join("");
}

/**
 * @param {Content} content
 * @param {RenderContext} ctx
 * @returns {Record<string, string>}
 */
export function renderSections(content, ctx) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const id of SECTION_IDS) out[id] = renderSection(content.sections.find((section) => section.id === id) ?? { id, projects: [] }, ctx);
  return out;
}

/** Wrap a section's HTML in the markers the server swaps on each request. */
export function liveMarkers(id, html) {
  return `<!--live:${id}-->${html}<!--/live:${id}-->`;
}

/**
 * Server-side render: replace every live section and download counter in a page.
 * @param {string} page full HTML document built by Astro
 * @param {Record<string, string>} sections
 * @param {Record<string, number>} downloads
 */
export function fillPage(page, sections, downloads) {
  let html = page;
  for (const [id, body] of Object.entries(sections)) {
    html = html.replace(new RegExp(`<!--live:${id}-->[\\s\\S]*?<!--/live:${id}-->`), () => liveMarkers(id, body));
  }
  html = html.replace(/(<span class="dl-live" data-dl="([a-z0-9_-]+)">)[^<]*(<\/span>)/g, (_, open, slug, close) => `${open}${formatDownloads(downloads?.[slug] ?? 0)}${close}`);
  html = html.replace(/(<span class="dl-live" data-dl-total>)[^<]*(<\/span>)/g, (_, open, close) => `${open}${formatDownloads(totalDownloads(downloads))}${close}`);
  return html;
}
