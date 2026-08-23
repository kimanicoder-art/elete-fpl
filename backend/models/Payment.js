const mongoose = require('mongoose');

const ItemSchema = new mongoose.Schema({
    type: { type: String },
    id: mongoose.Schema.Types.Mixed,
    amount: Number
}, { _id: false });

const paymentSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, enum: ['gameweek', 'monthly', 'vip', 'catchup'], required: true },
    amount: { type: Number, required: true },
    currency: { type: String, default: 'KES' },
    status: { type: String, enum: ['pending', 'completed', 'failed'], default: 'pending' },
    gateway: { type: String, default: 'payhero' },
    externalReference: { type: String, required: true, unique: true },
    gatewayTransactionId: { type: String },
    metadata: {
        gameweek: Number,
        month: String,
        items: [ItemSchema]
    },
    receiptNumber: { type: String },
    notes: { type: String }
}, { timestamps: true });

module.exports = mongoose.model('Payment', paymentSchema);