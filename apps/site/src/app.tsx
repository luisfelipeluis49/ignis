import { serveDir } from "@std/http/file-server";
import { Hono } from "hono";
import { Layout, type SiteConfig } from "./layout.tsx";
import { Company } from "./pages/company.tsx";
import { Home } from "./pages/home.tsx";
import { Pricing } from "./pages/pricing.tsx";
import { Product } from "./pages/product.tsx";
import { Roadmap } from "./pages/roadmap.tsx";

const staticRoot = decodeURIComponent(new URL("../static", import.meta.url).pathname);

const CSP = [
  "default-src 'self'",
  "style-src 'self'",
  "style-src-attr 'unsafe-inline'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

export function createApp(config: SiteConfig) {
  const app = new Hono();

  app.use(async (c, next) => {
    await next();
    c.header("Content-Security-Policy", CSP);
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  });

  const pages = [
    {
      path: "/",
      css: "home",
      title: "Ignis: help in the sentence, not after the meeting",
      description:
        "Ignis is cross-cultural communication intelligence for global teams. It helps privately, while it still matters.",
      body: Home,
    },
    {
      path: "/product",
      css: "product",
      title: "Product | Ignis",
      description: "What Ignis is being built to do before, during and after a meeting.",
      body: Product,
    },
    {
      path: "/pricing",
      css: "pricing",
      title: "Pricing and savings | Ignis",
      description: "Planned prices for Ignis and an illustrative savings estimate.",
      body: Pricing,
    },
    {
      path: "/roadmap",
      css: "roadmap",
      title: "Roadmap | Ignis",
      description: "What exists, what comes next and what comes later.",
      body: Roadmap,
    },
    {
      path: "/company",
      css: "company",
      title: "Company | IgnisTalks",
      description: "Why now, where we start and what gets stronger.",
      body: Company,
    },
  ];

  for (const { path, title, description, css, body: Body } of pages) {
    app.get(path, (c) =>
      c.html(
        `<!doctype html>${(
          <Layout title={title} description={description} pageCss={css} config={config}>
            <Body config={config} />
          </Layout>
        )}`,
      ),
    );
  }

  app.get("*", async (c) => {
    const res = await serveDir(c.req.raw, { fsRoot: staticRoot, quiet: true });
    if (res.status === 404 || res.headers.get("content-type")?.startsWith("text/html")) {
      return c.notFound();
    }
    // A new Response so the middleware can add headers.
    return new Response(res.body, res);
  });

  app.notFound((c) =>
    c.html(
      `<!doctype html>${(
        <Layout title="Page not found | Ignis" description="Page not found" config={config}>
          <section class="sec notfound">
            <h1 class="disp">That page isn’t here.</h1>
            <a class="btn-fire" href="/">
              Go to the home page
            </a>
          </section>
        </Layout>
      )}`,
      404,
    ),
  );

  return app;
}
