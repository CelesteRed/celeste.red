// Content editor for /admin: hide/reveal projects, edit text (inline Markdown),
// links, tags and banners, with a live preview rendered by the same code the
// public site uses. Saves go to the admin API, which pushes them to every
// visitor over WebSocket.

import type { Banner, Content, Link, Project } from "../../shared/render.mjs";
import { DEFAULT_ACCENT, MAX_HIGHLIGHTS, escapeHtml, renderProject } from "../../shared/render.mjs";

const SECTION_TITLES: Record<string, string> = {
  cosmiq: "Cosmiq",
  minecraft: "Minecraft Stuff",
  web: "Web Stuff",
  hosting: "Bots & Hosting",
  games: "Beyond Minecraft",
};
const VISIBILITY_LABELS: Record<Project["visibility"], string> = {
  public: "Public",
  private: "Private",
  fork: "Fork",
  none: "No tag",
};
const MAX_LINKS = 5;

type Draft = Omit<Project, "stack"> & { stackText: string };

let root: HTMLElement;
let content: Content | null = null;
let downloads: Record<string, number> = {};
let editingId: string | null = null;
let draft: Draft | null = null;
let onSignedOut: () => void = () => {};

type Visitor = { id: string; discordName: string; ign: string; banned: boolean; messages: Record<string, string>; online: boolean };
let visitors: Visitor[] = [];

function visitorsHtml() {
  const rows = visitors
    .map((visitor) => {
      const said = Object.entries(visitor.messages)
        .map(([state, text]) => `<span class="ed-badge" title="${attr(text)}">${attr(state)}: ${attr(text)}</span>`)
        .join(" ");
      return `
      <li class="ed-row${visitor.banned ? " is-hidden" : ""}">
        <div class="ed-row-head">
          <span class="ed-row-name">${visitor.online ? "🟢 " : ""}${attr(visitor.ign || "(no buddy yet)")} <span class="ed-help">@${attr(visitor.discordName)}</span></span>
          ${visitor.banned ? `<span class="ed-badge">Banned</span>` : ""}
          ${Object.keys(visitor.messages).length ? `<button type="button" class="ed-btn" data-action="clear-messages" data-uid="${attr(visitor.id)}">Clear messages</button>` : ""}
          <button type="button" class="ed-btn ed-btn--danger" data-action="${visitor.banned ? "unban" : "ban"}" data-uid="${attr(visitor.id)}">${visitor.banned ? "Unban" : "Ban"}</button>
        </div>
        ${said ? `<div class="ed-visitor-messages">${said}</div>` : ""}
      </li>`;
    })
    .join("");
  return `
    <section class="ed-section">
      <h2><span aria-hidden="true">#</span>Visitors with buddies</h2>
      <ul class="ed-list">${rows || `<li class="ed-help">Nobody has signed up yet.</li>`}</ul>
    </section>`;
}

async function loadVisitors() {
  visitors = (await api("/api/admin/users")).users ?? [];
}

async function moderate(id: string, body: { banned?: boolean; clearMessages?: boolean }) {
  try {
    await api(`/api/admin/users/${encodeURIComponent(id)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    await loadVisitors();
    render();
  } catch (error) {
    alert((error as Error).message);
  }
}

const attr = escapeHtml;

function findProject(id: string): Project | undefined {
  return content?.sections.flatMap((section) => section.projects).find((project) => project.id === id);
}

function toDraft(project: Project): Draft {
  const { stack, ...rest } = structuredClone(project);
  return { ...rest, highlights: [...rest.highlights, "", "", ""].slice(0, MAX_HIGHLIGHTS), stackText: stack.join(", ") };
}

function fromDraft(value: Draft): Project {
  const { stackText, ...rest } = value;
  return {
    ...rest,
    highlights: rest.highlights.map((item) => item.trim()).filter(Boolean),
    stack: stackText.split(",").map((item) => item.trim()).filter(Boolean),
  };
}

async function api(path: string, init: RequestInit = {}) {
  const response = await fetch(path, { credentials: "same-origin", ...init });
  const body = await response.json().catch(() => ({}));
  if (response.status === 401) {
    onSignedOut();
    throw new Error("Signed out");
  }
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
  return body;
}

// ---------- rendering ----------

function rowHtml(project: Project) {
  const editing = project.id === editingId;
  const badges = [
    VISIBILITY_LABELS[project.visibility],
    project.live ? "Live" : "",
    project.banner ? "Banner" : "",
    project.hidden ? "Hidden" : "",
  ].filter(Boolean);
  return `
    <li class="ed-row${project.hidden ? " is-hidden" : ""}${editing ? " is-editing" : ""}" data-row="${attr(project.id)}">
      <div class="ed-row-head">
        <button type="button" class="ed-btn ed-eye" data-action="toggle-hidden" data-id="${attr(project.id)}"
          title="${project.hidden ? "Hidden: click to show on the site" : "Visible: click to hide from the site"}"
          aria-label="${project.hidden ? "Show" : "Hide"} ${attr(project.name)}">${project.hidden ? "🙈" : "👁"}</button>
        <span class="ed-row-name">${attr(project.name)}</span>
        ${badges.map((badge) => `<span class="ed-badge">${attr(badge)}</span>`).join("")}
        <button type="button" class="ed-btn" data-action="${editing ? "cancel" : "edit"}" data-id="${attr(project.id)}">${editing ? "Close" : "Edit"}</button>
      </div>
      ${editing ? formHtml() : ""}
    </li>`;
}

function formHtml() {
  if (!draft) return "";
  const d = draft;
  const links = d.links
    .map(
      (link, index) => `
      <div class="ed-link">
        <input type="text" data-field="link-label" data-index="${index}" value="${attr(link.label)}" placeholder="Label (Markdown ok)" aria-label="Link ${index + 1} label">
        <input type="url" data-field="link-href" data-index="${index}" value="${attr(link.href)}" placeholder="https://…" aria-label="Link ${index + 1} URL">
        <button type="button" class="ed-btn ed-btn--danger" data-action="remove-link" data-index="${index}" aria-label="Remove link ${index + 1}">✕</button>
      </div>`,
    )
    .join("");
  const banner = d.banner
    ? `
      <fieldset class="ed-fieldset">
        <legend>Banner</legend>
        <div class="ed-grid">
          <label class="ed-field">Small text above the title<input type="text" data-field="banner.kicker" value="${attr(d.banner.kicker)}" maxlength="120"></label>
          <label class="ed-field">Title<input type="text" data-field="banner.title" value="${attr(d.banner.title)}" maxlength="120" placeholder="${attr(d.name)}"></label>
          <label class="ed-field">Link<input type="url" data-field="banner.url" value="${attr(d.banner.url)}" maxlength="300" placeholder="https://…"></label>
          <label class="ed-field">Button text<input type="text" data-field="banner.cta" value="${attr(d.banner.cta)}" maxlength="40" placeholder="e.g. cosmiq.gg"></label>
        </div>
        <div class="ed-image">
          <label class="ed-field">Accent<input type="color" class="ed-color" data-field="banner.accent" value="${attr(d.banner.accent || DEFAULT_ACCENT)}"></label>
          ${d.banner.image ? `<img src="${attr(d.banner.image)}" alt="Banner background">` : ""}
          <label class="ed-btn">${d.banner.image ? "Replace image" : "Upload background image"}
            <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-action="upload" hidden>
          </label>
          ${d.banner.image ? `<button type="button" class="ed-btn" data-action="remove-image">Remove image</button>` : ""}
          <button type="button" class="ed-btn ed-btn--danger" data-action="remove-banner">Remove banner</button>
        </div>
      </fieldset>`
    : `<div><button type="button" class="ed-btn" data-action="add-banner">+ Add banner</button></div>`;

  return `
    <form class="ed-form" data-form novalidate>
      <div class="ed-grid">
        <label class="ed-field">Name<input type="text" data-field="name" value="${attr(d.name)}" maxlength="80" required></label>
        <div class="ed-grid">
          <label class="ed-field">Tag
            <select data-field="visibility">
              ${(Object.keys(VISIBILITY_LABELS) as Project["visibility"][])
                .map((value) => `<option value="${value}"${value === d.visibility ? " selected" : ""}>${VISIBILITY_LABELS[value]}</option>`)
                .join("")}
            </select>
          </label>
          <label class="ed-check"><input type="checkbox" data-field="live"${d.live ? " checked" : ""}> Live site</label>
        </div>
      </div>
      <label class="ed-field">Summary<textarea data-field="summary" maxlength="500" rows="2">${attr(d.summary)}</textarea></label>
      ${d.highlights
        .map(
          (item, index) =>
            `<label class="ed-field">Bullet ${index + 1}<input type="text" data-field="highlight" data-index="${index}" value="${attr(item)}" maxlength="200"></label>`,
        )
        .join("")}
      <label class="ed-field">Note (optional, shown in italics)<input type="text" data-field="note" value="${attr(d.note)}" maxlength="300"></label>
      <label class="ed-field">Tech tags (comma separated)<input type="text" data-field="stackText" value="${attr(d.stackText)}"></label>
      <fieldset class="ed-fieldset">
        <legend>Links</legend>
        ${links || `<p class="ed-help">No links.</p>`}
        ${d.links.length < MAX_LINKS ? `<div><button type="button" class="ed-btn" data-action="add-link">+ Add link</button></div>` : ""}
      </fieldset>
      ${banner}
      <p class="ed-help">Markdown: <code>**bold**</code> <code>*italic*</code> <code>~~strike~~</code> <code>\`code\`</code>
        <code>[text](https://…)</code> · live counters: <code>{{downloads:celeste-create-hell}}</code> <code>{{downloads:total}}</code></p>
      <div class="ed-preview"><p class="ed-preview-label">Preview</p><div data-preview></div></div>
      <div class="ed-actions">
        <button type="submit" class="ed-btn ed-btn--primary" data-action="save">Save &amp; publish</button>
        <button type="button" class="ed-btn" data-action="cancel">Cancel</button>
        <span class="ed-status" data-status></span>
      </div>
    </form>`;
}

function renderPreview() {
  const preview = root.querySelector<HTMLElement>("[data-preview]");
  if (preview && draft) preview.innerHTML = renderProject({ ...fromDraft(draft), hidden: false }, { downloads });
}

function render() {
  if (!content) return;
  root.innerHTML = content.sections
    .map(
      (section) => `
      <section class="ed-section">
        <h2><span aria-hidden="true">#</span>${attr(SECTION_TITLES[section.id] ?? section.id)}</h2>
        <ul class="ed-list">${section.projects.map(rowHtml).join("")}</ul>
      </section>`,
    )
    .join("") + visitorsHtml();
  renderPreview();
}

function setStatus(message: string, kind: "" | "ok" | "error" = "") {
  const status = root.querySelector<HTMLElement>("[data-status]");
  if (!status) return;
  status.textContent = message;
  status.className = `ed-status${kind ? ` is-${kind}` : ""}`;
}

// ---------- editing ----------

function updateDraftField(target: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement) {
  if (!draft) return;
  const field = target.dataset.field ?? "";
  const index = Number(target.dataset.index);
  const value = target instanceof HTMLInputElement && target.type === "checkbox" ? target.checked : target.value;
  if (field === "highlight") draft.highlights[index] = String(value);
  else if (field === "link-label") draft.links[index]!.label = String(value);
  else if (field === "link-href") draft.links[index]!.href = String(value);
  else if (field.startsWith("banner.") && draft.banner) (draft.banner as Record<string, string>)[field.slice(7)] = String(value);
  else if (field === "live") draft.live = Boolean(value);
  else if (field === "visibility") draft.visibility = value as Project["visibility"];
  else if (field === "name" || field === "summary" || field === "note" || field === "stackText") draft[field] = String(value);
  renderPreview();
}

function replaceProject(project: Project) {
  if (!content) return;
  for (const section of content.sections) {
    const index = section.projects.findIndex((candidate) => candidate.id === project.id);
    if (index !== -1) section.projects[index] = project;
  }
}

async function save() {
  if (!draft || !content) return;
  const button = root.querySelector<HTMLButtonElement>('[data-action="save"]');
  if (button) button.disabled = true;
  setStatus("Saving…");
  try {
    const { project, revision } = await api(`/api/admin/projects/${encodeURIComponent(draft.id)}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(fromDraft(draft)),
    });
    replaceProject(project);
    content.revision = revision;
    editingId = null;
    draft = null;
    render();
    flashRow(project.id, "Saved: live now");
  } catch (error) {
    setStatus((error as Error).message, "error");
    if (button) button.disabled = false;
  }
}

function flashRow(id: string, message: string) {
  const row = root.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"] .ed-row-head`);
  if (!row) return;
  const note = document.createElement("span");
  note.className = "ed-status is-ok";
  note.textContent = message;
  row.querySelector(".ed-row-name")?.after(note);
  setTimeout(() => note.remove(), 2500);
}

async function toggleHidden(id: string) {
  const project = findProject(id);
  if (!project || !content) return;
  try {
    const { project: updated, revision } = await api(`/api/admin/projects/${encodeURIComponent(id)}/hidden`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ hidden: !project.hidden }),
    });
    replaceProject(updated);
    content.revision = revision;
    if (draft && draft.id === id) draft.hidden = updated.hidden;
    render();
    flashRow(id, updated.hidden ? "Hidden" : "Visible");
  } catch (error) {
    alert((error as Error).message);
  }
}

async function upload(input: HTMLInputElement) {
  const file = input.files?.[0];
  if (!file || !draft?.banner) return;
  setStatus("Uploading…");
  try {
    const { url } = await api("/api/admin/uploads", { method: "POST", headers: { "content-type": file.type || "application/octet-stream" }, body: file });
    draft.banner.image = url;
    render();
    setStatus("Image uploaded. Save to publish.", "ok");
  } catch (error) {
    setStatus((error as Error).message, "error");
  }
}

function newBanner(): Banner {
  return { kicker: "", title: draft?.name ?? "", cta: "", url: draft?.links[0]?.href ?? "", image: "", accent: DEFAULT_ACCENT };
}

function onClick(event: MouseEvent) {
  const button = (event.target as HTMLElement).closest<HTMLElement>("[data-action]");
  if (!button || button.tagName === "INPUT") return;
  const action = button.dataset.action;
  const id = button.dataset.id ?? "";
  const index = Number(button.dataset.index);

  if (action === "toggle-hidden") return void toggleHidden(id);
  const uid = button.dataset.uid ?? "";
  if (action === "ban" && confirm("Ban this visitor? Their buddy disappears and they can't sign in.")) return void moderate(uid, { banned: true });
  if (action === "unban") return void moderate(uid, { banned: false });
  if (action === "clear-messages") return void moderate(uid, { clearMessages: true });
  if (action === "edit") {
    const project = findProject(id);
    if (!project) return;
    editingId = id;
    draft = toDraft(project);
    render();
    root.querySelector<HTMLInputElement>('[data-field="name"]')?.focus();
    return;
  }
  if (action === "cancel") {
    editingId = null;
    draft = null;
    return render();
  }
  if (!draft) return;
  if (action === "add-link" && draft.links.length < MAX_LINKS) draft.links.push({ label: "", href: "" } as Link);
  else if (action === "remove-link") draft.links.splice(index, 1);
  else if (action === "add-banner") draft.banner = newBanner();
  else if (action === "remove-banner") draft.banner = null;
  else if (action === "remove-image" && draft.banner) draft.banner.image = "";
  else return;
  render();
}

// ---------- startup ----------

async function load() {
  const body = await api("/api/admin/content");
  content = body.content as Content;
  downloads = body.downloads ?? {};
  await loadVisitors().catch(() => (visitors = []));
  render();
}

function connectLive() {
  const badge = document.querySelector<HTMLElement>("[data-ed-live]");
  const socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/live`);
  socket.onopen = () => {
    if (badge) {
      badge.textContent = "live";
      badge.classList.add("is-live");
    }
  };
  socket.onmessage = (event) => {
    try {
      const message = JSON.parse(String(event.data));
      if (message.type === "stats") {
        downloads = message.downloads;
        renderPreview();
      } else if (message.type === "sections" && content && message.revision > content.revision && !draft) {
        void load(); // changed from another tab or device
      }
    } catch {
      /* ignore */
    }
  };
  socket.onclose = () => {
    if (badge) {
      badge.textContent = "reconnecting…";
      badge.classList.remove("is-live");
    }
    setTimeout(connectLive, 3000);
  };
}

let started = false;

export async function startEditor(container: HTMLElement, signedOut: () => void) {
  root = container;
  onSignedOut = signedOut;
  if (!started) {
    started = true;
    root.addEventListener("click", onClick);
    root.addEventListener("input", (event) => {
      const target = event.target as HTMLInputElement;
      if (target.dataset.field) updateDraftField(target);
    });
    root.addEventListener("change", (event) => {
      const target = event.target as HTMLInputElement;
      if (target.dataset.action === "upload") void upload(target);
    });
    root.addEventListener("submit", (event) => {
      event.preventDefault();
      void save();
    });
    connectLive();
  }
  root.innerHTML = `<p class="muted">Loading content…</p>`;
  await load();
}
