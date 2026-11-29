import type { Child } from "hono/jsx";

export type SiteConfig = { contactEmail?: string };

const NAV = [
  ["/product", "Product"],
  ["/pricing", "Pricing"],
  ["/roadmap", "Roadmap"],
  ["/company", "Company"],
];

type Props = {
  path: string;
  title: string;
  description: string;
  config: SiteConfig;
  children: Child;
};

// The supplied mark, with the name set as text so it reads "IgnisTalks".
function Wordmark() {
  return (
    <>
      <img src="/brand/ignistalks-mark-on-dark.svg" alt="" width="23" height="28" />
      <b>
        Ignis<span>Talks</span>
      </b>
    </>
  );
}

export function Layout({ path, title, description, children }: Props) {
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
        <meta name="theme-color" content="#0B0B0A" />
        <link rel="stylesheet" href="/styles.css" />
        <script type="module" src="/site.js"></script>
      </head>
      <body>
        <a class="skip" href="#main">
          Skip to content
        </a>
        <header class="site-header">
          <div class="wrap">
            <div class="navbar">
              <a href="/" class="wordmark" aria-label="IgnisTalks home">
                <Wordmark />
              </a>
              <nav aria-label="Main">
                {NAV.map(([href, label]) => (
                  <a href={href} aria-current={path === href ? "page" : undefined}>
                    {label}
                  </a>
                ))}
              </nav>
              <a class="btn btn-light" href="/company#contact">
                Run a pilot
              </a>
            </div>
          </div>
        </header>
        <main id="main">{children}</main>
        <footer class="site-footer">
          <div class="wrap">
            <div class="footer-row">
              <span class="wordmark">
                <Wordmark />
              </span>
              <nav aria-label="Footer">
                {NAV.map(([href, label]) => (
                  <a href={href}>{label}</a>
                ))}
              </nav>
              <span>© 2026 IgnisTalks. Ignis is its product.</span>
            </div>
          </div>
        </footer>
      </body>
    </html>
  );
}
