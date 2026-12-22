<img src="https://shama.dxrating.net/favicon/transparent-256x.png"
     alt="DXRating Logo"
     width="96px" />

![GitHub Actions Workflow Status](https://img.shields.io/github/actions/workflow/status/gekichumai/dxrating/release.yml)
![GitHub deployments](<https://img.shields.io/github/deployments/gekichumai/dxrating/dxrating%20(Production)?label=deployment>)
![GitHub License](https://img.shields.io/github/license/gekichumai/dxrating)
![GitHub Repo stars](https://img.shields.io/github/stars/gekichumai/dxrating?style=flat)
![GitHub contributors](https://img.shields.io/github/contributors/gekichumai/dxrating)

# DXRating

A free, open-source platform for players of [maimai DX](https://maimai.sega.jp/), SEGA's arcade rhythm game: rating calculators, song and chart data, score import, and community tags, comments and aliases. It is community-run and not affiliated with SEGA.

## Usage

[![App Store](https://img.shields.io/badge/Download%20on%20the%20App%20Store-0D96F6?logo=appstore&logoColor=FFFFFF&label=iOS)](https://apps.apple.com/app/id6797069834)

[![Cloudflare Workers](https://img.shields.io/badge/Visit%20Production%20Site-F38020?logo=cloudflareworkers&logoColor=FFFFFF&label=Web)](https://dxrating.net)

## For developers

The song and chart data is free to use, including commercially, with no API key or sign-up. Song titles, artwork and charts belong to SEGA and their rights holders; see the [data notice](packages/dxdata/LICENSE).

- **REST API**: the whole song and chart catalog, community tags and aliases, and arcades. Start with [`GET /api/v1/dxdata`](https://miruku.dxrating.net/api/v1/dxdata). The guide and the stability policy are at [dxrating.net/developers](https://dxrating.net/developers).
- **MCP server**: `https://mcp.dxrating.net/mcp` lets AI assistants search songs, look up charts and calculate ratings. See [mcp.dxrating.net](https://mcp.dxrating.net/).

## Architecture

This is a monorepo built with [Vite+](https://viteplus.dev), using **pnpm** as the package manager.

```
apps/
├── web/               React 19 app, server-rendered with TanStack Start on Cloudflare Workers
├── backend/           Hono API and MCP server (oRPC, Effect, Drizzle ORM, PostgreSQL, Better Auth)
├── admin/             Admin console
├── admin-api/         API of the admin console
└── shishenmege/       The 是什么歌.com redirect Worker

packages/
├── api-contract/      oRPC contracts shared by the backend and the web app
├── maimai-domain/     Song catalog, sheet identity, Best 50 and import rules
├── dxdata/            maimai DX song and sheet metadata
├── oneshot-renderer/  Best 50 share image renderer
├── oxlint-plugin/     Lint rules of this repository
└── tsconfig/          Shared TypeScript base configuration

scripts/
└── annotator/         Generates annotated song metadata from upstream sources
```

The web app is available in 11 languages through Paraglide JS, and loads the song catalog from the published catalog API. Server renders use the snapshot bundled from `packages/dxdata`.

### Published catalog API

`GET /api/v1/dxdata` returns the complete current catalog and its metadata in
one schema-versioned, null-free document. The producer stores immutable bodies
in PostgreSQL and atomically advances the `production-v1` pointer; the API never
reconstructs the document per request or exposes stored provenance.
The backend reads `dxdata.catalog_publications`, `dxdata.catalog_snapshots`, and
`dxdata.catalog_build_runs`; identity translation joins the current
`dxdata.catalog_run_songs` and `dxdata.catalog_run_sheets` memberships to
`dxdata.canonical_songs`, `dxdata.canonical_sheets`, and
`dxdata.song_source_mappings`.

The endpoint supports `GET`, metadata-only `HEAD`, strong `ETag` validators,
and `If-None-Match`. Successful responses are public and use separate browser
and CDN stale-while-revalidate policies. Errors are `no-store`. Cloudflare
Cache Rules for the catalog and arcade-catalog paths are owned by the
infrastructure Terraform repository, leaving this application repository with
a single deployment authority.

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 19, TanStack Start, Router and Query, Vite, UnoCSS, MUI 5 |
| Backend | Hono, oRPC, Effect, Drizzle ORM, PostgreSQL 18, Better Auth |
| Edge | Cloudflare Workers, CDN, R2, Turnstile |
| Language | TypeScript, ESM throughout |
| Monorepo | Turborepo, pnpm |
| Linting | oxlint + oxfmt, through Vite+ |
| Testing | Vitest, Playwright |
| Observability | PostHog, Sentry |

## Prerequisites

- **Node.js**, at the version in [`.node-version`](.node-version)
- **pnpm**, at the version in `packageManager` of [`package.json`](package.json)
- **Docker** (for running PostgreSQL locally)

## Getting Started

### Install dependencies

```bash
pnpm install
```

### Set up the database

```bash
pnpm --filter @gekichumai/backend db:up
```

### Configure environment

Copy the example env files and fill in the required values:

```bash
cp apps/backend/.env.example apps/backend/.env.local
```

Key variables:
- `DATABASE_URL` — PostgreSQL connection string (default: `postgres://postgres:postgres@localhost:5432/dxrating`)
- `BETTER_AUTH_SECRET` — Auth secret key

### Start development servers

```bash
pnpm dev
```

This starts all apps concurrently:
- Web: http://localhost:5173
- Backend: http://localhost:3000

### Build

```bash
pnpm build
```

### Lint & Format

```bash
pnpm lint          # Check with oxlint
pnpm lint:fix      # Auto-fix lint issues
pnpm format        # Format with oxfmt
pnpm format:check  # Check formatting
```

### Run tests

```bash
pnpm --filter @gekichumai/backend test    # Backend integration tests (requires PostgreSQL)
pnpm --filter @gekichumai/dxrating-web test   # Web unit tests
```

## Deployment

- **Web** — Cloudflare Workers
- **Backend** — Docker container deployed via Coolify
- **CI/CD** — GitHub Actions auto-tags versions on push to `main` and triggers deployments

## Useful Links

- [Vite+ Documentation](https://viteplus.dev/guide/)
- [Hono Documentation](https://hono.dev)
- [oRPC Documentation](https://orpc.unnoq.com)
- [Drizzle ORM Documentation](https://orm.drizzle.team)

## License

The code is [MIT](LICENSE). The dxdata song and chart data ([`packages/dxdata`](packages/dxdata), `/api/v1/dxdata`) is free to use, and credit is appreciated: "Data from DXRating (dxrating.net)". See the [data notice](packages/dxdata/LICENSE). Song titles, artwork and charts belong to SEGA and their rights holders.

## Security

If you find a vulnerability in the repository, please email the organization owner (`vulnerability@dxrating.net`). We kindly ask you not to disclose the detail of the vulnerability to the public before we have released a fix. Thanks for making DXRating a better site!

## Contributors

This project is made possible by the following contributors. Contributions are always welcome!

[![Contributors](https://contrib.rocks/image?repo=gekichumai/dxrating)](https://github.com/gekichumai/dxrating/graphs/contributors)

![Alt](https://repobeats.axiom.co/api/embed/e1e839b6d5dca7b87ff9827a2347e8a6a19f2229.svg "Repobeats analytics image")
