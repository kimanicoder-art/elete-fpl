// Server-side debt rules. These used to run in the browser, which let members
// edit their own debt. Now the server is the only place debt is added or removed.
const Settings = require('../models/Settings');
const { GW_ENTRY_FEE, VIP_FEE, MAX_GW_DEBT, MAX_MONTH_DEBT, SEASON_MONTHS, monthlyFee } = require('../config/pricing');

async function getSettings() {
    return (await Settings.findOne()) || (await Settings.create({}));
}

const mapGet = (map, key) => {
    if (!map) return false;
    return typeof map.get === 'function' ? !!map.get(String(key)) : !!map[String(key)];
};

const isGameweekPaid = (user, gw) => mapGet(user.gameweekPaid, gw);
const isMonthPaid = (user, month) => mapGet(user.monthlyPaidMonths, month);

function recomputeSuspension(user) {
    const gwDebt = (user.missedGameweeks || []).length;
    const monthDebt = (user.missedMonths || []).length;

    if (gwDebt >= MAX_GW_DEBT || monthDebt >= MAX_MONTH_DEBT) {
        if (!user._manualOverride) {
            user.suspended = true;
            user.restricted = true;
        }
    } else {
        user.suspended = false;
        user.restricted = false;
        if (gwDebt === 0 && monthDebt === 0) user._manualOverride = false;
    }
}

// Adds the current gameweek / month to a member's debt once its deadline has passed unpaid.
// Returns true when the user document changed (caller saves it).
function applyDeadlines(user, settings, now = new Date()) {
    if (user.isAdmin) return false;
    let changed = false;
    const joined = user.createdAt ? new Date(user.createdAt) : new Date(0);

    const gw = Number(settings.currentGameweek);
    const gwDeadline = settings.deadline ? new Date(settings.deadline) : null;
    if (gw && gwDeadline && now > gwDeadline && settings.timerRunning !== false && joined < gwDeadline) {
        const missed = user.missedGameweeks || [];
        const waived = user.waivedGameweeks || [];
        if (!isGameweekPaid(user, gw) && !missed.includes(gw) && !waived.includes(gw)) {
            user.missedGameweeks = [...missed, gw].sort((a, b) => a - b);
            changed = true;
        }
    }

    const month = settings.currentMonth;
    const monthDeadline = settings.monthlyDeadline ? new Date(settings.monthlyDeadline) : null;
    const owesMonth = (m) => {
        const missed = user.missedMonths || [];
        const waived = user.waivedMonths || [];
        if (!isMonthPaid(user, m) && !missed.includes(m) && !waived.includes(m)) {
            user.missedMonths = [...missed, m];
            changed = true;
        }
    };
    if (!user.vipActive) {
        // Every month of the season before the current one that is not paid is debt
        // (e.g. in December: August to November). Months the admin cleared are skipped.
        const currentIdx = SEASON_MONTHS.indexOf(month);
        SEASON_MONTHS.slice(0, Math.max(0, currentIdx)).forEach(owesMonth);
        // The current month becomes debt once its payment deadline passes
        if (month && monthDeadline && now > monthDeadline && joined < monthDeadline) owesMonth(month);
        if (changed) {
            user.missedMonths = [...user.missedMonths].sort((a, b) => SEASON_MONTHS.indexOf(a) - SEASON_MONTHS.indexOf(b));
        }
    }

    if (changed) recomputeSuspension(user);
    return changed;
}

// Debt items a member can pay for. debtType: 'all' | 'gw' | 'monthly'
function debtItems(user, settings, debtType = 'all') {
    const items = [];
    if (debtType === 'all' || debtType === 'gw') {
        (user.missedGameweeks || []).forEach(gw => items.push({ type: 'gameweek', id: gw, amount: GW_ENTRY_FEE }));
    }
    if (debtType === 'all' || debtType === 'monthly') {
        (user.missedMonths || []).forEach(m => items.push({ type: 'monthly', id: m, amount: monthlyFee(settings) }));
    }
    return items;
}

function markGameweekPaid(user, gw) {
    if (!user.gameweekPaid) user.gameweekPaid = new Map();
    user.gameweekPaid.set(String(gw), true);
    user.missedGameweeks = (user.missedGameweeks || []).filter(x => Number(x) !== Number(gw));
}

function markMonthPaid(user, month) {
    if (!user.monthlyPaidMonths) user.monthlyPaidMonths = new Map();
    user.monthlyPaidMonths.set(String(month), true);
    user.missedMonths = (user.missedMonths || []).filter(x => x !== month);
}

// Run the deadline check for every member. Debt is otherwise only added when a member
// opens the site, so this must run before the admin moves to a new gameweek or month
// (otherwise members who did not log in would never be charged for the old one), and
// before the admin looks at the user list (so the debts shown are up to date).
async function settleAllUsers(settings, now = new Date()) {
    const User = require('../models/User');
    const users = await User.find({ isAdmin: { $ne: true } });
    let changed = 0;
    for (const user of users) {
        if (applyDeadlines(user, settings, now)) {
            await user.save();
            changed++;
        }
    }
    return changed;
}

// Season money for one member. Monthly: Ksh 100 x 10 months = 1,000. VIP: 950, fully paid.
function seasonSummary(user, settings) {
    const fee = monthlyFee(settings);
    if (user.vipActive) {
        return { type: 'vip', total: VIP_FEE, paid: VIP_FEE, balance: 0, months: SEASON_MONTHS.map(m => ({ month: m, paid: true, amount: 0 })) };
    }
    const months = SEASON_MONTHS.map(m => ({ month: m, paid: isMonthPaid(user, m), amount: isMonthPaid(user, m) ? fee : 0 }));
    const paid = months.reduce((s, m) => s + m.amount, 0);
    const total = SEASON_MONTHS.length * fee;
    return { type: 'monthly', total, paid, balance: Math.max(0, total - paid), months };
}

module.exports = {
    seasonSummary,
    getSettings,
    settleAllUsers,
    isGameweekPaid,
    isMonthPaid,
    recomputeSuspension,
    applyDeadlines,
    debtItems,
    markGameweekPaid,
    markMonthPaid
};
