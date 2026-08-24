const express = require('express');
const { auth, adminOnly } = require('../middleware/auth');
const User = require('../models/User');
const router = express.Router();

// Helper to get Settings (create if missing)
async function getSettings() {
  try {
    let Settings = require('../models/Settings');
    let settings = await Settings.findOne();
    if (!settings) {
      settings = await Settings.create({
        currentGameweek: 1,
        currentMonth: 'august',
        timerRunning: true,
        entriesOpen: true,
        deadline: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        announcement: '',
        postponedMatches: '',
        monthlyDeadline: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
      });
    }
    return settings;
  } catch (e) {
    return {
      currentGameweek: 1,
      currentMonth: 'august',
      timerRunning: true,
      entriesOpen: true,
      deadline: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      announcement: '',
      postponedMatches: '',
      monthlyDeadline: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      toJSON: function() { return this; }
    };
  }
}

// ============================================
// GET ADMIN DASHBOARD STATS (admin only)
// ============================================
router.get('/dashboard', auth, adminOnly, async (req, res) => {
  try {
    const users = await User.find();
    const settings = await getSettings();

    let totalRevenue = 0;
    let gwPaid = 0;
    let monthPaid = 0;
    try {
      const Transaction = require('../models/Transaction');
      const transactions = await Transaction.find({ status: 'completed' });
      totalRevenue = transactions.reduce((sum, t) => sum + (t.amount || 0), 0);
      gwPaid = transactions.filter(t => t.type === 'gameweek').length;
      monthPaid = transactions.filter(t => t.type === 'monthly').length;
    } catch (e) {
      // Transaction model doesn't exist yet
    }

    res.json({
      success: true,
      stats: {
        totalUsers: users.length,
        gwPaid,
        monthPaid,
        totalRevenue,
        currentGW: settings.currentGameweek || 1,
        currentMonth: settings.currentMonth || 'august'
      }
    });
  } catch (error) {
    console.error('Admin dashboard error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// ============================================
// GET SETTINGS — ANY AUTHENTICATED USER CAN READ
// ============================================
router.get('/settings', auth, async (req, res) => {
  try {
    const settings = await getSettings();
    res.json({ success: true, settings });
  } catch (error) {
    console.error('Get settings error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// ============================================
// GET ALL USERS (admin only)
// ============================================
router.get('/users', auth, adminOnly, async (req, res) => {
  try {
    const users = await User.find().select('-passwordHash -otpHash -verificationToken -resetOtpHash');
    
    const formattedUsers = users.map(u => ({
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
      monthlyPaidMonths: u.monthlyPaidMonths ? Object.fromEntries(u.monthlyPaidMonths) : {},
      gameweekPaid: u.gameweekPaid ? Object.fromEntries(u.gameweekPaid) : {},
      createdAt: u.createdAt
    }));

    res.json({ success: true, users: formattedUsers });
  } catch (error) {
    console.error('Get users error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// ============================================
// UPDATE SETTINGS (admin only)
// ============================================
router.put('/settings', auth, adminOnly, async (req, res) => {
  try {
    let settings = await getSettings();
    
    if (settings.save) {
      Object.keys(req.body).forEach(key => {
        if (key !== '_id') settings[key] = req.body[key];
      });
      settings.updatedAt = new Date();
      await settings.save();
    }
    
    res.json({ success: true, settings });
  } catch (error) {
    console.error('Update settings error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// ============================================
// USER ACTIONS (admin only)
// ============================================
router.put('/users/:id/override', auth, adminOnly, async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    
    user.restricted = false;
    user.suspended = false;
    await user.save();
    
    res.json({ success: true, message: 'User restrictions removed' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.put('/users/:id/clear-debt', auth, adminOnly, async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    
    user.missedGameweeks = [];
    user.missedMonths = [];
    await user.save();
    
    res.json({ success: true, message: 'Debt cleared' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.put('/users/:id/toggle-vip', auth, adminOnly, async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    
    user.vipActive = !user.vipActive;
    await user.save();
    
    res.json({ success: true, vipActive: user.vipActive });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ============================================
// ANNOUNCEMENTS (admin only)
// ============================================
router.post('/announcement', auth, adminOnly, async (req, res) => {
  try {
    const { message } = req.body;
    let settings = await getSettings();
    
    if (settings.save) {
      settings.announcement = message;
      await settings.save();
    }
    
    res.json({ success: true, message: 'Announcement saved' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/postponed', auth, adminOnly, async (req, res) => {
  try {
    const { message } = req.body;
    let settings = await getSettings();
    
    if (settings.save) {
      settings.postponedMatches = message;
      await settings.save();
    }
    
    res.json({ success: true, message: 'Postponement announced' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;