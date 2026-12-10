import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import { SiteFooter, SiteNav } from "./chrome.tsx";

/** `siteUrl` is the public origin (SITE_URL); without it the request's own origin is used. */
export type SiteConfig = { contactEmail?: string; siteUrl?: string };

const SITE_NAME = "IgnisTalks";
const OG_ALT = "Ignis: help in the sentence. The IgnisTalks flame mark on a navy background.";

type Props = {
  title: string;
  description: string;
  /** Per-page stylesheet under /styles/page-<name>.css, when the page has one. */
  pageCss?: string;
  /** Absolute canonical URL of this page. Omit for pages that must not be indexed. */
  canonical?: string;
  /** Absolute URL of the 1200x630 share image. */
  image?: string;
  /** Structured data, serialised into a JSON-LD script. */
  jsonLd?: Record<string, unknown>;
  config: SiteConfig;
  children: Child;
};

const ROOT_STYLE =
  "font-family: 'Hanken Grotesk', system-ui, sans-serif; color: #0E0E0D; background: #F6F6F3; min-height: 100vh; overflow-x: clip";

/** Preloaded so the display face is not swapped in after first paint. */
const PRELOAD = [
  "/fonts/big-shoulders-latin.woff2",
  "/fonts/hanken-grotesk-latin.woff2",
  "/fonts/fraunces-italic-latin.woff2",
];

/** Linked side by side, not through @import, so the browser fetches them in parallel. */
const STYLESHEETS = ["fonts", "redesign", "fit", "site"];

/** `</` would end the script element early, so it is escaped inside the JSON. */
const jsonLdText = (data: Record<string, unknown>) => JSON.stringify(data).replaceAll("</", "<\\/");

export function Layout({ title, description, pageCss, canonical, image, jsonLd, children }: Props) {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title}</title>
        <meta name="description" content={description} />
        <meta
          name="google-site-verification"
          content="ymmnurZi1G8lsJLNdl0AjNwRt4_0EYYDYnmbQZbqPSM"
        />
        <meta property="og:title" content={title} />
        <meta property="og:description" content={description} />
        <meta
          name="robots"
          content={canonical ? "index, follow, max-image-preview:large" : "noindex"}
        />
        {canonical && <link rel="canonical" href={canonical} />}
        <meta property="og:site_name" content={SITE_NAME} />
        <meta property="og:type" content="website" />
        <meta property="og:locale" content="en_US" />
        {canonical && <meta property="og:url" content={canonical} />}
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={title} />
        <meta name="twitter:description" content={description} />
        {image && (
          <>
            <meta property="og:image" content={image} />
            <meta property="og:image:type" content="image/png" />
            <meta property="og:image:width" content="1200" />
            <meta property="og:image:height" content="630" />
            <meta property="og:image:alt" content={OG_ALT} />
            <meta name="twitter:image" content={image} />
            <meta name="twitter:image:alt" content={OG_ALT} />
          </>
        )}
        {jsonLd && <script type="application/ld+json">{raw(jsonLdText(jsonLd))}</script>}
        <link rel="icon" href="/favicon.ico" sizes="any" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <link rel="manifest" href="/site.webmanifest" />
        <meta name="theme-color" content="#F6F6F3" />
        {PRELOAD.map((href) => (
          <link rel="preload" href={href} as="font" type="font/woff2" crossorigin="" />
        ))}
        {STYLESHEETS.map((name) => (
          <link rel="stylesheet" href={`/styles/${name}.css`} />
        ))}
        {pageCss && <link rel="stylesheet" href={`/styles/page-${pageCss}.css`} />}
        <script type="module" src="/site.js"></script>
      </head>
      <body>
        <a class="skip" href="#main">
          Skip to content
        </a>
        <div style={ROOT_STYLE}>
          <div class="progress" aria-hidden="true"></div>
          <SiteNav />
          <div class="frame" id="top">
            <main id="main">{children}</main>
            <SiteFooter />
          </div>
        </div>
      </body>
    </html>
  );
}
