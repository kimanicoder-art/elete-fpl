// Elite FPL API Client
// All frontend pages use this to talk to the backend

// ============================================
// DETECT BASE URL (Local vs Production)
// ============================================
const getBaseURL = () => {
  // If running on Vercel or production, use the same domain
  if (window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
    return window.location.origin + '/api';
  }
  // Local development
  return 'http://localhost:5000/api';
};

const API_BASE_URL = getBaseURL();

// ============================================
// MAIN API CLIENT CLASS
// ============================================
class EliteFPLAPI {
    constructor() {
        this.token = localStorage.getItem('elite_fpl_token');
    }

    // Helper: make authenticated requests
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
        const data = await this.request('/auth/register', {
            method: 'POST',
            body: userData
        });
        if (data.token) {
            this.token = data.token;
            localStorage.setItem('elite_fpl_token', data.token);
        }
        return data;
    }

    async login(username, password) {
        const data = await this.request('/auth/login', {
            method: 'POST',
            body: { username, password }
        });
        if (data.token) {
            this.token = data.token;
            localStorage.setItem('elite_fpl_token', data.token);
        }
        return data;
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
        }
        return data;
    }

    async getMe() {
        return this.request('/auth/me');
    }

    logout() {
        this.token = null;
        localStorage.removeItem('elite_fpl_token');
        localStorage.removeItem('elite_fpl_role');
    }

    isAdmin() {
        return localStorage.getItem('elite_fpl_role') === 'admin';
    }

    isLoggedIn() {
        return !!this.token;
    }

    // ============================================
    // USER ENDPOINTS
    // ============================================
    async getAllUsers() {
        return this.request('/users');
    }

    async getDebtStatus() {
        return this.request('/users/debt-status');
    }

    async overrideUser(userId) {
        return this.request(`/users/${userId}/override`, { method: 'PUT' });
    }

    async clearUserDebt(userId) {
        return this.request(`/users/${userId}/clear-debt`, { method: 'PUT' });
    }

    async toggleVIP(userId) {
        return this.request(`/users/${userId}/toggle-vip`, { method: 'PUT' });
    }

    // ============================================
    // PAYMENT ENDPOINTS
    // ============================================
    async payGameweek(gameweek) {
        return this.request('/payments/gameweek', {
            method: 'POST',
            body: { gameweek }
        });
    }

    async payMonthly(month) {
        return this.request('/payments/monthly', {
            method: 'POST',
            body: { month }
        });
    }

    async payVIP() {
        return this.request('/payments/vip', { method: 'POST' });
    }

    async payCatchUp(items) {
        return this.request('/payments/catchup', {
            method: 'POST',
            body: { items }
        });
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

    // ============================================
    // SETTINGS ENDPOINTS (ADDED)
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

    // ============================================
    // ADMIN - EXISTING ENDPOINTS
    // ============================================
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

    // ============================================
    // FPL DATA ENDPOINTS (LIVE FROM FPL API)
    // ============================================
    async getFPLCurrentGameweek() {
        return this.request('/fpl/current-gameweek');
    }

    async getFPLUserSummary(fplTeamId) {
        return this.request(`/fpl/user-summary/${fplTeamId}`);
    }

    async getFPLLeaderboard(leagueId = 1200858) {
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

    async syncFPLData(leagueId = 1200858) {
        return this.request('/fpl/sync', {
            method: 'POST',
            body: { leagueId }
        });
    }
}

// Create global instance
const api = new EliteFPLAPI();

// Make available globally
window.api = api;
window.API_BASE_URL = API_BASE_URL;

console.log('✅ Elite FPL API Client loaded');
console.log(`📍 API Base URL: ${API_BASE_URL}`);