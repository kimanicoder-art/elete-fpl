// Rebuild Manager of the Month history for every finished gameweek this season.
// Run once from the project folder:   node backend/scripts/backfill-motm.js
// It needs MONGODB_URI (from backend/.env or your shell). Safe to run again: it updates in place.
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
require('dotenv').config();
const mongoose = require('mongoose');
const { snapshotGameweeks } = require('../services/motm');

(async () => {
    if (!process.env.MONGODB_URI) {
        console.error('MONGODB_URI is not set. Put it in backend/.env or run: MONGODB_URI="..." node backend/scripts/backfill-motm.js');
        process.exit(1);
    }
    await mongoose.connect(process.env.MONGODB_URI);
    console.log('Connected to MongoDB. Fetching FPL history (300ms between calls)...');
    const { saved, reason } = await snapshotGameweeks({ gameweeks: 'all', delayMs: 300, concurrency: 1, log: console.log });
    console.log(reason || `Done. Saved ${saved.length} gameweek(s): ${saved.join(', ')}`);
    await mongoose.disconnect();
    process.exit(0);
})().catch(async (e) => {
    console.error('Backfill failed:', e.message);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
});
