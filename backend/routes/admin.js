const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const { auth, adminOnly } = require('../middleware/auth');
const User = require('../models/User');
const Payment = require('../models/Payment');
const { getSettings, recomputeSuspension, settleAllUsers, applyDeadlines, seasonSummary, isMonthPaid, isGameweekPaid, markGameweekPaid } = require('../services/debt');
const { GW_ENTRY_FEE, VIP_FEE, SEASON_MONTHS, monthlyFee } = require('../config/pricing');
const { sendNotificationEmail } = require('../services/email');
const { completePayment, confirmPayment, applyPaymentToUser, removePaymentFromUser } = require('../services/paymentProcessor');
const router = express.Router();

// Fields members must never see or change through the settings endpoints
const PRIVATE_SETTINGS = ['adminFailedLogins', 'adminLockedUntil'];

function publicSettings(settings) {
  const obj = settings.toObject ? settings.toObject() : { ...settings };
  PRIVATE_SETTINGS.forEach(k => delete obj[k]);
  return obj;
}

const validId = (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ success: false, message: 'Invalid id' });
  }
  next();
};

// ============================================
// GET ADMIN DASHBOARD STATS
// ============================================
router.get('/dashboard', auth, adminOnly, async (req, res) => {
  try {
    const totalUsers = await User.countDocuments({ isAdmin: { $ne: true } });
    const settings = await getSettings();
    const payments = await Payment.find({ status: 'completed', amount: { $gt: 0 } });

    const manualSum = (itemType) => payments.filter(p => p.type === 'manual')
      .reduce((s, p) => s + (p.metadata?.items || []).filter(i => i.type === itemType).reduce((a, i) => a + (i.amount || 0), 0), 0);
    const sumOf = (type) => payments.filter(p => p.type === type).reduce((s, p) => s + (p.amount || 0), 0);
    const totalRevenue = payments.reduce((sum, p) => sum + (p.amount || 0), 0);
    const pendingCount = await Payment.countDocuments({ status: 'pending' });

    res.json({
      success: true,
      stats: {
        totalUsers,
        gwPaid: payments.filter(p => p.type === 'gameweek').length,
        monthPaid: payments.filter(p => p.type === 'monthly').length,
        gwRevenue: sumOf('gameweek'),
        // Payments recorded by the admin count as monthly or VIP money too
        monthRevenue: sumOf('monthly') + manualSum('monthly'),
        vipRevenue: sumOf('vip') + manualSum('vip'),
        catchupRevenue: sumOf('catchup'),
        totalRevenue,
        pendingCount,
        currentGW: settings.currentGameweek || 1,
        currentMonth: settings.currentMonth || 'august'
      }
    });
  } catch (error) {
    console.error('Admin dashboard error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ============================================
// GET SETTINGS — ANY AUTHENTICATED USER CAN READ (public fields only)
// ============================================
router.get('/settings', auth, async (req, res) => {
  try {
    const settings = await getSettings();
    res.json({ success: true, settings: publicSettings(settings) });
  } catch (error) {
    console.error('Get settings error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ============================================
// GET ALL USERS (admin only)
// ============================================
// Mongoose Maps, plain objects or missing fields -> plain object
function toPlain(map) {
  try {
    if (map && typeof map.entries === 'function') return Object.fromEntries(map);
    if (map && typeof map === 'object') return map;
  } catch (e) { /* fall through */ }
  return {};
}

// What the member owes right now, item by item, at today's prices
function debtSummary(u, settings) {
  const gwFee = GW_ENTRY_FEE;
  const moFee = monthlyFee(settings);
  const gws = u.missedGameweeks || [];
  const months = u.missedMonths || [];
  return {
    items: [
      ...gws.map(gw => ({ type: 'gameweek', id: gw, amount: gwFee })),
      ...months.map(m => ({ type: 'monthly', id: m, amount: moFee }))
    ],
    gwDebtAmount: gws.length * gwFee,
    monthDebtAmount: months.length * moFee,
    totalDebt: gws.length * gwFee + months.length * moFee
  };
}

function formatUser(u, settings, pending = { count: 0, amount: 0 }) {
  const debt = debtSummary(u, settings);
  return {
    _id: u._id,
    username: u.firstName + ' ' + u.lastName,
    firstName: u.firstName,
    surname: u.lastName,
    fplTeamName: u.fplTeamName,
    fplTeamId: u.fplTeamId,
    managerName: u.managerName,
    email: u.email,
    phoneNumber: u.phoneNumber,
    isAdmin: u.isAdmin,
    isEmailVerified: u.isEmailVerified,
    suspended: u.suspended,
    restricted: u.restricted,
    vipActive: u.vipActive,
    manualOverride: !!u._manualOverride,
    missedGameweeks: u.missedGameweeks || [],
    missedMonths: u.missedMonths || [],
    waivedGameweeks: u.waivedGameweeks || [],
    waivedMonths: u.waivedMonths || [],
    monthlyPaidMonths: toPlain(u.monthlyPaidMonths),
    gameweekPaid: toPlain(u.gameweekPaid),
    debtItems: debt.items,
    gwDebtAmount: debt.gwDebtAmount,
    monthDebtAmount: debt.monthDebtAmount,
    totalDebt: debt.totalDebt,
    season: seasonSummary(u, settings),
    pendingPayments: pending.count,
    pendingAmount: pending.amount,
    fplData: u.fplData,
    createdAt: u.createdAt
  };
}

const USER_PRIVATE_FIELDS = '-passwordHash -otpHash -verificationToken -resetOtpHash';

router.get('/users', auth, adminOnly, async (req, res) => {
  try {
    // Bring every member's debt up to date first (debt is otherwise only added when they open the site)
    const settings = await getSettings();
    await settleAllUsers(settings);
    const [users, pendingRows] = await Promise.all([
      User.find().select(USER_PRIVATE_FIELDS),
      Payment.aggregate([
        { $match: { status: 'pending' } },
        { $group: { _id: '$userId', count: { $sum: 1 }, amount: { $sum: '$amount' } } }
      ])
    ]);
    const pendingByUser = new Map(pendingRows.map(r => [String(r._id), r]));

    res.json({
      success: true,
      users: users.map(u => formatUser(u, settings, pendingByUser.get(String(u._id))))
    });
  } catch (error) {
    console.error('Get users error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ============================================
// PAYMENTS — who paid what (admin only)
// ============================================
function formatPayment(p) {
  return {
    _id: p._id,
    user: p.userId ? {
      _id: p.userId._id,
      name: `${p.userId.firstName} ${p.userId.lastName}`,
      email: p.userId.email,
      phoneNumber: p.userId.phoneNumber,
      fplTeamName: p.userId.fplTeamName,
      fplTeamId: p.userId.fplTeamId
    } : null,
    type: p.type,
    amount: p.amount,
    status: p.status,
    phone: p.phone,
    gameweek: p.metadata?.gameweek,
    month: p.metadata?.month,
    fromMonth: p.metadata?.fromMonth,
    items: p.metadata?.items || [],
    receiptNumber: p.receiptNumber,
    externalReference: p.externalReference,
    approvedBy: p.approvedBy,
    notes: p.notes,
    createdAt: p.createdAt,
    paidAt: p.paidAt
  };
}

const POPULATE_USER = 'firstName lastName email phoneNumber fplTeamName fplTeamId';

async function listPayments(req, res) {
  try {
    const filter = {};
    if (['pending', 'completed', 'failed', 'cancelled'].includes(req.query.status)) filter.status = req.query.status;
    if (['gameweek', 'monthly', 'vip', 'catchup', 'waiver', 'manual', 'transfer'].includes(req.query.type)) filter.type = req.query.type;
    if (req.query.userId && mongoose.isValidObjectId(req.query.userId)) filter.userId = req.query.userId;
    const limit = Math.min(parseInt(req.query.limit) || 200, 500);

    const payments = await Payment.find(filter)
      .sort({ createdAt: -1 })
      .limit(limit)
      .populate('userId', POPULATE_USER);

    res.json({
      success: true,
      payments: payments.map(formatPayment)
    });
  } catch (error) {
    console.error('List payments error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

router.get('/payments', auth, adminOnly, listPayments);

// One member's full details: profile, debt (item by item), pending and past payments
router.get('/users/:id', auth, adminOnly, validId, async (req, res) => {
  try {
    const settings = await getSettings();
    const fresh = await User.findById(req.params.id);
    if (fresh && applyDeadlines(fresh, settings)) await fresh.save();
    const [user, payments] = await Promise.all([
      User.findById(req.params.id).select(USER_PRIVATE_FIELDS),
      Payment.find({ userId: req.params.id }).sort({ createdAt: -1 }).limit(200).populate('userId', POPULATE_USER)
    ]);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    const pending = payments.filter(p => p.status === 'pending');
    res.json({
      success: true,
      user: formatUser(user, settings, {
        count: pending.length,
        amount: pending.reduce((s, p) => s + (p.amount || 0), 0)
      }),
      payments: payments.map(formatPayment)
    });
  } catch (error) {
    console.error('Get user details error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});
router.get('/transactions', auth, adminOnly, listPayments);

// Ask PayHero again about a pending payment
router.post('/payments/:id/recheck', auth, adminOnly, validId, async (req, res) => {
  try {
    let payment = await Payment.findById(req.params.id);
    if (!payment) return res.status(404).json({ success: false, message: 'Payment not found' });
    payment = await confirmPayment(payment);
    res.json({ success: true, status: payment.status, notes: payment.notes });
  } catch (error) {
    console.error('Recheck payment error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Manually approve a pending payment after checking the M-Pesa statement
router.post('/payments/:id/approve', auth, adminOnly, validId, async (req, res) => {
  try {
    const payment = await Payment.findById(req.params.id);
    if (!payment) return res.status(404).json({ success: false, message: 'Payment not found' });
    if (payment.status !== 'pending') {
      return res.status(400).json({ success: false, message: `Payment is already ${payment.status}` });
    }
    const receipt = typeof req.body.receipt === 'string' ? req.body.receipt.trim().slice(0, 40) : '';
    const updated = await completePayment(payment, {
      receipt: receipt || undefined,
      approvedBy: req.user.email,
      notes: 'Approved manually by admin'
    });
    res.json({ success: true, status: updated.status });
  } catch (error) {
    console.error('Approve payment error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Move a completed payment to another member (for example it was paid while logged in
// as admin, or on the wrong account). The first account loses it, the new one gets it.
router.post('/payments/:id/reassign', auth, adminOnly, validId, async (req, res) => {
  try {
    const targetId = req.body && req.body.userId;
    if (!mongoose.isValidObjectId(targetId)) return res.status(400).json({ success: false, message: 'Choose a member' });

    const payment = await Payment.findById(req.params.id);
    if (!payment) return res.status(404).json({ success: false, message: 'Payment not found' });
    if (payment.status !== 'completed') return res.status(400).json({ success: false, message: 'Only completed payments can be moved. Recheck or approve it first.' });
    if (payment.type === 'waiver') return res.status(400).json({ success: false, message: 'Cleared-debt records cannot be moved' });
    if (String(payment.userId) === String(targetId)) return res.status(400).json({ success: false, message: 'The payment is already on this member' });

    const [from, to] = await Promise.all([User.findById(payment.userId), User.findById(targetId)]);
    if (!to) return res.status(404).json({ success: false, message: 'Member not found' });
    if (to.isAdmin) return res.status(400).json({ success: false, message: 'Payments cannot be moved to an admin account' });

    // Claim the payment first so two clicks can't move it twice
    const fromName = from ? `${from.firstName} ${from.lastName}` : 'unknown account';
    const moved = await Payment.findOneAndUpdate(
      { _id: payment._id, userId: payment.userId, status: 'completed' },
      {
        userId: to._id,
        notes: `Moved from ${fromName} by ${req.user.email} on ${new Date().toISOString().slice(0, 10)}`
          + (payment.notes ? ` (was: ${payment.notes})` : '')
      },
      { new: true }
    );
    if (!moved) return res.status(409).json({ success: false, message: 'This payment was just changed. Refresh and try again.' });

    await removePaymentFromUser(payment);   // old owner (payment still has the old userId here)
    await applyPaymentToUser(moved);        // new owner

    res.json({ success: true, message: `Payment moved to ${to.firstName} ${to.lastName}` });
  } catch (error) {
    console.error('Reassign payment error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ============================================
// PAYMENTS MADE OUTSIDE THE SITE (cash, direct M-Pesa, the old Excel)
// ============================================

// Tell a member something: saved on their account (shown on their page) and emailed.
// The email is best-effort: if it fails, the message is still on their page.
async function notifyMember(user, subject, message) {
  user.notifications = [...(user.notifications || []), { message, createdAt: new Date(), read: false }].slice(-20);
  await user.save();
  sendNotificationEmail(user.email, user.firstName, subject, message)
    .catch(e => console.error('Notification email failed:', e.message));
}

// Body: { months: ['august', ...], vip: true|false, note: 'From Excel' }
router.post('/users/:id/record-payment', auth, adminOnly, validId, async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    if (user.isAdmin) return res.status(400).json({ success: false, message: 'Payments cannot be recorded on an admin account' });

    const body = req.body || {};
    const vip = body.vip === true;
    const months = [...new Set((Array.isArray(body.months) ? body.months : []).filter(m => SEASON_MONTHS.includes(m)))]
      .sort((a, b) => SEASON_MONTHS.indexOf(a) - SEASON_MONTHS.indexOf(b));
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : '';

    if (!vip && months.length === 0) return res.status(400).json({ success: false, message: 'Tick at least one month, or VIP' });
    if (vip && months.length) return res.status(400).json({ success: false, message: 'Choose either VIP or months, not both' });
    if (vip && user.vipActive) return res.status(400).json({ success: false, message: 'This member is already VIP' });
    if (!vip && user.vipActive) return res.status(400).json({ success: false, message: 'This member is VIP: all months are already covered' });
    const already = months.filter(m => isMonthPaid(user, m));
    if (already.length) return res.status(400).json({ success: false, message: `Already paid: ${already.join(', ')}` });

    const settings = await getSettings();
    const fee = monthlyFee(settings);
    const items = vip ? [{ type: 'vip', id: 'season', amount: VIP_FEE }] : months.map(m => ({ type: 'monthly', id: m, amount: fee }));
    const amount = items.reduce((s, i) => s + i.amount, 0);

    const payment = await Payment.create({
      userId: user._id,
      type: 'manual',
      amount,
      status: 'completed',
      gateway: 'manual',
      externalReference: `MANUAL-${crypto.randomBytes(8).toString('hex')}`,
      receiptNumber: 'Recorded by admin',
      metadata: { items },
      approvedBy: req.user.email,
      paidAt: new Date(),
      notes: note || 'Recorded by admin'
    });
    await applyPaymentToUser(payment);

    res.json({ success: true, message: `Recorded Ksh ${amount} for ${user.firstName}`, paymentId: payment._id });
  } catch (error) {
    console.error('Record payment error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Undo a payment the admin recorded by mistake
router.post('/payments/:id/cancel', auth, adminOnly, validId, async (req, res) => {
  try {
    const payment = await Payment.findOneAndUpdate(
      { _id: req.params.id, type: 'manual', status: 'completed' },
      { status: 'cancelled', notes: `Cancelled by ${req.user.email} on ${new Date().toISOString().slice(0, 10)}` },
      { new: false }
    );
    if (!payment) return res.status(400).json({ success: false, message: 'Only payments recorded by the admin can be cancelled' });
    await removePaymentFromUser(payment);
    res.json({ success: true, message: 'Recorded payment cancelled' });
  } catch (error) {
    console.error('Cancel payment error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Months a member paid in advance (after the current month), furthest first
function prepaidMonths(user, settings) {
  const current = SEASON_MONTHS.indexOf(settings.currentMonth);
  return SEASON_MONTHS.filter((m, i) => i > current && isMonthPaid(user, m)).reverse();
}

// Pay a missed gameweek with Ksh 100 taken from a month the member paid in advance.
// That month becomes unpaid again, and the member is told.
// Body: { gameweek: 13 }
router.post('/users/:id/gw-from-monthly', auth, adminOnly, validId, async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    const gw = Number(req.body && req.body.gameweek);
    if (!(user.missedGameweeks || []).includes(gw)) {
      return res.status(400).json({ success: false, message: `This member does not owe GW ${gw}` });
    }
    if (user.vipActive) {
      return res.status(400).json({ success: false, message: 'VIP members cannot use this. Their 950 covers the whole season.' });
    }
    const settings = await getSettings();
    const fromMonth = prepaidMonths(user, settings)[0];
    if (!fromMonth) {
      return res.status(400).json({ success: false, message: 'This member has no months paid in advance' });
    }
    if (monthlyFee(settings) < GW_ENTRY_FEE) {
      return res.status(400).json({ success: false, message: 'The monthly fee is less than the gameweek fee' });
    }

    user.monthlyPaidMonths.delete(fromMonth);
    markGameweekPaid(user, gw);
    recomputeSuspension(user);
    await user.save();

    const monthName = fromMonth.charAt(0).toUpperCase() + fromMonth.slice(1);
    await Payment.create({
      userId: user._id,
      type: 'transfer',
      amount: 0,
      status: 'completed',
      gateway: 'admin',
      externalReference: `TRANSFER-${crypto.randomBytes(8).toString('hex')}`,
      metadata: { gameweek: gw, fromMonth, items: [{ type: 'gameweek', id: gw, amount: GW_ENTRY_FEE }] },
      approvedBy: req.user.email,
      paidAt: new Date(),
      notes: `GW ${gw} paid from ${monthName} subscription`
    });

    const message = `Your Gameweek ${gw} entry (Ksh ${GW_ENTRY_FEE}) was paid from your ${monthName} subscription. ${monthName} is now unpaid: please pay it before its deadline.`;
    await notifyMember(user, `Elite FPL: GW ${gw} paid from your ${monthName} subscription`, message);

    res.json({ success: true, message: `GW ${gw} paid from ${monthName}. ${user.firstName} has been notified.`, fromMonth });
  } catch (error) {
    console.error('GW from monthly error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// The Excel sheet, built from the database: every member x every month
router.get('/contributions', auth, adminOnly, async (req, res) => {
  try {
    const settings = await getSettings();
    const users = await User.find({ isAdmin: { $ne: true } }).select('firstName lastName fplTeamName phoneNumber vipActive monthlyPaidMonths');
    const rows = users.map(u => {
      const s = seasonSummary(u, settings);
      return {
        _id: u._id,
        name: `${u.firstName} ${u.lastName}`,
        fplTeamName: u.fplTeamName,
        phoneNumber: u.phoneNumber,
        vip: !!u.vipActive,
        months: Object.fromEntries(s.months.map(m => [m.month, m.amount])),
        paid: s.paid,
        balance: s.balance
      };
    }).sort((a, b) => a.name.localeCompare(b.name));
    const monthTotals = Object.fromEntries(SEASON_MONTHS.map(m => [m, rows.reduce((s, r) => s + (r.months[m] || 0), 0)]));
    res.json({
      success: true,
      months: SEASON_MONTHS,
      rows,
      monthTotals,
      vipTotal: rows.filter(r => r.vip).length * VIP_FEE,
      grandTotal: rows.reduce((s, r) => s + r.paid, 0)
    });
  } catch (error) {
    console.error('Contributions error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Manager of the Month: the month it starts counting from
router.get('/motm/config', auth, adminOnly, async (req, res) => {
  try {
    const { getStartMonth } = require('../services/motm');
    res.json({ success: true, startMonth: await getStartMonth() });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.put('/motm/config', auth, adminOnly, async (req, res) => {
  try {
    const month = req.body && req.body.startMonth;
    if (!/^\d{4}-\d{2}$/.test(String(month || ''))) {
      return res.status(400).json({ success: false, message: 'Pick a month, e.g. 2026-12' });
    }
    const { setStartMonth } = require('../services/motm');
    res.json({ success: true, startMonth: await setStartMonth(month) });
  } catch (error) {
    console.error('MotM config error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Manager of the Month: save every finished gameweek (from the start month) that isn't saved yet.
// The same as running backend/scripts/backfill-motm.js, from the admin page.
router.post('/motm/snapshot', auth, adminOnly, async (req, res) => {
  try {
    const { snapshotGameweeks, getStartMonth } = require('../services/motm');
    const result = await snapshotGameweeks({ gameweeks: 'missing' });
    res.json({ success: true, startMonth: await getStartMonth(), saved: result.saved, message: result.reason || (result.saved.length ? `Saved GW ${result.saved.join(', ')}` : 'Nothing new to save') });
  } catch (error) {
    console.error('MotM snapshot error:', error.message);
    res.status(502).json({ success: false, message: 'Could not reach FPL. Try again in a few minutes.' });
  }
});

// ============================================
// UPDATE SETTINGS (admin only)
// ============================================
// Apply admin changes to the settings safely:
// - Before the gameweek or month changes, every member is checked against the OLD
//   deadline, so members who did not open the site still get the missed gameweek/month.
// - A new gameweek/month starts with NO deadline (unless one is sent with the change).
//   Before, the old (already passed) deadline stayed, and every member was counted as
//   having missed the new gameweek the moment they opened the site.
const DATE_SETTINGS = ['deadline', 'monthlyDeadline'];

async function changeSettings(changes) {
  const settings = await getSettings();
  const result = { debtAdded: 0, deadlineCleared: false, monthlyDeadlineCleared: false };

  for (const key of DATE_SETTINGS) {
    if (changes[key] === undefined || changes[key] === null || changes[key] === '') continue;
    if (isNaN(new Date(changes[key]).getTime())) {
      const err = new Error(`Invalid date for ${key}`);
      err.status = 400;
      throw err;
    }
  }
  if (changes.currentGameweek !== undefined) {
    const gw = Number(changes.currentGameweek);
    if (!Number.isInteger(gw) || gw < 1 || gw > 38) {
      const err = new Error('Gameweek must be between 1 and 38');
      err.status = 400;
      throw err;
    }
    changes.currentGameweek = gw;
  }

  const gwChanging = changes.currentGameweek !== undefined && changes.currentGameweek !== Number(settings.currentGameweek);
  const monthChanging = typeof changes.currentMonth === 'string' && changes.currentMonth !== settings.currentMonth;

  if (gwChanging || monthChanging) {
    result.debtAdded = await settleAllUsers(settings);
  }

  Object.keys(changes).forEach(key => {
    if (key !== '_id' && key !== 'createdAt' && key !== 'updatedAt' && !PRIVATE_SETTINGS.includes(key)) {
      settings[key] = DATE_SETTINGS.includes(key) && changes[key] ? new Date(changes[key]) : changes[key];
    }
  });

  if (gwChanging && !changes.deadline) {
    settings.deadline = null;
    result.deadlineCleared = true;
  }
  if (monthChanging && !changes.monthlyDeadline) {
    settings.monthlyDeadline = null;
    result.monthlyDeadlineCleared = true;
  }

  settings.updatedAt = new Date();
  await settings.save();
  return { settings, ...result };
}

router.put('/settings', auth, adminOnly, async (req, res) => {
  try {
    const { settings, ...result } = await changeSettings({ ...(req.body || {}) });
    res.json({ success: true, settings: publicSettings(settings), ...result });
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ success: false, message: error.message });
    console.error('Update settings error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ============================================
// GAMEWEEK MANAGEMENT (admin only)
// ============================================
router.put('/gameweek/switch', auth, adminOnly, async (req, res) => {
  try {
    const { gameweek, deadline } = req.body || {};
    if (!gameweek) return res.status(400).json({ success: false, message: 'Gameweek number required' });
    const { settings, ...result } = await changeSettings({ currentGameweek: gameweek, ...(deadline ? { deadline } : {}) });
    res.json({ success: true, message: `Gameweek switched to ${settings.currentGameweek}`, currentGameweek: settings.currentGameweek, settings: publicSettings(settings), ...result });
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ success: false, message: error.message });
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.put('/gameweek/timer', auth, adminOnly, async (req, res) => {
  try {
    const { action, deadline } = req.body;
    const settings = await getSettings();
    
    if (action === 'start') settings.timerRunning = true;
    if (action === 'stop') settings.timerRunning = false;
    if (action === 'pause') settings.timerRunning = false;
    if (deadline) {
      if (isNaN(new Date(deadline).getTime())) return res.status(400).json({ success: false, message: 'Invalid deadline' });
      settings.deadline = new Date(deadline);
    }
    await settings.save();
    res.json({ success: true, message: `Timer ${action}`, settings: publicSettings(settings) });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.put('/entries', auth, adminOnly, async (req, res) => {
  try {
    const { open } = req.body;
    const settings = await getSettings();
    settings.entriesOpen = open;
    await settings.save();
    res.json({ success: true, entriesOpen: open });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ============================================
// USER ACTIONS (admin only)
// ============================================
router.put('/users/:id/override', auth, adminOnly, validId, async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    
    user.restricted = false;
    user.suspended = false;
    user._manualOverride = true;   // stays unsuspended until their debt is cleared
    await user.save();
    
    res.json({ success: true, message: 'User restrictions removed' });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Clear (forgive) a member's debt. Recorded as a 'waiver' entry in Payments so there is a trail.
// Body (optional): { gameweeks: [3, 4], months: ['august'] } clears only those items.
// With no body, everything the member owes is cleared.
router.put('/users/:id/clear-debt', auth, adminOnly, validId, async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    const owedGws = user.missedGameweeks || [];
    const owedMonths = user.missedMonths || [];
    const body = req.body || {};
    const selective = Array.isArray(body.gameweeks) || Array.isArray(body.months);

    let gws = owedGws;
    let months = owedMonths;
    if (selective) {
      const pickGws = new Set((Array.isArray(body.gameweeks) ? body.gameweeks : []).map(Number));
      const pickMonths = new Set((Array.isArray(body.months) ? body.months : []).filter(m => typeof m === 'string'));
      gws = owedGws.filter(gw => pickGws.has(Number(gw)));
      months = owedMonths.filter(m => pickMonths.has(m));
      if (gws.length === 0 && months.length === 0) {
        return res.status(400).json({ success: false, message: 'The member does not owe the selected items' });
      }
    } else if (gws.length === 0 && months.length === 0 && !user.suspended && !user.restricted) {
      return res.json({ success: true, message: 'User has no debt' });
    }

    const settings = await getSettings();
    const before = debtSummary(user, settings);

    user.waivedGameweeks = [...new Set([...(user.waivedGameweeks || []), ...gws])];
    user.waivedMonths = [...new Set([...(user.waivedMonths || []), ...months])];
    user.missedGameweeks = owedGws.filter(gw => !gws.includes(gw));
    user.missedMonths = owedMonths.filter(m => !months.includes(m));
    recomputeSuspension(user);
    await user.save();

    if (gws.length || months.length) {
      const gwFee = GW_ENTRY_FEE;
      const moFee = monthlyFee(settings);
      const cleared = gws.length * gwFee + months.length * moFee;
      await Payment.create({
        userId: user._id,
        type: 'waiver',
        amount: 0,
        status: 'completed',
        gateway: 'admin',
        externalReference: `WAIVER-${crypto.randomBytes(8).toString('hex')}`,
        metadata: {
          items: [
            ...gws.map(gw => ({ type: 'gameweek', id: gw, amount: 0 })),
            ...months.map(m => ({ type: 'monthly', id: m, amount: 0 }))
          ]
        },
        approvedBy: req.user.email,
        paidAt: new Date(),
        notes: `Debt cleared by admin (Ksh ${cleared} forgiven)`
      });
    }

    const after = debtSummary(user, settings);
    res.json({
      success: true,
      message: 'Debt cleared',
      cleared: { gameweeks: gws, months, amount: before.totalDebt - after.totalDebt },
      remainingDebt: after.totalDebt,
      suspended: user.suspended
    });
  } catch (error) {
    console.error('Clear debt error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.put('/users/:id/toggle-vip', auth, adminOnly, validId, async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    
    user.vipActive = !user.vipActive;
    await user.save();
    
    res.json({ success: true, vipActive: user.vipActive });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ============================================
// SET USER DEBT MANUALLY (admin only — members can no longer edit their own debt)
// ============================================
router.put('/users/:id/sync-debt', auth, adminOnly, validId, async (req, res) => {
  try {
    const { missedGameweeks, missedMonths } = req.body;
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    if (Array.isArray(missedGameweeks)) {
      user.missedGameweeks = [...new Set(missedGameweeks.map(Number).filter(n => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
    }
    if (Array.isArray(missedMonths)) {
      user.missedMonths = [...new Set(missedMonths.filter(m => typeof m === 'string'))];
    }

    recomputeSuspension(user);
    await user.save();
    
    res.json({ 
      success: true, 
      message: 'Debt synced',
      missedGameweeks: user.missedGameweeks,
      missedMonths: user.missedMonths,
      suspended: user.suspended
    });
  } catch (error) {
    console.error('Sync debt error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ============================================
// ANNOUNCEMENTS (admin only)
// ============================================
router.post('/announcement', auth, adminOnly, async (req, res) => {
  try {
    const { message } = req.body;
    const settings = await getSettings();
    settings.announcement = typeof message === 'string' ? message : '';
    await settings.save();
    
    res.json({ success: true, message: 'Announcement saved' });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

router.post('/postponed', auth, adminOnly, async (req, res) => {
  try {
    const { message } = req.body;
    const settings = await getSettings();
    settings.postponedMatches = typeof message === 'string' ? message : '';
    await settings.save();
    
    res.json({ success: true, message: 'Postponement announced' });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

module.exports = router;
