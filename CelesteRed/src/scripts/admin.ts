// /admin flow: session check -> 3×3 puzzle -> Discord login -> admin view.
// Discord redirects back to /admin?code=…&state=…, which we hand to the API.

import { startEditor } from "./admin-editor";

type View = "loading" | "puzzle" | "login" | "admin" | "error";
type Admin = { id: string; username: string; name: string; avatar: string | null };

/** Box indices (0-8, row by row) to press in order. 4 is the middle square. */
const SEQUENCE = [4, 4, 4, 4];

const card = document.querySelector<HTMLElement>("[data-admin]")!;
const grid = card.querySelector<HTMLElement>(".grid")!;
const $ = <T extends HTMLElement>(selector: string) => card.querySelector<T>(selector)!;

function show(view: View) {
  card.dataset.view = view;
}

function fail(message: string) {
  $("[data-error]").textContent = message;
  show("error");
}

function showAdmin(admin: Admin) {
  $("[data-name]").textContent = admin.name || admin.username;
  $("[data-username]").textContent = `@${admin.username}`;
  const avatar = $<HTMLImageElement>("[data-avatar]");
  if (admin.avatar) {
    avatar.src = `https://cdn.discordapp.com/avatars/${admin.id}/${admin.avatar}.png?size=96`;
    avatar.hidden = false;
  }
  show("admin");
  startEditor($("[data-editor]"), () => startPuzzle()).catch((error) => {
    $("[data-editor]").textContent = `Couldn't load content: ${(error as Error).message}`;
  });
}

const FRIENDLY: Record<string, string> = {
  bad_state: "The login link expired or was opened in another tab. Start again.",
  not_configured: "Discord login isn't set up on the server yet.",
  slow_down: "Too many attempts. Wait a minute and try again.",
  login_failed: "Discord didn't accept the login. Try again.",
};

async function finishLogin(code: string, state: string) {
  show("loading");
  const response = await fetch("/api/auth/callback", {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ code, state }),
  });
  const body = await response.json().catch(() => ({}));
  if (response.ok) return showAdmin(body.user as Admin);
  if (body.error === "not_admin") {
    return fail(`That Discord account isn't an admin (user ID ${body.id}).`);
  }
  fail(FRIENDLY[body.error] ?? `Login failed (${response.status}).`);
}

function startPuzzle() {
  let step = 0;
  const boxes = [...grid.querySelectorAll<HTMLButtonElement>("[data-box]")];
  grid.classList.remove("is-solved");
  show("puzzle");

  for (const box of boxes) {
    box.onclick = () => {
      const index = Number(box.dataset.box);
      box.classList.add("is-pressed");
      setTimeout(() => box.classList.remove("is-pressed"), 140);

      if (index === SEQUENCE[step]) {
        step += 1;
      } else {
        step = index === SEQUENCE[0] ? 1 : 0;
        grid.classList.remove("is-wrong");
        void grid.offsetWidth; // restart the shake animation
        grid.classList.add("is-wrong");
      }

      if (step === SEQUENCE.length) {
        grid.classList.add("is-solved");
        setTimeout(() => {
          show("login");
          $<HTMLAnchorElement>("[data-login]").focus();
        }, 450);
      }
    };
  }
}

$("[data-logout]").addEventListener("click", async () => {
  await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
  startPuzzle();
});

$("[data-retry]").addEventListener("click", () => startPuzzle());

async function init() {
  const params = new URLSearchParams(location.search);
  const code = params.get("code");
  const state = params.get("state");
  const denied = params.get("error");
  if (code || denied) history.replaceState(null, "", "/admin");

  if (denied) return fail(denied === "access_denied" ? "Login was cancelled on Discord." : "Discord returned an error.");
  if (code && state) return finishLogin(code, state);

  const me = await fetch("/api/auth/me", { credentials: "same-origin" }).catch(() => null);
  const session = me?.ok ? ((await me.json()) as Admin & { admin: boolean }) : null;
  // Signed in as a visitor (not an admin): still show the puzzle.
  if (session?.admin) return showAdmin(session);
  startPuzzle();
}

init().catch(() => fail("Something went wrong. Try again."));
