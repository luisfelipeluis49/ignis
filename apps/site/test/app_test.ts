import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { createApp } from "../src/app.tsx";
import { estimate, money } from "../static/savings.js";

const get = (path: string, contactEmail?: string) =>
  createApp({ contactEmail }).request(`http://localhost${path}`);

Deno.test("every page renders, loads nothing from third parties and has the CSP", async () => {
  for (const path of ["/", "/product", "/pricing", "/roadmap", "/company"]) {
    const res = await get(path);
    assertEquals(res.status, 200, path);
    const html = await res.text();
    assert(html.startsWith("<!doctype html><html"), path);
    assert(!/(src|href)="https?:\/\/(fonts|cdn)/.test(html), path);
    assertStringIncludes(res.headers.get("content-security-policy") ?? "", "default-src 'self'");
  }
});

Deno.test("static files are served and unknown paths are 404", async () => {
  const files = [
    "/styles.css",
    "/site.js",
    "/savings.js",
    "/favicon.ico",
    "/og-image.png",
    "/brand/ignistalks-mark-on-dark.svg",
    "/fonts/hanken-grotesk-latin.woff2",
  ];
  for (const path of files) {
    const res = await get(path);
    assertEquals(res.status, 200, path);
    await res.body?.cancel();
  }
  for (const path of ["/nope", "/fonts/", "/../deno.json", "/%2e%2e/deno.json"]) {
    const res = await get(path);
    assertEquals(res.status, 404, path);
    await res.body?.cancel();
  }
});

Deno.test("contact shows a placeholder until CONTACT_EMAIL is set", async () => {
  assertStringIncludes(await (await get("/")).text(), "[CONTACT EMAIL]");
  const html = await (await get("/", "pilots@example.com")).text();
  assertStringIncludes(html, 'href="mailto:pilots@example.com?subject=Ignis%20pilot"');
});

Deno.test("savings estimate", () => {
  const team = estimate({ seats: 100, percent: 5, plan: "team" });
  assertEquals(money(team.value), "US$62,530");
  assertEquals(money(team.cost), "US$34,800");
  assertEquals(money(team.net), "US$27,730");
  assertEquals(team.breakEvenPercent.toFixed(1), "2.8");

  const enterprise = estimate({ seats: 100, percent: 1, plan: "enterprise" });
  assertEquals(money(enterprise.net), "−US$41,494");
  assertEquals(enterprise.breakEvenPercent.toFixed(1), "4.3");
});

Deno.test("pages carry canonical, Open Graph and Twitter card tags", async () => {
  const html = await (await get("/pricing")).text();
  assertStringIncludes(html, '<link rel="canonical" href="http://localhost/pricing"/>');
  assertStringIncludes(html, 'property="og:image" content="http://localhost/og-image.png"');
  assertStringIncludes(html, 'name="twitter:card" content="summary_large_image"');
  assertStringIncludes(html, 'property="og:image:width" content="1200"');
  assertStringIncludes(await (await get("/")).text(), '"@type":"Organization"');
});

Deno.test("SITE_URL decides the public origin; unknown pages are not indexed", async () => {
  const res = await createApp({ siteUrl: "https://ignis.example" }).request("http://internal/");
  assertStringIncludes(await res.text(), 'href="https://ignis.example/"');
  assertStringIncludes(await (await get("/nope")).text(), 'content="noindex"');
});

Deno.test("robots.txt and sitemap.xml list every page", async () => {
  assertStringIncludes(
    await (await get("/robots.txt")).text(),
    "Sitemap: http://localhost/sitemap.xml",
  );
  const xml = await (await get("/sitemap.xml")).text();
  for (const path of ["/", "/product", "/pricing", "/roadmap", "/company"]) {
    assertStringIncludes(xml, `<loc>http://localhost${path}</loc>`);
  }
});
