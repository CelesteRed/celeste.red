// Live updates over WebSocket (/api/live): project sections re-render the
// moment they're edited on /admin, and Modrinth download counts tick up as
// the server sees them change. Without a connection the page stays as served.

import { formatDownloads, totalDownloads } from "../../shared/render.mjs";

type Message =
  | { type: "sections"; revision: number; sections: Record<string, string> }
  | { type: "stats"; downloads: Record<string, number> }
  | { type: "presence"; users: unknown[] }
  | { type: "hello"; you: string | null };

const status = document.querySelector<HTMLElement>("[data-live-status]");
let revision = -1;
let retry = 0;

function setStatus(live: boolean) {
  if (!status) return;
  status.classList.toggle("is-live", live);
  status.textContent = live ? "live" : "offline";
}

/** Swap a section's cards, flashing only the ones that actually changed. */
function applySection(container: HTMLElement, html: string) {
  const next = document.createElement("template");
  next.innerHTML = html;
  const before = new Map([...container.querySelectorAll<HTMLElement>("[data-project]")].map((card) => [card.dataset.project, card.outerHTML]));
  const after = [...next.content.querySelectorAll<HTMLElement>("[data-project]")];
  const same = after.length === before.size && after.every((card) => before.get(card.dataset.project) === card.outerHTML);
  if (same) return;
  container.replaceChildren(next.content);
  for (const card of container.querySelectorAll<HTMLElement>("[data-project]")) {
    if (before.get(card.dataset.project) !== card.outerHTML) {
      card.classList.add("is-updated");
      card.addEventListener("animationend", () => card.classList.remove("is-updated"), { once: true });
    }
  }
}

function bump(element: HTMLElement, text: string) {
  if (element.textContent === text) return;
  element.textContent = text;
  element.classList.remove("is-bumped");
  void element.offsetWidth; // restart the animation
  element.classList.add("is-bumped");
}

function applyStats(downloads: Record<string, number>) {
  for (const element of document.querySelectorAll<HTMLElement>("[data-dl]")) {
    const value = downloads[element.dataset.dl ?? ""];
    if (value !== undefined) bump(element, formatDownloads(value));
  }
  const total = formatDownloads(totalDownloads(downloads));
  for (const element of document.querySelectorAll<HTMLElement>("[data-dl-total]")) bump(element, total);
}

function handle(message: Message) {
  if (message.type === "sections") {
    if (message.revision < revision) return;
    revision = message.revision;
    for (const [id, html] of Object.entries(message.sections)) {
      const container = document.querySelector<HTMLElement>(`[data-live-section="${CSS.escape(id)}"]`);
      if (container) applySection(container, html);
    }
  } else if (message.type === "stats") {
    applyStats(message.downloads);
  } else if (message.type === "presence") {
    // Who's online, for the buddies (src/scripts/buddies-boot.ts).
    dispatchEvent(new CustomEvent("cr:presence", { detail: message.users }));
  } else if (message.type === "hello") {
    dispatchEvent(new CustomEvent("cr:hello", { detail: message.you }));
  }
}

function connect() {
  const socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/live`);
  socket.onopen = () => {
    retry = 0;
    setStatus(true);
  };
  socket.onmessage = (event) => {
    try {
      handle(JSON.parse(String(event.data)) as Message);
    } catch {
      /* ignore malformed messages */
    }
  };
  socket.onclose = () => {
    setStatus(false);
    // Back off 1s, 2s, 4s… up to 30s, with jitter so reconnects don't stampede.
    const delay = Math.min(30_000, 1000 * 2 ** retry) * (0.75 + Math.random() * 0.5);
    retry += 1;
    setTimeout(connect, delay);
  };
}

if ("WebSocket" in window) connect();
