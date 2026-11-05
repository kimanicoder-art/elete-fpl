const express = require('express');
const mongoose = require('mongoose');
const { auth } = require('../middleware/auth');
const Challenge = require('../models/Challenge');
const router = express.Router();

const USER_FIELDS = 'firstName lastName fplTeamName';

const loadChallenge = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    res.status(400).json({ success: false, message: 'Invalid challenge id' });
    return null;
  }
  const challenge = await Challenge.findById(req.params.id);
  if (!challenge) {
    res.status(404).json({ success: false, message: 'Challenge not found' });
    return null;
  }
  return challenge;
};

// Get all challenges
router.get('/', auth, async (req, res) => {
  try {
    const challenges = await Challenge.find()
      .populate('fromUser', USER_FIELDS)
      .populate('toUser', USER_FIELDS)
      .sort({ createdAt: -1 });
    res.json({ success: true, challenges });
  } catch (error) {
    console.error('Get challenges error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Get active challenges
router.get('/active', auth, async (req, res) => {
  try {
    const challenges = await Challenge.find({
      $or: [{ fromUser: req.user._id }, { toUser: req.user._id }],
      status: { $in: ['pending', 'accepted'] }
    }).populate('fromUser toUser', USER_FIELDS);

    res.json({ success: true, challenges });
  } catch (error) {
    console.error('Get active challenges error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Create challenge
router.post('/', auth, async (req, res) => {
  try {
    const { amount, gameweek, isOpen, negotiable, toUser } = req.body;

    const amt = Number(amount);
    const gw = Number(gameweek);
    if (!Number.isFinite(amt) || amt < 50 || amt > 100000) {
      return res.status(400).json({ success: false, message: 'Amount must be between Ksh 50 and Ksh 100,000' });
    }
    if (!Number.isInteger(gw) || gw < 1 || gw > 38) {
      return res.status(400).json({ success: false, message: 'Invalid gameweek' });
    }
    if (toUser && (!mongoose.isValidObjectId(toUser) || toUser === req.user._id.toString())) {
      return res.status(400).json({ success: false, message: 'Invalid opponent' });
    }

    const challenge = new Challenge({
      fromUser: req.user._id,
      toUser: toUser || null,
      isOpen: !toUser || isOpen === true,
      amount: amt,
      gameweek: gw,
      negotiable: negotiable === true
    });

    await challenge.save();
    await challenge.populate('fromUser toUser', USER_FIELDS);

    res.json({ success: true, challenge });
  } catch (error) {
    console.error('Create challenge error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Accept challenge — only the invited opponent, or anyone for an open challenge
router.put('/:id/accept', auth, async (req, res) => {
  try {
    const challenge = await loadChallenge(req, res);
    if (!challenge) return;

    const me = req.user._id.toString();
    if (challenge.status !== 'pending') {
      return res.status(400).json({ success: false, message: 'This challenge is no longer open' });
    }
    if (challenge.fromUser.toString() === me) {
      return res.status(400).json({ success: false, message: "You can't accept your own challenge" });
    }
    if (challenge.toUser ? challenge.toUser.toString() !== me : !challenge.isOpen) {
      return res.status(403).json({ success: false, message: 'This challenge was sent to someone else' });
    }

    challenge.status = 'accepted';
    challenge.toUser = req.user._id;
    await challenge.save();

    res.json({ success: true, challenge });
  } catch (error) {
    console.error('Accept challenge error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Reject challenge — only the invited opponent
router.put('/:id/reject', auth, async (req, res) => {
  try {
    const challenge = await loadChallenge(req, res);
    if (!challenge) return;

    if (!challenge.toUser || challenge.toUser.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }
    if (challenge.status !== 'pending') {
      return res.status(400).json({ success: false, message: 'This challenge is no longer open' });
    }

    challenge.status = 'cancelled';
    await challenge.save();

    res.json({ success: true, challenge });
  } catch (error) {
    console.error('Reject challenge error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Cancel challenge
router.put('/:id/cancel', auth, async (req, res) => {
  try {
    const challenge = await loadChallenge(req, res);
    if (!challenge) return;

    if (challenge.fromUser.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    challenge.status = 'cancelled';
    await challenge.save();

    res.json({ success: true, challenge });
  } catch (error) {
    console.error('Cancel challenge error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

module.exports = router;
