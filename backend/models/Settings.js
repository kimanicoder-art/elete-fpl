const mongoose = require('mongoose');

const settingsSchema = new mongoose.Schema({
  currentGameweek: { type: Number, default: 1 },
  currentMonth: { type: String, default: 'august' },
  timerRunning: { type: Boolean, default: true },
  entriesOpen: { type: Boolean, default: true },
  deadline: { type: Date, default: () => new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) },
  monthlyDeadline: { type: Date, default: () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) },
  announcement: { type: String, default: '' },
  postponedMatches: { type: String, default: '' },
  monthlyFee: { type: Number, default: 100 },

  // Admin login lockout (never sent to members)
  adminFailedLogins: { type: Number, default: 0 },
  adminLockedUntil: { type: Date }
}, { timestamps: true });

module.exports = mongoose.model('Settings', settingsSchema);
