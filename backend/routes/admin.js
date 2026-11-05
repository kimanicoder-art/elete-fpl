const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const { auth, adminOnly } = require('../middleware/auth');
const User = require('../models/User');
const Payment = require('../models/Payment');
const { getSettings, recomputeSuspension } = require('../services/debt');
const { completePayment, confirmPayment } = require('../services/paymentProcessor');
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
        monthRevenue: sumOf('monthly'),
        vipRevenue: sumOf('vip'),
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
router.get('/users', auth, adminOnly, async (req, res) => {
  try {
    const users = await User.find().select('-passwordHash -otpHash -verificationToken -resetOtpHash');
    
    const formattedUsers = users.map(u => {
      // Defensive: handle Mongoose Maps, plain objects, or missing fields
      let gwp = {};
      let mpm = {};
      
      try {
        if (u.gameweekPaid && typeof u.gameweekPaid.entries === 'function') {
          gwp = Object.fromEntries(u.gameweekPaid);
        } else if (u.gameweekPaid && typeof u.gameweekPaid === 'object') {
          gwp = u.gameweekPaid;
        }
      } catch(e) { gwp = {}; }
      
      try {
        if (u.monthlyPaidMonths && typeof u.monthlyPaidMonths.entries === 'function') {
          mpm = Object.fromEntries(u.monthlyPaidMonths);
        } else if (u.monthlyPaidMonths && typeof u.monthlyPaidMonths === 'object') {
          mpm = u.monthlyPaidMonths;
        }
      } catch(e) { mpm = {}; }

      return {
        _id: u._id,
        username: u.firstName + ' ' + u.lastName,
        surname: u.lastName,
        fplTeamName: u.fplTeamName,
        fplTeamId: u.fplTeamId,
        email: u.email,
        phoneNumber: u.phoneNumber,
        isAdmin: u.isAdmin,
        isEmailVerified: u.isEmailVerified,
        suspended: u.suspended,
        restricted: u.restricted,
        vipActive: u.vipActive,
        missedGameweeks: u.missedGameweeks || [],
        missedMonths: u.missedMonths || [],
        waivedGameweeks: u.waivedGameweeks || [],
        waivedMonths: u.waivedMonths || [],
        monthlyPaidMonths: mpm,
        gameweekPaid: gwp,
        createdAt: u.createdAt
      };
    });

    res.json({ success: true, users: formattedUsers });
  } catch (error) {
    console.error('Get users error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ============================================
// PAYMENTS — who paid what (admin only)
// ============================================
async function listPayments(req, res) {
  try {
    const filter = {};
    if (['pending', 'completed', 'failed'].includes(req.query.status)) filter.status = req.query.status;
    if (['gameweek', 'monthly', 'vip', 'catchup', 'waiver'].includes(req.query.type)) filter.type = req.query.type;
    if (req.query.userId && mongoose.isValidObjectId(req.query.userId)) filter.userId = req.query.userId;
    const limit = Math.min(parseInt(req.query.limit) || 200, 500);

    const payments = await Payment.find(filter)
      .sort({ createdAt: -1 })
      .limit(limit)
      .populate('userId', 'firstName lastName email phoneNumber fplTeamName fplTeamId');

    res.json({
      success: true,
      payments: payments.map(p => ({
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
        items: p.metadata?.items || [],
        receiptNumber: p.receiptNumber,
        externalReference: p.externalReference,
        approvedBy: p.approvedBy,
        notes: p.notes,
        createdAt: p.createdAt,
        paidAt: p.paidAt
      }))
    });
  } catch (error) {
    console.error('List payments error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

router.get('/payments', auth, adminOnly, listPayments);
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

// ============================================
// UPDATE SETTINGS (admin only)
// ============================================
router.put('/settings', auth, adminOnly, async (req, res) => {
  try {
    let settings = await getSettings();
    
    Object.keys(req.body).forEach(key => {
      if (key !== '_id' && !PRIVATE_SETTINGS.includes(key)) settings[key] = req.body[key];
    });
    settings.updatedAt = new Date();
    await settings.save();
    
    res.json({ success: true, settings: publicSettings(settings) });
  } catch (error) {
    console.error('Update settings error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ============================================
// GAMEWEEK MANAGEMENT (admin only)
// ============================================
router.put('/gameweek/switch', auth, adminOnly, async (req, res) => {
  try {
    const { gameweek } = req.body;
    if (!gameweek) return res.status(400).json({ success: false, message: 'Gameweek number required' });
    
    const settings = await getSettings();
    settings.currentGameweek = gameweek;
    await settings.save();
    res.json({ success: true, message: `Gameweek switched to ${gameweek}`, currentGameweek: gameweek });
  } catch (error) {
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
    if (deadline) settings.deadline = new Date(deadline);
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
router.put('/users/:id/clear-debt', auth, adminOnly, validId, async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    const gws = user.missedGameweeks || [];
    const months = user.missedMonths || [];
    if (gws.length === 0 && months.length === 0 && !user.suspended && !user.restricted) {
      return res.json({ success: true, message: 'User has no debt' });
    }

    user.waivedGameweeks = [...new Set([...(user.waivedGameweeks || []), ...gws])];
    user.waivedMonths = [...new Set([...(user.waivedMonths || []), ...months])];
    user.missedGameweeks = [];
    user.missedMonths = [];
    recomputeSuspension(user);
    await user.save();

    if (gws.length || months.length) {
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
        notes: 'Debt cleared by admin'
      });
    }

    res.json({ success: true, message: 'Debt cleared' });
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
