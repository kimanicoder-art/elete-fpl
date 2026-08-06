const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true },
  surname: { type: String, required: true },
  fplTeamName: { type: String, required: true },
  fplTeamId: { type: Number, required: true },
  phoneNumber: { type: String, required: true },
  email: { type: String },
  password: { type: String, required: true },
  role: { type: String, enum: ['user', 'admin'], default: 'user' },
  membershipType: { type: String, enum: ['standard', 'vip'], default: 'standard' },
  suspended: { type: Boolean, default: false },
  restricted: { type: Boolean, default: false },
  gameweekPayments: { type: Map, of: Boolean, default: {} },
  monthlyPayments: { type: Map, of: Boolean, default: {} },
  missedGameweeks: [{ type: Number }],
  missedMonths: [{ type: String }],
  fplData: {
    totalPoints: Number,
    overallRank: Number,
    gameweekPoints: Number
  },
  joinedAt: { type: Date, default: Date.now }
}, { timestamps: true });

module.exports = mongoose.model('User', userSchema);
