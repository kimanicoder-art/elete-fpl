const express = require('express');
const axios = require('axios');
const mongoose = require('mongoose');
const { auth, adminOnly } = require('../middleware/auth');
const FplCache = require('../models/FplCache');
const User = require('../models/User');
const router = express.Router();

// ============================================
// BASE CONFIG
// ============================================
const FPL_API = 'https://fantasy.premierleague.com/api';
const HEADERS = { 'User-Agent': 'Mozilla/5.0 (compatible; EliteFPL/1.0)' };
const TIMEOUT = 8000;
// Our league. Only this league is served, so nobody can fill the cache with other leagues.
const LEAGUE_ID = parseInt(process.env.FPL_LEAGUE_ID) || 632579;

// Cache: every FPL response is kept for 5 minutes, first in memory and then
// in MongoDB (shared by all Vercel instances). The frontend only ever calls
// our backend, so FPL is hit at most once per 5 minutes per endpoint.
const cache = new Map();
const CACHE_TTL = 5 * 60 * 1000;
// bootstrap-static is ~2 MB, too big to copy into MongoDB on every refresh
const MEMORY_ONLY = (endpoint) => endpoint.startsWith('/bootstrap-static');

function getCached(key, maxAge = CACHE_TTL) {
    if (cache.has(key)) {
        const { data, time } = cache.get(key);
        if (Date.now() - time < maxAge) return data;
    }
    return null;
}

function setCached(key, data, time = Date.now()) {
    cache.set(key, { data, time });
}

const dbReady = () => mongoose.connection.readyState === 1;

async function readDbCache(key) {
    if (!dbReady()) return null;
    try {
        return await FplCache.findOne({ key }).lean();
    } catch (e) {
        console.error('FPL cache read error:', e.message);
        return null;
    }
}

async function writeDbCache(key, data) {
    if (!dbReady()) return;
    try {
        await FplCache.updateOne({ key }, { $set: { data, fetchedAt: new Date() } }, { upsert: true });
    } catch (e) {
        console.error('FPL cache write error:', e.message);
    }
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

// fetchFPL never throws — returns { data, error }.
// Order: fresh memory cache -> fresh MongoDB cache -> FPL API -> last saved copy (stale).
const fetchFPL = async (endpoint) => {
  const fresh = getCached(endpoint);
  if (fresh) return { data: fresh, error: null, cached: true };

  const persist = !MEMORY_ONLY(endpoint);
  const saved = persist ? await readDbCache(endpoint) : null;
  if (saved && Date.now() - new Date(saved.fetchedAt).getTime() < CACHE_TTL) {
    setCached(endpoint, saved.data, new Date(saved.fetchedAt).getTime());
    return { data: saved.data, error: null, cached: true };
  }

  try {
    const response = await axios.get(`${FPL_API}${endpoint}`, {
      headers: HEADERS,
      timeout: TIMEOUT
    });
    setCached(endpoint, response.data);
    if (persist) await writeDbCache(endpoint, response.data);
    return { data: response.data, error: null };
  } catch (error) {
    console.error(`FPL API Error (${endpoint}):`, error.message);
    // FPL is down or blocked: serve the last good copy rather than nothing
    const stale = cache.get(endpoint)?.data || saved?.data;
    if (stale) return { data: stale, error: null, stale: true };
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
    const leagueId = LEAGUE_ID;
    const page = Math.min(Math.max(parseInt(req.query.page) || 1, 1), 20);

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
// 10. SYNC FPL DATA (admin) — fetches the league fresh and saves each
// member's points on their profile (used by /api/leaderboard/*)
// ============================================
router.post('/sync', auth, adminOnly, async (req, res) => {
  try {
    const leagueId = LEAGUE_ID;
    const standings = [];

    // Fetch every page of the league, skipping the cache so the data is new
    for (let page = 1; page <= 20; page++) {
      const endpoint = `/leagues-classic/${leagueId}/standings/?page=${page}`;
      cache.delete(endpoint);
      if (dbReady()) await FplCache.deleteOne({ key: endpoint }).catch(() => {});
      const result = await fetchFPL(endpoint);
      if (result.error || result.stale) {
        if (page === 1) return res.status(503).json({ success: false, message: 'FPL API unavailable' });
        break;
      }
      standings.push(...(result.data.standings?.results || []));
      if (!result.data.standings?.has_next) break;
    }

    let updated = 0;
    for (const entry of standings) {
      const r = await User.updateOne(
        { fplTeamId: String(entry.entry) },
        { $set: { fplData: { totalPoints: entry.total || 0, overallRank: entry.rank, gameweekPoints: entry.event_total || 0 } } }
      );
      updated += r.matchedCount;
    }

    // Save this week's results for Manager of the Month (never blocks the sync)
    try { await require('../services/motm').snapshotGameweeks({ gameweeks: 'missing' }); }
    catch (e) { console.error('MotM snapshot failed:', e.message); }

    res.json({
      success: true,
      message: `FPL data synced: ${updated} member(s) updated from ${standings.length} league teams`,
      data: {
        totalTeams: standings.length,
        updated,
        syncedAt: new Date().toISOString()
      }
    });
  } catch (error) {
    console.error('FPL Sync error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

module.exports = router;