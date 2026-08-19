const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
    // Personal Info
    firstName: { type: String, required: true },
    lastName: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    phoneNumber: { type: String, required: true },
    passwordHash: { type: String, required: true },

    // FPL Info
    fplTeamId: { type: String, required: true },  // ✅ Changed to String, removed unique
    fplTeamName: { type: String, required: true },
    managerName: { type: String },

    // Account Status
    isEmailVerified: { type: Boolean, default: false },
    verificationToken: { type: String },
    verificationTokenExpiry: { type: Date },

    // OTP for login
    otpHash: { type: String },
    otpExpiry: { type: Date },
    otpUsed: { type: Boolean, default: false },

    // Reset password OTP (separate from login)
    resetOtpHash: { type: String, default: null },
    resetOtpExpiry: { type: Date, default: null },

    // Admin
    isAdmin: { type: Boolean, default: false },

    // Payments (for later)
    monthlyPayments: { type: Map, of: Object, default: {} },
    gameweekPayments: { type: Map, of: Object, default: {} },
    missedGameweeks: { type: [Number], default: [] },
    missedMonths: { type: [String], default: [] },
    restricted: { type: Boolean, default: false },
    suspended: { type: Boolean, default: false },
    vipActive: { type: Boolean, default: false },

    // Timestamps
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model('User', userSchema);