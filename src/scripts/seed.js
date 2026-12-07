'use strict';

// Populate a development database with sample listings.
// Usage: npm run seed

const { closeDb } = require('../db');
const { seedSampleListings } = require('../lib/samples');

try {
  const created = seedSampleListings();
  if (!created) {
    console.log('Database already has listings. Nothing to seed.');
  } else {
    console.log(`Seeded ${created.length} listings.`);
    console.log('Manage links (development only):');
    for (const { listing, manageToken } of created.slice(0, 3)) {
      console.log(`  ${listing.title}`);
      console.log(`    /listing/${listing.public_id}/manage?token=${manageToken}`);
    }
  }
} finally {
  closeDb();
}
