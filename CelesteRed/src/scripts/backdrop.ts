// Parallax fallback for browsers without CSS scroll timelines (e.g. Firefox):
// move the fixed back layer by scrollY × rate, wrapped to one tile.

const layer = document.querySelector<HTMLElement>(".bg-back");
const supported = CSS.supports("animation-timeline: scroll()");
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

if (layer && !supported && !reduced) {
  const rate = Number(layer.dataset.rate) || 0.3;
  const tile = Number(layer.dataset.tile) || 1;
  let queued = false;
  const update = () => {
    queued = false;
    layer.style.translate = `0 ${-((scrollY * rate) % tile)}px`;
  };
  addEventListener(
    "scroll",
    () => {
      if (!queued) {
        queued = true;
        requestAnimationFrame(update);
      }
    },
    { passive: true },
  );
  update();
}
