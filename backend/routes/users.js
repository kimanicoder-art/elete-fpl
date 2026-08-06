const express = require('express');
const { auth } = require('../middleware/auth');
const User = require('../models/User');
const router = express.Router();

// Get all users
router.get('/', auth, async (req, res) => {
  try {
    const users = await User.find().select('-password');
    res.json({ success: true, users });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Get debt status
router.get('/debt-status', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    const debt = {
      gameweeks: { count: user.missedGameweeks?.length || 0, items: user.missedGameweeks || [] },
      months: { count: user.missedMonths?.length || 0, items: user.missedMonths || [] },
      totalOwed: ((user.missedGameweeks?.length || 0) + (user.missedMonths?.length || 0)) * 100
    };
    res.json({ success: true, debt });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Override user restrictions
router.put('/:id/override', auth, async (req, res) => {
  try {
    await User.findByIdAndUpdate(req.params.id, { restricted: false, suspended: false });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Clear user debt
router.put('/:id/clear-debt', auth, async (req, res) => {
  try {
    await User.findByIdAndUpdate(req.params.id, { 
      missedGameweeks: [], 
      missedMonths: [],
      gameweekPayments: {},
      monthlyPayments: {}
    });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Toggle VIP
router.put('/:id/toggle-vip', auth, async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    user.membershipType = user.membershipType === 'vip' ? 'standard' : 'vip';
    await user.save();
    res.json({ success: true, membershipType: user.membershipType });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;
