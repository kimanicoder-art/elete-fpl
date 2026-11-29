const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const router = express.Router();
const { auth } = require('../middleware/auth');
const payhero = require('../services/payhero');
const Payment = require('../models/Payment');
const User = require('../models/User');
const { confirmPayment } = require('../services/paymentProcessor');
const { getSettings, applyDeadlines, debtItems, isGameweekPaid, isMonthPaid } = require('../services/debt');
const { GW_ENTRY_FEE, VIP_FEE, monthlyFee } = require('../config/pricing');

const PAYMENT_TYPES = ['gameweek', 'monthly', 'vip', 'catchup'];
// How long an unanswered M-Pesa prompt blocks a new one for the same thing
const PENDING_WINDOW_MS = 3 * 60 * 1000;

function callbackUrl() {
    const base = process.env.PAYHERO_CALLBACK_URL;
    const secret = process.env.PAYHERO_CALLBACK_SECRET;
    if (!base || !secret) return base;
    return base + (base.includes('?') ? '&' : '?') + 'secret=' + encodeURIComponent(secret);
}

// ============================================
// PAY FOR GAMEWEEK / MONTHLY / VIP / CATCHUP
// The server decides what is being paid for and how much.
// ============================================
router.post('/pay', auth, async (req, res) => {
    try {
        const { phone, type, debtType } = req.body;

        if (!PAYMENT_TYPES.includes(type)) {
            return res.status(400).json({ success: false, message: 'Invalid payment type' });
        }
        const cleanPhone = payhero.normalizePhone(phone);
        if (!cleanPhone) {
            return res.status(400).json({ success: false, message: 'Enter a valid M-Pesa number, e.g. 07XX XXX XXX or 01XX XXX XXX' });
        }

        // Payments go to the account that is logged in. An admin account is not a player,
        // so a payment made from it would not count for anyone.
        if (req.user.isAdmin) {
            return res.status(403).json({ success: false, message: 'You are logged in as admin. Log out, then log in with your player account to pay.' })
        }

        const settings = await getSettings();
        const user = await User.findById(req.user._id);
        if (applyDeadlines(user, settings)) await user.save();

        let amount = 0;
        const metadata = {};
        const hasDebt = (user.missedGameweeks || []).length > 0 || (user.missedMonths || []).length > 0;

        if (type === 'gameweek') {
            const gw = Number(settings.currentGameweek);
            if (settings.entriesOpen === false) return res.status(400).json({ success: false, message: 'Gameweek entries are closed' });
            if (settings.deadline && new Date() > new Date(settings.deadline)) return res.status(400).json({ success: false, message: 'The deadline for this gameweek has passed' });
            if (user.suspended || hasDebt) return res.status(400).json({ success: false, message: 'Please clear your outstanding debt first' });
            if (isGameweekPaid(user, gw)) return res.status(400).json({ success: false, message: `Gameweek ${gw} is already paid` });
            amount = GW_ENTRY_FEE;
            metadata.gameweek = gw;
        } else if (type === 'monthly') {
            const month = settings.currentMonth;
            if (user.vipActive) return res.status(400).json({ success: false, message: 'Your VIP pass already covers this month' });
            if (isMonthPaid(user, month)) return res.status(400).json({ success: false, message: 'This month is already paid' });
            amount = monthlyFee(settings);
            metadata.month = month;
        } else if (type === 'vip') {
            if (user.vipActive) return res.status(400).json({ success: false, message: 'VIP is already active' });
            amount = VIP_FEE;
        } else if (type === 'catchup') {
            const items = debtItems(user, settings, ['all', 'gw', 'monthly'].includes(debtType) ? debtType : 'all');
            if (items.length === 0) return res.status(400).json({ success: false, message: 'You have no outstanding debt' });
            amount = items.reduce((sum, i) => sum + i.amount, 0);
            metadata.items = items;
        }

        // Stop a second M-Pesa prompt for the same thing while the first one is still open
        // (double taps, or paying again because the first prompt was slow), which used to
        // charge the member twice.
        const recentPending = await Payment.find({
            userId: user._id,
            type,
            status: 'pending',
            createdAt: { $gte: new Date(Date.now() - PENDING_WINDOW_MS) }
        });
        for (const p of recentPending) {
            const same = type === 'gameweek' ? Number(p.metadata?.gameweek) === Number(metadata.gameweek)
                : type === 'monthly' ? p.metadata?.month === metadata.month
                : true;
            if (!same) continue;
            const checked = await confirmPayment(p);
            if (checked.status === 'completed') {
                return res.status(400).json({ success: false, message: 'Your earlier payment for this has just been confirmed. Refresh the page.' });
            }
            if (checked.status === 'pending') {
                const wait = Math.max(1, Math.ceil((new Date(p.createdAt).getTime() + PENDING_WINDOW_MS - Date.now()) / 60000));
                return res.status(409).json({
                    success: false,
                    message: `You already have an M-Pesa prompt waiting for this payment. Check your phone. If it did not arrive, try again in ${wait} minute${wait === 1 ? '' : 's'}.`
                });
            }
        }

        const reference = `ELITE-${type.toUpperCase()}-${crypto.randomBytes(8).toString('hex')}`;

        const payment = new Payment({
            userId: user._id,
            type,
            amount,
            currency: 'KES',
            status: 'pending',
            gateway: 'payhero',
            externalReference: reference,
            phone: cleanPhone,
            metadata
        });
        await payment.save();

        const result = await payhero.stkPush(cleanPhone, amount, reference, callbackUrl(), user.firstName || 'Elite Player');

        if (!result.success) {
            payment.status = 'failed';
            payment.notes = result.message;
            await payment.save();
            return res.status(400).json({ success: false, message: result.message });
        }

        payment.payheroReference = result.reference;
        payment.gatewayTransactionId = result.checkoutRequestId;
        await payment.save();

        res.json({
            success: true,
            message: 'M-Pesa prompt sent! Check your phone and enter PIN.',
            paymentId: payment._id,
            amount,
            reference
        });

    } catch (error) {
        console.error('Payment error:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// ============================================
// CHECK A PAYMENT (the page polls this after the STK prompt)
// ============================================
router.post('/:id/check', auth, async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({ success: false, message: 'Invalid payment id' });
        }
        let payment = await Payment.findById(req.params.id);
        if (!payment || (payment.userId.toString() !== req.user._id.toString() && !req.user.isAdmin)) {
            return res.status(404).json({ success: false, message: 'Payment not found' });
        }
        payment = await confirmPayment(payment);
        res.json({ success: true, status: payment.status, receiptNumber: payment.receiptNumber, notes: payment.notes });
    } catch (error) {
        console.error('Payment check error:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// ============================================
// MY PAYMENT HISTORY
// ============================================
router.get('/history', auth, async (req, res) => {
    try {
        const payments = await Payment.find({ userId: req.user._id })
            .sort({ createdAt: -1 })
            .limit(50)
            .select('type amount status metadata receiptNumber createdAt paidAt');
        res.json({ success: true, payments });
    } catch (error) {
        console.error('Payment history error:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// ============================================
// PAYHERO CALLBACK
// We only use it as a signal: the payment is confirmed by asking PayHero directly.
// All work finishes before we reply, because Vercel may stop the function after the reply.
// ============================================
router.post('/callback', async (req, res) => {
    const secret = process.env.PAYHERO_CALLBACK_SECRET;
    if (secret && req.query.secret !== secret) {
        console.warn('PayHero callback rejected: bad secret');
        return res.status(401).json({ received: false });
    }

    try {
        const body = req.body || {};
        const r = body.response || body;   // PayHero v2 wraps details in "response"
        const externalRef = r.ExternalReference || r.external_reference;

        if (typeof externalRef === 'string' && externalRef) {
            const payment = await Payment.findOne({ externalReference: externalRef });
            if (payment && payment.status === 'pending') {
                payment.callbackData = {
                    status: r.Status ?? r.status,
                    resultCode: r.ResultCode,
                    resultDesc: r.ResultDesc,
                    receipt: r.MpesaReceiptNumber || r.receipt_number,
                    amount: r.Amount ?? r.amount,
                    phone: r.Phone
                };
                await payment.save();
                await confirmPayment(payment);
            }
        }
    } catch (error) {
        console.error('Callback error:', error);
    }

    res.status(200).json({ received: true });
});

module.exports = router;
