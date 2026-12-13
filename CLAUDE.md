# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Slothly is a mobile web app for logging strength training against a plan (one account per person, each with their own plans; the exercise library is shared). Code comments, UI text, error messages, commit messages and the plan file format are in **German**. Keep it that way.

## Commands

Node 24 runs the TypeScript in `src/` directly. There is no build step and no bundler. TypeScript is used only for type checking.

```bash
npm start                      # node src/main.ts (runs migrations, then the server on PORT, default 8080)
npm run typecheck              # tsc --noEmit over src/ and test/
npm test                       # all tests, sequential; needs TEST_DATABASE_URL
node --test test/derive.test.ts                          # one file (derive.test.ts needs no DB)
node --test --test-name-pattern='Pausen' test/derive.test.ts   # one test by name
node src/cli.ts migrate | add-user | import-plan | import-logs | login-link | users | export
```

Running locally needs `DATABASE_URL` and `PUBLIC_ORIGIN`. Postgres 16 runs in Docker (see README "Lokal entwickeln"). Without SMTP settings no mail is sent; get a login link with `node src/cli.ts login-link <email>`.

**The API tests run `DROP SCHEMA public CASCADE` on `TEST_DATABASE_URL`.** Always point it at a throwaway database such as `slothly_test`, never at the dev DB. CI runs typecheck and test with Postgres 16 (`.github/workflows/ci.yml`).

TS constraints (from tsconfig): `erasableSyntaxOnly` means no enums, namespaces or parameter properties. Imports use explicit `.ts` extensions, and `verbatimModuleSyntax` means type-only imports need `import type`.

## Architecture

**Backend** (`src/`, Fastify + `pg`, no ORM): `server.ts#buildApp` wires the route modules (`auth.ts`, `plans.ts`, `admin.ts`, `web.ts`). Tests call `buildApp` with a fake mailer and use `app.inject`. Config comes only from environment variables (`config.ts#loadConfig`). Errors are thrown with `fail(status, msg)`/`HttpError` from `auth.ts`, and the global error handler turns them into `{message}`.

- **CSRF:** every non-GET `/api/` request must have `Origin === PUBLIC_ORIGIN`, otherwise it gets 403. Tests must send the `origin` header.
- **Auth:** no passwords. A 6-digit code or a link from the mail creates a session cookie. Accounts are created only via the CLI or admin endpoints. Roles are `user`/`admin`. Admins manage accounts but must never see other users' training data (plans and logs contain health data). Admin actions go to `admin_log`, and the last active admin cannot be demoted or disabled.
- **Migrations:** plain SQL in `src/migrations/NNN_*.sql`, applied in filename order at startup under an advisory lock and tracked in `schema_migrations`. Add a new file; never edit an applied one.

**Plan format and pipeline:** `planfile.ts` converts the human/AI-friendly exchange format `slothly-plan/2` (German field names, see `seed/vorlage.json`, instructions in its `_anleitung` field) into the internal `PlanFile` with short keys (`b`, `n`, `st`, `pa` …). That internal form is exactly what `/api/plan` sends to the frontend. Validation collects *all* errors at once, plus hints. The legacy format `slothly-plan/1` is still accepted. `plans.ts` stores plans relationally (`plans`, `schemes`, `plan_days`, `plan_slots`, shared `exercises`) and exports back to `/2`. Uploading always creates a new plan and activates it; old plans keep their logs. See `docs/datenmodell.md`.

`derive.ts` derives display details from free-text plan fields (pause seconds, captured fields/time mode/weight reference, skill block). Explicit fields in the plan always take precedence. Comments reference GitHub issue numbers (`#4`, `#7` …).

**Logs and sync:** each session (week × day) is one JSON document in `workout_logs`, written verbatim from the UI. The `set_logs` view flattens it for SQL analysis. Saves are last-writer-wins by client `updatedAt`: a stale write gets 409 with the server copy. Plans carry a `revision`, and requests pass `?rev=`; replacing or restarting a plan bumps it, and a mismatch returns 409 `{reload:true}`. Skips and moves follow the same pattern.

**Frontend** (`web/app.html`, `web/login.html`): one HTML file per page, vanilla JS, no framework or build. It caches the plan and logs in `localStorage` (`slothly-*` keys) to work offline. `web.ts` serves the pages with a strict CSP: inline `<script>` blocks are allowed through SHA-256 hashes computed at load time, so no external sources, no inline event handlers (`onclick=`) and no `<script src>` to other hosts. Fonts come locally from `@fontsource`. `__ICONV__` in HTML is replaced with a content hash of the icons for cache busting.

## Privacy

Real user plans contain health data and must never go into this public repo (`plans/` is gitignored; they live in the private deploy repo `nullpointer-ruhr/slothly-deploy`). Use only `seed/vorlage.json` or synthetic data in tests and examples.
