# Google sign-in: setup

Sign-in is **off until these steps are done**. Until then the app and sync behave exactly as before. The code is in `src/server/auth.ts`, `functions/api/auth/*` and `src/data/auth.ts`.

What it does once on:
- Only emails on an allowlist (plus the owner) can sign in. Anyone else sees "Not yet approved" with a **Request access** button, which opens an email to the owner.
- The owner's existing data stays where it is. Nothing is migrated, and the export (`GET /api/export`) keeps returning the owner's data only, in the same format.
- Each other user gets their own separate data, both on the server and in the browser.
- A phone that has signed in keeps working offline in the gym.

Below, `<app>` means your Pages domain (for example `fitbuddy-xyz.pages.dev`) and `<owner email>` means the owner's Google address.

## 1. Google Cloud: consent screen
1. Go to <https://console.cloud.google.com> and create a project (for example `fitbuddy`), or pick an existing one.
2. Go to **APIs & Services → OAuth consent screen** (in newer consoles, **Google Auth Platform → Branding / Audience**). Set User type to **External** and App name to **FitBuddy**. For the support email and developer contact, use `<owner email>`.
3. Add the scopes `openid`, `.../auth/userinfo.email` and `.../auth/userinfo.profile`. These are non-sensitive, so Google doesn't need to verify the app.
4. Under Audience, choose one of these:
   - Keep the app in **Testing** and add `<owner email>` and every approved person as a test user (limit 100).
   - **Publish** it. That's fine, because the allowlist still blocks everyone who isn't on it.

## 2. Google Cloud: OAuth client
1. Go to **Credentials → Create credentials → OAuth client ID** and choose **Web application**.
2. Authorised JavaScript origins: `https://<app>`, plus `http://localhost:8788` if you want to test locally.
3. Authorised redirect URIs: `https://<app>/api/auth/callback`, plus `http://localhost:8788/api/auth/callback` for local testing.
4. Click Create. Copy the **Client ID** and **Client secret** straight into step 3. Don't put them in a file, a chat or Git.

## 3. Cloudflare Pages secrets
Go to **Workers & Pages → your project → Settings → Variables and Secrets → Production**, and add:

| Name | Value |
|---|---|
| `GOOGLE_CLIENT_ID` | from step 2 |
| `GOOGLE_CLIENT_SECRET` | from step 2 (type **Secret**) |
| `SESSION_SECRET` | output of `openssl rand -base64 32` (type **Secret**) |
| `OWNER_EMAIL` | `<owner email>` |
| `ALLOWED_EMAILS` | comma-separated, for example `friend@gmail.com,other@gmail.com` (the owner needn't be listed) |

Leave `EXPORT_TOKEN` and `SYNC_TOKEN` as they are for now.

Then **redeploy**, because secrets only apply to new deployments. Sign-in switches on with that deploy.

## 4. Order of operations
1. **Back up.** Make sure the latest nightly backup ran, or call `GET /api/export?format=backup` once, and make sure every device has synced.
2. Do steps 1 to 3, then redeploy.
3. **The owner signs in** on each device. The data is already there, because the owner keeps the original database on both the server and the phone.
4. **Check the export:** the next nightly export should show no changes for old workouts.
5. **Check the gate:** an account that isn't on the list should see "Not yet approved", and an approved test account should see an empty app.
6. Once every one of the owner's devices has signed in, **delete the `SYNC_TOKEN` secret** and redeploy. Until then, the sync key still works and counts as the owner, so no device is cut off mid-switch.

## Adding or removing a person
The owner does it in the app: **Backup & Sync → People → Add** (or **Remove**). It takes effect immediately, with no redeploy. The list is stored in the database (kind `admin:allowlist`), which sync and the export never read. `ALLOWED_EMAILS` still works as a fixed list alongside it. A removed person's next sync is refused, and they see "Not yet approved". If the consent screen is still in Testing, also add a new person as a test user.

## Turning it off
Delete `GOOGLE_CLIENT_ID` (or `GOOGLE_CLIENT_SECRET` or `SESSION_SECRET`) and redeploy. The app goes back to sync-key mode, and nobody's data is touched.

## Local testing (optional)
The Vite dev server (port 5173) has no Pages Functions, so test sign-in with `./node_modules/.bin/wrangler pages dev dist --port 8788` after `npm run build`. Put the same names in a `.dev.vars` file at the repo root; it's gitignored.
