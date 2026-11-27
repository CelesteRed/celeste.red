// Small page behaviours: the "time for me" clock and copy-to-clipboard for Discord.
// The corner buddy (Three.js) loads lazily, and only where WebGL works.

function supportsWebGL() {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

const stage = document.querySelector<HTMLElement>("[data-peek-stage]");
if (stage && supportsWebGL()) {
  import("./buddy")
    .then(({ startBuddy }) => startBuddy(stage))
    .catch((error) => {
      console.warn("Corner buddy failed to load", error);
      stage.remove();
    });
} else {
  stage?.remove();
}

const HOME_ZONE = "America/New_York";

function zoneOffsetMinutes(zone: string, date: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  // Zone offsets are whole quarter hours; rounding drops the seconds we didn't compare.
  return Math.round((asUtc - date.getTime()) / 60000 / 15) * 15;
}

function formatOffset(minutes: number) {
  const sign = minutes < 0 ? "−" : "+";
  const abs = Math.abs(minutes);
  const hours = Math.floor(abs / 60);
  const rest = abs % 60;
  return `UTC${sign}${hours}${rest ? `:${String(rest).padStart(2, "0")}` : ""}`;
}

function relative(hours: number) {
  if (hours === 0) return "same time as you";
  const amount = Number.isInteger(hours) ? `${Math.abs(hours)}h` : `${Math.abs(hours).toFixed(1)}h`;
  return hours > 0 ? `${amount} ahead of you` : `${amount} behind you`;
}

function tickClock(node: HTMLElement) {
  const now = new Date();
  const time = new Intl.DateTimeFormat("en-US", { timeZone: HOME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);
  const homeOffset = zoneOffsetMinutes(HOME_ZONE, now);
  const visitorOffset = -now.getTimezoneOffset();
  node.textContent = `${time} for me in NYC (${formatOffset(homeOffset)}), ${relative((homeOffset - visitorOffset) / 60)}`;
}

const clock = document.querySelector<HTMLElement>("[data-clock]");
if (clock) {
  tickClock(clock);
  setInterval(() => tickClock(clock), 15_000);
}

for (const button of document.querySelectorAll<HTMLButtonElement>("[data-copy]")) {
  const label = button.querySelector<HTMLElement>("[data-copy-label]");
  const original = label?.textContent ?? "";
  button.addEventListener("click", async () => {
    const text = button.dataset.copy ?? "";
    try {
      await navigator.clipboard.writeText(text);
      if (label) label.textContent = `Copied @${text}`;
    } catch {
      if (label) label.textContent = `@${text}`;
    }
    setTimeout(() => {
      if (label) label.textContent = original;
    }, 2000);
  });
}
