// Visitor accounts on the homepage: Discord sign-in -> Minecraft name ->
// buddy messages. The buddy itself appears via presence (buddies-boot.ts).

import type { LiveUser, MessageState } from "./buddies";

type Profile = LiveUser;
type Account = { user: { name: string; username: string }; admin: boolean; profile: Profile | null };

const root = document.querySelector<HTMLElement>("[data-account]");
const dialog = document.querySelector<HTMLDialogElement>("[data-account-dialog]");

async function api(path: string, init: RequestInit = {}) {
  const response = await fetch(path, { credentials: "same-origin", ...init });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error || `Request failed (${response.status})`), { status: response.status });
  return body;
}

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

if (root && dialog) {
  const join = root.querySelector<HTMLAnchorElement>("[data-account-join]")!;
  const open = root.querySelector<HTMLButtonElement>("[data-account-open]")!;
  const onlineBadge = root.querySelector<HTMLElement>("[data-online]")!;
  const who = dialog.querySelector<HTMLElement>("[data-account-who]")!;
  const ignForm = dialog.querySelector<HTMLFormElement>("[data-ign-form]")!;
  const ignStatus = dialog.querySelector<HTMLElement>("[data-ign-status]")!;
  const messagesForm = dialog.querySelector<HTMLFormElement>("[data-messages-form]")!;
  const messagesStatus = dialog.querySelector<HTMLElement>("[data-messages-status]")!;
  const preview = dialog.querySelector<HTMLElement>("[data-account-preview]")!;
  let account: Account | null = null;
  let previewBuddy: { setSkin(skin: unknown): void } | null = null;

  const setStatus = (element: HTMLElement, text: string, kind: "" | "ok" | "error" = "") => {
    element.textContent = text;
    element.dataset.kind = kind;
  };

  async function showPreview(profile: Profile) {
    preview.hidden = false;
    const [{ ChibiBuddy }, { loadSkin }, { demoSkin }] = await Promise.all([
      import("minecraft-buddy-widgets/src/chibi/ChibiBuddy"),
      import("minecraft-buddy-widgets/src/avatar/skin"),
      import("minecraft-buddy-widgets/src/demoSkin"),
    ]);
    previewBuddy ??= new ChibiBuddy({ stage: preview, unit: 3, wander: true });
    const skin = profile.skin ? await loadSkin(profile.skin, profile.model).catch(() => demoSkin()) : demoSkin();
    previewBuddy.setSkin(skin);
  }

  function render() {
    const signedIn = Boolean(account);
    join.hidden = signedIn;
    open.hidden = !signedIn;
    if (!account) return;
    const { profile, user } = account;
    open.textContent = profile ? `🧸 Your buddy: ${profile.ign}` : "🧸 Pick your Minecraft name";
    who.textContent = `Signed in with Discord as ${user.name || user.username}.`;
    const ignInput = ignForm.elements.namedItem("ign") as HTMLInputElement;
    if (profile) ignInput.value = profile.ign;
    messagesForm.hidden = !profile;
    for (const input of messagesForm.querySelectorAll<HTMLInputElement>("input[name]")) {
      input.value = profile?.messages[input.name as MessageState] ?? "";
    }
    if (profile && dialog!.open) void showPreview(profile);
  }

  async function load() {
    try {
      account = await api("/api/account");
    } catch {
      account = null;
    }
    render();
    const params = new URLSearchParams(location.search);
    if (params.has("buddy")) {
      history.replaceState(null, "", location.pathname);
      if (account) openDialog();
    }
  }

  function openDialog() {
    dialog!.showModal();
    if (account?.profile) void showPreview(account.profile);
    else (ignForm.elements.namedItem("ign") as HTMLInputElement).focus();
  }

  open.addEventListener("click", openDialog);

  ignForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const ign = (ignForm.elements.namedItem("ign") as HTMLInputElement).value.trim();
    setStatus(ignStatus, "Looking up your skin…");
    try {
      account = await api("/api/account/ign", json("POST", { ign }));
      setStatus(ignStatus, `Got it, ${account!.profile!.ign}! Your buddy is on the page now.`, "ok");
      render();
      void showPreview(account!.profile!);
    } catch (error) {
      setStatus(ignStatus, (error as Error).message, "error");
    }
  });

  messagesForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const messages = Object.fromEntries(
      [...messagesForm.querySelectorAll<HTMLInputElement>("input[name]")].map((input) => [input.name, input.value]),
    );
    setStatus(messagesStatus, "Saving…");
    try {
      account = await api("/api/account/messages", json("PUT", { messages }));
      setStatus(messagesStatus, "Saved. Everyone online sees the new messages.", "ok");
      render();
    } catch (error) {
      setStatus(messagesStatus, (error as Error).message, "error");
    }
  });

  dialog.querySelector("[data-sign-out]")!.addEventListener("click", async () => {
    await api("/api/auth/logout", { method: "POST" }).catch(() => {});
    location.reload();
  });

  dialog.querySelector("[data-delete-account]")!.addEventListener("click", async () => {
    if (!confirm("Delete your account and remove your buddy from the site?")) return;
    await api("/api/account", { method: "DELETE" }).catch(() => {});
    location.reload();
  });

  addEventListener("cr:presence", (event) => {
    const count = ((event as CustomEvent<unknown[]>).detail ?? []).length;
    onlineBadge.hidden = count === 0;
    onlineBadge.textContent = count === 1 ? "1 buddy online" : `${count} buddies online`;
  });

  void load();
}
