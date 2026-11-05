const express = require('express');
const axios = require('axios');
const User = require('../models/User');
const Settings = require('../models/Settings');
const { auth, adminOnly } = require('../middleware/auth');
const router = express.Router();

const PUBLIC_FIELDS = 'firstName lastName fplTeamName fplData vipActive monthlyPaidMonths';

const membershipType = (u) => (u.vipActive ? 'vip' : 'standard');
const members = () => User.find({ isAdmin: { $ne: true } }).select(PUBLIC_FIELDS);

// Get gameweek leaderboard
router.get('/gameweek/:number', async (req, res) => {
  try {
    const users = await members();
    const leaderboard = users.map(u => ({
      username: u.username,
      fplTeamName: u.fplTeamName,
      points: u.fplData?.gameweekPoints || 0,
      totalPoints: u.fplData?.totalPoints || 0,
      membershipType: membershipType(u)
    }))
      .sort((a, b) => b.points - a.points)
      .map((e, i) => ({ ...e, position: i + 1, prizePercent: i === 0 ? '45%' : i === 1 ? '27%' : i === 2 ? '18%' : '' }));

    res.json({
      success: true,
      gameweek: req.params.number,
      leaderboard,
      participantCount: users.length,
      totalPool: users.length * 100
    });
  } catch (error) {
    console.error('GW leaderboard error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Get season leaderboard
router.get('/season', async (req, res) => {
  try {
    const users = await members();
    const leaderboard = users.map(u => ({
      username: u.username,
      fplTeamName: u.fplTeamName,
      totalPoints: u.fplData?.totalPoints || 0,
      membershipType: membershipType(u)
    })).sort((a, b) => b.totalPoints - a.totalPoints).map((e, i) => ({ ...e, position: i + 1 }));

    res.json({ success: true, leaderboard });
  } catch (error) {
    console.error('Season leaderboard error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Get monthly leaderboard
router.get('/monthly', async (req, res) => {
  try {
    const settings = await Settings.findOne() || await Settings.create({});
    const users = await members();

    const leaderboard = users.map(u => ({
      username: u.username,
      fplTeamName: u.fplTeamName,
      paid: u.vipActive || !!(u.monthlyPaidMonths && u.monthlyPaidMonths.get(settings.currentMonth))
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
    console.error('Monthly leaderboard error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// FPL Sync - fetch live data from FPL API and store points on each member (admin only)
router.post('/fpl-sync', auth, adminOnly, async (req, res) => {
  try {
    const settings = await Settings.findOne() || await Settings.create({});
    const leagueId = settings.fplLeagueId || process.env.FPL_LEAGUE_ID || '1200858';

    const response = await axios.get(`https://fantasy.premierleague.com/api/leagues-classic/${encodeURIComponent(leagueId)}/standings/`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      timeout: 10000
    });

    const standings = response.data.standings.results;
    let updated = 0;

    for (const entry of standings) {
      const user = await User.findOne({ fplTeamId: String(entry.entry) });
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
    res.status(500).json({ success: false, message: 'FPL sync failed' });
  }
});

module.exports = router;
