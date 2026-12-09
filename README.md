# LibrePanel

A custom admin panel for a self-hosted [LibreChat](https://www.librechat.ai) instance running as a Dokploy compose stack. It replaces the official `admin-panel` service.

- **Users**: create, reset password, change role, ban/unban, delete.
- **Balances**: shown and set in US dollars.
- **Usage**: spend per user, per model and per day from LibreChat's transaction log.
- **Config**: edit `librechat.yaml` with a YAML editor or a form for custom endpoints. Validated before every save, with a backup of the previous version.
- **Sign-in settings**: Google, GitHub and Discord OAuth and registration switches, stored as env vars in Dokploy.
- **Deploy**: redeploy the stack through the Dokploy API, always behind a confirmation dialog.
- **Assistant**: a sidebar chat that can look things up and propose changes. Every write is shown to you and waits for approval.

Stack: Next.js 16 (App Router, standalone output), TypeScript, the official `mongodb` driver, Tailwind CSS 4, AI SDK 7 through the Vercel AI Gateway.

## How it fits together

```
Cloudflare ── Traefik (Dokploy) ──┬── chat.example.com        → librechat
                                  └── chat-admin.example.com  → admin-panel (this app)

compose network:   admin-panel ──► mongodb:27017   (no auth, never published)
bind mount:        ../files/librechat.yaml  ◄── shared by librechat and admin-panel
Dokploy API:       admin-panel ──► compose.update (env) / compose.deploy
```

The panel talks to MongoDB directly, so it **must** be a service in the same compose file as `mongodb`. MongoDB runs with `--noauth`; never publish its port.

## Setup on Dokploy

### 1. Put the code where Docker can build it

Push this repository to GitHub (or any Git host). The compose snippet builds straight from the Git URL. If the repository is private, build the image yourself and push it to a registry instead, then use `image:` in place of `build:`:

```bash
docker build -t ghcr.io/alextheradu/librepanel:latest .
docker push ghcr.io/alextheradu/librepanel:latest
```

### 2. Replace the `admin-panel` service

Open the LibreChat compose service in Dokploy and replace the existing `admin-panel` service with the one in [`deploy/compose.snippet.yml`](deploy/compose.snippet.yml).

The snippet mounts two things from Dokploy's `../files` folder:

| Host path | In the container | Purpose |
| --- | --- | --- |
| `../files/librechat.yaml` | `/config/librechat.yaml` | The same file LibreChat reads, mounted read-write |
| `../files/librepanel-backups` | `/config/backups` | A timestamped copy on every save (last 50 kept) |

It sets `user: "0:0"` because files Dokploy writes are owned by root on the host. To run unprivileged instead, `chown 1000:1000` the yaml file and the backups folder on the host and remove that line.

### 3. Pass the sign-in variables to LibreChat

Values edited on the Sign-in settings page are stored in the compose **Environment** in Dokploy. They only reach LibreChat if the compose file passes each one through. Merge the commented `librechat.environment` lines from the snippet into your existing `librechat` service, for example:

```yaml
- GOOGLE_CLIENT_ID=${GOOGLE_CLIENT_ID}
- GOOGLE_CLIENT_SECRET=${GOOGLE_CLIENT_SECRET}
- GOOGLE_CALLBACK_URL=${GOOGLE_CALLBACK_URL:-/oauth/google/callback}
- ALLOW_SOCIAL_LOGIN=${ALLOW_SOCIAL_LOGIN:-false}
- ALLOW_SOCIAL_REGISTRATION=${ALLOW_SOCIAL_REGISTRATION:-false}
```

The page warns about any variable that is set but not referenced in the compose file, and prints the exact lines to add.

### 4. Set the panel's environment

In the compose service's **Environment** tab in Dokploy:

| Variable | Required | Notes |
| --- | --- | --- |
| `PANEL_SESSION_SECRET` | yes | At least 32 characters. `openssl rand -base64 48` |
| `DOKPLOY_URL` | for sign-in settings and deploys | Base URL of Dokploy, without `/api` |
| `DOKPLOY_API_KEY` | for sign-in settings and deploys | Dokploy → Settings → Profile → API/CLI Keys |
| `DOKPLOY_COMPOSE_ID` | for sign-in settings and deploys | The `composeId` in the Dokploy URL of this compose service |
| `AI_GATEWAY_API_KEY` | for the assistant | Vercel AI Gateway key |
| `AI_MODEL` | no | Defaults to `moonshotai/kimi-k3`. Any gateway id such as `zai/glm-5.3` |

`MONGO_URI`, `LIBRECHAT_YAML_PATH` and `LIBRECHAT_URL` are set directly in the snippet. See [`.env.example`](.env.example) for the full list.

### 5. Add the domain

In Dokploy, open the compose service → **Domains** → add `chat-admin.example.com`, service `admin-panel`, port `3000`, HTTPS on.

Use a one-level subdomain. Cloudflare's free edge certificate covers `*.example.com` but not `*.chat.example.com`, so something like `admin.chat.example.com` would fail TLS.

The session cookie is `Secure` with the `__Host-` prefix, so the panel only works over HTTPS in production.

### 6. Deploy and sign in

Deploy the stack, open `https://chat-admin.example.com`, and sign in with the email and password of a LibreChat account whose `role` is `ADMIN`.

To register Google sign-in, use this redirect URI in the Google Cloud Console:

```
https://chat.example.com/oauth/google/callback
```

## What each feature does to your data

### Sign-in

The panel reuses LibreChat accounts: it looks up the lowercase email in `users`, compares the password with bcryptjs, and requires `role: "ADMIN"`. It then issues its own cookie (httpOnly, Secure, SameSite=Strict, HMAC-signed with `PANEL_SESSION_SECRET`, 8 hours). Every API request re-checks the account in MongoDB, so a demoted or deleted admin, or one whose password was reset, loses access immediately.

Login attempts are rate limited per IP and per email. All state-changing requests must come from the panel's own origin.

> The panel checks the password only. If an admin has 2FA enabled in LibreChat, the panel does not ask for the second factor.

### Users

| Action | What is written |
| --- | --- |
| Create | Inserts into `users` with `provider: "local"`, `emailVerified: true`, `role: "USER"`, bcrypt hash (10 rounds). If `balance.enabled` is true in `librechat.yaml`, also inserts a `balances` doc with `startBalance` (and the auto-refill settings if enabled). |
| Reset password | Sets the new hash and `credentialsChangedAt`, then deletes the user's `sessions` and `passkeys`. LibreChat caches user documents briefly, so allow a few minutes. |
| Change role | Sets `role`. You cannot demote yourself or the last admin. |
| Ban / unban | Writes the same record LibreChat's own `ban-user` script does (collection `logs`, key `BANS:<userId>`) and ends the user's sessions. Data is kept. |
| Delete | Removes the user and their documents from MongoDB (see below). Requires typing the email. |

**Bans need `BAN_VIOLATIONS=true`** on the librechat service, with `BAN_DURATION` greater than 0. Without it LibreChat skips the ban check entirely. Both can be set on the Sign-in settings page.

**Delete is a database-level cleanup, not a full erasure.** It removes the user's conversations, messages, file records, presets, agents, prompts, shared links, keys, tokens, sessions, balance and ACL entries, and optionally their transactions. It does not delete uploaded file contents from disk or S3, RAG embeddings, or MCP OAuth grants. LibreChat's own script does those:

```bash
docker exec -it <librechat-container> npm run delete-user
```

If the goal is to block someone, ban them instead.

### Balances

`1,000,000 tokenCredits = $1`. Setting a balance does what LibreChat's `set-balance` script does: overwrite `tokenCredits` on the user's first balance document, or create one if none exists. It replaces the balance; it does not add to it.

Balances are only enforced when `librechat.yaml` has `balance.enabled: true`. The panel shows a warning while it is off.

### Usage

Aggregated from the `transactions` collection for the selected range, in whole UTC days. Spend is the sum of `tokenValue` magnitudes for `prompt` and `completion` rows, converted to dollars. LibreChat writes spend as negative values; the Usage page reports how many rows in the range are negative, positive and zero, and warns if any spend row is positive.

### Config editor

- The YAML tab edits the file text. The Custom endpoints tab is a form over `endpoints.custom` (name, base URL, API key env var, models, fetch, token config). Form edits change only the lines of the fields you changed; comments and unknown keys are kept.
- API keys are entered as the **name** of an environment variable and written as `${NAME}`, so the secret stays out of the file. The variable must exist on the librechat service.
- Validation runs as you type and again on the server: YAML syntax with line numbers, required `version`, and the structure of custom endpoints and `balance`. An invalid file is never written.
- Saving shows a diff first. The previous version is copied to the backups folder before the write, and the save is refused if the backup fails or if the file changed on disk since you loaded it.
- The Backups tab can compare any backup with the editor and load it back.
- LibreChat reads the file only at startup, so a save is followed by a "Restart LibreChat" prompt.

The panel never writes to the `configs` collection that the official panel uses.

### Sign-in settings and deploys

The Sign-in settings page reads the compose environment from Dokploy (`GET /api/compose.one`), changes only the variables you edited, and writes the block back (`POST /api/compose.update`). Client secrets are write-only: they are never sent to the browser.

Redeploying calls `POST /api/compose.deploy`. It is always behind a confirmation dialog. The panel is part of the stack, so it restarts too; reload after a minute.

### Assistant

Uses the AI SDK through the Vercel AI Gateway. Read tools (list users, usage, balance, read config, deploy status) run immediately. Write tools (set balance, create user, ban, unban, delete user, edit config, redeploy) stop and show an approval card with the exact action; config edits show a diff built by a server-side dry run. Nothing is written until you approve.

Approvals are HMAC-signed by the server, so a modified chat history cannot turn an approval for one action into another. Literal secrets in `librechat.yaml` are replaced with placeholders before the file is sent to the model, and a temporary password generated for a new user is shown to you but not returned to the model.

## Security notes

- MongoDB has no authentication. Keep it on the compose network only, and treat access to this panel as full access to the database.
- The Dokploy API key can redeploy the stack and read its environment. It stays on the server.
- Every write is logged as one JSON line to the container's stdout (`"audit": true`), without secret values.
- The panel sends `X-Frame-Options: DENY`, `noindex`, and related headers. Consider adding Cloudflare Access in front of `chat-admin.example.com` as a second layer.

## Development

Requires Node.js 22 or newer and pnpm.

```bash
pnpm install
cp .env.example .env.local   # point MONGO_URI at a reachable MongoDB
pnpm dev
```

```bash
pnpm test        # unit tests: money, sessions, env file, YAML validation and edits, redaction, AI approval gate
pnpm typecheck
pnpm lint
pnpm build
```

Project layout:

```
src/proxy.ts              optimistic session gate (redirects to /login)
src/lib/                  server logic: auth, users, balances, usage, config file, Dokploy, AI tools
src/app/api/              JSON route handlers; each one re-authorizes the admin
src/app/(panel)/          pages: overview, users, usage, config, auth, deploy
src/components/           UI primitives, chart, diff view, assistant sidebar
deploy/compose.snippet.yml
```

## Assumptions to verify on your instance

These come from the LibreChat and Dokploy sources and docs rather than from your running system:

- **Dokploy response fields.** The docs do not document the response body of `compose.one` or `deployment.allByCompose`. The panel reads `env`, `composeFile`, `name`, `appName`, `sourceType`, `composeStatus` and the deployment `title`/`status`/`createdAt` fields named in the Dokploy source. If the Sign-in settings or Deploy page shows empty values, compare with `https://<dokploy>/swagger`.
- **Collection names** are Mongoose defaults from LibreChat's current `main` branch (`users`, `balances`, `transactions`, `sessions`, `passkeys`, `logs`, ...). Older LibreChat versions may lack some collections; missing ones are skipped.
- **Ban storage** matches LibreChat's Keyv-on-MongoDB format as of the current `main` branch.
