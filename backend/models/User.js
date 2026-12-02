const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
    // Personal Info
    firstName: { type: String, required: true },
    lastName: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    phoneNumber: { type: String, required: true },
    passwordHash: { type: String, required: true },

    // FPL Info
    fplTeamId: { type: String, required: true },
    fplTeamName: { type: String, required: true },
    managerName: { type: String },
    fplData: {
        totalPoints: { type: Number, default: 0 },
        overallRank: { type: Number },
        gameweekPoints: { type: Number, default: 0 }
    },

    // Account Status
    isEmailVerified: { type: Boolean, default: false },
    verificationToken: { type: String },
    verificationTokenExpiry: { type: Date },

    // OTP for login
    otpHash: { type: String },
    otpExpiry: { type: Date },
    otpUsed: { type: Boolean, default: false },
    otpAttempts: { type: Number, default: 0 },
    otpResends: { type: Number, default: 0 },
    otpIssuedAt: { type: Date },
    otpLastSentAt: { type: Date },

    // Reset password OTP
    resetOtpHash: { type: String, default: null },
    resetOtpExpiry: { type: Date, default: null },
    resetOtpAttempts: { type: Number, default: 0 },
    resetRequestedAt: { type: Date },

    // Admin
    isAdmin: { type: Boolean, default: false },

    // Payment tracking (updated only by the server: confirmed payments, deadlines, admin)
    gameweekPaid: { type: Map, of: Boolean, default: () => new Map() },
    monthlyPaidMonths: { type: Map, of: Boolean, default: () => new Map() },
    missedGameweeks: { type: [Number], default: [] },
    missedMonths: { type: [String], default: [] },
    // Debt the admin cleared, so the deadline check doesn't add it back
    waivedGameweeks: { type: [Number], default: [] },
    waivedMonths: { type: [String], default: [] },
    restricted: { type: Boolean, default: false },
    suspended: { type: Boolean, default: false },
    vipActive: { type: Boolean, default: false },

    // Messages for the member (shown on their page until they close them)
    notifications: {
        type: [{
            message: { type: String },
            createdAt: { type: Date, default: Date.now },
            read: { type: Boolean, default: false }
        }],
        default: []
    },

    // Admin override (so manual unsuspends survive logout)
    _manualOverride: { type: Boolean, default: false },

    // Legacy (keep for now)
    monthlyPayments: { type: Map, of: Object, default: {} },
    gameweekPayments: { type: Map, of: Object, default: {} },

    // Timestamps
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now }
}, { toJSON: { virtuals: true }, toObject: { virtuals: true } });

// Display name used by leaderboards and challenges
userSchema.virtual('username').get(function () {
    return [this.firstName, this.lastName].filter(Boolean).join(' ');
});

module.exports = mongoose.model('User', userSchema);
