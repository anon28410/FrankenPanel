# FrankenPanel

A lightweight, completely stateless web control panel for managing a **FrankenPHP** (Caddy + PHP) Docker container.

![FrankenPanel Dashboard Preview](assets/dash-preview.png)

FrankenPanel uses **zero persistent storage** (no database, SQLite, Redis, or JSON state files):
- Live route and server state is queried directly from Caddy's Admin API (`CADDY_ADMIN_URL`).
- Site files are written directly to the shared sites volume (`SITES_DIR`) via resumable [tus](https://tus.io/) uploads staged ephemerally in `/tmp/tus-uploads`.
- `Caddyfile` changes are validated and live-reloaded against Caddy (`POST /load`) before touching `CADDYFILE_PATH` on disk.
- Sessions use stateless `HS256` JWTs (`jose`) stored in `HttpOnly`, `SameSite=Lax` cookies.

## Environment Variables

See [`.env.example`](.env.example):

| Variable | Default | Description |
| --- | --- | --- |
| `ADMIN_USERNAME` | — | Admin login username |
| `ADMIN_PASSWORD` | — | Admin login password |
| `SESSION_SECRET` | — | 32+ character secret used to sign JWT session cookies |
| `CADDY_ADMIN_URL` | `http://frankenphp:2019` | Internal Caddy Admin API URL |
| `SITES_DIR` | `/app/sites` | Shared sites directory |
| `CADDYFILE_PATH` | `/etc/caddy/Caddyfile` | Mounted Caddyfile path |
| `PANEL_DOMAIN` | `""` | Domain/address serving FrankenPanel (used by the self-lockout guard) |
| `ENABLE_LOCKOUT_GUARD` | `true` | Toggle Caddyfile editor self-lockout warning (`false` to disable) |

## Production Deployment

1. Copy `.env.example` to `.env` and set strong `ADMIN_PASSWORD`, `SESSION_SECRET` (32+ chars), and `PANEL_DOMAIN`.
2. Start the two-container sidecar stack:

```bash
docker compose up -d --build
```

Port `2019` (Caddy Admin API) stays strictly isolated on the internal Docker bridge network and is never exposed to the host.

## Local Development & Testing Checklist

Start the full local development stack (hot-reloading Next.js + FrankenPHP with `auto_https off`):

```bash
docker compose -f docker-compose.dev.yml up --build
```

Dev defaults are loaded from [`.env.dev.defaults`](.env.dev.defaults). To override any dev setting locally without modifying tracked files (for example `ADMIN_USERNAME`, `ADMIN_PASSWORD`, or `SESSION_SECRET`), create a private, gitignored `.env.dev` file in the project root—values in `.env.dev` take precedence over `.env.dev.defaults`.

Default dev credentials (when not overridden in `.env.dev`):
- **URL:** `http://localhost:8080` (direct Next.js debug port also available at `http://localhost:3000`)
- **Username:** `admin`
- **Password:** `devpassword`

Verify all 5 workflows after the containers start:

1. **Login & Stateless Session:** Open `http://localhost:8080`, confirm you are redirected to `/login`, and sign in with `admin` / `devpassword`.
2. **Overview & Live Caddy State:** Confirm the Overview page shows Caddy as **Online** and lists the active dev routes (`:80` reverse proxy to `frankenpanel:3000` and `:8081` serving `/app/sites/demo/public`).
3. **Sample PHP Execution:** Visit `http://localhost:8081` and confirm the sample PHP page renders `PHP Version`, `SAPI`, and `Current UTC Timestamp`.
4. **Mixed Drag-and-Drop & Resumable tus Uploads:** Open `/sites`, enter a target site name (e.g., `test-app`), and drag and drop a mixed set of loose files and nested folders simultaneously. Confirm per-file/overall tus progress completes and the exact recursive folder structure exists in `./sites/test-app/`. Test deleting a site directory via the confirmation modal.
5. **Caddyfile Validation & Atomic Reload:** Open `/caddyfile`:
   - Introduce an intentional syntax error (e.g., an invalid directive) and click **Validate & Reload**. Confirm Caddy's error message is displayed and `./caddy/Caddyfile.dev` on disk is **not** modified.
   - Revert or make a valid edit (e.g., add a route or comment) and click **Validate & Reload**. Confirm the success toast appears and `./caddy/Caddyfile.dev` is updated and live.
