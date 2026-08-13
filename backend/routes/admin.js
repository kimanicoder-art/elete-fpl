const express = require('express');
const { auth, adminOnly } = require('../middleware/auth');
const User = require('../models/User');
const Transaction = require('../models/Transaction');
const Settings = require('../models/Settings');
const Gameweek = require('../models/Gameweek');
const router = express.Router();

// Get admin dashboard stats
router.get('/dashboard', auth, adminOnly, async (req, res) => {
  try {
    const users = await User.find();
    const transactions = await Transaction.find({ status: 'completed' });
    const settings = await Settings.findOne() || await Settings.create({});

    const totalRevenue = transactions.reduce((sum, t) => sum + t.amount, 0);
    const gwPaid = transactions.filter(t => t.type === 'gameweek').length;
    const monthPaid = transactions.filter(t => t.type === 'monthly').length;

    res.json({
      success: true,
      stats: {
        totalUsers: users.length,
        gwPaid,
        monthPaid,
        totalRevenue,
        currentGW: settings.currentGameweek,
        currentMonth: settings.currentMonth
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ============================================
// GET CURRENT SETTINGS (ADD THIS)
// ============================================
router.get('/settings', auth, adminOnly, async (req, res) => {
  try {
    let settings = await Settings.findOne();
    if (!settings) {
      settings = await Settings.create({
        currentGameweek: 1,
        timerRunning: true,
        entriesOpen: true,
        deadline: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        announcement: '',
        postponedMatches: '',
        monthlyDeadline: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        currentMonth: 'august'
      });
    }
    res.json({ success: true, settings });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Get all users for admin
router.get('/users', auth, adminOnly, async (req, res) => {
  try {
    const users = await User.find().select('-password');
    res.json({ success: true, users });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Update settings
router.put('/settings', auth, adminOnly, async (req, res) => {
  try {
    let settings = await Settings.findOne();
    if (!settings) settings = new Settings();

    Object.assign(settings, req.body);
    await settings.save();

    res.json({ success: true, settings });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Switch gameweek
router.put('/gameweek/switch', auth, adminOnly, async (req, res) => {
  try {
    const { gameweek } = req.body;
    let settings = await Settings.findOne();
    if (!settings) settings = new Settings();

    settings.currentGameweek = gameweek;
    await settings.save();

    res.json({ success: true, currentGameweek: gameweek });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Control timer
router.put('/gameweek/timer', auth, adminOnly, async (req, res) => {
  try {
    const { action, deadline } = req.body;
    const settings = await Settings.findOne() || await Settings.create({});
    const gw = await Gameweek.findOne({ number: settings.currentGameweek });

    if (!gw) {
      return res.status(404).json({ success: false, message: 'Gameweek not found' });
    }

    if (action === 'set' && deadline) {
      gw.deadline = new Date(deadline);
    } else if (action === 'close') {
      gw.entriesOpen = false;
    } else if (action === 'start') {
      gw.entriesOpen = true;
    }

    await gw.save();
    res.json({ success: true, gameweek: gw });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Toggle entries
router.put('/entries', auth, adminOnly, async (req, res) => {
  try {
    const { open } = req.body;
    const settings = await Settings.findOne() || await Settings.create({});
    const gw = await Gameweek.findOne({ number: settings.currentGameweek });

    if (gw) {
      gw.entriesOpen = open;
      await gw.save();
    }

    res.json({ success: true, entriesOpen: open });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Send announcement
router.post('/announcement', auth, adminOnly, async (req, res) => {
  try {
    const { message } = req.body;
    let settings = await Settings.findOne();
    if (!settings) settings = new Settings();

    settings.globalAnnouncement = message;
    await settings.save();

    res.json({ success: true, message: 'Announcement sent' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Announce postponed match
router.post('/postponed', auth, adminOnly, async (req, res) => {
  try {
    const { message } = req.body;
    res.json({ success: true, message: 'Postponement announced' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Get transactions
router.get('/transactions', auth, adminOnly, async (req, res) => {
  try {
    const transactions = await Transaction.find()
      .populate('user', 'username fplTeamName')
      .sort({ createdAt: -1 });
    res.json({ success: true, transactions });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;