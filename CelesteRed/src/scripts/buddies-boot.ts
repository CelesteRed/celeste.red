// Loads the buddies engine only once someone with a buddy is online.
import type { LiveUser } from "./buddies";

const card = document.querySelector<HTMLElement>(".card");
let users: LiveUser[] = [];
let you: string | null = null;
let engine: Awaited<ReturnType<typeof import("./buddies")["startBuddies"]>> | null = null;
let loading: Promise<void> | null = null;

function boot() {
  if (!card || loading) return;
  loading = import("./buddies").then(({ startBuddies }) => {
    engine = startBuddies(card);
    engine.setYou(you);
    engine.setUsers(users);
  });
}

addEventListener("cr:hello", (event) => {
  you = (event as CustomEvent<string | null>).detail;
  engine?.setYou(you);
});

addEventListener("cr:presence", (event) => {
  users = (event as CustomEvent<LiveUser[]>).detail ?? [];
  if (engine) engine.setUsers(users);
  else if (users.length) boot();
});
