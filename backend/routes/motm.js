// Manager of the Month routes. Mounted in routes/leaderboard.js: router.use('/motm', require('./motm'))
// so the URLs are /api/leaderboard/motm and /api/leaderboard/motm/season.
const express = require('express');
const Settings = require('../models/Settings');
const { monthOf, monthNameToKey, ensureRecentSnapshots, monthTally, seasonWinners } = require('../services/motm');
const router = express.Router();

// GET /api/leaderboard/motm?month=YYYY-MM  (default: the current month)
router.get('/', async (req, res) => {
    try {
        await ensureRecentSnapshots();
        let month = typeof req.query.month === 'string' ? req.query.month : '';
        if (!/^\d{4}-\d{2}$/.test(month)) {
            const settings = await Settings.findOne();
            month = settings && settings.currentMonth ? monthNameToKey(settings.currentMonth) : monthOf(new Date());
        }
        const t = await monthTally(month);
        res.json({ success: true, ...t });
    } catch (error) {
        console.error('MotM error:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// GET /api/leaderboard/motm/season -> [{ month, winner }]
router.get('/season', async (req, res) => {
    try {
        await ensureRecentSnapshots();
        res.json({ success: true, months: await seasonWinners() });
    } catch (error) {
        console.error('MotM season error:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

module.exports = router;
