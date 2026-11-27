// Chibi buddies of everyone signed in and on the site right now.
//
// Each buddy is a pixel-art chibi (Minecraft Buddy Widgets' composer) with its
// own little physics: every block on the page (the card, headings, project
// cards, chips, the footer…) is a one-way platform it can walk on. It falls
// under gravity when it steps off an edge, sometimes jumps up onto something
// above, can be grabbed and thrown, and anything that falls off the bottom of
// the page drops back in from the top. Positions are local to each
// visitor; who is online comes from the server over WebSocket.

import { getClip, frameAt, clipDuration, AMBIENT_CLIPS, type ClipId } from "minecraft-buddy-widgets/src/chibi/clips";
import { composeChibi, type ChibiImage } from "minecraft-buddy-widgets/src/chibi/compose";
import type { Facing } from "minecraft-buddy-widgets/src/chibi/layout";
import { loadSkin, reduceTexture, type LoadedSkin, type SkinTexture } from "minecraft-buddy-widgets/src/avatar/skin";
import { demoSkin } from "minecraft-buddy-widgets/src/demoSkin";

export type LiveUser = { pid: string; ign: string; model: "wide" | "slim"; skin: string | null; messages: Partial<Record<MessageState, string>> };
export type MessageState = "click" | "grab" | "throw" | "land" | "walk" | "jump" | "idle";

type Mode = "idle" | "walk" | "air" | "held";
/** The top edge of an element a buddy can stand on, in page coordinates. */
export type Platform = { el: Element; top: number; left: number; right: number };
type World = { platforms: Platform[]; card: Platform; pageHeight: number; pageWidth: number };

const GRAVITY = 1800; // px/s²
const WALK_SPEED = 42; // px/s
const JUMP_REACH = 240; // highest platform (px above) a buddy will jump up to
const JUMP_CLEARANCE = 36; // how far above the target the jump peaks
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
  /** The element the buddy is standing on (null while in the air). */
  private ground: Element | null = null;
  facing: Facing = "right";
  private clip: ClipId = "idle";
  private clipLoop = true;
  private clipStart = performance.now();
  private modeUntil = 0;
  private targetX: number | null = null;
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

  spawn() {
    // Drop in above something on screen, so new buddies are seen.
    const w = this.world();
    const onScreen = w.platforms.filter((p) => p.top > scrollY + 80 && p.top < scrollY + innerHeight - 40);
    const p = onScreen.length ? onScreen[Math.floor(random() * onScreen.length)]! : w.card;
    this.x = p.left + 10 + random() * Math.max(1, p.right - p.left - 20);
    this.y = p.top - 60 - random() * 80;
    this.vx = 0;
    this.vy = 0;
    this.setMode("air");
  }

  private respawnAtTop() {
    const { card } = this.world();
    this.x = card.left + 40 + random() * Math.max(1, card.right - card.left - 80);
    this.y = -120;
    this.vx = (random() - 0.5) * 60;
    this.vy = 0;
    this.spin = 0;
    this.setMode("air");
  }

  private standingOn(): Platform | null {
    return this.ground ? (this.world().platforms.find((p) => p.el === this.ground) ?? null) : null;
  }

  // ----- state machine -----

  private setMode(mode: Mode, now = performance.now()): void {
    this.mode = mode;
    this.targetX = null;
    if (mode !== "idle" && mode !== "walk") this.ground = null;
    if (mode === "idle") {
      this.modeUntil = now + 2000 + random() * 4000;
      const ambient = !reducedMotion && random() < 0.35 && AMBIENT_CLIPS.length ? AMBIENT_CLIPS[Math.floor(random() * AMBIENT_CLIPS.length)]! : "idle";
      this.play(ambient, ambient === "idle");
      this.chat("idle");
    } else if (mode === "walk") {
      const p = this.standingOn();
      if (!p) return this.setMode("air", now);
      // A third of walks head for an edge, where the buddy may step off and fall.
      this.targetX = random() < 0.35 ? (random() < 0.5 ? p.left : p.right) : p.left + random() * Math.max(1, p.right - p.left);
      this.play("walk", true);
      this.chat("walk");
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

  /** Show the owner's message for a state; walk/jump/idle chatter is occasional. */
  chat(state: MessageState, force = false) {
    const text = this.user.messages[state];
    if (!text) return;
    const now = performance.now();
    const chatty = state === "walk" || state === "jump" || state === "idle";
    if (chatty && !force && (now - this.lastChat < CHATTY_COOLDOWN_MS || random() > 0.3)) return;
    this.lastChat = now;
    this.bubble.textContent = text;
    this.bubble.hidden = false;
    window.clearTimeout(this.bubbleTimer);
    this.bubbleTimer = window.setTimeout(() => (this.bubble.hidden = true), BUBBLE_MS);
  }

  /** Jump up onto a platform within reach above, if there is one. */
  private tryJumpUp(from: Platform, now: number) {
    const options = this.world().platforms.filter(
      (p) => p.el !== from.el && p.top < from.top - 20 && from.top - p.top < JUMP_REACH && p.right > this.x - JUMP_REACH && p.left < this.x + JUMP_REACH,
    );
    if (!options.length) return false;
    const target = options[Math.floor(random() * options.length)]!;
    const tx = Math.min(Math.max(this.x, target.left + 10), target.right - 10);
    // Ballistic jump that peaks JUMP_CLEARANCE above the target, then drops onto it.
    const rise = from.top - target.top + JUMP_CLEARANCE;
    this.vy = -Math.sqrt(2 * GRAVITY * rise);
    const flight = -this.vy / GRAVITY + Math.sqrt((2 * JUMP_CLEARANCE) / GRAVITY);
    this.vx = ((tx - this.x) / flight) * 1.1; // a little extra against air drag
    this.facing = tx < this.x ? "left" : "right";
    this.setMode("air", now);
    this.chat("jump");
    return true;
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
      // Platforms are one-way: land on the first top edge crossed while falling.
      if (this.vy > 0) {
        let landing: Platform | null = null;
        for (const p of w.platforms) {
          if (p.top >= prevY && p.top <= this.y && this.x >= p.left && this.x <= p.right && (!landing || p.top < landing.top)) landing = p;
        }
        if (landing) {
          const hard = this.vy > LAND_HARD;
          this.y = landing.top;
          this.vy = 0;
          this.vx = 0;
          this.spin = 0;
          this.ground = landing.el;
          this.setMode("idle", now);
          if (hard) {
            this.play("hurt", false);
            this.chat("land", true);
          }
          return;
        }
      }
      // Off the bottom of the page: drop back in from the top.
      if (this.y > w.pageHeight + 150) this.respawnAtTop();
      return;
    }

    // Standing: follow the platform if the layout moved; fall if it's gone.
    const p = this.standingOn();
    if (!p) {
      this.vx = 0;
      this.vy = 0;
      this.setMode("air", now);
      return;
    }
    this.y = p.top;

    if (this.mode === "idle") {
      this.x = Math.min(Math.max(this.x, p.left), p.right);
      if (!reducedMotion && now > this.modeUntil) {
        if (random() < 0.3 && this.tryJumpUp(p, now)) return;
        this.setMode("walk", now);
      }
      return;
    }

    // Walking.
    const target = Math.min(Math.max(this.targetX ?? this.x, p.left), p.right);
    const dir = Math.sign(target - this.x);
    if (dir) this.facing = dir < 0 ? "left" : "right";
    this.x += dir * WALK_SPEED * dt;
    const atEdge = (dir < 0 && this.x <= p.left) || (dir > 0 && this.x >= p.right);
    if (atEdge && random() < 0.6) {
      // Step off the edge and let gravity take over.
      this.vx = dir * 70;
      this.vy = -120;
      this.setMode("air", now);
      return;
    }
    if (atEdge || Math.abs(target - this.x) < 2) this.setMode("idle", now);
  }

  // ----- drawing -----

  draw(now: number) {
    if (!this.texture) return;
    const k = unit();
    const elapsed = now - this.clipStart;
    const index = reducedMotion && this.mode !== "held" ? 0 : frameIndex(this.clip, elapsed, this.clipLoop);
    let facing: Facing = this.facing;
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
    const rotation = this.mode === "air" || this.mode === "held" ? this.spin : 0;
    Object.assign(this.canvas.style, {
      width: `${width}px`,
      height: `${height}px`,
      transformOrigin: `${footX}px ${footY}px`,
      transform: `translate(${this.x - footX}px, ${this.y - footY}px) rotate(${rotation}deg)`,
    });
    // Label and bubble sit above the figure.
    const centerX = this.x;
    const topY = this.y - figure - 6;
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

  // Everything a buddy can stand on: the card itself and the blocks inside it.
  const PLATFORMS = [
    ".card h1",
    ".card .lede",
    ".card .socials",
    ".card h2",
    ".card .buddy-note",
    ".project",
    ".banner",
    ".project-points",
    ".project-stack",
    ".mini-packs .chip",
    ".skills > div",
    ".heatmap",
    ".foot",
    ".buddy-cta",
  ].join(", ");
  const EDGE_INSET = 6; // feet stay this far inside an element's corners
  const MIN_WIDTH = 40;

  function platformOf(el: Element): Platform | null {
    const rect = el.getBoundingClientRect();
    if (rect.width < MIN_WIDTH || rect.height === 0) return null;
    return { el, top: rect.top + scrollY, left: rect.left + scrollX + EDGE_INSET, right: rect.right + scrollX - EDGE_INSET };
  }

  let world: World = measure();
  function measure(): World {
    const cardPlatform = platformOf(card)!;
    const platforms = [cardPlatform];
    for (const el of card.querySelectorAll(PLATFORMS)) {
      const platform = platformOf(el);
      if (platform) platforms.push(platform);
    }
    return {
      platforms,
      card: cardPlatform,
      pageHeight: document.documentElement.scrollHeight,
      pageWidth: document.documentElement.clientWidth,
    };
  }
  // Re-measure (at most once a frame) whenever the layout may have moved:
  // resizes, fonts loading, and live project updates swapping cards in and out.
  let measureQueued = false;
  const remeasure = () => {
    if (measureQueued) return;
    measureQueued = true;
    requestAnimationFrame(() => {
      measureQueued = false;
      world = measure();
    });
  };
  addEventListener("resize", remeasure);
  new ResizeObserver(remeasure).observe(card);
  new MutationObserver(remeasure).observe(card, { childList: true, subtree: true });
  void document.fonts?.ready.then(remeasure);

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
        buddy.spawn();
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
