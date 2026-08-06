const express = require('express');
const { auth } = require('../middleware/auth');
const Challenge = require('../models/Challenge');
const router = express.Router();

// Get all challenges
router.get('/', auth, async (req, res) => {
  try {
    const challenges = await Challenge.find()
      .populate('fromUser', 'username fplTeamName')
      .populate('toUser', 'username fplTeamName')
      .sort({ createdAt: -1 });
    res.json({ success: true, challenges });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Get active challenges
router.get('/active', auth, async (req, res) => {
  try {
    const challenges = await Challenge.find({
      $or: [{ fromUser: req.user._id }, { toUser: req.user._id }],
      status: { $in: ['pending', 'accepted'] }
    }).populate('fromUser toUser', 'username fplTeamName');

    res.json({ success: true, challenges });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Create challenge
router.post('/', auth, async (req, res) => {
  try {
    const { amount, gameweek, isOpen, negotiable, toUser } = req.body;

    const challenge = new Challenge({
      fromUser: req.user._id,
      toUser: toUser || null,
      isOpen: isOpen || false,
      amount,
      gameweek,
      negotiable: negotiable || false
    });

    await challenge.save();
    await challenge.populate('fromUser toUser', 'username fplTeamName');

    res.json({ success: true, challenge });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Accept challenge
router.put('/:id/accept', auth, async (req, res) => {
  try {
    const challenge = await Challenge.findById(req.params.id);
    if (!challenge) {
      return res.status(404).json({ success: false, message: 'Challenge not found' });
    }

    challenge.status = 'accepted';
    challenge.toUser = req.user._id;
    await challenge.save();

    res.json({ success: true, challenge });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Reject challenge
router.put('/:id/reject', auth, async (req, res) => {
  try {
    const challenge = await Challenge.findById(req.params.id);
    if (!challenge) {
      return res.status(404).json({ success: false, message: 'Challenge not found' });
    }

    challenge.status = 'cancelled';
    await challenge.save();

    res.json({ success: true, challenge });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Cancel challenge
router.put('/:id/cancel', auth, async (req, res) => {
  try {
    const challenge = await Challenge.findById(req.params.id);
    if (!challenge) {
      return res.status(404).json({ success: false, message: 'Challenge not found' });
    }

    if (challenge.fromUser.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    challenge.status = 'cancelled';
    await challenge.save();

    res.json({ success: true, challenge });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;
