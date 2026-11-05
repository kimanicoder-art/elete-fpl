const mongoose = require('mongoose');

const ItemSchema = new mongoose.Schema({
    type: { type: String },
    id: mongoose.Schema.Types.Mixed,
    amount: Number
}, { _id: false });

const paymentSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    // 'waiver' = debt cleared by the admin (amount 0), kept so there is a record of who cleared what
    type: { type: String, enum: ['gameweek', 'monthly', 'vip', 'catchup', 'waiver'], required: true },
    amount: { type: Number, required: true },
    currency: { type: String, default: 'KES' },
    status: { type: String, enum: ['pending', 'completed', 'failed'], default: 'pending', index: true },
    gateway: { type: String, default: 'payhero' },
    externalReference: { type: String, required: true, unique: true },
    payheroReference: { type: String },
    gatewayTransactionId: { type: String },
    phone: { type: String },
    metadata: {
        gameweek: Number,
        month: String,
        items: [ItemSchema]
    },
    receiptNumber: { type: String },
    paidAt: { type: Date },
    approvedBy: { type: String },
    callbackData: { type: mongoose.Schema.Types.Mixed },
    notes: { type: String }
}, { timestamps: true });

module.exports = mongoose.model('Payment', paymentSchema);
