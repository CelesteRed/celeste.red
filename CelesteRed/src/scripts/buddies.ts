// Chibi buddies of everyone signed in and on the site right now.
//
// Each buddy is a pixel-art chibi (Minecraft Buddy Widgets' composer) with its
// own little physics: it walks along the top of the card, climbs up and down the
// card's sides, can be grabbed and thrown, and anything that falls off the
// bottom of the page drops back in from the top. Positions are local to each
// visitor; who is online comes from the server over WebSocket.

import { getClip, frameAt, clipDuration, AMBIENT_CLIPS, type ClipId } from "minecraft-buddy-widgets/src/chibi/clips";
import { composeChibi, type ChibiImage } from "minecraft-buddy-widgets/src/chibi/compose";
import type { Facing } from "minecraft-buddy-widgets/src/chibi/layout";
import { loadSkin, reduceTexture, type LoadedSkin, type SkinTexture } from "minecraft-buddy-widgets/src/avatar/skin";
import { demoSkin } from "minecraft-buddy-widgets/src/demoSkin";

export type LiveUser = { pid: string; ign: string; model: "wide" | "slim"; skin: string | null; messages: Partial<Record<MessageState, string>> };
export type MessageState = "click" | "grab" | "throw" | "land" | "walk" | "climb" | "idle";

type Mode = "idle" | "walk" | "climb" | "air" | "held";
type Wall = "left" | "right";
type World = { top: number; left: number; right: number; bottom: number; pageHeight: number; pageWidth: number };

const GRAVITY = 1800; // px/s²
const WALK_SPEED = 42; // px/s
const CLIMB_SPEED = 30;
const AIR_DRAG = 0.35; // per second
const LAND_HARD = 700; // px/s downward speed that makes a buddy go "ouch"
const BUBBLE_MS = 3200;
const CHATTY_COOLDOWN_MS = 9000;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const random = Math.random;

const unit = () => (innerWidth < 520 ? 1.5 : 2); // CSS px per sprite pixel

function frameIndex(clip: ClipId, elapsed: number, loop: boolean) {
  const data = getClip(clip);
  const duration = clipDuration(data);
  const time = loop && duration > 0 ? elapsed % duration : Math.min(elapsed, Math.max(0, duration - 1));
  return frameAt(data, time).index;
}

class Buddy {
  readonly el: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  private readonly tag: HTMLSpanElement;
  private readonly bubble: HTMLSpanElement;
  private texture: SkinTexture | null = null;
  private model: "wide" | "slim";
  private cache = new Map<string, ChibiImage>();
  private shownKey = "";
  private image: ChibiImage | null = null;

  user: LiveUser;
  x = 0;
  y = 0;
  vx = 0;
  vy = 0;
  mode: Mode = "air";
  wall: Wall = "left";
  facing: Facing = "right";
  private clip: ClipId = "idle";
  private clipLoop = true;
  private clipStart = performance.now();
  private modeUntil = 0;
  private targetX: number | null = null;
  private climbDir = -1;
  private lastChat = 0;
  private bubbleTimer: number | undefined;
  private spin = 0;
  // Dragging
  private pointerId: number | null = null;
  private grabDX = 0;
  private grabDY = 0;
  private dragged = false;
  private downAt = { x: 0, y: 0 };
  private trail: { x: number; y: number; t: number }[] = [];

  constructor(user: LiveUser, private readonly world: () => World, layer: HTMLElement, mine: boolean) {
    this.user = user;
    this.model = user.model;
    this.el = document.createElement("div");
    this.el.className = `buddy${mine ? " buddy--mine" : ""}`;
    this.canvas = document.createElement("canvas");
    this.canvas.className = "buddy-sprite";
    this.canvas.setAttribute("role", "img");
    this.canvas.setAttribute("aria-label", `${user.ign}'s buddy`);
    this.context = this.canvas.getContext("2d")!;
    this.tag = document.createElement("span");
    this.tag.className = "buddy-tag";
    this.tag.textContent = mine ? `${user.ign} (you)` : user.ign;
    this.bubble = document.createElement("span");
    this.bubble.className = "buddy-bubble";
    this.bubble.hidden = true;
    this.el.append(this.canvas, this.tag, this.bubble);
    layer.append(this.el);
    this.listen();
    void this.loadSkin();
  }

  setMine(mine: boolean) {
    this.el.classList.toggle("buddy--mine", mine);
    this.tag.textContent = mine ? `${this.user.ign} (you)` : this.user.ign;
  }

  update(user: LiveUser) {
    const skinChanged = user.skin !== this.user.skin || user.model !== this.user.model;
    this.user = user;
    this.tag.textContent = this.el.classList.contains("buddy--mine") ? `${user.ign} (you)` : user.ign;
    if (skinChanged) {
      this.model = user.model;
      void this.loadSkin();
    }
  }

  private async loadSkin() {
    let skin: LoadedSkin;
    try {
      skin = this.user.skin ? await loadSkin(this.user.skin, this.user.model) : demoSkin();
    } catch {
      skin = demoSkin();
    }
    this.texture = reduceTexture(skin.texture, 64);
    this.cache.clear();
    this.shownKey = "";
  }

  // ----- placement -----

  spawnOnCard() {
    const w = this.world();
    this.x = w.left + 40 + random() * Math.max(1, w.right - w.left - 80);
    this.y = w.top - 60 - random() * 80;
    this.vx = 0;
    this.vy = 0;
    this.setMode("air");
  }

  private respawnAtTop() {
    const w = this.world();
    this.x = w.left + 40 + random() * Math.max(1, w.right - w.left - 80);
    this.y = -120;
    this.vx = (random() - 0.5) * 60;
    this.vy = 0;
    this.spin = 0;
    this.setMode("air");
  }

  // ----- state machine -----

  private setMode(mode: Mode, now = performance.now()) {
    this.mode = mode;
    this.targetX = null;
    if (mode === "idle") {
      this.modeUntil = now + 2000 + random() * 4000;
      const ambient = !reducedMotion && random() < 0.35 && AMBIENT_CLIPS.length ? AMBIENT_CLIPS[Math.floor(random() * AMBIENT_CLIPS.length)]! : "idle";
      this.play(ambient, ambient === "idle");
      this.chat("idle");
    } else if (mode === "walk") {
      const w = this.world();
      // A third of walks head for an edge, where the buddy may climb down the side.
      this.targetX = random() < 0.35 ? (random() < 0.5 ? w.left + 10 : w.right - 10) : w.left + 20 + random() * Math.max(1, w.right - w.left - 40);
      this.play("walk", true);
      this.chat("walk");
    } else if (mode === "climb") {
      this.modeUntil = now + 2500 + random() * 5000;
      this.play("walk", true);
      this.chat("climb");
    } else if (mode === "held") {
      this.play("shiver", true);
    } else if (mode === "air") {
      this.play("jump", false);
    }
  }

  private play(clip: ClipId, loop: boolean) {
    this.clip = clip;
    this.clipLoop = loop;
    this.clipStart = performance.now();
  }

  /** Show the owner's message for a state; walk/climb/idle chatter is occasional. */
  chat(state: MessageState, force = false) {
    const text = this.user.messages[state];
    if (!text) return;
    const now = performance.now();
    const chatty = state === "walk" || state === "climb" || state === "idle";
    if (chatty && !force && (now - this.lastChat < CHATTY_COOLDOWN_MS || random() > 0.3)) return;
    this.lastChat = now;
    this.bubble.textContent = text;
    this.bubble.hidden = false;
    window.clearTimeout(this.bubbleTimer);
    this.bubbleTimer = window.setTimeout(() => (this.bubble.hidden = true), BUBBLE_MS);
  }

  step(dt: number, now: number) {
    const w = this.world();
    if (this.mode === "held") return;

    if (this.mode === "air") {
      this.vy += GRAVITY * dt;
      this.vx *= Math.exp(-AIR_DRAG * dt);
      const prevY = this.y;
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      this.spin = this.vy > 0 || Math.abs(this.vx) > 200 ? this.spin + (this.vx / 4) * dt : this.spin * 0.9;
      // Bounce off the page's sides.
      if (this.x < 16 && this.vx < 0) (this.x = 16), (this.vx = -this.vx * 0.5);
      if (this.x > w.pageWidth - 16 && this.vx > 0) (this.x = w.pageWidth - 16), (this.vx = -this.vx * 0.5);
      // Land on the top of the card when coming down onto it.
      if (this.vy > 0 && prevY <= w.top && this.y >= w.top && this.x > w.left + 8 && this.x < w.right - 8) {
        const hard = this.vy > LAND_HARD;
        this.y = w.top;
        this.vy = 0;
        this.vx = 0;
        this.spin = 0;
        this.setMode("idle", now);
        if (hard) {
          this.play("hurt", false);
          this.chat("land", true);
        }
        return;
      }
      // Off the bottom of the page: drop back in from the top.
      if (this.y > w.pageHeight + 150) this.respawnAtTop();
      return;
    }

    if (this.mode === "idle") {
      this.y = w.top;
      this.x = Math.min(Math.max(this.x, w.left + 12), w.right - 12);
      if (!reducedMotion && now > this.modeUntil) this.setMode("walk", now);
      return;
    }

    if (this.mode === "walk") {
      this.y = w.top;
      const target = this.targetX ?? this.x;
      const dir = Math.sign(target - this.x);
      this.facing = dir < 0 ? "left" : "right";
      this.x += dir * WALK_SPEED * dt;
      const atEdge = this.x <= w.left + 14 || this.x >= w.right - 14;
      if (atEdge && random() < 0.5) {
        // Over the edge and down the side of the card.
        this.wall = this.x <= w.left + 14 ? "left" : "right";
        this.x = this.wall === "left" ? w.left : w.right;
        this.y = w.top + 30;
        this.climbDir = 1;
        this.setMode("climb", now);
        return;
      }
      if (atEdge || Math.abs(target - this.x) < 2) this.setMode("idle", now);
      return;
    }

    if (this.mode === "climb") {
      this.x = this.wall === "left" ? w.left : w.right;
      this.y += this.climbDir * CLIMB_SPEED * dt;
      if (now > this.modeUntil) {
        // Change direction now and then; sometimes just let go.
        if (random() < 0.25) {
          this.vx = this.wall === "left" ? -80 : 80;
          this.vy = -60;
          this.setMode("air", now);
          return;
        }
        this.climbDir = random() < 0.6 ? -1 : 1;
        this.modeUntil = now + 2500 + random() * 5000;
        this.chat("climb");
      }
      if (this.y <= w.top) {
        // Pull up onto the top of the card.
        this.y = w.top;
        this.x = this.wall === "left" ? w.left + 18 : w.right - 18;
        this.setMode("idle", now);
      } else if (this.y >= w.bottom - 10) {
        this.vx = this.wall === "left" ? -60 : 60;
        this.vy = 0;
        this.setMode("air", now);
      }
    }
  }

  // ----- drawing -----

  draw(now: number) {
    if (!this.texture) return;
    const k = unit();
    const elapsed = now - this.clipStart;
    const index = reducedMotion && this.mode !== "held" ? 0 : frameIndex(this.clip, elapsed, this.clipLoop);
    let facing: Facing = this.facing;
    if (this.mode === "climb") facing = (this.climbDir < 0) === (this.wall === "left") ? "left" : "right";
    const key = `${this.clip}:${index}:${facing}`;
    if (key !== this.shownKey) {
      let image = this.cache.get(key);
      if (!image) {
        image = composeChibi(this.texture, { model: this.model, resolution: "native", facing, outline: 1, pose: getClip(this.clip).frames[index] });
        this.cache.set(key, image);
      }
      if (this.canvas.width !== image.width || this.canvas.height !== image.height) {
        this.canvas.width = image.width;
        this.canvas.height = image.height;
      }
      this.context.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
      this.image = image;
      this.shownKey = key;
    }
    const image = this.image!;
    const css = k / image.scale;
    const width = image.width * css;
    const height = image.height * css;
    const footX = image.anchorX * css;
    const footY = image.groundY * css;
    const figure = (image.groundY - image.topY) * css;
    const rotation = this.mode === "climb" ? (this.wall === "left" ? -90 : 90) : this.mode === "air" || this.mode === "held" ? this.spin : 0;
    Object.assign(this.canvas.style, {
      width: `${width}px`,
      height: `${height}px`,
      transformOrigin: `${footX}px ${footY}px`,
      transform: `translate(${this.x - footX}px, ${this.y - footY}px) rotate(${rotation}deg)`,
    });
    // Label and bubble sit above the figure (beside it while climbing).
    const centerX = this.mode === "climb" ? this.x + (this.wall === "left" ? -figure / 2 : figure / 2) : this.x;
    const topY = this.mode === "climb" ? this.y - 34 : this.y - figure - 6;
    this.tag.style.transform = `translate(${centerX}px, ${topY}px) translate(-50%, -100%)`;
    this.bubble.style.transform = `translate(${centerX}px, ${topY - 18}px) translate(-50%, -100%)`;
  }

  // ----- grabbing and throwing -----

  private listen() {
    const toPage = (event: PointerEvent) => ({ x: event.pageX, y: event.pageY });
    this.canvas.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      this.pointerId = event.pointerId;
      this.canvas.setPointerCapture(event.pointerId);
      const p = toPage(event);
      this.downAt = p;
      this.grabDX = this.x - p.x;
      this.grabDY = this.y - p.y;
      this.dragged = false;
      this.trail = [{ ...p, t: performance.now() }];
    });
    this.canvas.addEventListener("pointermove", (event) => {
      if (event.pointerId !== this.pointerId) return;
      const p = toPage(event);
      if (!this.dragged && Math.hypot(p.x - this.downAt.x, p.y - this.downAt.y) > 5) {
        this.dragged = true;
        this.spin = 0;
        this.setMode("held");
        this.chat("grab", true);
        this.el.classList.add("is-held");
      }
      if (this.dragged) {
        this.x = p.x + this.grabDX;
        this.y = p.y + this.grabDY;
        const now = performance.now();
        this.trail.push({ ...p, t: now });
        while (this.trail.length > 2 && now - this.trail[0]!.t > 90) this.trail.shift();
        this.spin = Math.max(-25, Math.min(25, (p.x - (this.trail[this.trail.length - 2]?.x ?? p.x)) * 1.5));
      }
    });
    const release = (event: PointerEvent) => {
      if (event.pointerId !== this.pointerId) return;
      this.pointerId = null;
      this.el.classList.remove("is-held");
      if (!this.dragged) {
        this.play("jump", false);
        this.chat("click", true);
        return;
      }
      const first = this.trail[0]!;
      const last = this.trail[this.trail.length - 1]!;
      const seconds = Math.max(0.016, (last.t - first.t) / 1000);
      this.vx = Math.max(-2500, Math.min(2500, (last.x - first.x) / seconds));
      this.vy = Math.max(-2500, Math.min(2500, (last.y - first.y) / seconds));
      this.setMode("air");
      if (Math.hypot(this.vx, this.vy) > 400) this.chat("throw", true);
    };
    this.canvas.addEventListener("pointerup", release);
    this.canvas.addEventListener("pointercancel", release);
  }

  remove() {
    window.clearTimeout(this.bubbleTimer);
    this.el.remove();
  }
}

// ---------- the playground ----------

export function startBuddies(card: HTMLElement) {
  const layer = document.createElement("div");
  layer.className = "buddies";
  layer.setAttribute("aria-label", "Visitors online now");
  document.body.append(layer);

  let world: World = measure();
  function measure(): World {
    const rect = card.getBoundingClientRect();
    return {
      top: rect.top + scrollY,
      left: rect.left + scrollX,
      right: rect.right + scrollX,
      bottom: rect.bottom + scrollY,
      pageHeight: document.documentElement.scrollHeight,
      pageWidth: document.documentElement.clientWidth,
    };
  }
  const remeasure = () => (world = measure());
  addEventListener("resize", remeasure);
  new ResizeObserver(remeasure).observe(card);

  const buddies = new Map<string, Buddy>();
  let you: string | null = null;
  let frame = 0;
  let last = performance.now();

  function loop(now: number) {
    frame = 0;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    for (const buddy of buddies.values()) {
      buddy.step(dt, now);
      buddy.draw(now);
    }
    if (buddies.size && document.visibilityState === "visible") frame = requestAnimationFrame(loop);
  }
  const wake = () => {
    if (!frame && buddies.size) {
      last = performance.now();
      frame = requestAnimationFrame(loop);
    }
  };
  document.addEventListener("visibilitychange", wake);

  return {
    setYou(pid: string | null) {
      you = pid;
      for (const [id, buddy] of buddies) buddy.setMine(id === you);
    },
    setUsers(users: LiveUser[]) {
      const seen = new Set<string>();
      for (const user of users) {
        seen.add(user.pid);
        const existing = buddies.get(user.pid);
        if (existing) {
          existing.update(user);
          continue;
        }
        const buddy = new Buddy(user, () => world, layer, user.pid === you);
        buddy.spawnOnCard();
        buddies.set(user.pid, buddy);
      }
      for (const [pid, buddy] of buddies) {
        if (!seen.has(pid)) {
          buddy.remove();
          buddies.delete(pid);
        }
      }
      layer.hidden = buddies.size === 0;
      wake();
    },
  };
}
