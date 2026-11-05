const express = require('express');
const axios = require('axios');
const { auth, adminOnly } = require('../middleware/auth');
const router = express.Router();

// ============================================
// BASE CONFIG
// ============================================
const FPL_API = 'https://fantasy.premierleague.com/api';
const HEADERS = { 'User-Agent': 'Mozilla/5.0 (compatible; EliteFPL/1.0)' };
const TIMEOUT = 8000;

// ✅ In-memory cache (5 minutes)
const cache = new Map();
const CACHE_TTL = 5 * 60 * 1000;

function getCached(key) {
    if (cache.has(key)) {
        const { data, time } = cache.get(key);
        if (Date.now() - time < CACHE_TTL) return data;
    }
    return null;
}

function setCached(key, data) {
    cache.set(key, { data, time: Date.now() });
}

// Only allow plain numbers in IDs that are put into FPL API URLs
['teamId', 'gw', 'playerId'].forEach(name => {
  router.param(name, (req, res, next, value) => {
    if (!/^\d{1,10}$/.test(value)) {
      return res.status(400).json({ success: false, message: `Invalid ${name}` });
    }
    next();
  });
});

// ✅ FIXED: fetchFPL no longer throws — returns { data, error } instead
const fetchFPL = async (endpoint) => {
  try {
    const response = await axios.get(`${FPL_API}${endpoint}`, {
      headers: HEADERS,
      timeout: TIMEOUT
    });
    return { data: response.data, error: null };
  } catch (error) {
    console.error(`FPL API Error (${endpoint}):`, error.message);
    return { data: null, error: error.message };
  }
};

// ============================================
// 1. GET CURRENT GAMEWEEK
// ============================================
router.get('/current-gameweek', async (req, res) => {
  try {
    const result = await fetchFPL('/bootstrap-static/');
    if (result.error) {
      return res.status(503).json({ success: false, message: 'FPL API unavailable' });
    }

    const currentEvent = result.data.events.find(e => e.is_current) ||
                         result.data.events.find(e => e.is_next) ||
                         result.data.events[0];

    res.json({
      success: true,
      currentGameweek: currentEvent?.id || 1,
      deadline: currentEvent?.deadline_time,
      finished: currentEvent?.finished || false,
      averageScore: currentEvent?.average_score || 0,
      highestScore: currentEvent?.highest_score || 0
    });
  } catch (error) {
    console.error('Gameweek error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ============================================
// 2. GET USER SUMMARY (FPL TEAM DATA)
// Used by register.html for auto-fill verification
// ============================================
router.get('/user-summary/:teamId', async (req, res) => {
  try {
    const { teamId } = req.params;

    if (!teamId || isNaN(teamId)) {
      return res.status(400).json({ success: false, message: 'Valid team ID required' });
    }

    const cacheKey = `fpl-user-${teamId}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json({ success: true, data: cached, cached: true });

    const result = await fetchFPL(`/entry/${teamId}/`);

    // ✅ FIXED: If FPL API fails (blocked IP, timeout, etc), return 503 with manual fallback message
    if (result.error) {
      return res.status(503).json({
        success: false,
        message: 'FPL verification unavailable from cloud host. Please enter your team name and manager name manually.',
        error: result.error
      });
    }

    const data = result.data;

    if (!data || !data.name) {
      return res.status(404).json({ success: false, message: 'FPL team not found' });
    }

    const payload = {
      id: data.id,
      name: data.name,
      player_first_name: data.player_first_name,
      player_last_name: data.player_last_name,
      manager_name: `${data.player_first_name || ''} ${data.player_last_name || ''}`.trim(),
      overallPoints: data.summary_overall_points || 0,
      overallRank: data.summary_overall_rank || 0,
      gameweekPoints: data.summary_event_points || 0,
      teamValue: (data.team_value || 0) / 10,
      bank: (data.bank || 0) / 10,
      transfers: data.total_transfers || 0
    };

    setCached(cacheKey, payload);
    res.json({ success: true, data: payload });

  } catch (error) {
    console.error('User summary error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ============================================
// 3. GET LEAGUE STANDINGS (LEADERBOARD)
// ============================================
router.get('/leaderboard', async (req, res) => {
  try {
    const leagueId = parseInt(req.query.leagueId) || 632579;
    const page = parseInt(req.query.page) || 1;

    const result = await fetchFPL(`/leagues-classic/${leagueId}/standings/?page=${page}`);
    if (result.error) {
      return res.status(503).json({ success: false, message: 'FPL API unavailable' });
    }

    const data = result.data;
    if (!data || !data.standings) {
      return res.status(404).json({ success: false, message: 'League not found' });
    }

    const standings = data.standings.results || [];

    res.json({
      success: true,
      leagueId,
      league: data.league || { name: 'Elite FPL League' },
      totalTeams: data.standings.total || standings.length,
      standings: standings.map((p, index) => ({
        rank: index + 1,
        entry: p.entry,
        teamId: p.entry,
        teamName: p.entry_name || p.player_name || 'Unknown',
        playerName: p.player_name || 'Unknown',
        entry_name: p.entry_name,
        totalPoints: p.total || 0,
        gameweekPoints: p.event_total || 0,
        event_total: p.event_total || 0,
        total: p.total || 0,
        rankChange: p.rank_sort || 0
      }))
    });
  } catch (error) {
    console.error('Leaderboard error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ============================================
// 4. GET TEAM DATA (DETAILED)
// ============================================
router.get('/team/:teamId', async (req, res) => {
  try {
    const { teamId } = req.params;
    const result = await fetchFPL(`/entry/${teamId}/`);
    if (result.error) {
      return res.status(503).json({ success: false, message: 'FPL API unavailable' });
    }

    const data = result.data;
    res.json({
      success: true,
      team: {
        id: data.id,
        name: data.name,
        playerFirstName: data.player_first_name,
        playerLastName: data.player_last_name,
        joined: data.joined_time,
        overallPoints: data.summary_overall_points || 0,
        overallRank: data.summary_overall_rank || 0,
        gameweekPoints: data.summary_event_points || 0,
        favouriteTeam: data.favourite_team,
        teamValue: (data.team_value || 0) / 10,
        bank: (data.bank || 0) / 10,
        totalTransfers: data.total_transfers || 0
      }
    });
  } catch (error) {
    console.error('Team error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ============================================
// 5. GET TEAM PICKS FOR A GAMEWEEK
// ============================================
router.get('/team/:teamId/gameweek/:gw', async (req, res) => {
  try {
    const { teamId, gw } = req.params;

    const picksResult = await fetchFPL(`/entry/${teamId}/event/${gw}/picks/`);
    if (picksResult.error) {
      return res.status(503).json({ success: false, message: 'FPL API unavailable' });
    }

    const bootstrapResult = await fetchFPL('/bootstrap-static/');
    const players = bootstrapResult.data?.elements || [];

    const picks = picksResult.data.picks?.map(pick => {
      const player = players.find(p => p.id === pick.element);
      return {
        elementId: pick.element,
        position: pick.position,
        multiplier: pick.multiplier,
        isCaptain: pick.is_captain || false,
        isViceCaptain: pick.is_vice_captain || false,
        points: pick.points || 0,
        playerName: player ? `${player.web_name}` : 'Unknown',
        team: player ? player.team : null,
        positionType: player ? player.element_type : null
      };
    }) || [];

    res.json({
      success: true,
      gameweek: gw,
      teamId,
      totalPoints: picksResult.data.entry_history?.points || 0,
      totalTransfers: picksResult.data.entry_history?.event_transfers || 0,
      benchPoints: picksResult.data.entry_history?.points_on_bench || 0,
      picks,
      activeChip: picksResult.data.active_chip || null
    });
  } catch (error) {
    console.error('Team picks error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ============================================
// 6. GET TEAM HISTORY
// ============================================
router.get('/team/:teamId/history', async (req, res) => {
  try {
    const { teamId } = req.params;
    const result = await fetchFPL(`/entry/${teamId}/history/`);
    if (result.error) {
      return res.status(503).json({ success: false, message: 'FPL API unavailable' });
    }

    const data = result.data;
    const history = data.history?.map(h => ({
      gameweek: h.event,
      points: h.points,
      totalPoints: h.total_points,
      rank: h.rank,
      overallRank: h.overall_rank,
      bank: h.bank,
      teamValue: h.value,
      transfers: h.event_transfers
    })) || [];

    res.json({
      success: true,
      teamId,
      history,
      seasonHistory: data.season_history || [],
      chips: data.chips || []
    });
  } catch (error) {
    console.error('Team history error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ============================================
// 7. GET BOOTSTRAP DATA
// ============================================
router.get('/bootstrap', async (req, res) => {
  try {
    const result = await fetchFPL('/bootstrap-static/');
    if (result.error) {
      return res.status(503).json({ success: false, message: 'FPL API unavailable' });
    }

    const data = result.data;
    res.json({
      success: true,
      gameweeks: data.events?.map(e => ({
        id: e.id,
        deadline: e.deadline_time,
        isCurrent: e.is_current || false,
        isNext: e.is_next || false,
        finished: e.finished || false,
        averageScore: e.average_score || 0,
        highestScore: e.highest_score || 0
      })) || [],
      teams: data.teams?.map(t => ({
        id: t.id,
        name: t.name,
        shortName: t.short_name,
        strength: t.strength || 0
      })) || [],
      totalPlayers: data.elements?.length || 0
    });
  } catch (error) {
    console.error('Bootstrap error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ============================================
// 8. GET PLAYER DETAILS
// ============================================
router.get('/player/:playerId', async (req, res) => {
  try {
    const { playerId } = req.params;
    const result = await fetchFPL(`/element-summary/${playerId}/`);
    if (result.error) {
      return res.status(503).json({ success: false, message: 'FPL API unavailable' });
    }

    res.json({
      success: true,
      player: {
        id: playerId,
        history: result.data.history || [],
        fixtures: result.data.fixtures || []
      }
    });
  } catch (error) {
    console.error('Player error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ============================================
// 9. GET TEAM STATS (SUMMARY)
// ============================================
router.get('/team-stats/:teamId', async (req, res) => {
  try {
    const { teamId } = req.params;
    const entryResult = await fetchFPL(`/entry/${teamId}/`);
    if (entryResult.error) {
      return res.status(503).json({ success: false, message: 'FPL API unavailable' });
    }

    const bootstrapResult = await fetchFPL('/bootstrap-static/');
    const currentEvent = bootstrapResult.data?.events?.find(e => e.is_current) || bootstrapResult.data?.events?.[0];

    let gameweekData = null;
    if (currentEvent) {
      const picksResult = await fetchFPL(`/entry/${teamId}/event/${currentEvent.id}/picks/`);
      if (!picksResult.error) gameweekData = picksResult.data;
    }

    const data = entryResult.data;
    res.json({
      success: true,
      stats: {
        totalPoints: data.summary_overall_points || 0,
        gameweekPoints: data.summary_event_points || 0,
        overallRank: data.summary_overall_rank || 0,
        teamValue: (data.team_value || 0) / 10,
        bank: (data.bank || 0) / 10,
        transfers: data.total_transfers || 0,
        gameweekTransfers: gameweekData?.entry_history?.event_transfers || 0
      },
      currentGameweek: currentEvent?.id || 1,
      hasPicks: !!gameweekData
    });
  } catch (error) {
    console.error('Team stats error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ============================================
// 10. SYNC FPL DATA
// ============================================
router.post('/sync', auth, adminOnly, async (req, res) => {
  try {
    const leagueId = parseInt(req.body.leagueId) || 632579;
    const result = await fetchFPL(`/leagues-classic/${leagueId}/standings/`);
    if (result.error) {
      return res.status(503).json({ success: false, message: 'FPL API unavailable' });
    }

    const standings = result.data.standings?.results || [];

    res.json({
      success: true,
      message: 'FPL data synced successfully',
      data: {
        totalTeams: standings.length,
        syncedAt: new Date().toISOString()
      }
    });
  } catch (error) {
    console.error('FPL Sync error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

module.exports = router;