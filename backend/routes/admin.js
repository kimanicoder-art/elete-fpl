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
// GET ADMIN DASHBOARD STATS
// ============================================
router.get('/dashboard', auth, adminOnly, async (req, res) => {
  try {
    const users = await User.find();
    const settings = await getSettings();

    let totalRevenue = 0;
    let gwPaid = 0;
    let monthPaid = 0;
    try {
      const Payment = require('../models/Payment');
      const payments = await Payment.find({ status: 'completed' });
      totalRevenue = payments.reduce((sum, t) => sum + (t.amount || 0), 0);
      gwPaid = payments.filter(t => t.type === 'gameweek').length;
      monthPaid = payments.filter(t => t.type === 'monthly').length;
    } catch (e) {
      // Payment model might not exist yet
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
        monthlyPaidMonths: mpm,
        gameweekPaid: gwp,
        createdAt: u.createdAt
      };
    });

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
// GAMEWEEK MANAGEMENT (admin only)
// ============================================
router.put('/gameweek/switch', auth, adminOnly, async (req, res) => {
  try {
    const { gameweek } = req.body;
    if (!gameweek) return res.status(400).json({ success: false, message: 'Gameweek number required' });
    
    let settings = await getSettings();
    if (settings.save) {
      settings.currentGameweek = gameweek;
      await settings.save();
    }
    res.json({ success: true, message: `Gameweek switched to ${gameweek}`, currentGameweek: gameweek });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.put('/gameweek/timer', auth, adminOnly, async (req, res) => {
  try {
    const { action, deadline } = req.body;
    let settings = await getSettings();
    
    if (settings.save) {
      if (action === 'start') settings.timerRunning = true;
      if (action === 'stop') settings.timerRunning = false;
      if (action === 'pause') settings.timerRunning = false;
      if (deadline) settings.deadline = new Date(deadline);
      await settings.save();
    }
    res.json({ success: true, message: `Timer ${action}`, settings });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.put('/entries', auth, adminOnly, async (req, res) => {
  try {
    const { open } = req.body;
    let settings = await getSettings();
    
    if (settings.save) {
      settings.entriesOpen = open;
      await settings.save();
    }
    res.json({ success: true, entriesOpen: open });
  } catch (error) {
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
// SYNC USER DEBT (called by frontend when deadline passes)
// ============================================
router.put('/users/:id/sync-debt', auth, async (req, res) => {
  try {
    const { missedGameweeks, missedMonths } = req.body;
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    
    // Only allow users to sync their own debt (unless admin)
    if (req.user._id.toString() !== req.params.id && !req.user.isAdmin) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    if (missedGameweeks !== undefined) {
      user.missedGameweeks = [...new Set(missedGameweeks)].sort((a,b) => a - b);
    }
    if (missedMonths !== undefined) {
      user.missedMonths = [...new Set(missedMonths)];
    }

    // Recalculate suspension
    const gwDebt = (user.missedGameweeks || []).length;
    const monthDebt = (user.missedMonths || []).length;
    const MAX_GW_DEBT = 5;
    const MAX_MONTH_DEBT = 2;

    if (gwDebt >= MAX_GW_DEBT || monthDebt >= MAX_MONTH_DEBT) {
      user.suspended = true;
      user.restricted = true;
    } else if (gwDebt === 0 && monthDebt === 0) {
      user.suspended = false;
      user.restricted = false;
    }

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