'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTempEnvironment, tokenFor, validListing } = require('./helpers');
useTempEnvironment('browse');

const request = require('supertest');
const { createApp } = require('../src/app');
const { closeDb } = require('../src/db');
const { parseBrowseQuery, browseHref } = require('../src/lib/browse-query');

const app = createApp();

test.after(() => closeDb());

async function post(overrides) {
  const agent = request.agent(app);
  const csrf = await tokenFor(agent, '/post');
  const response = await agent
    .post('/post')
    .type('form')
    .send({ _csrf: csrf, ...validListing(overrides) });
  assert.equal(response.status, 302, `expected redirect, got ${response.status}`);
}

/** Titles of the listing cards on a browse page, in the order shown. */
function titles(html) {
  return [...html.matchAll(/Browse fixture (\w+)/g)].map((match) => match[1]);
}

test.before(async () => {
  // Posted oldest first, so "newest" order is the reverse of this list.
  await post({ title: 'Browse fixture Cheap', price: '5' });
  await post({ title: 'Browse fixture Free', price: '0' });
  await post({ title: 'Browse fixture Ask', price: '' });
  await post({ title: 'Browse fixture Pricey', price: '1,200' });
  await post({ title: 'Browse fixture Middling', price: '300.50', category: 'housing' });
});

test('browse defaults to newest first', async () => {
  const response = await request(app).get('/');
  assert.equal(response.status, 200);
  assert.deepEqual(titles(response.text), ['Middling', 'Pricey', 'Ask', 'Free', 'Cheap']);
});

test('price ascending puts free first and contact-for-price last', async () => {
  const response = await request(app).get('/?sort=price_asc');
  assert.deepEqual(titles(response.text), ['Free', 'Cheap', 'Middling', 'Pricey', 'Ask']);
});

test('price descending still puts contact-for-price last', async () => {
  const response = await request(app).get('/?sort=price_desc');
  assert.deepEqual(titles(response.text), ['Pricey', 'Middling', 'Cheap', 'Free', 'Ask']);
});

test('price bounds are inclusive and leave out contact-for-price ads', async () => {
  const response = await request(app).get('/?min=5&max=300.50');
  assert.deepEqual(titles(response.text), ['Middling', 'Cheap']);
  assert.match(response.text, /2 listings/);
});

test('a lone maximum still excludes contact-for-price ads', async () => {
  const response = await request(app).get('/?max=10&sort=price_asc');
  assert.deepEqual(titles(response.text), ['Free', 'Cheap']);
});

test('reversed bounds are swapped rather than matching nothing', async () => {
  const response = await request(app).get('/?min=2000&max=100');
  assert.deepEqual(titles(response.text), ['Middling', 'Pricey']);
});

test('filters combine with category and search', async () => {
  const response = await request(app).get('/?category=for-sale&q=fixture&sort=price_desc&min=1');
  assert.deepEqual(titles(response.text), ['Pricey', 'Cheap']);
});

test('unusable filter values are ignored, never an error', async () => {
  for (const qs of [
    'sort=price_sideways',
    'sort=__proto__',
    'sort[]=price_asc',
    'min=cheap&max=-',
    'min=39,99',
    'min[]=1&max[x]=2',
    'page=-4',
  ]) {
    const response = await request(app).get(`/?${qs}`);
    assert.equal(response.status, 200, qs);
    assert.equal(titles(response.text).length, 5, qs);
  }
});

test('the filter form shows the chosen values back', async () => {
  const response = await request(app).get('/?sort=price_asc&min=%241%2C000');
  assert.match(response.text, /<option value="price_asc" selected>/);
  assert.match(response.text, /name="min"[^>]*value="1000"/);
  // ...and the header search keeps them, so searching does not reset them.
  assert.match(response.text, /<input type="hidden" name="sort" value="price_asc">/);
  assert.match(response.text, /<input type="hidden" name="min" value="1000">/);
});

test('category and pagination links keep the active filters', async () => {
  const response = await request(app).get('/?sort=price_desc&max=500&q=fixture');
  assert.match(
    response.text,
    /href="\/\?q=fixture&amp;category=housing&amp;sort=price_desc&amp;max=500"/
  );
  assert.match(response.text, /href="\/\?q=fixture&amp;sort=price_desc&amp;max=500"[^>]*>All categories/);
});

test('parseBrowseQuery normalises and bounds its input', () => {
  const parsed = parseBrowseQuery({ q: '  bike  ', min: '$1,000', max: '', sort: 'price_asc', page: '3' });
  assert.equal(parsed.q, 'bike');
  assert.equal(parsed.minCents, 100000);
  assert.equal(parsed.min, '1000');
  assert.equal(parsed.maxCents, null);
  assert.equal(parsed.sort, 'price_asc');
  assert.equal(parsed.page, 3);

  assert.equal(parseBrowseQuery({ min: '2.5' }).min, '2.50');
  assert.equal(parseBrowseQuery({ sort: 'toString' }).sort, 'newest');
  assert.equal(parseBrowseQuery({}).page, 1);
});

test('browseHref drops defaults and resets the page when filters change', () => {
  const state = parseBrowseQuery({ q: 'a b', category: 'bikes', sort: 'newest', page: '4' });
  assert.equal(browseHref(state, { page: 5 }), '/?q=a+b&category=bikes&page=5');
  assert.equal(browseHref(state, { category: null }), '/?q=a+b');
  assert.equal(browseHref(parseBrowseQuery({}), {}), '/');
});
