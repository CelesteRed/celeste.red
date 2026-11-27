// Keeps the age in the intro current, and during May plays a one-time
// "birthday" roll: the number slides from last year's age to this year's.
// A cookie remembers that this visitor has seen it this year.

import { ageOn, isBirthdayMonth } from "../lib/age";

const COOKIE = "cr_bday_seen";
const element = document.querySelector<HTMLElement>("[data-age]");

function seenThisYear(year: number) {
  return document.cookie.split("; ").some((part) => part === `${COOKIE}=${year}`);
}

function rememberSeen(year: number) {
  document.cookie = `${COOKIE}=${year}; Max-Age=${400 * 24 * 3600}; Path=/; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
}

/** A column of digits that slides to `digit`. */
function digitColumn(digit: number) {
  const column = document.createElement("span");
  column.className = "odo-col";
  column.setAttribute("aria-hidden", "true");
  const strip = document.createElement("span");
  strip.className = "odo-strip";
  for (let d = 0; d <= 9; d += 1) {
    const cell = document.createElement("span");
    cell.textContent = String(d);
    strip.append(cell);
  }
  strip.style.transform = `translateY(${-digit * 10}%)`;
  column.append(strip);
  return { column, strip };
}

function confetti(anchor: HTMLElement) {
  const burst = document.createElement("span");
  burst.className = "odo-confetti";
  burst.setAttribute("aria-hidden", "true");
  const colors = ["#e63e5c", "#ff7a90", "#5fcf7e", "#f4c95d", "#7e57ff", "#ece4e8"];
  for (let i = 0; i < 18; i += 1) {
    const bit = document.createElement("i");
    const angle = (Math.PI * 2 * i) / 18 + Math.random() * 0.3;
    const distance = 28 + Math.random() * 34;
    bit.style.setProperty("--dx", `${Math.cos(angle) * distance}px`);
    bit.style.setProperty("--dy", `${Math.sin(angle) * distance - 18}px`);
    bit.style.background = colors[i % colors.length]!;
    bit.style.animationDelay = `${Math.random() * 80}ms`;
    burst.append(bit);
  }
  anchor.append(burst);
  setTimeout(() => burst.remove(), 1600);
}

function roll(target: HTMLElement, from: number, to: number) {
  const width = String(to).length;
  const fromDigits = String(from).padStart(width, "0").split("").map(Number);
  const toDigits = String(to).split("").map(Number);
  target.textContent = "";
  target.classList.add("odo");
  target.setAttribute("aria-label", String(to));
  const strips = fromDigits.map((digit) => {
    const { column, strip } = digitColumn(digit);
    target.append(column);
    return strip;
  });
  // Start the slide after the page has settled.
  setTimeout(() => {
    strips.forEach((strip, index) => {
      strip.style.transitionDelay = `${index * 120}ms`;
      strip.style.transform = `translateY(${-toDigits[index]! * 10}%)`;
    });
    setTimeout(() => {
      target.classList.add("is-birthday");
      confetti(target);
    }, 900);
  }, 700);
}

if (element) {
  const now = new Date();
  const age = ageOn(now);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (isBirthdayMonth(now)) {
    element.classList.add("is-birthday");
    element.title = "It's my birthday month!";
    if (!seenThisYear(now.getFullYear()) && !reduced) {
      element.classList.remove("is-birthday");
      roll(element, age - 1, age);
    } else {
      element.textContent = String(age);
    }
    rememberSeen(now.getFullYear());
  } else {
    element.textContent = String(age);
  }
}
