// Manager of the Month: weekly snapshots of finished gameweeks and the monthly tally.
const axios = require('axios');
const User = require('../models/User');
const GameweekResult = require('../models/GameweekResult');

const FPL_BASE = 'https://fantasy.premierleague.com/api';
const FPL_HEADERS = { 'User-Agent': 'Mozilla/5.0' };
const KENYA_OFFSET_MS = 3 * 60 * 60 * 1000;
<<<<<<< ours
=======
// Manager of the Month starts in this month (YYYY-MM), set by the admin (MotmConfig).
// Earlier gameweeks are never saved or counted.
const MotmConfig = require('../models/MotmConfig');
const DEFAULT_START_MONTH = '2026-12';
async function getStartMonth() {
    const c = await MotmConfig.findOne();
    return c && /^\d{4}-\d{2}$/.test(c.startMonth || '') ? c.startMonth : DEFAULT_START_MONTH;
}
async function setStartMonth(month) {
    await MotmConfig.findOneAndUpdate({}, { startMonth: month }, { upsert: true, new: true });
    return month;
}

>>>>>>> theirs
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// YYYY-MM of a date in Kenya time (a Saturday 1:30 AM deadline on the 1st counts for that month)
function monthOf(date) {
    const d = new Date(new Date(date).getTime() + KENYA_OFFSET_MS);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

const SEASON_MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

// 'december' (Settings.currentMonth) -> '2026-12'. Aug-Dec are the season's first year, Jan-May the second.
function monthNameToKey(name, now = new Date()) {
    if (/^\d{4}-\d{2}$/.test(name || '')) return name;
    const idx = SEASON_MONTH_NAMES.indexOf(String(name || '').toLowerCase());
    if (idx === -1) return monthOf(now);
    const nowKenya = new Date(now.getTime() + KENYA_OFFSET_MS);
    const seasonStartYear = nowKenya.getUTCMonth() >= 6 ? nowKenya.getUTCFullYear() : nowKenya.getUTCFullYear() - 1;
    const year = idx >= 6 ? seasonStartYear : seasonStartYear + 1;
    return `${year}-${String(idx + 1).padStart(2, '0')}`;
}

async function fetchBootstrapEvents() {
    const { data } = await axios.get(`${FPL_BASE}/bootstrap-static/`, { headers: FPL_HEADERS, timeout: 15000 });
    return data.events || [];
}

async function fetchEvents() {
    // /events/ is lighter but not always available; fall back to bootstrap-static
    try {
        const { data } = await axios.get(`${FPL_BASE}/events/`, { headers: FPL_HEADERS, timeout: 15000 });
        if (Array.isArray(data)) return data;
    } catch (e) { /* fall through */ }
    return fetchBootstrapEvents();
}

async function fetchHistory(fplTeamId) {
    const { data } = await axios.get(`${FPL_BASE}/entry/${encodeURIComponent(fplTeamId)}/history/`, { headers: FPL_HEADERS, timeout: 15000 });
    return data.current || [];
}

// Rank by points, highest first. Equal points share a rank (1, 1, 3). Name breaks display order only.
function rankStandings(rows) {
    const sorted = rows.slice().sort((a, b) => b.gwPoints - a.gwPoints || a.name.localeCompare(b.name));
    let lastPoints = null, lastRank = 0;
    return sorted.map((r, i) => {
        const rank = r.gwPoints === lastPoints ? lastRank : i + 1;
        lastPoints = r.gwPoints; lastRank = rank;
        return { ...r, rank };
    });
}

// Registered members with a valid FPL team id
async function registeredTeams() {
    const users = await User.find({ isAdmin: { $ne: true }, fplTeamId: { $exists: true, $ne: '' } })
        .select('firstName lastName fplTeamId fplTeamName');
    return users.filter(u => /^\d+$/.test(String(u.fplTeamId)));
}

/**
 * Save GameweekResult snapshots for finished gameweeks.
 * Points come from each member's FPL history (net of transfer hits), so any finished week can be
 * rebuilt, not only the latest one.
 * options.gameweeks: which finished GWs to save ('missing' | 'latest' | 'all'), default 'missing'
 * options.delayMs: pause between FPL calls (backfill uses 300); options.concurrency: parallel calls
 */
async function snapshotGameweeks({ gameweeks = 'missing', delayMs = 0, concurrency = 5, log = () => {} } = {}) {
    const events = await fetchEvents();
<<<<<<< ours
    const finished = events.filter(e => e.finished === true).sort((a, b) => a.id - b.id);
    if (!finished.length) return { saved: [], reason: 'No finished gameweeks yet' };
=======
    const MOTM_START_MONTH = await getStartMonth();
    const finished = events
        .filter(e => e.finished === true && monthOf(e.deadline_time) >= MOTM_START_MONTH)
        .sort((a, b) => a.id - b.id);
    if (!finished.length) return { saved: [], reason: `No finished gameweeks since ${MOTM_START_MONTH} yet` };
>>>>>>> theirs

    let targets;
    if (gameweeks === 'all') targets = finished;
    else if (gameweeks === 'latest') targets = [finished[finished.length - 1]];
    else {
        const have = new Set((await GameweekResult.find({}, 'gameweek')).map(r => r.gameweek));
        const latest = finished[finished.length - 1];
        targets = finished.filter(e => !have.has(e.id));
        // Always refresh the latest finished week once more (FPL corrects points after bonus is added)
        if (!targets.some(e => e.id === latest.id)) targets.push(latest);
    }
    if (!targets.length) return { saved: [] };

    const teams = await registeredTeams();
    const histories = new Map();
    for (let i = 0; i < teams.length; i += concurrency) {
        const batch = teams.slice(i, i + concurrency);
        await Promise.all(batch.map(async (u) => {
            try {
                histories.set(String(u.fplTeamId), await fetchHistory(u.fplTeamId));
            } catch (e) {
                log(`History failed for team ${u.fplTeamId}: ${e.message}`);
            }
        }));
        if (delayMs) await sleep(delayMs);
    }

    const saved = [];
    for (const ev of targets) {
        const rows = [];
        for (const u of teams) {
            const h = histories.get(String(u.fplTeamId));
            if (!h) continue;
            const week = h.find(x => x.event === ev.id);
            if (!week) continue;   // joined FPL after this gameweek
            rows.push({
                fplTeamId: String(u.fplTeamId),
                name: `${u.firstName} ${u.lastName}`.trim() || u.fplTeamName,
                gwPoints: (week.points || 0) - (week.event_transfers_cost || 0)
            });
        }
        if (!rows.length) continue;
        await GameweekResult.findOneAndUpdate(
            { gameweek: ev.id },
            { gameweek: ev.id, month: monthOf(ev.deadline_time), deadline: new Date(ev.deadline_time), standings: rankStandings(rows), syncedAt: new Date() },
            { upsert: true, new: true, setDefaultsOnInsert: true }
        );
        saved.push(ev.id);
        log(`Saved GW ${ev.id} (${monthOf(ev.deadline_time)}): ${rows.length} managers`);
    }
    return { saved };
}

// Called when the MotM card loads: snapshot new finished weeks at most every 10 minutes per server
let lastAutoSnapshot = 0;
async function ensureRecentSnapshots() {
    if (Date.now() - lastAutoSnapshot < 10 * 60 * 1000) return;
    lastAutoSnapshot = Date.now();
    try {
        const events = await fetchEvents();
<<<<<<< ours
        const finished = events.filter(e => e.finished === true);
=======
        const MOTM_START_MONTH = await getStartMonth();
        const finished = events.filter(e => e.finished === true && monthOf(e.deadline_time) >= MOTM_START_MONTH);
>>>>>>> theirs
        if (!finished.length) return;
        const latest = Math.max(...finished.map(e => e.id));
        if (await GameweekResult.exists({ gameweek: latest })) return;
        await snapshotGameweeks({ gameweeks: 'missing' });
    } catch (e) {
        console.error('MotM auto-snapshot failed:', e.message);
    }
}

// Tally one month: top-3 finishes, wins and total points per manager
async function monthTally(month) {
<<<<<<< ours
    const results = await GameweekResult.find({ month }).sort({ gameweek: 1 });
=======
    // Months before the start month are not part of Manager of the Month
    const results = month < await getStartMonth() ? [] : await GameweekResult.find({ month }).sort({ gameweek: 1 });
>>>>>>> theirs
    const byTeam = new Map();
    for (const r of results) {
        for (const s of r.standings) {
            const t = byTeam.get(s.fplTeamId) || { fplTeamId: s.fplTeamId, name: s.name, top3: 0, firsts: 0, totalGwPoints: 0, gameweeks: 0 };
            t.name = s.name;
            if (s.rank <= 3) t.top3++;
            if (s.rank === 1) t.firsts++;
            t.totalGwPoints += s.gwPoints || 0;
            t.gameweeks++;
            byTeam.set(s.fplTeamId, t);
        }
    }
    const ranked = [...byTeam.values()].sort((a, b) =>
        b.top3 - a.top3 || b.totalGwPoints - a.totalGwPoints || b.firsts - a.firsts || a.name.localeCompare(b.name));
    const top = ranked[0];
    // Managers equal on all three numbers share the title (name only orders them)
    const winners = top ? ranked.filter(t => t.top3 === top.top3 && t.totalGwPoints === top.totalGwPoints && t.firsts === top.firsts) : [];
    return {
        month,
        gameweeks: results.map(r => r.gameweek),
        winner: top || null,
        winners,
        tie: winners.length > 1,
        finished: month < monthOf(new Date()),
        tally: ranked
    };
}

async function seasonWinners() {
<<<<<<< ours
    const months = (await GameweekResult.distinct('month')).sort();
=======
    const MOTM_START_MONTH = await getStartMonth();
    const months = (await GameweekResult.distinct('month')).filter(m => m >= MOTM_START_MONTH).sort();
>>>>>>> theirs
    const out = [];
    for (const month of months) {
        const t = await monthTally(month);
        out.push({ month, winner: t.winner, winners: t.winners, tie: t.tie, finished: t.finished, gameweeks: t.gameweeks });
    }
    return out;
}

<<<<<<< ours
module.exports = { monthOf, monthNameToKey, rankStandings, snapshotGameweeks, ensureRecentSnapshots, monthTally, seasonWinners };
=======
module.exports = { getStartMonth, setStartMonth, monthOf, monthNameToKey, rankStandings, snapshotGameweeks, ensureRecentSnapshots, monthTally, seasonWinners };
>>>>>>> theirs
