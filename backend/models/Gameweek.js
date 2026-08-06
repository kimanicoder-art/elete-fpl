const mongoose = require('mongoose');

const gameweekSchema = new mongoose.Schema({
  number: { type: Number, required: true, unique: true },
  deadline: { type: Date },
  status: { type: String, enum: ['upcoming', 'active', 'finished'], default: 'upcoming' },
  entriesOpen: { type: Boolean, default: true },
  totalPool: { type: Number, default: 0 },
  participantCount: { type: Number, default: 0 },
  prizeSplit: {
    first: { type: Number, default: 45 },
    second: { type: Number, default: 27 },
    third: { type: Number, default: 18 }
  }
}, { timestamps: true });

module.exports = mongoose.model('Gameweek', gameweekSchema);
