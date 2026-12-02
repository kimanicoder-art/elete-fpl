const Payment = require('../models/Payment');
const User = require('../models/User');
const payhero = require('./payhero');
const { markGameweekPaid, markMonthPaid, recomputeSuspension, isGameweekPaid, isMonthPaid } = require('./debt');

// Give the member what they paid for. Called exactly once per payment.
async function applyPaymentToUser(payment) {
    const user = await User.findById(payment.userId);
    if (!user) return;

    const meta = payment.metadata || {};

    // If the member had already been given this item (for example two M-Pesa prompts
    // were both paid), keep the money on record and flag it so the admin can refund it.
    const already = [];
    if (payment.type === 'gameweek' && isGameweekPaid(user, meta.gameweek)) already.push(`GW ${meta.gameweek}`);
    if (payment.type === 'monthly' && isMonthPaid(user, meta.month)) already.push(meta.month);
    if (payment.type === 'vip' && user.vipActive) already.push('VIP');
    if (already.length) {
        await Payment.updateOne({ _id: payment._id }, {
            notes: `DUPLICATE: member had already paid for ${already.join(', ')}. Refund or credit Ksh ${payment.amount}.`
        });
        console.warn(`⚠️ Duplicate payment ${payment._id} for ${user.email}: ${already.join(', ')}`);
    }

    if (payment.type === 'gameweek') {
        markGameweekPaid(user, meta.gameweek);
    } else if (payment.type === 'monthly') {
        markMonthPaid(user, meta.month);
    } else if (payment.type === 'vip') {
        user.vipActive = true;
        user.missedMonths = [];
    } else if (payment.type === 'catchup' || payment.type === 'manual') {
        (meta.items || []).forEach(item => {
            if (item.type === 'gameweek') markGameweekPaid(user, item.id);
            else if (item.type === 'monthly') markMonthPaid(user, item.id);
            else if (item.type === 'vip') { user.vipActive = true; user.missedMonths = []; }
        });
    }

    recomputeSuspension(user);
    await user.save();
    console.log(`✅ ${payment.type} payment applied for ${user.email}`);
}

// Atomically flip pending -> completed so a payment can never be applied twice
// (e.g. callback and a status check arriving at the same time).
async function completePayment(payment, { receipt, approvedBy, notes } = {}) {
    const updated = await Payment.findOneAndUpdate(
        { _id: payment._id, status: 'pending' },
        {
            status: 'completed',
            receiptNumber: receipt || payment.receiptNumber || 'N/A',
            paidAt: new Date(),
            approvedBy: approvedBy || undefined,
            notes: notes || 'Payment confirmed by PayHero'
        },
        { new: true }
    );
    if (!updated) return Payment.findById(payment._id);
    await applyPaymentToUser(updated);
    return updated;
}

// Check a pending payment with PayHero and apply it if PayHero says it succeeded.
async function confirmPayment(payment) {
    if (!payment || payment.status !== 'pending') return payment;

    const reference = payment.payheroReference || payment.externalReference;
    const result = await payhero.queryStatus(reference);
    if (!result.success) return payment; // can't confirm right now; stays pending

    if (result.status === 'SUCCESS') {
        if (result.amount !== undefined && result.amount < payment.amount) {
            payment.status = 'failed';
            payment.notes = `Amount mismatch: paid ${result.amount}, expected ${payment.amount}`;
            await payment.save();
            return payment;
        }
        const receipt = result.receipt || payment.callbackData?.receipt;
        return completePayment(payment, { receipt });
    }

    if (result.status === 'FAILED' || result.status === 'CANCELLED') {
        payment.status = 'failed';
        payment.notes = result.data?.error_message || `Status: ${result.status}`;
        await payment.save();
    }
    return payment;
}

// Re-check a member's recent pending payments with PayHero. This makes a payment show up
// even when the PayHero callback never reached us (wrong callback URL, Vercel hiccup) and
// the member closed the page before the 2-minute check finished.
async function confirmRecentPending(userId, { maxAgeHours = 24, minAgeSeconds = 15, limit = 3 } = {}) {
    const now = Date.now();
    const pending = await Payment.find({
        userId,
        status: 'pending',
        gateway: 'payhero',
        createdAt: { $gte: new Date(now - maxAgeHours * 3600 * 1000), $lte: new Date(now - minAgeSeconds * 1000) }
    }).sort({ createdAt: -1 }).limit(limit);
    let completed = 0;
    for (const p of pending) {
        try {
            const r = await confirmPayment(p);
            if (r && r.status === 'completed') completed++;
        } catch (e) {
            console.error('Pending recheck error:', e.message);
        }
    }
    return completed;
}

// Take back what a completed payment gave to a member (used when the admin moves a
// payment to the right member). Missed items come back as debt only if their deadline
// has passed; the normal deadline check does that.
async function removePaymentFromUser(payment) {
    const user = await User.findById(payment.userId);
    if (!user || user.isAdmin) return;   // admins are never charged, nothing to undo
    const meta = payment.metadata || {};
    const unmarkGw = (gw) => { if (user.gameweekPaid) user.gameweekPaid.delete(String(gw)); };
    const unmarkMonth = (m) => { if (user.monthlyPaidMonths) user.monthlyPaidMonths.delete(String(m)); };

    if (payment.type === 'gameweek') unmarkGw(meta.gameweek);
    else if (payment.type === 'monthly') unmarkMonth(meta.month);
    else if (payment.type === 'vip') user.vipActive = false;
    else if (payment.type === 'manual') {
        // Recorded by the admin: just take the months back (no debt is added here)
        (meta.items || []).forEach(item => {
            if (item.type === 'gameweek') unmarkGw(item.id);
            else if (item.type === 'monthly') unmarkMonth(item.id);
            else if (item.type === 'vip') user.vipActive = false;
        });
    }
    else if (payment.type === 'catchup') {
        (meta.items || []).forEach(item => {
            if (item.type === 'gameweek') {
                unmarkGw(item.id);
                if (!(user.missedGameweeks || []).includes(Number(item.id))) user.missedGameweeks = [...(user.missedGameweeks || []), Number(item.id)].sort((a, b) => a - b);
            } else if (item.type === 'monthly') {
                unmarkMonth(item.id);
                if (!(user.missedMonths || []).includes(item.id)) user.missedMonths = [...(user.missedMonths || []), item.id];
            }
        });
    }
    recomputeSuspension(user);
    await user.save();
}

module.exports = { applyPaymentToUser, removePaymentFromUser, completePayment, confirmPayment, confirmRecentPending };
