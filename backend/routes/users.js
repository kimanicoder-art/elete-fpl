const express = require('express');
const { auth } = require('../middleware/auth');
const User = require('../models/User');
const { getSettings, applyDeadlines, debtItems } = require('../services/debt');
const { confirmRecentPending } = require('../services/paymentProcessor');
const router = express.Router();

// Admin actions on users (override, clear debt, VIP) live in routes/admin.js behind adminOnly.

// Get debt status
router.get('/debt-status', auth, async (req, res) => {
  try {
        // Pick up payments whose PayHero callback never arrived
        await confirmRecentPending(req.user._id).catch(e => console.error('Pending recheck failed:', e.message));
    const user = await User.findById(req.user._id);
    const settings = await getSettings();
    if (applyDeadlines(user, settings)) await user.save();

    const items = debtItems(user, settings, 'all');
    const debt = {
      gameweeks: { count: user.missedGameweeks?.length || 0, items: user.missedGameweeks || [] },
      months: { count: user.missedMonths?.length || 0, items: user.missedMonths || [] },
      totalOwed: items.reduce((sum, i) => sum + i.amount, 0)
    };
    res.json({ success: true, debt });
  } catch (error) {
    console.error('Debt status error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

module.exports = router;
