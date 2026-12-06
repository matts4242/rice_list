'use strict';

const { SORTS, DEFAULT_SORT, MAX_SEARCH_LENGTH } = require('./listings');
const { parsePrice } = require('./validate');

/**
 * Turn the browse page's query string into filter state. Every field is
 * optional, and anything unusable — an unknown sort, a price that does not
 * parse, a repeated parameter — is dropped rather than reported: a browse URL
 * is something people hand-edit and share, and a stale one should still show
 * listings, not an error.
 */
function parseBrowseQuery(query = {}) {
  const single = (value) => (typeof value === 'string' ? value : '');

  // Trimmed to what toFtsQuery will consider, so the box shows what was searched.
  const q = single(query.q).trim().slice(0, MAX_SEARCH_LENGTH);
  const category = single(query.category) || null;
  const sort = Object.hasOwn(SORTS, single(query.sort)) ? single(query.sort) : DEFAULT_SORT;

  let minCents = priceBound(single(query.min));
  let maxCents = priceBound(single(query.max));
  if (minCents !== null && maxCents !== null && minCents > maxCents) {
    [minCents, maxCents] = [maxCents, minCents];
  }

  const page = Number.parseInt(single(query.page), 10);

  return {
    q,
    category,
    sort,
    minCents,
    maxCents,
    // The bounds as they should reappear in the form: normalised, so "$1,000"
    // comes back as "1000" and a link built from it parses the same way.
    min: centsToInput(minCents),
    max: centsToInput(maxCents),
    page: Number.isFinite(page) && page > 0 ? page : 1,
  };
}

function priceBound(raw) {
  // A blank bound is no bound. parsePrice reads blank as "contact for price",
  // which is a different thing.
  if (raw.trim() === '') return null;
  const price = parsePrice(raw);
  return price.ok ? price.cents : null;
}

function centsToInput(cents) {
  if (cents === null) return '';
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}

/**
 * Build a browse URL from filter state, with some fields replaced. Defaults
 * are left out so the common links stay short (`/`, `/?category=bikes`), and
 * changing anything but the page goes back to page one, since the old page
 * number means nothing under a different filter.
 */
function browseHref(state, overrides = {}) {
  const next = { ...state, ...overrides };
  if (!Object.hasOwn(overrides, 'page')) next.page = 1;

  const params = new URLSearchParams();
  if (next.q) params.set('q', next.q);
  if (next.category) params.set('category', next.category);
  if (next.sort && next.sort !== DEFAULT_SORT) params.set('sort', next.sort);
  if (next.min) params.set('min', next.min);
  if (next.max) params.set('max', next.max);
  if (next.page > 1) params.set('page', String(next.page));

  const qs = params.toString();
  return qs ? `/?${qs}` : '/';
}

module.exports = { parseBrowseQuery, browseHref };
