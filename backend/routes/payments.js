const express = require('express');
const router = express.Router();
const { auth } = require('../middleware/auth');
const payhero = require('../services/payhero');
const Payment = require('../models/Payment');
const User = require('../models/User');

// ============================================
// PAY FOR GAMEWEEK / MONTHLY / VIP / CATCHUP
// ============================================
router.post('/pay', auth, async (req, res) => {
    try {
        const { phone, amount, type, gameweek, month, items } = req.body;
        const userId = req.user._id;

        if (!phone || !amount || !type) {
            return res.status(400).json({ success: false, message: 'Phone, amount, and type required' });
        }

        const reference = `ELITE-${type.toUpperCase()}-${Date.now()}-${userId.toString().slice(-4)}`;

        const payment = new Payment({
            userId,
            type,
            amount,
            currency: 'KES',
            status: 'pending',
            gateway: 'payhero',
            externalReference: reference,
            metadata: { gameweek, month, items }
        });
        await payment.save();

        const result = await payhero.stkPush(
            phone,
            amount,
            reference,
            process.env.PAYHERO_CALLBACK_URL,
            req.user.firstName || 'Elite Player'
        );

        if (!result.success) {
            payment.status = 'failed';
            payment.notes = result.message;
            await payment.save();
            return res.status(400).json({ success: false, message: result.message });
        }

        payment.gatewayTransactionId = result.checkoutRequestId;
        await payment.save();

        res.json({
            success: true,
            message: 'M-Pesa prompt sent! Check your phone and enter PIN.',
            reference: result.reference,
            checkoutRequestId: result.checkoutRequestId
        });

    } catch (error) {
        console.error('Payment error:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// ============================================
// PAYHERO CALLBACK — marks user as paid directly
// ============================================
router.post('/callback', async (req, res) => {
    res.status(200).json({ received: true });

    try {
        const data = req.body;
        console.log('PayHero Callback:', JSON.stringify(data, null, 2));

        const externalRef = data.external_reference || data.ExternalReference;
        const status = data.status || data.Status;
        const amount = data.amount || data.Amount;
        const receipt = data.receipt_number || data.ReceiptNumber || data.transaction_id;

        if (!externalRef) return;

        const payment = await Payment.findOne({
            externalReference: externalRef,
            status: 'pending'
        });

        if (!payment || payment.status !== 'pending') return;

        if (status === 'SUCCESS' || status === '0' || status === 0 || status === 'COMPLETED') {
            payment.status = 'completed';
            payment.receiptNumber = receipt || 'N/A';
            payment.notes = 'Payment confirmed by PayHero';
            await payment.save();

            // ✅ DIRECT USER UPDATE — no wallet
            const user = await User.findById(payment.userId);
            if (!user) return;

            const meta = payment.metadata || {};

            if (payment.type === 'gameweek') {
                if (!user.gameweekPaid) user.gameweekPaid = new Map();
                user.gameweekPaid.set(String(meta.gameweek || 1), true);
                if (user.missedGameweeks && user.missedGameweeks.length > 0) {
                    user.missedGameweeks = user.missedGameweeks.filter(gw => gw !== meta.gameweek);
                }
            } 
            else if (payment.type === 'monthly') {
                if (!user.monthlyPaidMonths) user.monthlyPaidMonths = new Map();
                user.monthlyPaidMonths.set(meta.month || 'august', true);
                if (user.missedMonths && user.missedMonths.length > 0) {
                    user.missedMonths = user.missedMonths.filter(m => m !== meta.month);
                }
            } 
            else if (payment.type === 'vip') {
                user.vipActive = true;
                if (user.missedMonths) user.missedMonths = [];
            } 
            else if (payment.type === 'catchup' && meta.items) {
                meta.items.forEach(item => {
                    if (item.type === 'gameweek') {
                        if (!user.gameweekPaid) user.gameweekPaid = new Map();
                        user.gameweekPaid.set(String(item.id), true);
                        if (user.missedGameweeks) {
                            user.missedGameweeks = user.missedGameweeks.filter(gw => gw !== item.id);
                        }
                    } else if (item.type === 'monthly') {
                        if (!user.monthlyPaidMonths) user.monthlyPaidMonths = new Map();
                        user.monthlyPaidMonths.set(item.id, true);
                        if (user.missedMonths) {
                            user.missedMonths = user.missedMonths.filter(m => m !== item.id);
                        }
                    }
                });
            }

            // Unsuspend if debt is cleared
            const gwDebt = (user.missedGameweeks || []).length;
            const monthDebt = (user.missedMonths || []).length;
            if (gwDebt === 0 && monthDebt === 0) {
                user.suspended = false;
                user.restricted = false;
            }

            await user.save();
            console.log(`✅ ${payment.type} payment confirmed for ${user.email}`);

        } else {
            payment.status = 'failed';
            payment.notes = data.message || `Status: ${status}`;
            await payment.save();
            console.log(`❌ Payment failed: ${externalRef} - ${status}`);
        }

    } catch (error) {
        console.error('Callback error:', error);
    }
});

module.exports = router;