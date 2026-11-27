// The corner buddy: CelesteRed's skin peeking over the top edge of the card,
// rendered by Minecraft Buddy Widgets' Avatar Peek. Clicking his head pets him
// (the library's hearts) and opens the widget library on GitHub.
// Loaded lazily (it pulls in Three.js) by src/scripts/page.ts.

import { AvatarPeek } from "minecraft-buddy-widgets/src/avatar/AvatarPeek";
import { loadSkin } from "minecraft-buddy-widgets/src/avatar/skin";

export const BUDDY_REPO_URL = "https://github.com/CelesteRed/Minecraft-Buddy-Widgets";

export async function startBuddy(stage: HTMLElement) {
  const avatar = new AvatarPeek({ stage });
  avatar.setSkin(await loadSkin(stage.dataset.skin ?? "/img/celeste-skin.png"));
  stage.classList.add("is-ready");

  // The library pets on pointerdown; a click on the head also opens the repo.
  // `hitsHead` is the library's own ray test, so the hit area matches the model.
  const hitsHead = (x: number, y: number): boolean => avatar["hitsHead"](x, y);
  addEventListener("click", (event) => {
    if (event.button !== 0 || !hitsHead(event.clientX, event.clientY)) return;
    event.preventDefault();
    window.open(BUDDY_REPO_URL, "_blank", "noopener");
  });
  return avatar;
}
