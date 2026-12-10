# Website (IgnisTalks, product: Ignis)

Server-rendered pages with [Hono](https://hono.dev) JSX on Deno. No build step, no `package.json`
(so pnpm ignores this folder).

```sh
cd apps/site
deno task dev      # http://localhost:8000, reloads on change
deno task test
deno task check
```

| Path | Page |
|---|---|
| `/` | Home |
| `/product` | What Ignis is being built to do |
| `/pricing` | Planned prices and the savings estimate |
| `/roadmap` | Done, next, later |
| `/` | Why now, corridor, moats, contact      |

`SITE_URL` (optional, e.g. `https://ignistalks.com`) is the public origin used in canonical URLs, share cards
and the sitemap. Without it the request's own origin is used, which is wrong behind a proxy that rewrites the
host, so set it in production. Share cards use `static/og-image.png` (1200x630).

`CONTACT_EMAIL` (optional) is the address on the home page pilot card. Without it the page shows
`[CONTACT EMAIL]`.

## Deploy on Deno Deploy

**Deno's docs say Deno Deploy will be sunset in April 2027** (checked 2026-11-29). Plan a move
before then.

In <https://console.deno.com>, create an app from the GitHub repository with:

| Setting | Value |
|---|---|
| App directory | `apps/site` |
| Framework preset | No Preset |
| Install and build commands | empty |
| Runtime configuration | Dynamic, entrypoint `main.ts` |
| Environment variable | `CONTACT_EMAIL` |

The repository root is a pnpm workspace: if the console fills in an install or build command,
clear it.

The docs disagree on whether a subdirectory of a repository is supported. This has not been tried.
If the console refuses, use the CLI from the repository root:

```sh
deno deploy create --org <org> --app <app> --source local --app-directory apps/site \
  --runtime-mode dynamic --entrypoint main.ts --do-not-use-detected-build-config
```

## Content rules

- Sources of truth: `AGENTS.md`, `docs/PRIVACY.md`, the brand guide in `docs/design/brand-logo/`.
- No invented customers, quotes or results. Product features are described as in development.
- The savings estimate (`static/savings.js`) is illustrative and must keep its stated assumption.
- Design canvas: <https://claude.ai/artifact/4jLwV2dAheLT3ShQBc4vXa> (private).
