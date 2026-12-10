import { serveDir } from "@std/http/file-server";
import type { Context } from "hono";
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

/** Schema.org data for the home page: who publishes the site and what the product is. */
function organisationData(base: string): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${base}/#organization`,
        name: "IgnisTalks",
        url: base,
        logo: `${base}/android-chrome-512x512.png`,
      },
      {
        "@type": "WebSite",
        "@id": `${base}/#website`,
        url: base,
        name: "Ignis",
        publisher: { "@id": `${base}/#organization` },
      },
    ],
  };
}

/** Fonts never change under the same name; the rest revalidates so a deploy shows up at once. */
function cacheControl(pathname: string): string {
  if (pathname.startsWith("/fonts/")) return "public, max-age=31536000, immutable";
  return "public, max-age=300, stale-while-revalidate=86400";
}

export function createApp(config: SiteConfig) {
  const app = new Hono();

  app.use(async (c, next) => {
    await next();
    c.header("Content-Security-Policy", CSP);
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  });

  const origin = (c: Context) => config.siteUrl ?? new URL(c.req.url).origin;

  const pages = [
    {
      path: "/",
      css: undefined,
      title: "IgnisTalks",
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
      title: "Pricing | Ignis",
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
      title: "Company | Ignis",
      description: "Why now, where we start and what gets stronger.",
      body: Company,
    },
  ];

  for (const { path, title, description, css, body: Body } of pages) {
    app.get(path, (c) => {
      const base = origin(c);
      return c.html(
        `<!doctype html>${(
          <Layout
            title={title}
            description={description}
            pageCss={css}
            canonical={`${base}${path}`}
            image={`${base}/og-image.png`}
            jsonLd={path === "/" ? organisationData(base) : undefined}
            config={config}
          >
            <Body config={config} />
          </Layout>
        )}`,
      );
    });
  }

  app.get("/robots.txt", (c) =>
    c.text(`User-agent: *\nAllow: /\n\nSitemap: ${origin(c)}/sitemap.xml\n`),
  );

  app.get("/sitemap.xml", (c) => {
    const urls = pages.map(({ path }) => `  <url><loc>${origin(c)}${path}</loc></url>`).join("\n");
    c.header("Content-Type", "application/xml; charset=utf-8");
    return c.body(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
    );
  });

  app.get("*", async (c) => {
    const res = await serveDir(c.req.raw, { fsRoot: staticRoot, quiet: true });
    if (res.status === 404 || res.headers.get("content-type")?.startsWith("text/html")) {
      return c.notFound();
    }
    // A new Response so the middleware can add headers.
    const out = new Response(res.body, res);
    out.headers.set("Cache-Control", cacheControl(new URL(c.req.url).pathname));
    return out;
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
