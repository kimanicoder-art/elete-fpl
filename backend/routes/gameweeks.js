const express = require('express');
const Gameweek = require('../models/Gameweek');
const Settings = require('../models/Settings');
const router = express.Router();

// Get current gameweek
router.get('/current', async (req, res) => {
  try {
    const settings = await Settings.findOne() || await Settings.create({});
    const gameweek = await Gameweek.findOne({ number: settings.currentGameweek });

    res.json({
      success: true,
      gameweek: gameweek || { number: 1 },
      settings: {
        currentMonth: settings.currentMonth,
        deadline: gameweek?.deadline,
        entriesOpen: gameweek?.entriesOpen
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Get all gameweeks
router.get('/', async (req, res) => {
  try {
    const gameweeks = await Gameweek.find().sort('number');
    res.json({ success: true, gameweeks });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;
