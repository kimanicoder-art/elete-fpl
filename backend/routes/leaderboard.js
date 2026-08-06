const express = require('express');
const axios = require('axios');
const User = require('../models/User');
const Settings = require('../models/Settings');
const router = express.Router();

// Get gameweek leaderboard
router.get('/gameweek/:number', async (req, res) => {
  try {
    const users = await User.find().select('-password');
    const leaderboard = users.map((u, i) => ({
      position: i + 1,
      username: u.username,
      fplTeamName: u.fplTeamName,
      points: u.fplData?.gameweekPoints || 0,
      totalPoints: u.fplData?.totalPoints || 0,
      membershipType: u.membershipType,
      prizePercent: i === 0 ? '45%' : i === 1 ? '27%' : i === 2 ? '18%' : ''
    })).sort((a, b) => b.points - a.points).map((e, i) => ({ ...e, position: i + 1 }));

    res.json({
      success: true,
      gameweek: req.params.number,
      leaderboard,
      participantCount: users.length,
      totalPool: users.length * 100
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Get season leaderboard
router.get('/season', async (req, res) => {
  try {
    const users = await User.find().select('-password');
    const leaderboard = users.map((u, i) => ({
      position: i + 1,
      username: u.username,
      fplTeamName: u.fplTeamName,
      totalPoints: u.fplData?.totalPoints || 0,
      membershipType: u.membershipType
    })).sort((a, b) => b.totalPoints - a.totalPoints).map((e, i) => ({ ...e, position: i + 1 }));

    res.json({ success: true, leaderboard });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Get monthly leaderboard
router.get('/monthly', async (req, res) => {
  try {
    const settings = await Settings.findOne() || await Settings.create({});
    const users = await User.find().select('-password');

    const leaderboard = users.map(u => ({
      username: u.username,
      fplTeamName: u.fplTeamName,
      paid: u.membershipType === 'vip' || u.monthlyPayments.get(settings.currentMonth)
    }));

    const paidCount = leaderboard.filter(u => u.paid).length;

    res.json({
      success: true,
      month: settings.currentMonth,
      paidCount,
      unpaidCount: users.length - paidCount,
      leaderboard
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// FPL Sync - fetch live data from FPL API
router.post('/fpl-sync', async (req, res) => {
  try {
    const settings = await Settings.findOne() || await Settings.create({});
    const leagueId = settings.fplLeagueId || process.env.FPL_LEAGUE_ID || '1200858';

    const response = await axios.get(`https://fantasy.premierleague.com/api/leagues-classic/${leagueId}/standings/`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      timeout: 10000
    });

    const standings = response.data.standings.results;
    let updated = 0;

    for (const entry of standings) {
      const user = await User.findOne({ fplTeamId: entry.entry });
      if (user) {
        user.fplData = {
          totalPoints: entry.total,
          overallRank: entry.rank,
          gameweekPoints: entry.event_total
        };
        await user.save();
        updated++;
      }
    }

    res.json({ success: true, results: { updated, total: standings.length } });
  } catch (error) {
    console.error('FPL Sync Error:', error.message);
    res.status(500).json({ success: false, message: 'FPL sync failed: ' + error.message });
  }
});

module.exports = router;
