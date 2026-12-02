// Single source of truth for fees. The browser never decides how much is charged.
const GW_ENTRY_FEE = 100;
const VIP_FEE = 950;
const DEFAULT_MONTHLY_FEE = 100;
const MAX_GW_DEBT = 5;
const MAX_MONTH_DEBT = 2;

const monthlyFee = (settings) => Number(settings && settings.monthlyFee) || DEFAULT_MONTHLY_FEE;

// The season's months, in order (Ksh 100 each = Ksh 1,000; VIP pays Ksh 950 for all of them)
const SEASON_MONTHS = ['august', 'september', 'october', 'november', 'december', 'january', 'february', 'march', 'april', 'may'];

module.exports = { GW_ENTRY_FEE, VIP_FEE, DEFAULT_MONTHLY_FEE, MAX_GW_DEBT, MAX_MONTH_DEBT, SEASON_MONTHS, monthlyFee };
