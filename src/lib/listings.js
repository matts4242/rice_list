'use strict';

const { getDb } = require('../db');
const config = require('../config');
const { randomId, hashToken, tokenMatches } = require('./tokens');

// status is derived rather than read straight from the column: the stored
// value only catches up when the expiry sweep runs, so between a listing
// lapsing and the next sweep the column still says 'active'. Deciding it in
// the query means a lapsed ad is never served, contacted or reported, however
// long ago the last sweep was.
const EFFECTIVE_STATUS = `
  CASE WHEN l.status = 'active' AND l.expires_at <= datetime('now')
       THEN 'expired' ELSE l.status END
`;

const LISTING_COLUMNS = `
  l.id, l.public_id, l.title, l.description, l.price_cents, l.location,
  l.contact_email, l.contact_phone, l.show_phone, l.removed_reason,
  ${EFFECTIVE_STATUS} AS status,
  l.flag_count, l.view_count, l.created_at, l.updated_at, l.expires_at,
  c.slug AS category_slug, c.name AS category_name
`;

// The browse-side counterpart: 'active' in the column *and* not yet lapsed.
const IS_LIVE = "l.status = 'active' AND l.expires_at > datetime('now')";

function allCategories() {
  return getDb()
    .prepare('SELECT * FROM categories ORDER BY sort_order, name')
    .all();
}

function categoryBySlug(slug) {
  return getDb().prepare('SELECT * FROM categories WHERE slug = ?').get(slug);
}

function attachImages(listings) {
  if (listings.length === 0) return listings;

  const ids = listings.map((listing) => listing.id);
  const placeholders = ids.map(() => '?').join(',');
  const rows = getDb()
    .prepare(
      `SELECT listing_id, filename FROM listing_images
        WHERE listing_id IN (${placeholders})
        ORDER BY listing_id, position, id`
    )
    .all(...ids);

  const byListing = new Map(ids.map((id) => [id, []]));
  for (const row of rows) byListing.get(row.listing_id).push(row.filename);
  for (const listing of listings) listing.images = byListing.get(listing.id) || [];
  return listings;
}

// The work one search may ask of FTS. Every term is ANDed in and costs a pass
// over its matches, so an unbounded query — "a a a …" eight thousand times —
// stalls the process for seconds. Past a few terms results only narrow.
const MAX_SEARCH_LENGTH = 200;
const MAX_SEARCH_TERMS = 8;

/**
 * FTS5 treats plenty of punctuation as syntax. Users type search boxes, not
 * query languages, so quote each term and prefix-match the last one.
 *
 * Case is left to the unicode61 tokenizer, which folds it the same way for
 * the index and the query; lowercasing here instead turned "İstanbul" into
 * "i̇stanbul", whose combining dot then split the word. Combining marks stay
 * inside terms, and input is NFC-normalised, so decomposed accents match too.
 */
function toFtsQuery(search) {
  const terms = [
    ...new Set(
      String(search)
        .slice(0, MAX_SEARCH_LENGTH)
        .normalize('NFC')
        .split(/[^\p{L}\p{M}\p{N}]+/u)
        // A term that is only stray combining marks would match nothing and,
        // ANDed in, empty the whole result.
        .filter((term) => /[\p{L}\p{N}]/u.test(term))
    ),
  ].slice(0, MAX_SEARCH_TERMS);
  if (terms.length === 0) return null;
  return terms.map((term, i) => {
    const quoted = `"${term.replace(/"/g, '')}"`;
    return i === terms.length - 1 ? `${quoted}*` : quoted;
  }).join(' AND ');
}

// Browse orderings. The SQL is chosen from this table, never built from the
// request, so the key is the only thing a client controls. "Contact for price"
// (NULL) sorts after every priced ad in both directions: it is not cheap, and
// it is not expensive.
const SORTS = {
  newest: 'l.created_at DESC, l.id DESC',
  price_asc: 'l.price_cents IS NULL, l.price_cents ASC, l.created_at DESC, l.id DESC',
  price_desc: 'l.price_cents IS NULL, l.price_cents DESC, l.created_at DESC, l.id DESC',
};
const DEFAULT_SORT = 'newest';

/**
 * Browse listings with optional category filter, full-text search, price
 * bounds (inclusive, in cents) and ordering. Only ever returns active
 * listings — moderation and expiry are enforced here rather than in each
 * caller. A price bound leaves out "contact for price" ads, whose price
 * cannot be said to fall inside it.
 */
function browse({
  categorySlug = null,
  search = '',
  page = 1,
  perPage = config.listings.perPage,
  sort = DEFAULT_SORT,
  minCents = null,
  maxCents = null,
} = {}) {
  const where = [IS_LIVE];
  const params = {};

  if (categorySlug) {
    where.push('c.slug = @categorySlug');
    params.categorySlug = categorySlug;
  }

  if (minCents !== null || maxCents !== null) where.push('l.price_cents IS NOT NULL');
  if (minCents !== null) {
    where.push('l.price_cents >= @minCents');
    params.minCents = minCents;
  }
  if (maxCents !== null) {
    where.push('l.price_cents <= @maxCents');
    params.maxCents = maxCents;
  }

  const ftsQuery = search ? toFtsQuery(search) : null;
  if (ftsQuery) {
    where.push('l.id IN (SELECT rowid FROM listings_fts WHERE listings_fts MATCH @ftsQuery)');
    params.ftsQuery = ftsQuery;
  }

  const whereSql = where.join(' AND ');
  const total = getDb()
    .prepare(
      `SELECT count(*) AS total
         FROM listings l JOIN categories c ON c.id = l.category_id
        WHERE ${whereSql}`
    )
    .get(params).total;

  const pageCount = Math.max(1, Math.ceil(total / perPage));
  const currentPage = Math.min(Math.max(1, page), pageCount);

  const rows = getDb()
    .prepare(
      `SELECT ${LISTING_COLUMNS}
         FROM listings l JOIN categories c ON c.id = l.category_id
        WHERE ${whereSql}
        ORDER BY ${SORTS[sort] || SORTS[DEFAULT_SORT]}
        LIMIT @limit OFFSET @offset`
    )
    .all({ ...params, limit: perPage, offset: (currentPage - 1) * perPage });

  return {
    listings: attachImages(rows),
    total,
    page: currentPage,
    pageCount,
    perPage,
  };
}

function byPublicId(publicId) {
  const listing = getDb()
    .prepare(
      `SELECT ${LISTING_COLUMNS}
         FROM listings l JOIN categories c ON c.id = l.category_id
        WHERE l.public_id = ?`
    )
    .get(publicId);
  if (!listing) return null;
  attachImages([listing]);
  return listing;
}

function recordView(listingId) {
  getDb()
    .prepare('UPDATE listings SET view_count = view_count + 1 WHERE id = ?')
    .run(listingId);
}

function similarListings(listing, limit = 4) {
  const rows = getDb()
    .prepare(
      `SELECT ${LISTING_COLUMNS}
         FROM listings l JOIN categories c ON c.id = l.category_id
        WHERE ${IS_LIVE} AND c.slug = ? AND l.id != ?
        ORDER BY l.created_at DESC
        LIMIT ?`
    )
    .all(listing.category_slug, listing.id, limit);
  return attachImages(rows);
}

function generatePublicId() {
  const db = getDb();
  const exists = db.prepare('SELECT 1 FROM listings WHERE public_id = ?');
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const candidate = randomId(10);
    if (!exists.get(candidate)) return candidate;
  }
  throw new Error('Could not allocate a unique listing id');
}

/**
 * Create a listing and return it alongside the plaintext manage token, which
 * is the only time that token is ever available.
 */
function create(values, imageFilenames = []) {
  const db = getDb();
  const category = categoryBySlug(values.category);
  if (!category) throw new Error(`Unknown category: ${values.category}`);

  const publicId = generatePublicId();
  const manageToken = randomId(24);

  const insert = db.transaction(() => {
    const result = db
      .prepare(
        `INSERT INTO listings (
           public_id, manage_token_hash, title, description, price_cents,
           category_id, location, contact_email, contact_phone, show_phone,
           expires_at
         ) VALUES (
           @publicId, @manageTokenHash, @title, @description, @priceCents,
           @categoryId, @location, @contactEmail, @contactPhone, @showPhone,
           datetime('now', @expiry)
         )`
      )
      .run({
        publicId,
        manageTokenHash: hashToken(manageToken),
        title: values.title,
        description: values.description,
        priceCents: values.priceCents ?? null,
        categoryId: category.id,
        location: values.location,
        contactEmail: values.contactEmail,
        contactPhone: values.contactPhone,
        showPhone: values.showPhone ? 1 : 0,
        expiry: `+${config.listings.expiryDays} days`,
      });

    const listingId = result.lastInsertRowid;
    const addImage = db.prepare(
      'INSERT INTO listing_images (listing_id, filename, position) VALUES (?, ?, ?)'
    );
    imageFilenames.forEach((filename, index) => addImage.run(listingId, filename, index));
    return listingId;
  });

  insert();
  return { listing: byPublicId(publicId), manageToken };
}

/**
 * Save an edit. With `imageFilenames`, the listing's images are replaced in
 * the same transaction, so text and photos change together or not at all.
 */
function update(listingId, values, imageFilenames = null) {
  const category = categoryBySlug(values.category);
  if (!category) throw new Error(`Unknown category: ${values.category}`);

  const db = getDb();
  db.transaction(() => {
    updateText(db, listingId, category, values);
    if (imageFilenames) replaceImages(listingId, imageFilenames);
  })();
}

function updateText(db, listingId, category, values) {
  db
    .prepare(
      `UPDATE listings
          SET title = @title, description = @description, price_cents = @priceCents,
              category_id = @categoryId, location = @location,
              contact_email = @contactEmail, contact_phone = @contactPhone,
              show_phone = @showPhone, updated_at = datetime('now')
        WHERE id = @id`
    )
    .run({
      id: listingId,
      title: values.title,
      description: values.description,
      priceCents: values.priceCents ?? null,
      categoryId: category.id,
      location: values.location,
      contactEmail: values.contactEmail,
      contactPhone: values.contactPhone,
      showPhone: values.showPhone ? 1 : 0,
    });
}

function setStatus(listingId, status, reason = '') {
  getDb()
    .prepare(
      `UPDATE listings
          SET status = ?, removed_reason = ?, updated_at = datetime('now')
        WHERE id = ?`
    )
    .run(status, reason, listingId);
}

/**
 * Extend a listing for another period. Only the stored status gates this:
 * 'active' covers both a live ad and one that has lapsed but not yet been
 * swept. A removed ad — by a moderator, or auto-hidden by reports — is not
 * the owner's to bring back, so it is left alone and false is returned.
 */
function renew(listingId) {
  const { changes } = getDb()
    .prepare(
      `UPDATE listings
          SET status = 'active', expires_at = datetime('now', ?), updated_at = datetime('now')
        WHERE id = ? AND status IN ('active', 'expired')`
    )
    .run(`+${config.listings.expiryDays} days`, listingId);
  return changes > 0;
}

/**
 * A moderator's restore. A listing that lapsed while it was removed, or was
 * already expired, gets a fresh period: otherwise "restored" would leave it
 * just as unavailable as before.
 */
function restore(listingId) {
  getDb()
    .prepare(
      `UPDATE listings
          SET status = 'active', removed_reason = '',
              expires_at = CASE WHEN expires_at <= datetime('now')
                                THEN datetime('now', @expiry) ELSE expires_at END,
              updated_at = datetime('now')
        WHERE id = @id`
    )
    .run({ id: listingId, expiry: `+${config.listings.expiryDays} days` });
}

function remove(listingId) {
  getDb().prepare('DELETE FROM listings WHERE id = ?').run(listingId);
}

/**
 * byPublicId deliberately never selects the token hash, so this reads it
 * directly rather than trusting a caller-supplied listing object.
 */
function authenticateManageToken(publicId, token) {
  if (!publicId || !token) return false;
  const row = getDb()
    .prepare('SELECT manage_token_hash FROM listings WHERE public_id = ?')
    .get(publicId);
  if (!row) return false;
  return tokenMatches(token, row.manage_token_hash);
}

function replaceImages(listingId, filenames) {
  const db = getDb();
  const swap = db.transaction(() => {
    db.prepare('DELETE FROM listing_images WHERE listing_id = ?').run(listingId);
    const addImage = db.prepare(
      'INSERT INTO listing_images (listing_id, filename, position) VALUES (?, ?, ?)'
    );
    filenames.forEach((filename, index) => addImage.run(listingId, filename, index));
  });
  swap();
}

function imagesFor(listingId) {
  return getDb()
    .prepare('SELECT * FROM listing_images WHERE listing_id = ? ORDER BY position, id')
    .all(listingId);
}

module.exports = {
  SORTS,
  DEFAULT_SORT,
  allCategories,
  categoryBySlug,
  browse,
  byPublicId,
  recordView,
  similarListings,
  create,
  update,
  setStatus,
  renew,
  restore,
  remove,
  authenticateManageToken,
  replaceImages,
  imagesFor,
  toFtsQuery,
  EFFECTIVE_STATUS,
  MAX_SEARCH_LENGTH,
};
