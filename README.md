# LibrePanel

A custom admin panel for a self-hosted [LibreChat](https://www.librechat.ai) instance running as a Dokploy compose stack. It replaces the official `admin-panel` service.

- **Users**: create, edit profile, reset password, change role, sign out everywhere, turn off 2FA, ban/unban, delete, bulk actions, a page per user with their history.
- **Balances**: shown in US dollars; add, subtract or set, with a transaction history.
- **Usage**: spend per user, per model and per day from LibreChat's transaction log.
- **Chats**: read-only view of every conversation, with search and per-user filter. Views are logged.
- **Models**: add and remove models on custom endpoints, picking from the provider's own model list.
- **Settings**: forms for balance, registration, interface, rate limits, web search, MCP servers and model specs in `librechat.yaml`.
- **Config file**: the raw `librechat.yaml` editor. Validated before every save, with a backup of the previous version.
- **Sign-in settings**: Google, GitHub and Discord OAuth and registration switches, stored as env vars in Dokploy.
- **Stack**: container states, restart/stop/start per service, logs, deployments, every environment variable, and the compose file itself.
- **Database**: browse, edit, insert and delete documents in any MongoDB collection, with credentials masked.
- **Command palette**: `Cmd/Ctrl+K` to jump to a page, run an action, or find a user and act on them.
- **Assistant**: a sidebar chat that can do all of the above. Every write, and every read of private data, is shown to you and waits for approval.

Stack: Next.js 16 (App Router, standalone output), TypeScript, the official `mongodb` driver, Tailwind CSS 4, AI SDK 7 through the Vercel AI Gateway.

## How it fits together

```
Cloudflare ── Traefik (Dokploy) ──┬── chat.example.com        → librechat
                                  └── chat-admin.example.com  → admin-panel (this app)

compose network:   admin-panel ──► mongodb:27017   (no auth, never published)
bind mount:        ../files/librechat.yaml  ◄── shared by librechat and admin-panel
Dokploy API:       admin-panel ──► compose (env, file, deploy) and docker (containers, logs)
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

`1,000,000 tokenCredits = $1`.

- **Add or subtract** does what LibreChat's `add-balance` script does: it changes `tokenCredits` by the amount and inserts a `credits` transaction with context `admin`, so the change shows in the user's history. A balance never goes below zero.
- **Set** does what `set-balance` does: overwrite `tokenCredits` on the user's first balance document, or create one if none exists. No history entry.

Balances are only enforced when `librechat.yaml` has `balance.enabled: true` (Settings → Balance). The panel shows a warning while it is off.

### More user actions

| Action | What is written |
| --- | --- |
| Edit profile | `name`, `username`, `email` (lowercased, must stay unique), `emailVerified`. |
| Sign out everywhere | Deletes the user's `sessions`. An open browser keeps working until its access token expires, about 15 minutes. |
| Turn off 2FA | The same field resets as LibreChat's own "disable 2FA": `twoFactorEnabled: false`, secret and backup codes cleared. |
| Bulk actions | Ban, lift ban, sign out, or add/subtract balance for every selected user. Each user is handled separately; your own account is skipped where the action is not allowed. |

The Bans tab lists every active ban, including the ones LibreChat sets by itself for abuse (these can be IP addresses), and can lift them.

### Usage

Aggregated from the `transactions` collection for the selected range, in whole UTC days. Spend is the sum of `tokenValue` magnitudes for `prompt` and `completion` rows, converted to dollars. LibreChat writes spend as negative values; the Usage page reports how many rows in the range are negative, positive and zero, and warns if any spend row is positive.

### Chats

Lists `conversations` across all users and shows one conversation's `messages` as plain text (text, reasoning, tool calls and file names; nothing is rendered as HTML). Read-only, except that a conversation can be deleted together with its messages, tool calls and shared links.

Reading other people's chats is sensitive. Every conversation you open is written to the audit log with your email, the conversation id and its owner.

### Models and settings

Both pages are forms over `librechat.yaml`. They edit the file through its syntax tree, so a change touches only the lines of the fields you changed; comments, quoting and keys the forms do not know about are kept. Every save goes through the same review as the raw editor: a diff, validation, a backup, and a refusal if the file changed on disk meanwhile.

- **Models**: each custom endpoint with its models. "Add models" asks the provider for its model list (`GET <baseURL>/models` with the endpoint's key, resolved on the server from the panel's or the stack's environment; the key never reaches the browser) and lets you pick, or type an id by hand. For Vercel AI Gateway and OpenRouter the provider's prices can be copied into `tokenConfig`.
- **Settings**: balance, registration (allowed email domains, social login buttons), interface switches, rate limits, MCP servers, model specs. Only keys that exist in LibreChat's schema are offered; the rest stay editable in the config file.
- **Web search** (Settings → Web search): picks the search provider, the page reader and the reranker under `webSearch`. Keenable for search and page reading with no reranker needs no API key (its public endpoints are rate limited). Other providers read their keys from LibreChat's environment (`TAVILY_API_KEY`, `SERPER_API_KEY`, `FIRECRAWL_API_KEY`, `JINA_API_KEY`, `COHERE_API_KEY`, `SEARXNG_INSTANCE_URL`), so each variable has to be set in the stack's environment and listed under the `librechat` service in the compose file. Users only see the web search toggle when `interface.webSearch` is not `false` and `ENDPOINTS`, if set, includes `agents`; the form warns when either is in the way. Search queries and the addresses of pages being read go to the providers you choose.

### Config file

- The YAML tab edits the file text. The Custom endpoints tab is a form over `endpoints.custom`.
- API keys are entered as the **name** of an environment variable and written as `${NAME}`, so the secret stays out of the file. The variable must exist on the librechat service.
- Validation runs as you type and again on the server: YAML syntax with line numbers, required `version`, and the structure of the sections the panel knows. An invalid file is never written.
- Saving shows a diff first. The previous version is copied to the backups folder before the write, and the save is refused if the backup fails or if the file changed on disk since you loaded it.
- The Backups tab can compare any backup with the editor and load it back.

The panel never writes to the `configs` collection that the official panel uses.

### Applying changes: restart or redeploy

LibreChat reads `librechat.yaml` only when it starts.

| You changed | What applies it |
| --- | --- |
| `librechat.yaml` (config file, Models, Settings) | **Restart the `librechat` service.** A redeploy does not do it: Dokploy runs `docker compose up -d`, which leaves a service alone when its definition did not change. |
| Environment variables, the compose file, a new panel version | **Redeploy.** Services whose definition changed are recreated. |

The panel offers the right one after each save, and the overview says when the config file is newer than the running LibreChat.

### Stack

Everything here goes through the Dokploy API with the panel's API key.

- **Services**: one row per container with state, uptime, health and restart count; restart, stop, start and logs per service. The panel refuses to stop its own container, because nothing could start it again from here. Stopping the whole stack needs a typed confirmation.
- **Deployments**: history, redeploy, and the build log of each deployment.
- **Environment**: every variable of the stack. Values of secret-looking variables (`KEY`, `SECRET`, `PASSWORD`, `TOKEN`, ...) are not sent to the browser until you click Reveal on that row, and each reveal is logged. Saving changes only the lines you edited.
- **Compose file**: YAML editor with validation, a diff before saving and a backup of the previous file next to the `librechat.yaml` backups (`compose-<time>.yml`).

Dokploy's Mounts tab keeps its own copy of `librechat.yaml` and does not see edits made here. Saving the file from that tab overwrites the panel's changes.

### Sign-in settings

Reads the compose environment from Dokploy, changes only the variables you edited, and writes the block back. Client secrets are write-only. Needs a redeploy.

### Database

A raw MongoDB browser: collections with counts, find with an Extended JSON filter and sort, view, edit, insert and delete single documents. It bypasses LibreChat's own logic, so prefer the dedicated pages when one fits.

- `configs` and `system.*` are read-only.
- Password hashes, TOTP secrets, backup codes, refresh tokens, stored keys and similar credential fields are shown as `[hidden]` and cannot be changed here; their stored value is kept on save.
- Filters cannot run server-side JavaScript (`$where`, `$function`, `$accumulator`), cannot match or sort on credential fields (so a hidden value cannot be guessed through match counts), and time out after a few seconds. MongoDB's own error text is not passed through, because it can quote stored values.
- A save writes only the top-level fields you changed. `_id` cannot change.

### Assistant

Uses the AI SDK through the Vercel AI Gateway. It has a tool for nearly everything the pages do.

- **Runs immediately**: lookups that return summaries or settings (users, usage, balances, bans, models, config with secrets redacted, service states, env variable names with values only for plain switches, conversation titles, collection names).
- **Waits for your approval**: every change, and every read that would send private or raw data to the AI provider: a conversation's messages, database documents, container and deploy logs. The approval card shows the exact arguments in full; config edits show a diff built by a server-side dry run, and env changes can be revealed before approving.
- A user's role cannot be changed through a raw document edit by the assistant, only through the dedicated action whose card says "make admin" in plain words.

Approvals are HMAC-signed by the server, so a modified chat history cannot turn an approval for one action into another. Literal secrets in `librechat.yaml` are replaced with placeholders before the file is sent to the model, secret env values are never sent, and a temporary password generated for a user is shown to you but not returned to the model.

Whatever the assistant reads is sent to the model provider behind `AI_MODEL`. Conversation titles are included in the "runs immediately" group.

## Security notes

- MongoDB has no authentication. Keep it on the compose network only, and treat access to this panel as full access to the database.
- An admin of this panel can read every user's conversations, edit any database document, and read and change every secret of the stack. Give the ADMIN role only to people you would give the server to.
- The Dokploy API key can read and change the stack: environment, compose file, containers. It stays on the server. Dokploy API keys are not limited to one project, so the panel only ever addresses its own compose id.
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
pnpm test        # unit tests: money, sessions, env file, YAML edits, stack helpers, database guard rails, chat rendering, AI approval gate
pnpm typecheck
pnpm lint
pnpm build
```

Project layout:

```
src/proxy.ts              optimistic session gate (redirects to /login)
src/lib/                  server logic: auth, users, balances, usage, chats, database browser, config file, stack (Dokploy), AI tools
src/app/api/              JSON route handlers; each one re-authorizes the admin
src/app/(panel)/          pages: overview, users, chats, usage, models, settings, config, auth, stack, database
src/components/           UI primitives, dialogs, command palette, chart, diff view, assistant sidebar
deploy/compose.snippet.yml
```

## Assumptions to verify on your instance

These come from the LibreChat and Dokploy sources and docs rather than from your running system:

- **Dokploy API.** The procedures the panel calls (`compose.one`, `compose.update`, `compose.deploy`, `compose.start`, `compose.stop`, `compose.readLogs`, `deployment.allByCompose`, `deployment.readLogs`, `docker.getContainersByAppNameMatch`, `docker.getConfig`, `docker.restartContainer`, `docker.startContainer`, `docker.stopContainer`) and their response fields were checked against Dokploy v0.31.8. Other versions may differ; compare with `https://<dokploy>/swagger` if a Stack tab shows an error.
- **Collection names** are Mongoose defaults from LibreChat's current `main` branch (`users`, `balances`, `transactions`, `sessions`, `passkeys`, `logs`, ...). Older LibreChat versions may lack some collections; missing ones are skipped.
- **Ban storage** matches LibreChat's Keyv-on-MongoDB format as of the current `main` branch.
