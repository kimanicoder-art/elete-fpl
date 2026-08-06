const express = require('express');
const { auth } = require('../middleware/auth');
const User = require('../models/User');
const Transaction = require('../models/Transaction');
const router = express.Router();

// Pay gameweek
router.post('/gameweek', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    const gw = req.body.gameweek || 1;

    if (user.gameweekPayments.get(String(gw))) {
      return res.status(400).json({ success: false, message: 'Already paid for this gameweek' });
    }

    user.gameweekPayments.set(String(gw), true);
    await user.save();

    const transaction = new Transaction({
      user: user._id,
      type: 'gameweek',
      amount: 100,
      gameweek: gw,
      status: 'completed'
    });
    await transaction.save();

    res.json({ success: true, message: 'Gameweek payment recorded' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Pay monthly
router.post('/monthly', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    const month = req.body.month || 'august';

    if (user.monthlyPayments.get(month)) {
      return res.status(400).json({ success: false, message: 'Already paid for this month' });
    }

    user.monthlyPayments.set(month, true);
    await user.save();

    const transaction = new Transaction({
      user: user._id,
      type: 'monthly',
      amount: 100,
      month,
      status: 'completed'
    });
    await transaction.save();

    res.json({ success: true, message: 'Monthly payment recorded' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Pay VIP
router.post('/vip', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    user.membershipType = 'vip';
    await user.save();

    const transaction = new Transaction({
      user: user._id,
      type: 'vip',
      amount: 950,
      status: 'completed'
    });
    await transaction.save();

    res.json({ success: true, message: 'VIP package activated' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Catch-up payment
router.post('/catchup', auth, async (req, res) => {
  try {
    const { items } = req.body;
    const user = await User.findById(req.user._id);

    items.forEach(item => {
      if (item.type === 'gameweek') {
        user.gameweekPayments.set(String(item.id), true);
        user.missedGameweeks = user.missedGameweeks.filter(g => g !== item.id);
      } else if (item.type === 'monthly') {
        user.monthlyPayments.set(item.id, true);
        user.missedMonths = user.missedMonths.filter(m => m !== item.id);
      }
    });

    await user.save();
    res.json({ success: true, message: 'Catch-up payment recorded' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Payment history
router.get('/history', auth, async (req, res) => {
  try {
    const transactions = await Transaction.find({ user: req.user._id }).sort({ createdAt: -1 });
    res.json({ success: true, transactions });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;
