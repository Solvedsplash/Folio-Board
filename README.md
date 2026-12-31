# FolioBoard — Figma Team Index

FolioBoard is a production-ready, invite-only **Next.js 16** web app that indexes a Figma team’s selected folders and files via the **Figma REST API v2** and presents them as a Trello-style board. It is strictly an index (never an editor or design copy) with private, app-only notes tied to Figma IDs and file keys.

---

## Verified Research Notes (Checked Dec 28, 2026)

- **Figma API v2 folders**: Uses `GET /v2/teams/:team_id/folders`, `GET /v2/folders/:folder_id/folders`, and `GET /v2/folders/:folder_id/files`. Legacy `/v1` project endpoints are deprecated. Nested folder files are **not** included in parent `/files` responses, so the sync engine traverses subfolders recursively.
- **Auth scope & PAT lifespan**: `folders:read` is required and cannot be used with public OAuth apps. Use a **Personal Access Token** (max 90 days expiration). FolioBoard warns admins 14 days before expiry and supports zero-loss token rotation.
- **Rate limits**: Folder endpoints fall under **Tier 2** limits — as low as **5 requests/minute** on View/Collab seats (Pro Dev/Full: 25/min, Org Dev/Full: 50/min, Enterprise Dev/Full: 100/min). Sync jobs queue requests, parse `Retry-After`, and pause/resume cleanly.
- **Thumbnails**: Figma `thumbnail_url` links expire after ~30 days. FolioBoard caches thumbnails into a **private Supabase Storage bucket** (`thumbnails`) and serves them through an authenticated route handler (`/api/thumbnails/[fileKey]`) so images are access-controlled and never break on URL expiry.
- **Next.js 16 (`16.5.3`)**: Uses `proxy.ts` (replacing deprecated `middleware.ts`) and includes December 15, 2026 security patches (`GHSA-4f2j-f7g9-g3gf`, `GHSA-rq6j-fh97-5944`). Because Next.js does not treat proxy/middleware bypasses as security boundaries, every Server Component, Route Handler, and Supabase table enforces authorization explicitly.
- **Vercel Cron**: Hobby plans allow at most **once per day** (`0 6 * * *` in `vercel.json`). Pro plans support up to once per minute. Because sync jobs are stored and resumable in Postgres (`sync_runs` + `sync_tasks`), long syncs survive serverless time limits.

---

## 1. Gate Check (Live Figma API Test)

Before onboarding your real team, run the standalone gate script with your PAT and team ID (stored only in your local shell environment for this check):

```powershell
# Windows PowerShell
$env:FIGMA_TEST_TOKEN="figd_your_token_with_folders_read"
$env:FIGMA_TEST_TEAM_ID="1234567890"
npm run gate:figma
```

- If it returns **403**, verify the PAT has `folders:read` scope, has not expired, and belongs to someone who can open the team.
- If it returns **404**, double-check the numeric team ID and confirm nested folders (v2 API) are enabled on your Figma plan.

## 2. How to Create & Renew a Figma Token

1. In Figma, click your profile avatar → **Settings** → **Security**.
2. Under **Personal access tokens**, click **Generate new token**.
3. Give it a name (e.g., `FolioBoard Read`), choose an expiration (max **90 days**), and enable **only** `folders:read`. Request **no write scopes**.
4. Copy the token immediately and paste it into **Admin → Figma connections** along with the expiration date.
5. When FolioBoard shows the 14-day expiry warning banner, generate a new PAT and click **Replace token** — folders, column order, and notes are preserved.

## 3. How to Find Your Team ID

Figma has no REST API endpoint that lists your teams. Open your team in Figma and copy the digits after `/files/team/`:

```text
https://www.figma.com/files/team/1234567890/Product-Design
                                 ^^^^^^^^^^ Team ID
```

You can paste either the numeric ID or the full team URL into Admin settings.

## 4. Setup & Local Development

1. **Install dependencies** (already done if cloned, otherwise run):
   ```bash
   npm install
   ```
2. **Create a Supabase project** and run [`supabase/migrations/0001_initial_schema.sql`](supabase/migrations/0001_initial_schema.sql) in the SQL Editor.
3. **Configure environment variables**: copy `.env.example` to `.env.local`:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` (publishable / anon key)
   - `SUPABASE_SERVICE_ROLE_KEY` (secret / service role key — **server only**)
   - `NEXT_PUBLIC_APP_URL` (`http://localhost:3000` locally, your HTTPS domain in production)
   - `ADMIN_EMAILS` (comma-separated bootstrap admin email(s))
   - `TOKEN_ENCRYPTION_KEY` (generate via `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`)
   - `CRON_SECRET` (generate via `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
4. **Disable open sign-ups in Supabase Auth**:
   - In Supabase Dashboard → **Authentication** → **Providers** → **Email**, keep Magic Link / Email enabled.
   - Under **Authentication** → **Sign In / Up**, disable **Allow new users to sign up** so only invited users and bootstrap admins can sign in.
5. **Configure a custom email sender (SMTP)**:
   - Supabase’s built-in email sender is strictly rate-limited and meant for testing only.
   - Go to **Project Settings** → **Auth** → **SMTP Settings**, toggle **Enable Custom SMTP**, and configure your provider (e.g., Resend, Postmark, SES, or Mailgun) with a verified sender domain (`noreply@yourcompany.com`).
6. **Start the app**:
   ```bash
   npm run dev
   ```

## 5. Checks & Security Audit

```bash
npm run typecheck
npm run lint
npm test
npm run build
npm run audit:security
```

`audit:security` runs `npm audit --omit=dev` and scans `.next/static` via `scripts/check-bundle-leaks.mjs` to guarantee no `TOKEN_ENCRYPTION_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, `X-Figma-Token`, `encrypted_token`, `figd_...`, or `sb_secret_...` strings exist in client bundles.

## 6. Deployment on Vercel

1. Push the repository to GitHub/GitLab and import it into Vercel.
2. Add every environment variable from `.env.example` (excluding `FIGMA_TEST_*`).
3. Ensure `NEXT_PUBLIC_APP_URL` matches your production domain and add `https://<your-domain>/api/auth/callback` to Supabase Auth **Redirect URLs**.
4. `vercel.json` schedules `/api/cron/sync` daily at `06:00 UTC`, authenticated by `Authorization: Bearer <CRON_SECRET>` using constant-time comparison.
   - On **Vercel Hobby**, crons run at most once daily.
   - On **Vercel Pro**, you can safely tighten the schedule (e.g., hourly `0 * * * *`) if desired.

## 7. Security Architecture

- **Encrypted tokens**: Figma PATs are encrypted server-side with **AES-256-GCM** (`v1:<iv>:<authTag>:<ciphertext>`). The `figma_connections`, `folder_connections`, and `sync_tasks` tables have **zero client RLS policies** (default-deny for `anon` and `authenticated`).
- **Role enforcement**: Enforced at **three layers** — UI gating, verified API/Server Component guards (`requireActiveUserApi` / `requireAdminApi`), and Postgres **Row Level Security** (`is_active_user()`, `is_admin()`).
- **Last-admin protection**: Enforced in both API handlers and the Postgres trigger `trg_prevent_last_admin_loss`.
- **Immediate revocation**: Removing a member sets `status = 'removed'` AND bans their Supabase auth account immediately, keeping all their historical notes intact.
- **Optimistic note locking**: Editing a note requires the exact `version` loaded when opened; mismatched versions return `409 Conflict` (and are also enforced by `trg_notes_version`) while preserving the user’s unsaved draft.
- **Safe plain-text rendering**: Notes never use `dangerouslySetInnerHTML`. Image URLs are restricted to `http:` / `https:` only.
- **Safe archiving**: Items are archived only after a complete, error-free sync confirms they disappeared from Figma. A `403`, `429`, or network error never deletes or archives anything.

## 8. Known Limits & `figma://` Behavior

- **Live gate & deployment**: No `FIGMA_TEST_TOKEN`, `FIGMA_TEST_TEAM_ID`, or Supabase credentials were provided in this workspace, so the live Figma gate script and end-to-end deployed acceptance test could not be executed here.
- **`figma://` deep links**: Browsers cannot reliably detect whether the Figma desktop app is installed, and cannot style native OS prompts. FolioBoard always keeps a **Continue in browser** button visible (and `Ctrl`/`Cmd`-click always opens in the browser). Cross-browser testing across macOS/Windows (Chrome, Edge, Safari, Firefox) was not run in this environment; verify in your team’s primary browsers.
- **Folder links**: Nested Figma folders do not have a guaranteed universal web/desktop deep link across all plans, so folder panels provide notes without an unreliable external folder link.
- **Card drag-and-drop**: Admins can drag top-level columns horizontally and reorder cards within the same folder. Cross-folder moves are intentionally disabled because folder membership is owned by Figma.

## 9. Acceptance Test Checklist

| # | Scenario | Status |
|---|---|---|
| 1 | First admin signs in, connects a token and picks two folders; they appear with their files | Not tested (no live credentials in workspace) |
| 2 | Admin invites a viewer, who signs in and sees the same board without admin controls | Not tested (requires deployed Supabase + SMTP) |
| 3 | Viewer opens one file in browser and one in desktop app, then adds a note | Not tested (requires live Figma + browser check) |
| 4 | Rename one file and move another in Figma; after Refresh, both keep their notes | Not tested (requires live Figma team) |
| 5 | Admin removes the viewer, who loses access at once | Not tested (requires live Supabase) |

## 10. Suggested Future Improvements (Not Built Yet)

1. **Webhook-assisted refresh**: Subscribe to Figma file webhooks (on supported plans) to queue targeted folder refreshes immediately after edits/moves instead of waiting for daily sync.
2. **Slack / email token expiry digest**: Send automated reminders to admins 14, 7, and 1 day before a PAT expires.
3. **Full-text note search & filters**: Add Postgres `tsvector` search across note bodies, editor types (`Design`/`FigJam`/`Slides`), and last-modified date ranges.
# Folio-Board
