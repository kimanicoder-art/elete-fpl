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

    // Read from env vars (MUST be set in Vercel Dashboard)
    const adminUsername = process.env.ADMIN_USERNAME;
    const adminPassword = process.env.ADMIN_PASSWORD;

    if (!adminUsername || !adminPassword) {
      console.error('Missing ADMIN_USERNAME or ADMIN_PASSWORD env vars');
      return res.status(500).json({ success: false, message: 'Server configuration error' });
    }

    if (username !== adminUsername || password !== adminPassword) {
      return res.status(400).json({ success: false, message: 'Invalid admin credentials' });
    }

    let user = await User.findOne({ username: adminUsername });

    if (!user) {
      // Create admin user if missing
      user = new User({
        username: adminUsername,
        surname: 'Admin',
        fplTeamName: 'Admin',
        fplTeamId: 0,
        phoneNumber: '0000000000',
        password: await bcrypt.hash(adminPassword, 10),
        role: 'admin'
      });
      await user.save();
    } else {
      // Update password if env var changed (fixes stale hash)
      const isMatch = await bcrypt.compare(adminPassword, user.password);
      if (!isMatch) {
        user.password = await bcrypt.hash(adminPassword, 10);
        await user.save();
      }
      // Ensure role is admin
      if (user.role !== 'admin') {
        user.role = 'admin';
        await user.save();
      }
    }

    const token = jwt.sign(
      { id: user._id },
      process.env.JWT_SECRET || 'secret',
      { expiresIn: '7d' }
    );

    res.json({
      success: true,
      token,
      user: { ...user._doc, password: undefined }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;
