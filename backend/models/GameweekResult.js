const mongoose = require('mongoose');

// One finished gameweek, frozen: every registered member's points and rank for that week.
// /fpl-sync overwrites each member's points weekly, so this is the only place weekly history is kept.
const standingSchema = new mongoose.Schema({
    fplTeamId: { type: String },
    name: { type: String },
    gwPoints: { type: Number },
    rank: { type: Number }
}, { _id: false });

const gameweekResultSchema = new mongoose.Schema({
    gameweek: { type: Number, unique: true, index: true },
    month: { type: String, index: true },          // YYYY-MM of the gameweek deadline (Kenya time)
    deadline: { type: Date },
    standings: { type: [standingSchema], default: [] },
    syncedAt: { type: Date, default: Date.now }
});

module.exports = mongoose.models.GameweekResult || mongoose.model('GameweekResult', gameweekResultSchema);
