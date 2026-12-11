<div align="center">

<br />

<img src="app/icon.svg" alt="FrankenPanel" width="72" height="72" />

# FrankenPanel

**A lightweight, completely stateless web control panel for managing FrankenPHP (Caddy + PHP) Docker containers.**

<p>
  <img src="https://img.shields.io/badge/Next.js-16-18181B?style=flat-square&labelColor=F4F4F5" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-v4-8B5CF6?style=flat-square&labelColor=F5F3FF" alt="Tailwind CSS v4" />
  <img src="https://img.shields.io/badge/Storage-Zero_Database-6D28D9?style=flat-square&labelColor=F5F3FF" alt="Zero Database" />
  <img src="https://img.shields.io/badge/Uploads-tus_Resumable-8B5CF6?style=flat-square&labelColor=F5F3FF" alt="tus Resumable Uploads" />
  <img src="https://img.shields.io/badge/Deploy-Docker_Sidecar-18181B?style=flat-square&labelColor=F4F4F5" alt="Docker Sidecar" />
</p>

<p>
  <a href="#features">Features</a> &nbsp;·&nbsp;
  <a href="#interface">Interface</a> &nbsp;·&nbsp;
  <a href="#architecture">Architecture</a> &nbsp;·&nbsp;
  <a href="#quick-start">Quick Start</a> &nbsp;·&nbsp;
  <a href="#configuration">Configuration</a> &nbsp;·&nbsp;
  <a href="#security">Security</a> &nbsp;·&nbsp;
  <a href="#local-development">Development</a>
</p>

<br />

<img src="assets/dash-preview.png" alt="FrankenPanel Dashboard Preview" width="880" />

</div>

<br />

FrankenPanel pairs with your **FrankenPHP** container as a zero-state sidecar. Every route, domain, file, and configuration change reads from and writes directly to **Caddy's Admin API** and your **shared container volumes**—leaving behind no SQLite files, no Redis instance, and no drift between UI state and reality.

---

## Features

- **Zero Persistent Storage** — Live server and route topology comes straight from Caddy's Admin API (`CADDY_ADMIN_URL`), site assets live on the shared filesystem volume, ephemeral [tus](https://tus.io/) upload chunks stage in `/tmp/tus-uploads` and clean up automatically, and all configuration is driven purely by environment variables.
- **Editorial Domain Gallery & Per-Domain Config** — Interactive ribbon displaying every live domain with a unique, CSS-animated blurred bubble morph card. Click anywhere on a card to jump directly into its dedicated `/domains/[id]` workspace, or open the live site in a new tab in one click.
- **Caddyfile-Inferred Sites & Mobile-Friendly File Manager** — Automatically discovers site document roots directly from your `Caddyfile` alongside `SITES_DIR`. Drop any mix of loose files and nested folders into the resumable tus dropzone, then browse, create folders, rename, move, download, delete, or extract `.zip`, `.tar`, `.tar.gz`, and `.tgz` archives right below.
- **Color-Formatted Caddyfile Editor & Atomic Reload** — Edit the full `Caddyfile` or splice an individual domain block with live syntax highlighting. Changes are validated and loaded via Caddy (`POST /load`) before touching disk, with an optional self-lockout guard (`ENABLE_LOCKOUT_GUARD`) protecting `admin` and `PANEL_DOMAIN`.
- **Lightweight Alpine Container** — Multi-stage Node 22 Alpine `standalone` build with a built-in `/api/health` Docker `HEALTHCHECK` and zero headless browser or Playwright runtime overhead.

---

## Interface

<table width="100%">
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="assets/login-preview.png">
        <img src="assets/login-preview.png" alt="FrankenPanel Stateless Sign-In" width="100%" />
      </a>
      <br />
      <strong>Stateless Sign-In</strong><br />
      <sub>Tilted interactive preview paired with timing-safe JWT auth</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <a href="assets/domain-preview.png">
        <img src="assets/domain-preview.png" alt="FrankenPanel Domain Workspace" width="100%" />
      </a>
      <br />
      <strong>Domain Workspace</strong><br />
      <sub>Live route metadata &amp; per-domain Caddyfile block editor</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <a href="assets/sites-preview.png">
        <img src="assets/sites-preview.png" alt="FrankenPanel Sites and File Manager" width="100%" />
      </a>
      <br />
      <strong>Sites &amp; File Manager</strong><br />
      <sub>Resumable tus dropzone with browsing, renaming &amp; archive extraction</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <a href="assets/caddyfile-preview.png">
        <img src="assets/caddyfile-preview.png" alt="FrankenPanel Caddyfile Editor" width="100%" />
      </a>
      <br />
      <strong>Caddyfile Editor</strong><br />
      <sub>Live syntax highlighting with atomic Caddy validation</sub>
    </td>
  </tr>
</table>

---

## Architecture

FrankenPanel runs alongside FrankenPHP on an isolated Docker bridge network (`internal`). Caddy's Admin API port (`2019`) stays completely unexposed to the host while sharing `./sites` and `./caddy/Caddyfile` between both containers.

```mermaid
flowchart LR
  Browser["Browser (HTTPS / HTTP)"] -->|":80 / :443"| FrankenPHP["FrankenPHP + Caddy"]

  subgraph Internal["Docker Network: internal"]
    FrankenPHP -->|"reverse_proxy (flush_interval -1)"| Panel["FrankenPanel (:3000)"]
    Panel -->|"GET /config/ · POST /load"| Admin["Caddy Admin API (frankenphp:2019)"]
    FrankenPHP --- Volumes[("Shared Volumes: ./sites & ./caddy/Caddyfile")]
    Panel --- Volumes
  end
```

---

## Quick Start

1. **Configure your environment** — Copy [`.env.example`](.env.example) to `.env` and set strong credentials along with your panel domain:

   ```bash
   cp .env.example .env
   openssl rand -base64 32   # Paste into SESSION_SECRET (32+ chars)
   ```

2. **Start the production sidecar stack**:

   ```bash
   docker compose up -d --build
   ```

   FrankenPanel exposes `/api/health` for automated Docker `HEALTHCHECK` monitoring (`GET /api/health` → `200 OK`), and Caddy Admin API (`2019`) remains bound solely to the internal Docker network.

> [!TIP]
> When setting `ADMIN_PASSWORD` or `SESSION_SECRET` in [`docker-compose.yml`](docker-compose.yml) or PaaS dashboards such as Coolify, escape any literal `$` characters (`$$`) or enable your platform's literal-value option so Compose does not treat them as variable interpolations.

---

## Configuration

All runtime settings are declared in [`.env.example`](.env.example):

| Variable | Default | Description |
| --- | --- | --- |
| `ADMIN_USERNAME` | — | Admin login username *(required)* |
| `ADMIN_PASSWORD` | — | Admin login password *(required)* |
| `SESSION_SECRET` | — | 32+ character secret used to sign JWT session cookies *(required)* |
| `CADDY_ADMIN_URL` | `http://frankenphp:2019` | Internal Caddy Admin API URL |
| `SITES_DIR` | `/app/sites` | Shared sites directory |
| `CADDYFILE_PATH` | `/etc/caddy/Caddyfile` | Mounted `Caddyfile` path |
| `PANEL_DOMAIN` | `panel.example.com` | Domain/address serving FrankenPanel (used by the self-lockout guard) |
| `ENABLE_LOCKOUT_GUARD` | `true` | Toggle Caddyfile editor self-lockout warning (`false` to disable) |

---

## Security

- **Isolated Admin Plane** — Caddy's Admin API (`2019`) is never published to the host; only FrankenPanel reaches it over the internal bridge network.
- **Stateless Timing-Safe Auth** — Passwords are verified server-side with `crypto.timingSafeEqual`, issuing credential-bound `HS256` JWT cookies (`jose`, `HttpOnly`, `SameSite=Lax`, `Secure` on HTTPS production) with JTI revocation on logout.
- **Request & Route Hardening** — Per-IP login rate limiting, same-origin CSRF origin checks on mutations, safe redirect validation, and explicit Server Component session verification across all dashboard pages.
- **Filesystem & Archive Guards** — Strict path canonicalization rejects traversal (`..`), null bytes, and protected system root paths; archive extraction validates every entry against Zip Slip and enforces a **512 MB** decompressed cap against Zip Bombs.
- **Atomic Config Saves** — `Caddyfile` edits only write to `CADDYFILE_PATH` after Caddy's `POST /load` endpoint validates and activates the new config.

---

## Local Development

Start the local development stack (hot-reloading Next.js + FrankenPHP with `auto_https off`) bound strictly to `127.0.0.1`:

```bash
docker compose -f docker-compose.dev.yml up --build
```

Environment defaults are loaded from [`.env.dev.defaults`](.env.dev.defaults). To override settings locally (such as `ADMIN_USERNAME`, `ADMIN_PASSWORD`, or `SESSION_SECRET`) without editing tracked files, create a gitignored `.env.dev` file—its values take precedence over `.env.dev.defaults`.

- **Panel via FrankenPHP:** `http://localhost:8080`
- **Direct Next.js debug port:** `http://localhost:3000`
- **Sample PHP test site:** `http://localhost:8081`
- **Default dev credentials:** `admin` / `devpassword`

<details>
<summary><strong>Verification Checklist</strong> — 5-step smoke test for local development</summary>

1. **Login & Stateless Session** — Visit `http://localhost:8080`, verify redirect to `/login`, and sign in with `admin` / `devpassword`.
2. **Overview & Domain Gallery** — Confirm the editorial overview reports Caddy as online and renders cards for active dev routes (`:80` proxy to `frankenpanel:3000` and `:8081` serving `/app/sites/demo/public`).
3. **Sample PHP Execution** — Open `http://localhost:8081` and confirm the sample PHP page renders `PHP Version`, `SAPI`, and `Current UTC Timestamp`.
4. **tus Uploads & File Manager** — Open `/sites`, enter a site name (e.g. `test-app`), and drop a mix of loose files and nested folders simultaneously. Verify tus progress completes and the recursive tree appears in `./sites/test-app/`, then test rename, move, folder creation, archive extraction, and deletion.
5. **Caddyfile Validation & Atomic Reload** — Open `/caddyfile`, submit an intentional syntax error to verify Caddy's exact error message is shown without modifying `./caddy/Caddyfile.dev`, then submit a valid edit and confirm live reload + persistence.

</details>

<details>
<summary><strong>Tech Stack &amp; Project Structure</strong></summary>

- **Framework & UI:** Next.js 16 (App Router, `output: "standalone"`), React 19, Tailwind CSS v4, `lucide-react`
- **Auth & Transfers:** `jose` (HS256 JWTs), `@tus/server` + `@tus/file-store` + `tus-js-client`
- **Archives:** `yauzl` (`.zip`) and `tar` (`.tar`, `.tar.gz`, `.tgz`)

```text
.
├── app/
│   ├── (dashboard)/        # Overview gallery (/), /sites, /caddyfile, /domains/[id]
│   ├── api/                # Auth, Caddyfile, domains, files, health, sites, tus uploads
│   └── login/              # Stateless login page with interactive gallery preview
├── components/             # Domain gallery, bubble previews, file manager, Caddyfile editor
├── lib/                    # Caddy Admin client, Caddyfile parser/blocks, file manager, auth
├── caddy/                  # Starter production Caddyfile & local Caddyfile.dev
├── sites/                  # Shared sites volume root (includes sample demo PHP site)
├── Dockerfile              # Multi-stage Node 22 Alpine build (dev + standalone runner)
├── docker-compose.yml      # Production two-container sidecar setup
└── docker-compose.dev.yml  # Local hot-reloading development stack
```

</details>
