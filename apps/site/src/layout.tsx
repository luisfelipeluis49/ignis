import type { Child } from "hono/jsx";
import { SiteFooter, SiteNav } from "./chrome.tsx";

export type SiteConfig = { contactEmail?: string };

type Props = {
  title: string;
  description: string;
  /** Per-page stylesheet under /styles/page-<name>.css, when the page has one. */
  pageCss?: string;
  config: SiteConfig;
  children: Child;
};

const ROOT_STYLE =
  "font-family: 'Hanken Grotesk', system-ui, sans-serif; color: #0E0E0D; background: #F6F6F3; min-height: 100vh; overflow-x: clip";

/** Preloaded so the display face is not swapped in after first paint. */
const PRELOAD = ["/fonts/big-shoulders-latin.woff2", "/fonts/hanken-grotesk-latin.woff2"];

export function Layout({ title, description, pageCss, children }: Props) {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title}</title>
        <meta name="description" content={description} />
        <meta property="og:title" content={title} />
        <meta property="og:description" content={description} />
        <meta property="og:type" content="website" />
        <link rel="icon" href="/favicon.ico" sizes="any" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <link rel="manifest" href="/site.webmanifest" />
        <meta name="theme-color" content="#F6F6F3" />
        {PRELOAD.map((href) => (
          <link rel="preload" href={href} as="font" type="font/woff2" crossorigin="" />
        ))}
        <link rel="stylesheet" href="/styles.css" />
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
