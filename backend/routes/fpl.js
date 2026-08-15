const express = require('express');
const axios = require('axios');
const router = express.Router();

// ============================================
// BASE CONFIG
// ============================================
const FPL_API = 'https://fantasy.premierleague.com/api';
const HEADERS = { 'User-Agent': 'Mozilla/5.0 (compatible; EliteFPL/1.0)' };
const TIMEOUT = 10000;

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

// Helper function for API calls
const fetchFPL = async (endpoint) => {
  try {
    const response = await axios.get(`${FPL_API}${endpoint}`, {
      headers: HEADERS,
      timeout: TIMEOUT
    });
    return response.data;
  } catch (error) {
    console.error(`FPL API Error (${endpoint}):`, error.message);
    throw error;
  }
};

// ============================================
// 1. GET CURRENT GAMEWEEK
// ============================================
router.get('/current-gameweek', async (req, res) => {
  try {
    const data = await fetchFPL('/bootstrap-static/');
    
    const currentEvent = data.events.find(e => e.is_current) || 
                         data.events.find(e => e.is_next) || 
                         data.events[0];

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
    res.status(500).json({ 
      success: false, 
      message: 'Failed to fetch gameweek data'
    });
  }
});

// ============================================
// 2. GET USER SUMMARY (FPL TEAM DATA)
// Used by register.html for auto-fill verification
// ============================================
router.get('/user-summary/:teamId', async (req, res) => {
  try {
    const { teamId } = req.params;
    const cacheKey = `fpl-user-${teamId}`;
    
    // Check cache
    const cached = getCached(cacheKey);
    if (cached) return res.json({ success: true, data: cached });

    const data = await fetchFPL(`/entry/${teamId}/`);

    if (!data || !data.name) {
      return res.status(404).json({ success: false, message: 'FPL team not found' });
    }

    const result = {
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

    // Cache it
    setCached(cacheKey, result);

    res.json({ success: true, data: result });

  } catch (error) {
    console.error('User summary error:', error.message);
    res.status(500).json({ success: false, message: 'Failed to verify FPL team' });
  }
});

// ============================================
// 3. GET LEAGUE STANDINGS (LEADERBOARD)
// ============================================
router.get('/leaderboard', async (req, res) => {
  try {
    const leagueId = req.query.leagueId || 632579;  // ✅ FIXED: was 1200858
    const page = req.query.page || 1;
    
    const data = await fetchFPL(`/leagues-classic/${leagueId}/standings/?page=${page}`);
    
    if (!data || !data.standings) {
      return res.status(404).json({ 
        success: false, 
        message: 'League not found' 
      });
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
    res.status(500).json({ 
      success: false, 
      message: 'Failed to fetch leaderboard'
    });
  }
});

// ============================================
// 4. GET TEAM DATA (DETAILED)
// ============================================
router.get('/team/:teamId', async (req, res) => {
  try {
    const { teamId } = req.params;
    const data = await fetchFPL(`/entry/${teamId}/`);
    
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
    res.status(500).json({ 
      success: false, 
      message: 'Failed to fetch team data'
    });
  }
});

// ============================================
// 5. GET TEAM PICKS FOR A GAMEWEEK
// ============================================
router.get('/team/:teamId/gameweek/:gw', async (req, res) => {
  try {
    const { teamId, gw } = req.params;
    const data = await fetchFPL(`/entry/${teamId}/event/${gw}/picks/`);
    
    // Get player details from bootstrap
    const bootstrap = await fetchFPL('/bootstrap-static/');
    const players = bootstrap.elements || [];
    
    const picks = data.picks?.map(pick => {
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
      totalPoints: data.entry_history?.points || 0,
      totalTransfers: data.entry_history?.event_transfers || 0,
      benchPoints: data.entry_history?.points_on_bench || 0,
      picks,
      activeChip: data.active_chip || null
    });
  } catch (error) {
    console.error('Team picks error:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Failed to fetch team picks'
    });
  }
});

// ============================================
// 6. GET TEAM HISTORY
// ============================================
router.get('/team/:teamId/history', async (req, res) => {
  try {
    const { teamId } = req.params;
    const data = await fetchFPL(`/entry/${teamId}/history/`);
    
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
    res.status(500).json({ 
      success: false, 
      message: 'Failed to fetch team history'
    });
  }
});

// ============================================
// 7. GET BOOTSTRAP DATA (ALL PLAYERS, TEAMS, ETC)
// ============================================
router.get('/bootstrap', async (req, res) => {
  try {
    const data = await fetchFPL('/bootstrap-static/');
    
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
    res.status(500).json({ 
      success: false, 
      message: 'Failed to fetch bootstrap data'
    });
  }
});

// ============================================
// 8. GET PLAYER DETAILS
// ============================================
router.get('/player/:playerId', async (req, res) => {
  try {
    const { playerId } = req.params;
    const data = await fetchFPL(`/element-summary/${playerId}/`);
    
    res.json({
      success: true,
      player: {
        id: playerId,
        history: data.history || [],
        fixtures: data.fixtures || []
      }
    });
  } catch (error) {
    console.error('Player error:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Failed to fetch player data'
    });
  }
});

// ============================================
// 9. GET TEAM STATS (SUMMARY)
// ============================================
router.get('/team-stats/:teamId', async (req, res) => {
  try {
    const { teamId } = req.params;
    const entryData = await fetchFPL(`/entry/${teamId}/`);
    
    // Get current gameweek
    const bootstrap = await fetchFPL('/bootstrap-static/');
    const currentEvent = bootstrap.events.find(e => e.is_current) || bootstrap.events[0];
    
    // Get gameweek picks
    let gameweekData = null;
    if (currentEvent) {
      try {
        const picksData = await fetchFPL(`/entry/${teamId}/event/${currentEvent.id}/picks/`);
        gameweekData = picksData;
      } catch (e) {
        // No picks yet for this gameweek
      }
    }

    const totalPoints = entryData.summary_overall_points || 0;
    const gameweekPoints = entryData.summary_event_points || 0;
    const overallRank = entryData.summary_overall_rank || 0;
    const teamValue = (entryData.team_value || 0) / 10;
    const bank = (entryData.bank || 0) / 10;
    const transfers = entryData.total_transfers || 0;

    res.json({
      success: true,
      stats: {
        totalPoints,
        gameweekPoints,
        overallRank,
        teamValue,
        bank,
        transfers,
        gameweekTransfers: gameweekData?.entry_history?.event_transfers || 0
      },
      currentGameweek: currentEvent?.id || 1,
      hasPicks: !!gameweekData
    });
  } catch (error) {
    console.error('Team stats error:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Failed to fetch team stats'
    });
  }
});

// ============================================
// 10. SYNC FPL DATA
// ============================================
router.post('/sync', async (req, res) => {
  try {
    const leagueId = req.body.leagueId || 632579;  // ✅ FIXED: was 1200858
    const data = await fetchFPL(`/leagues-classic/${leagueId}/standings/`);
    
    const standings = data.standings?.results || [];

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
    res.status(500).json({ 
      success: false, 
      message: 'Failed to sync FPL data'
    });
  }
});

module.exports = router;