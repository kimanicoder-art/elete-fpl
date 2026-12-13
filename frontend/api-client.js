// Elite FPL API Client
// All frontend pages use this to talk to the backend

// ============================================
// DETECT BASE URL (Local vs Production)
// ============================================
const getBaseURL = () => {
  if (window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
    return window.location.origin + '/api';
  }
  return 'http://localhost:5000/api';
};

const API_BASE_URL = getBaseURL();

// Escape text from users (names, team names, announcements) before putting it into innerHTML
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));
window.escapeHtml = escapeHtml;

// ============================================
// MAIN API CLIENT CLASS
// ============================================
class EliteFPLAPI {
    constructor() {
        this.token = localStorage.getItem('elite_fpl_token');
        this.logoutTimer = null;
        // Every session ends at 11:59 PM (Kenya time) each day; the server puts that time in the token
        if (this.token && this.isSessionExpired()) this.logout();
        this.scheduleDailyLogout();
    }

    // ============================================
    // DAILY LOGOUT (11:59 PM)
    // ============================================

    // When the current token stops working (ms since epoch), or null if unknown
    getSessionExpiry() {
        if (!this.token) return null;
        try {
            const part = this.token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
            const payload = JSON.parse(atob(part.padEnd(part.length + (4 - part.length % 4) % 4, '=')));
            return payload.exp ? payload.exp * 1000 : null;
        } catch {
            return null;
        }
    }

    isSessionExpired() {
        const expiry = this.getSessionExpiry();
        return expiry !== null && Date.now() >= expiry;
    }

    // Log out and send the person to the right login screen
    forceLogout() {
        const wasAdmin = this.isAdmin();
        this.logout();
        // Works for both clean URLs (/login) and old ones (/login.html)
        const page = window.location.pathname.split('/').pop().replace(/\.html$/, '');
        if (page === 'login' || page === 'register') return;
        if (wasAdmin || page === 'admin') {
            window.location.reload();
        } else {
            window.location.href = '/login?session=expired';
        }
    }

    // Set a timer for the moment the session ends. Also re-check when the tab
    // comes back into view, because timers pause while a computer sleeps.
    scheduleDailyLogout() {
        if (this.logoutTimer) clearTimeout(this.logoutTimer);
        this.logoutTimer = null;
        const expiry = this.getSessionExpiry();
        if (!expiry) return;
        const wait = expiry - Date.now();
        if (wait <= 0) { this.forceLogout(); return; }
        // setTimeout can't wait more than ~24.8 days; re-schedule if needed
        this.logoutTimer = setTimeout(() => {
            if (this.isSessionExpired()) this.forceLogout();
            else this.scheduleDailyLogout();
        }, Math.min(wait + 1000, 2147483000));

        if (!this.expiryListeners) {
            this.expiryListeners = true;
            const check = () => { if (this.token && this.isSessionExpired()) this.forceLogout(); };
            document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
            window.addEventListener('focus', check);
            setInterval(check, 30000);
        }
    }

    async request(endpoint, options = {}) {
        const url = `${API_BASE_URL}${endpoint}`;

        const config = {
            headers: {
                'Content-Type': 'application/json',
                ...(this.token && { 'Authorization': `Bearer ${this.token}` })
            },
            ...options
        };

        if (config.body && typeof config.body === 'object') {
            config.body = JSON.stringify(config.body);
        }

        try {
            const response = await fetch(url, config);
            const data = await response.json();

            // Handle 401 - token expired/invalid
            if (response.status === 401) {
                const hadToken = !!this.token;
                this.token = null;
                localStorage.removeItem('elite_fpl_token');
                localStorage.removeItem('elite_fpl_user');
                localStorage.removeItem('elite_fpl_role');
                // The session ended on the server (11:59 PM, new JWT_SECRET, or the phone's
                // clock is wrong): go to the login page instead of leaving a half-working page.
                const isLoginCall = /^\/auth\/(login|verify-otp|resend-otp|admin-login|register|forgot-password|reset-password)/.test(endpoint);
                if (hadToken && !isLoginCall) {
                    setTimeout(() => this.forceLogout(), 0);
                }
            }

            if (!response.ok) {
                throw new Error(data.message || 'Request failed');
            }

            return data;
        } catch (error) {
            console.error(`API Error (${endpoint}):`, error.message);
            throw error;
        }
    }

    // ============================================
    // AUTH ENDPOINTS
    // ============================================
    
    async register(userData) {
        return this.request('/auth/register', {
            method: 'POST',
            body: userData
        });
    }

    async login(email, password) {
        return this.request('/auth/login', {
            method: 'POST',
            body: { email, password }
        });
    }

    async verifyOTP(userId, otp) {
        const data = await this.request('/auth/verify-otp', {
            method: 'POST',
            body: { userId, otp }
        });
        
        if (data.success && data.token) {
            this.token = data.token;
            localStorage.setItem('elite_fpl_token', data.token);
            localStorage.setItem('elite_fpl_user', JSON.stringify(data.user));
            this.scheduleDailyLogout();
        }
        return data;
    }

    async resendOTP(userId) {
        return this.request('/auth/resend-otp', {
            method: 'POST',
            body: { userId }
        });
    }

    // ✅ NEW: Forgot password - sends reset code to email
    async forgotPassword(email) {
        return this.request('/auth/forgot-password', {
            method: 'POST',
            body: { email }
        });
    }

    // ✅ NEW: Reset password with code
    async resetPassword(email, otp, newPassword) {
        return this.request('/auth/reset-password', {
            method: 'POST',
            body: { email, otp, newPassword }
        });
    }

    // ✅ UPDATED: Try API first, fallback to localStorage
    async getCurrentUser() {
        try {
            const user = await this.getProfile();
            if (user && user.success) {
                localStorage.setItem('elite_fpl_user', JSON.stringify(user.user));
                return user.user;
            }
        } catch (e) {
            // API failed, fallback to localStorage
        }
        
        try {
            return JSON.parse(localStorage.getItem('elite_fpl_user'));
        } catch {
            return null;
        }
    }

    // ✅ NEW: Get full profile from API (for index.html init)
    async getProfile() {
        return this.request('/auth/me');
    }

    logout() {
        this.token = null;
        if (this.logoutTimer) clearTimeout(this.logoutTimer);
        this.logoutTimer = null;
        localStorage.removeItem('elite_fpl_token');
        localStorage.removeItem('elite_fpl_user');
        localStorage.removeItem('elite_fpl_role');
    }

    async adminLogin(username, password) {
        const data = await this.request('/auth/admin-login', {
            method: 'POST',
            body: { username, password }
        });
        if (data.token) {
            this.token = data.token;
            localStorage.setItem('elite_fpl_token', data.token);
            localStorage.setItem('elite_fpl_role', 'admin');
            this.scheduleDailyLogout();
        }
        return data;
    }

    async getMe() {
        return this.request('/auth/me');
    }

    isAdmin() {
        return localStorage.getItem('elite_fpl_role') === 'admin';
    }

    isLoggedIn() {
        return !!this.token && !this.isSessionExpired();
    }

    // ============================================
    // USER ENDPOINTS
    // ============================================
    async getDebtStatus() {
        return this.request('/users/debt-status');
    }

    async overrideUser(userId) {
        return this.request(`/admin/users/${userId}/override`, { method: 'PUT' });
    }

    // items (optional): { gameweeks: [3], months: ['august'] } clears only those; omit to clear everything
    async clearUserDebt(userId, items) {
        return this.request(`/admin/users/${userId}/clear-debt`, { method: 'PUT', ...(items && { body: items }) });
    }

    async getAdminUserDetails(userId) {
        return this.request(`/admin/users/${userId}`);
    }

    async toggleVIP(userId) {
        return this.request(`/admin/users/${userId}/toggle-vip`, { method: 'PUT' });
    }

    // ============================================
    // PAYMENT ENDPOINTS
    // ============================================
    
    // ============================================
    // PAYMENT ENDPOINTS (PayHero — Direct Pay)
    // ============================================

    // The server works out the amount; options.debtType ('all' | 'gw' | 'monthly') is for catch-up payments
    async pay(phone, type, options = {}) {
        return this.request('/payments/pay', {
            method: 'POST',
            body: { phone, type, ...options }
        });
    }

    async checkPayment(paymentId) {
        return this.request(`/payments/${paymentId}/check`, { method: 'POST' });
    }

    async getPaymentHistory() {
        return this.request('/payments/history');
    }

    // ============================================
    // GAMEWEEK ENDPOINTS
    // ============================================
    async getCurrentGameweek() {
        return this.request('/gameweeks/current');
    }

    async getAllGameweeks() {
        return this.request('/gameweeks');
    }

    // ============================================
    // LEADERBOARD ENDPOINTS
    // ============================================
    async getGameweekLeaderboard(gwNumber) {
        return this.request(`/leaderboard/gameweek/${gwNumber}`);
    }

    async getSeasonLeaderboard() {
        return this.request('/leaderboard/season');
    }

    async getMonthlyLeaderboard() {
        return this.request('/leaderboard/monthly');
    }

    // ============================================
    // CHALLENGE ENDPOINTS
    // ============================================
    // Manager of the Month (month = 'YYYY-MM'; empty = current month)
    async getMotM(month) {
        return this.request('/leaderboard/motm' + (month ? `?month=${encodeURIComponent(month)}` : ''));
    }

<<<<<<< ours
=======
    async getMotMConfig() {
        return this.request('/admin/motm/config');
    }

    async setMotMStartMonth(startMonth) {
        return this.request('/admin/motm/config', { method: 'PUT', body: { startMonth } });
    }

    async saveMotMGameweeks() {
        return this.request('/admin/motm/snapshot', { method: 'POST', body: {} });
    }

>>>>>>> theirs
    async getMotMSeason() {
        return this.request('/leaderboard/motm/season');
    }

    async getChallenges() {
        return this.request('/challenges');
    }

    async getActiveChallenges() {
        return this.request('/challenges/active');
    }

    async createChallenge(challengeData) {
        return this.request('/challenges', {
            method: 'POST',
            body: challengeData
        });
    }

    async acceptChallenge(challengeId) {
        return this.request(`/challenges/${challengeId}/accept`, { method: 'PUT' });
    }

    async rejectChallenge(challengeId) {
        return this.request(`/challenges/${challengeId}/reject`, { method: 'PUT' });
    }

    async cancelChallenge(challengeId) {
        return this.request(`/challenges/${challengeId}/cancel`, { method: 'PUT' });
    }

    // ============================================
    // ADMIN ENDPOINTS
    // ============================================
    async getAdminDashboard() {
        return this.request('/admin/dashboard');
    }

    async getAdminUsers() {
        return this.request('/admin/users');
    }

    // ✅ NEW: Sync debt for a specific user
    async syncDebt(userId, missedGameweeks, missedMonths) {
        return this.request(`/admin/users/${userId}/sync-debt`, {
            method: 'PUT',
            body: { missedGameweeks, missedMonths }
        });
    }

    async clearAnnouncement() {
        return this.request('/admin/settings', {
            method: 'PUT',
            body: { announcement: '' }
        });
    }

    // ============================================
    // SETTINGS ENDPOINTS
    // ============================================
    async getSettings() {
        return this.request('/admin/settings');
    }

    async updateSettings(settings) {
        return this.request('/admin/settings', {
            method: 'PUT',
            body: settings
        });
    }

    async syncAdminSettings() {
        try {
            const result = await this.getSettings();
            if (result.success) {
                localStorage.setItem('adminSettings', JSON.stringify(result.settings));
                return result.settings;
            }
            return null;
        } catch (error) {
            console.error('Sync settings error:', error);
            return null;
        }
    }

    async updateAdminSettings(settings) {
        return this.request('/admin/settings', {
            method: 'PUT',
            body: settings
        });
    }

    async switchGameweek(gameweek) {
        return this.request('/admin/gameweek/switch', {
            method: 'PUT',
            body: { gameweek }
        });
    }

    async controlTimer(action, deadline) {
        return this.request('/admin/gameweek/timer', {
            method: 'PUT',
            body: { action, deadline }
        });
    }

    async toggleEntries(open) {
        return this.request('/admin/entries', {
            method: 'PUT',
            body: { open }
        });
    }

    async sendAnnouncement(message) {
        return this.request('/admin/announcement', {
            method: 'POST',
            body: { message }
        });
    }

    async announcePostponed(message) {
        return this.request('/admin/postponed', {
            method: 'POST',
            body: { message }
        });
    }

    async getAdminTransactions() {
        return this.request('/admin/transactions');
    }

    async getAdminPayments(filters = {}) {
        const query = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
        return this.request('/admin/payments' + (query ? '?' + query : ''));
    }

    async recheckPayment(paymentId) {
        return this.request(`/admin/payments/${paymentId}/recheck`, { method: 'POST' });
    }

    async recordPayment(userId, data) {
        return this.request(`/admin/users/${userId}/record-payment`, { method: 'POST', body: data });
    }

    async cancelRecordedPayment(paymentId) {
        return this.request(`/admin/payments/${paymentId}/cancel`, { method: 'POST', body: {} });
    }

    async payGwFromMonthly(userId, gameweek) {
        return this.request(`/admin/users/${userId}/gw-from-monthly`, { method: 'POST', body: { gameweek } });
    }

    async getContributions() {
        return this.request('/admin/contributions');
    }

    async markNotificationRead(id) {
        return this.request('/users/notifications/read', { method: 'POST', body: { id } });
    }

    async reassignPayment(paymentId, userId) {
        return this.request(`/admin/payments/${paymentId}/reassign`, {
            method: 'POST',
            body: { userId }
        });
    }

    async approvePayment(paymentId, receipt) {
        return this.request(`/admin/payments/${paymentId}/approve`, {
            method: 'POST',
            body: { receipt }
        });
    }

    // ============================================
    // FPL DATA ENDPOINTS (LIVE FROM FPL API)
    // ============================================
    async getFPLCurrentGameweek() {
        return this.request('/fpl/current-gameweek');
    }

    async getFPLUserSummary(fplTeamId) {
        return this.request(`/fpl/user-summary/${fplTeamId}`);
    }

    // ✅ FIXED: Default league ID changed from 1200858 to 632579
    async getFPLLeaderboard(leagueId = 632579) {
        return this.request(`/fpl/leaderboard?leagueId=${leagueId}`);
    }

    async getFPLTeam(teamId) {
        return this.request(`/fpl/team/${teamId}`);
    }

    async getFPLTeamPicks(teamId, gameweek) {
        return this.request(`/fpl/team/${teamId}/gameweek/${gameweek}`);
    }

    async getFPLTeamHistory(teamId) {
        return this.request(`/fpl/team/${teamId}/history`);
    }

    async getFPLBootstrap() {
        return this.request('/fpl/bootstrap');
    }

    async getFPLPlayer(playerId) {
        return this.request(`/fpl/player/${playerId}`);
    }

    async getFPLTeamStats(teamId) {
        return this.request(`/fpl/team-stats/${teamId}`);
    }

    async syncFPLData(leagueId = 632579) {
        return this.request('/fpl/sync', {
            method: 'POST',
            body: { leagueId }
        });
    }
}

const api = new EliteFPLAPI();
window.api = api;
window.API_BASE_URL = API_BASE_URL;

console.log('✅ Elite FPL API Client loaded');
console.log(`📍 API Base URL: ${API_BASE_URL}`);