# Secret Shipper — full-stack RSVP v2

The website includes an open-registration form, the original retro artwork, and selected stickers from each of the three supplied vintage sheets. A Cloudflare Worker handles RSVP requests and a private Cloudflare D1 database stores them. No API keys, database tokens, admin passwords, or service credentials belong in the browser.

**Status:** the code is ready to deploy. The default server configuration is set to accept RSVPs, but the frontend refuses submissions until a reachable, configured API reports that registration is open. No live service has been deployed.

## Files

- `public/`: upload only this folder's contents to GitHub Pages; can also be served by the Worker itself.
- `src/worker.mjs`: actual backend, status endpoint, validation, rate limiting, secure database writes, automatic retention.
- `migrations/0001_init.sql`: private database schema.
- `wrangler.toml`: deployment and backend configuration; contains a placeholder database ID, not a secret.
- `tests/worker.test.mjs`: backend tests using actual SQLite with a D1-style adapter.

## 1. Deploy the backend (Cloudflare Workers + D1)

Use a terminal with Node.js 24 or newer (GitHub Codespaces works). If you are not the official organizer or are unable to manage the hosting account yourself, have the event organizer or a parent/guardian set it up.

From the extracted project folder:

```sh
npm install
npx wrangler login
npx wrangler d1 create secret-shipper-rsvps
```

Copy the **database ID** from the command output into `wrangler.toml`, replacing `REPLACE_WITH_YOUR_D1_DATABASE_ID`. This ID is a binding identifier, not a password.

```sh
npx wrangler d1 migrations apply DB --remote
npx wrangler deploy
npx wrangler secret put RATE_LIMIT_SECRET
```

When Wrangler prompts for `RATE_LIMIT_SECRET`, generate a fresh random string at least 32 characters long using a password manager or a local command such as `openssl rand -hex 32`, and paste it directly into the secret prompt. Do not put it in a source file, GitHub commit, screenshot, chat, frontend config, or README.

The Worker starts closed until its database and secret are available, even with `RSVP_OPEN = "true"`. Once configured, open the Worker HTTPS URL printed by Wrangler. `/api/status` should return `{"open":true}`. Its root URL also serves the complete RSVP site without additional setup.

The Worker runs on Cloudflare infrastructure; the D1 binding grants database access only to the backend. The frontend has no connection credentials. The Worker URL is public by design.

## 2. Keep the existing GitHub Pages website

1. In `public/config.js`, set `RSVP_API_ORIGIN` to the deployed public Worker origin, e.g. `https://secret-shipper.YOUR-SUBDOMAIN.workers.dev`. This is a public URL, NOT an API key.
2. Copy only the **contents** of `public/` into the root of the existing Secret-Shipper- repository. Keep the `assets/` folder and `.nojekyll`.
3. Commit to the branch GitHub Pages is configured to serve. If Pages is not enabled, use Settings → Pages → Deploy from a branch → main → / (root).
4. Open the current GitHub Pages URL and test the availability check. The API allows requests from the GitHub Pages origin already in Wrangler's configuration. If you move to a different origin, update `ALLOWED_ORIGINS` and redeploy.
5. To test registration, use a synthetic test address, confirm one D1 row was saved, then delete the test row from the private database.

Do not deploy the entire backend directory to the Pages web root. GitHub Pages serves static files only; it can't execute the Worker. To use the Worker-hosted site instead, keep `RSVP_API_ORIGIN` blank for same-origin requests.

## 3. Registration controls and privacy

- `RSVP_OPEN = "true"` enables registration; set it to `"false"` and redeploy to close it.
- The public form asks for a code name and contact email, plus explicit consent. It does not ask for a legal name, birthday, phone number, school, home address or other details.
- View records in the authenticated D1 dashboard. There is deliberately no public admin endpoint or public participant list.
- The Worker does not send confirmation emails or verify email ownership. A successful request means the registration was accepted by the database, not that the email was verified. Duplicates return a generic response and do not create another record.
- Before opening the site publicly, the official organizer must review the privacy notice, provide a real event contact channel in the notice, confirm permission/consent requirements for youth participants, and decide who can access the private records. Do not publish exports in GitHub or share them outside the authorized organizing team.
- The daily scheduled job deletes RSVPs older than 90 days and rate-limit records older than about a day. The actual hosting platform may have its own backup/log retention. If a participant requests deletion, the authorized organizer should delete the matching row using the D1 dashboard.
- The app does not log form contents. It derives a short-lived HMAC client identifier for throttling and never writes the raw client IP to the RSVP database. The hosting provider may independently process connection metadata.
- Rate limiting and a honeypot reduce simple abuse; they are not a complete anti-bot system. If public traffic warrants it, consider adding a server-verified bot challenge and stricter service-level limits.
- If real credentials have ever been committed to the previous repository, removing them from the current files does not erase Git history. Revoke/rotate those credentials immediately and clean the old history as appropriate. This package contains no actual secrets and cannot revoke credentials from an existing external account.

## 4. Development and tests

```sh
npm test
```

The tests run against a real in-memory SQLite schema via an adapter, covering status, CORS, duplicates, privacy of responses, validation, limits, closing and expiration. No deployment credentials are needed.

For local full-stack use with Wrangler, use the same config with a valid database ID and set a random local-only RATE_LIMIT_SECRET in an ignored `.dev.vars` file. Then run:

```sh
npx wrangler d1 migrations apply DB --local
npm run dev
```

Open the local URL printed by Wrangler. Use synthetic test addresses only. The production Cloudflare integration and visual rendering on mobile still need a live deployment check.

## Reference documentation

- https://developers.cloudflare.com/d1/get-started/
- https://developers.cloudflare.com/workers/wrangler/commands/d1/
- https://developers.cloudflare.com/workers/static-assets/binding/
- https://developers.cloudflare.com/workers/best-practices/
