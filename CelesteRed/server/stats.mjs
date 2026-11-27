// Live Modrinth download counts: polled on an interval, change callback on any difference.

const USER_AGENT = "CelesteRed/celeste.red (admin-api; https://celeste.red)";

/**
 * @param {{ api: string, user: string, extra: string[], intervalMs: number,
 *           initial: Record<string, number>, onChange: (downloads: Record<string, number>) => void }} options
 */
export function startStats({ api, user, extra, intervalMs, initial, onChange }) {
  let downloads = { ...initial };
  let running = false;

  async function getJson(url) {
    const response = await fetch(url, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    return response.json();
  }

  async function poll() {
    if (running) return;
    running = true;
    try {
      const own = await getJson(`${api}/user/${encodeURIComponent(user)}/projects`);
      const more = extra.length ? await getJson(`${api}/projects?ids=${encodeURIComponent(JSON.stringify(extra))}`) : [];
      const next = { ...downloads };
      for (const project of [...own, ...more]) {
        if (typeof project?.slug === "string" && Number.isFinite(project.downloads)) next[project.slug] = project.downloads;
      }
      const changed = Object.keys(next).some((slug) => next[slug] !== downloads[slug]);
      downloads = next;
      if (changed) onChange(downloads);
    } catch (error) {
      console.warn("admin-api: Modrinth poll failed:", error.message);
    } finally {
      running = false;
    }
  }

  poll();
  const timer = setInterval(poll, intervalMs);
  timer.unref();
  return {
    get downloads() {
      return downloads;
    },
    poll,
    stop: () => clearInterval(timer),
  };
}
