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
    "/brand/ignistalks-horizontal-on-dark.svg",
    "/fonts/space-grotesk-latin-400-normal.woff2",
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
  assertStringIncludes(await (await get("/company")).text(), "[CONTACT EMAIL]");
  const html = await (await get("/company", "pilots@example.com")).text();
  assertStringIncludes(html, 'href="mailto:pilots@example.com"');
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
