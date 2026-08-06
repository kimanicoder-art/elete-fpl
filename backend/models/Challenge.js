const mongoose = require('mongoose');

const challengeSchema = new mongoose.Schema({
  fromUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  toUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  isOpen: { type: Boolean, default: false },
  amount: { type: Number, required: true, min: 50 },
  gameweek: { type: Number, required: true },
  status: { type: String, enum: ['pending', 'accepted', 'rejected', 'completed', 'cancelled'], default: 'pending' },
  negotiable: { type: Boolean, default: false },
  counterOffer: { type: Number }
}, { timestamps: true });

module.exports = mongoose.model('Challenge', challengeSchema);
