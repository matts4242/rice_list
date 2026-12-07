# Working on Rice List

Instructions for anyone — person or agent — continuing development. Read
`README.md` for what the site does and `ROADMAP.md` for what to build next.

## Ground rules

- **No build step, no new services.** `npm install && npm start` must keep
  producing a working site with zero configuration. Optional features (mail,
  moderation) degrade gracefully when unconfigured, and new ones must too.
- **Few dependencies.** Prefer the platform and the existing stack (Express,
  EJS, node:sqlite via `src/sqlite.js`, sharp). Add a package only when writing it ourselves
  would be worse; say why in the commit message.
- **Progressive enhancement.** Every page and form works without JavaScript.
  Scripts in `public/js` only improve what already works.
- **Strict CSP.** No inline `<script>` or `style=` attributes, no third-party
  origins. Put styles in `public/css/styles.css`, scripts in `public/js/`.
- **Privacy by default.** Never render a seller's email, never store a raw
  client address (use `src/lib/client-key.js`), never add tracking.

## Code conventions

- CommonJS, `'use strict'`, Node ≥ 22.13 (for the built-in `node:sqlite`). No TypeScript, no transpiling.
- Models and queries live in `src/lib/`, request handling in `src/routes/`,
  cross-cutting concerns in `src/middleware/`. Routes stay thin.
- SQL uses prepared statements with named (`@name`) or positional parameters.
  Never interpolate user input into SQL; interpolating a value chosen from a
  fixed whitelist (e.g. an `ORDER BY` clause) is fine.
- Listing reads go through `src/lib/listings.js` (`browse()`, `byPublicId()`,
  `similarListings()`), which apply `IS_LIVE` / `EFFECTIVE_STATUS` so expiry
  and moderation are enforced in one place. Don't hand-roll
  `status = 'active'` checks in routes.
- Schema changes: edit `src/schema.sql` for new databases **and** add an
  idempotent step to `migrate()` in `src/db.js` for existing ones. Add a test
  to `tests/migrations.test.js`.
- Every state-changing route is `POST`, CSRF-protected (automatic via the
  global middleware) and rate-limited where an anonymous caller can reach it
  (`src/middleware/rate-limit.js`).
- New configuration goes in `src/config.js` with a working default, and is
  documented in `.env.example`.
- Comments explain *why* — the constraint or the attack — not what the next
  line does. Match the existing tone.

## Tests

```bash
npm test            # node:test, no extra runner
```

- Every behaviour change ships with a test. Integration tests drive the real
  app through supertest; see `tests/helpers.js` (`useTempEnvironment` must be
  called before anything requires `src/config`).
- One test file per area. Bug fixes that don't fit an area go in
  `tests/regressions.test.js` with a comment naming the bug.
- Keep the suite fast (≈2–3 s) and offline: no network, no real SMTP.
- Update the test count in `README.md` when it changes.

## Deploy scripts

`deploy/*.sh` run as root on real servers. Keep `--dry-run` honest (every
change printed, none made), keep re-runs idempotent, and run
`bash -n deploy/*.sh` (and `shellcheck` if available) before committing.

## Git

- Small, focused commits. Subject line in the imperative, describing the
  user-visible effect ("Let buyers sort by price"), body explaining why.
- Run `npm test` and `npm audit` before pushing. CI runs both.
- Update `README.md` when behaviour or configuration changes, and tick off
  or amend `ROADMAP.md` items as they land.
