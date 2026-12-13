const mongoose = require('mongoose');

// Manager of the Month options, set by the admin. One document.
// startMonth (YYYY-MM): gameweeks before this month are never saved or counted.
const motmConfigSchema = new mongoose.Schema({
    startMonth: { type: String, default: '2026-12' }
}, { timestamps: true });

module.exports = mongoose.models.MotmConfig || mongoose.model('MotmConfig', motmConfigSchema);
