// Unit tests for the shared renderer. Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { fillPage, liveMarkers, plainText, renderBanner, renderInline, renderProject, renderSection, safeImage, safeUrl } from "./render.mjs";

const ctx = { downloads: { "celeste-create-hell": 1574, cosmiq: 781 } };

const project = (overrides = {}) => ({
  id: "demo",
  name: "Demo",
  summary: "",
  visibility: "public",
  live: false,
  hidden: false,
  icon: null,
  note: "",
  highlights: [],
  stack: [],
  links: [],
  banner: null,
  ...overrides,
});

test("inline markdown: emphasis, code, strike, line breaks", () => {
  assert.equal(renderInline("**bold** and *it* and _it2_ ~~gone~~ `x<y`"), "<strong>bold</strong> and <em>it</em> and <em>it2</em> <del>gone</del> <code>x&lt;y</code>");
  assert.equal(renderInline("a\nb"), "a<br>b");
  assert.equal(renderInline("snake_case_name stays"), "snake_case_name stays");
});

test("inline markdown escapes HTML and drops unsafe links", () => {
  assert.equal(renderInline('<img src=x onerror="alert(1)">'), "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  assert.equal(renderInline("[x](javascript:alert(1))"), "[x](javascript:alert(1))");
  assert.equal(renderInline("[x](data:text/html,hi)"), "[x](data:text/html,hi)");
  assert.equal(renderInline('[a](https://ok.example/?q="><script>)'), '[a](https://ok.example/?q=&quot;&gt;&lt;script&gt;)');
  assert.equal(renderInline("[site](https://a.example/x?y=1&z=2)"), '<a href="https://a.example/x?y=1&amp;z=2" rel="noopener" target="_blank">site</a>');
  assert.equal(renderInline("[**bold** link](/admin)"), '<a href="/admin" rel="noopener" target="_blank"><strong>bold</strong> link</a>');
  assert.equal(renderInline("\u00000\u0000"), "0");
});

test("download tokens render live counters", () => {
  assert.equal(renderInline("{{downloads:celeste-create-hell}} downloads", ctx), '<span class="dl-live" data-dl="celeste-create-hell">1.6k</span> downloads');
  assert.equal(renderInline("{{downloads:total}}", ctx), '<span class="dl-live" data-dl-total>2.4k</span>');
  assert.equal(renderInline("{{downloads:unknown}}", ctx), '<span class="dl-live" data-dl="unknown">0</span>');
  assert.equal(plainText("Modrinth · {{downloads:cosmiq}}", ctx), "Modrinth · 781");
});

test("URL and image allowlists", () => {
  assert.equal(safeUrl("https://x.example"), "https://x.example");
  assert.equal(safeUrl("mailto:a@b.c"), "mailto:a@b.c");
  assert.equal(safeUrl("/admin"), "/admin");
  for (const bad of ["javascript:alert(1)", "//evil.example", "data:x", "https://x y", ""]) assert.equal(safeUrl(bad), null, bad);
  assert.equal(safeImage("/uploads/abc123.webp"), "/uploads/abc123.webp");
  for (const bad of ["https://x/y.png", "/uploads/../etc/passwd.png", "/uploads/a.svg", "/elsewhere/a.png"]) assert.equal(safeImage(bad), null, bad);
});

test("project card: hidden projects are skipped, bullets capped at three", () => {
  const visible = project({ id: "a", name: "A <b>", highlights: ["1", "2", "3", "4"], stack: ["Java"] });
  const hidden = project({ id: "b", name: "B", hidden: true });
  const html = renderSection({ id: "web", projects: [visible, hidden] }, ctx);
  assert.match(html, /data-project="a"/);
  assert.doesNotMatch(html, /data-project="b"/);
  assert.match(html, /A &lt;b&gt;/);
  assert.equal((html.match(/<li>/g) ?? []).length, 3 + 1);
});

test("links get brand icons and unsafe links are dropped", () => {
  const html = renderProject(project({ links: [{ label: "GitHub", href: "https://github.com/x" }, { label: "Bad", href: "javascript:1" }] }), ctx);
  assert.match(html, /href="https:\/\/github.com\/x"/);
  assert.match(html, /<svg/);
  assert.doesNotMatch(html, /javascript/);
});

test("banner: sanitised accent and image, link optional", () => {
  const banner = { kicker: "Hi", title: "**T**", cta: "go", url: "https://x.example", image: "/uploads/a.png", accent: "red;}body{x" };
  const html = renderBanner(banner, project({ icon: "/img/modrinth/a.webp" }), ctx);
  assert.match(html, /^<a class="banner banner--image" href="https:\/\/x.example"/);
  assert.match(html, /--banner-accent: #7e57ff/);
  assert.match(html, /--banner-image: url\(&#39;\/uploads\/a.png&#39;\)/);
  assert.match(html, /<strong>T<\/strong>/);
  assert.match(html, /go →/);
  const plain = renderBanner({ ...banner, url: "", image: "" }, project(), ctx);
  assert.match(plain, /^<div class="banner"/);
  assert.doesNotMatch(plain, /banner-cta/);
});

test("fillPage swaps live sections and download counters", () => {
  const page = `<div>${liveMarkers("web", "old")}</div><span class="dl-live" data-dl="cosmiq">1</span><span class="dl-live" data-dl-total>1</span>`;
  const html = fillPage(page, { web: "<p>new $& $1</p>" }, { cosmiq: 2500, other: 500 });
  assert.equal(html, `<div><!--live:web--><p>new $& $1</p><!--/live:web--></div><span class="dl-live" data-dl="cosmiq">2.5k</span><span class="dl-live" data-dl-total>3k</span>`);
});
