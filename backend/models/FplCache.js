const mongoose = require('mongoose');

// Last good copy of an FPL API response. Vercel functions lose their memory
// between requests, so this keeps the 5-minute cache shared across them and
// lets the site keep showing the last data if the FPL API is down.
const fplCacheSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  data: { type: mongoose.Schema.Types.Mixed },
  fetchedAt: { type: Date, required: true }
});

module.exports = mongoose.model('FplCache', fplCacheSchema);
