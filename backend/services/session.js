// Daily logout: every session ends at 11:59 PM Kenya time (Africa/Nairobi,
// UTC+3, no daylight saving), and members have to log in again.
// LOGOUT_TIME (HH:MM, default 23:59) and LOGOUT_UTC_OFFSET_HOURS (default 3)
// can be set in Vercel to change this.

const OFFSET_HOURS = Number.isFinite(parseFloat(process.env.LOGOUT_UTC_OFFSET_HOURS))
  ? parseFloat(process.env.LOGOUT_UTC_OFFSET_HOURS)
  : 3;
const [LOGOUT_H, LOGOUT_M] = (/^([01]?\d|2[0-3]):([0-5]\d)$/.test(process.env.LOGOUT_TIME || '')
  ? process.env.LOGOUT_TIME : '23:59').split(':').map(Number);

// The next daily logout moment after `now`, as a Date
function nextDailyLogout(now = new Date()) {
  const offsetMs = OFFSET_HOURS * 60 * 60 * 1000;
  const local = new Date(now.getTime() + offsetMs);          // Kenya wall-clock, read with getUTC*
  const cutoff = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), LOGOUT_H, LOGOUT_M, 0, 0) - offsetMs;
  return new Date(cutoff > now.getTime() ? cutoff : cutoff + 24 * 60 * 60 * 1000);
}

// Seconds-since-epoch `exp` claim for a JWT that ends at the next daily logout
function sessionExp(now = new Date()) {
  return Math.floor(nextDailyLogout(now).getTime() / 1000);
}

module.exports = { nextDailyLogout, sessionExp };
