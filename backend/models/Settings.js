const mongoose = require('mongoose');

const settingsSchema = new mongoose.Schema({
  currentGameweek: { type: Number, default: 1 },
  timerRunning: { type: Boolean, default: true },
  entriesOpen: { type: Boolean, default: true },
  deadline: { type: Date, default: Date.now },
  announcement: { type: String, default: '' },
  postponedMatches: { type: String, default: '' },
  monthlyDeadline: { type: Date, default: Date.now },
  currentMonth: { type: String, default: 'august' },
  updatedAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model('Settings', settingsSchema);
