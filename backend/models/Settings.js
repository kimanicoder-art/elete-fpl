const mongoose = require('mongoose');

const settingsSchema = new mongoose.Schema({
  currentGameweek: { type: Number, default: 1 },
  currentMonth: { type: String, default: 'august' },
  entriesOpen: { type: Boolean, default: true },
  monthlyDeadline: { type: Date },
  globalAnnouncement: { type: String },
  fplLeagueId: { type: String, default: '1200858' }
}, { timestamps: true });

module.exports = mongoose.model('Settings', settingsSchema);
