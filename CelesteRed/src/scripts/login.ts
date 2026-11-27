// Finishes the visitor Discord sign-in, then returns to the homepage.
const title = document.querySelector<HTMLElement>("[data-login-title]")!;
const message = document.querySelector<HTMLElement>("[data-login-message]")!;

const FRIENDLY: Record<string, string> = {
  bad_state: "The sign-in link expired or was opened in another tab. Try again from the homepage.",
  banned: "This Discord account can't sign in here.",
  not_configured: "Sign-in isn't set up yet.",
  slow_down: "Too many attempts. Wait a minute and try again.",
};

function fail(text: string) {
  title.textContent = "Couldn't sign you in";
  message.textContent = text;
}

async function finish() {
  const params = new URLSearchParams(location.search);
  const code = params.get("code");
  const state = params.get("state");
  const denied = params.get("error");
  history.replaceState(null, "", "/login");
  if (denied) return fail(denied === "access_denied" ? "Sign-in was cancelled on Discord." : "Discord returned an error.");
  if (!code || !state) return fail("Nothing to finish here. Start from the homepage.");
  const response = await fetch("/api/auth/callback", {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ code, state }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) return fail(FRIENDLY[body.error] ?? `Sign-in failed (${response.status}).`);
  location.replace(body.profile ? "/" : "/?buddy=1");
}

finish().catch(() => fail("Something went wrong. Try again."));
