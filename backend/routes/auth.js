const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { auth } = require('../middleware/auth');
const router = express.Router();

// Register
router.post('/register', async (req, res) => {
  try {
    const { username, surname, fplTeamName, fplTeamId, phoneNumber, email, password } = req.body;

    const existingUser = await User.findOne({ $or: [{ username }, { fplTeamId }] });
    if (existingUser) {
      return res.status(400).json({ success: false, message: 'User already exists' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const user = new User({
      username, surname, fplTeamName, fplTeamId,
      phoneNumber, email, password: hashedPassword
    });

    await user.save();
    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET || 'secret', { expiresIn: '7d' });

    res.json({ success: true, token, user: { ...user._doc, password: undefined } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Login
router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    const user = await User.findOne({ username });

    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.status(400).json({ success: false, message: 'Invalid credentials' });
    }

    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET || 'secret', { expiresIn: '7d' });
    res.json({ success: true, token, user: { ...user._doc, password: undefined } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Admin Login
router.post('/admin-login', async (req, res) => {
  try {
    const { username, password } = req.body;

    if (username !== process.env.ADMIN_USERNAME || password !== process.env.ADMIN_PASSWORD) {
      return res.status(400).json({ success: false, message: 'Invalid admin credentials' });
    }

    let user = await User.findOne({ username: 'elite_admin' });
    if (!user) {
      user = new User({
        username: 'elite_admin',
        surname: 'Admin',
        fplTeamName: 'Admin',
        fplTeamId: 0,
        phoneNumber: '0000000000',
        password: await bcrypt.hash(process.env.ADMIN_PASSWORD, 10),
        role: 'admin'
      });
      await user.save();
    }

    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET || 'secret', { expiresIn: '7d' });
    res.json({ success: true, token, user: { ...user._doc, password: undefined } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Get Me
router.get('/me', auth, async (req, res) => {
  res.json({ success: true, user: req.user });
});

module.exports = router;
