const express = require('express');
const axios = require('axios');
const User = require('../models/User');
const Settings = require('../models/Settings');
const { auth, adminOnly } = require('../middleware/auth'); // ✅ 'auth' is already imported
const { GW_ENTRY_FEE } = require('../config/pricing'); 

const router = express.Router();

// Manager of the Month: /api/leaderboard/motm and /api/leaderboard/motm/season
router.use('/motm', require('./motm'));

// Only return safe, non-sensitive fields to the frontend
const PUBLIC_FIELDS = 'firstName lastName fplTeamName fplData vipActive monthlyPaidMonths';

const membershipType = (u) => (u.vipActive ? 'vip' : 'standard');
const getMembers = () => User.find({ isAdmin: { $ne: true } }).select(PUBLIC_FIELDS);

// ============================================
// 1. GET GAMEWEEK LEADERBOARD (GATED: Auth Required)
// ============================================
router.get('/gameweek/:number', auth, async (req, res) => { // ✅ Added 'auth' here
  try {
    const users = await getMembers();
    
    const leaderboard = users
      .map(u => ({
        name: `${u.firstName} ${u.lastName}`.trim(), 
        fplTeamName: u.fplTeamName,
        points: u.fplData?.gameweekPoints || 0,
        totalPoints: u.fplData?.totalPoints || 0,
        membershipType: membershipType(u)
      }))
      .sort((a, b) => b.points - a.points)
      .map((e, i) => ({ 
        ...e, 
        position: i + 1, 
        prizePercent: i === 0 ? '45%' : i === 1 ? '27%' : i === 2 ? '18%' : '0%' 
      }));

    res.json({
      success: true,
      gameweek: req.params.number,
      leaderboard,
      participantCount: users.length,
      totalPool: users.length * (GW_ENTRY_FEE || 100) 
    });
  } catch (error) {
    console.error('GW leaderboard error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ============================================
// 2. GET SEASON LEADERBOARD (GATED: Auth Required)
// ============================================
router.get('/season', auth, async (req, res) => { // ✅ Added 'auth' here
  try {
    const users = await getMembers();
    
    const leaderboard = users
      .map(u => ({
        name: `${u.firstName} ${u.lastName}`.trim(),
        fplTeamName: u.fplTeamName,
        totalPoints: u.fplData?.totalPoints || 0,
        membershipType: membershipType(u)
      }))
      .sort((a, b) => b.totalPoints - a.totalPoints)
      .map((e, i) => ({ ...e, position: i + 1 }));

    res.json({ success: true, leaderboard });
  } catch (error) {
    console.error('Season leaderboard error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ============================================
// 3. GET MONTHLY LEADERBOARD (GATED: Auth Required)
// ============================================
router.get('/monthly', auth, async (req, res) => { // ✅ Added 'auth' here
  try {
    const settings = await Settings.findOne() || await Settings.create({});
    const users = await getMembers();
    
    const currentMonth = settings.currentMonth || new Date().toISOString().slice(0, 7); 

    const leaderboard = users.map(u => {
      const isPaid = u.vipActive || !!(u.monthlyPaidMonths && u.monthlyPaidMonths.get(currentMonth));
      return {
        name: `${u.firstName} ${u.lastName}`.trim(),
        fplTeamName: u.fplTeamName,
        paid: isPaid
      };
    });

    const paidCount = leaderboard.filter(u => u.paid).length;

    res.json({
      success: true,
      month: currentMonth,
      paidCount,
      unpaidCount: users.length - paidCount,
      leaderboard
    });
  } catch (error) {
    console.error('Monthly leaderboard error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// FPL sync lives in routes/fpl.js (POST /api/fpl/sync, admin only)

module.exports = router;