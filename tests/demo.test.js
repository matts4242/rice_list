'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTempEnvironment } = require('./helpers');
useTempEnvironment('demo');
process.env.SITE_NOTICE = 'Demo site: <listings> may be deleted at any time.';

const request = require('supertest');
const { createApp } = require('../src/app');
const { closeDb, getDb } = require('../src/db');
const { SAMPLES, seedSampleListings } = require('../src/lib/samples');

const app = createApp();

test.after(() => closeDb());

test('the site notice is shown on every page, escaped', async () => {
  for (const url of ['/', '/post', '/no-such-page']) {
    const response = await request(app).get(url);
    assert.match(
      response.text,
      /class="site-notice"[^]*Demo site: &lt;listings&gt; may be deleted at any time\./,
      url
    );
  }
});

test('sample listings load into an empty database, once', async () => {
  const created = seedSampleListings();
  assert.equal(created.length, SAMPLES.length);
  assert.equal(seedSampleListings(), null);

  const total = getDb().prepare('SELECT count(*) AS n FROM listings').get().n;
  assert.equal(total, SAMPLES.length);

  const response = await request(app).get('/');
  assert.match(response.text, new RegExp(`${SAMPLES.length} listings`));
});
