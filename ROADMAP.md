# Roadmap

Where Rice List goes next, in priority order. Each item says what "done"
means so it can be picked up cold. Follow the conventions in `CLAUDE.md`;
tick items off (`[x]`) in the same change that lands them.

## State of the project (December 2026)

The core site is complete and hardened: anonymous posting with secret manage
links, photo uploads re-encoded through sharp, FTS5 search, contact relay that
never loses a message, report-and-auto-hide moderation, expiry and renewal,
rate limiting, CSRF, a strict CSP, and three deploy scripts (VPS setup,
install, self-rolling-back redeploy). 125 tests, all passing.

What is missing falls into four groups: project hygiene (nothing runs the
tests automatically), features buyers expect from a classifieds site
(sorting, price filters, discoverability), features sellers need (recovering
a lost link, knowing an ad is about to lapse, marking it sold), and operator
tools (categories, retention, backups).

## Phase 0 — Hygiene

- [x] **Patch vulnerable dependencies.** `npm audit` reported express
  (body-parser), multer and nodemailer advisories. Done: updated and floors
  raised in `package.json`.
- [x] **Development instructions.** `CLAUDE.md` (conventions) and this file.
- [x] **Continuous integration.** `.github/workflows/ci.yml` runs `npm ci`,
  `npm test` on Node 20 and 22, `npm audit --omit=dev --audit-level=high`, and
  `bash -n` + shellcheck on `deploy/*.sh`, on every push and pull request.

## Phase 1 — Buyers

- [x] **Sort and price filters on browse.** `?sort=newest|price_asc|price_desc`
  and `?min=` / `?max=` (whole currency units), combinable with category and
  search and preserved across pagination and category links. "Contact for
  price" listings sort last and are excluded when a price bound is set.
  Invalid values are ignored, never a 500. Done: `src/lib/browse-query.js`,
  `tests/browse.test.js`.
- [ ] **Location filter.** `?near=` text match against `location` (prefix,
  case-insensitive, via FTS column filter `location:` rather than `LIKE`).
- [ ] **robots.txt, sitemap.xml, canonical and Open Graph tags.** Sitemap
  lists live listings only (reuse `IS_LIVE`), capped at 50 000 URLs.
  `og:image` uses the first photo's absolute URL from `SITE_URL`. Manage,
  posted, report and admin pages get `noindex`.
- [ ] **Atom feed** at `/feed.xml`, honouring `category` and `q`, so people
  can subscribe to "bikes under $300". Link it with `<link rel="alternate">`.

## Phase 2 — Sellers

- [ ] **Recover lost manage links.** `/recover`: seller enters their email;
  if SMTP is configured, every live listing for that address gets a *one-time
  recovery link* (new `recovery_tokens` table: hashed token, listing id,
  expiry ≤ 1 h). Following it rotates the manage token and shows the new link.
  Never rotate on request alone (anyone could revoke a seller's link), always
  show the same response whether or not the address has ads (no enumeration),
  and rate-limit per client and per address. Hidden when SMTP is off.
- [ ] **Expiry reminders.** When SMTP is configured, email sellers once,
  `EXPIRY_REMINDER_DAYS` (default 3) before lapse, from the existing sweep.
  Track with a `reminded_at` column so restarts never double-send. Manage
  tokens are hashed, so the mail points at `/recover` rather than embedding a
  link.
- [ ] **Mark as sold.** A `sold` status set from the manage page: the ad stays
  visible for a few days with a "Sold" badge, stops accepting messages, and
  drops out of browse. Needs a `CHECK` constraint migration (rebuild the
  table inside a transaction; SQLite cannot alter a CHECK in place).

## Phase 3 — Operators

- [ ] **Category management in the admin panel.** Add, rename, reorder and
  retire categories. Retiring hides a category from the post form but keeps
  its listings browsable until they lapse; deleting is refused while any
  listing references it.
- [ ] **Data retention.** Purge listings expired or removed for longer than
  `PURGE_AFTER_DAYS` (default 90), with their images and messages, from the
  sweep. Log counts; never purge `active`.
- [ ] **Scheduled backups.** `deploy/install.sh --backups` installs a systemd
  timer running the same SQLite backup-API copy `redeploy.sh` uses, plus an
  upload-directory rsync, keeping N days. Document restore.
- [ ] **Blocked terms and addresses.** Admin-editable lists checked at post
  and message time; matching posts are held for review rather than rejected
  outright, so spammers get no signal.

## Later / ideas

- Saved searches by email (depends on the Atom feed's query model).
- Map view (would need a tile provider: conflicts with "no third-party
  origins"; only as an opt-in).
- Internationalisation of UI strings and currency formatting.
- Image `srcset` variants for large screens.
