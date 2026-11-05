const axios = require('axios');

const PAYHERO_BASE_URL = 'https://backend.payhero.co.ke/api/v2';

// Credentials live only in environment variables (Vercel > Settings > Environment Variables).
const payheroApi = axios.create({
    baseURL: PAYHERO_BASE_URL,
    timeout: 30000
});

payheroApi.interceptors.request.use(config => {
    config.headers['Authorization'] = process.env.PAYHERO_AUTH_TOKEN;
    config.headers['Content-Type'] = 'application/json';
    return config;
});

// 07XXXXXXXX, 01XXXXXXXX, +2547..., 2541... -> 2547XXXXXXXX / 2541XXXXXXXX, or null if invalid
function normalizePhone(phone) {
    let clean = String(phone || '').replace(/\D/g, '');
    if (clean.startsWith('0')) clean = '254' + clean.substring(1);
    else if (/^[17]\d{8}$/.test(clean)) clean = '254' + clean;
    return /^254[17]\d{8}$/.test(clean) ? clean : null;
}

/**
 * Initiate M-Pesa STK Push
 * @param {string} phone - already normalized 2547XXXXXXXX / 2541XXXXXXXX
 * @param {number} amount - KES amount (decided by the server)
 * @param {string} reference - our unique external reference
 * @param {string} callbackUrl - HTTPS endpoint
 * @param {string} customerName - optional
 */
async function stkPush(phone, amount, reference, callbackUrl, customerName = '') {
    const payload = {
        amount: Math.round(amount),
        phone_number: phone,
        channel_id: parseInt(process.env.PAYHERO_CHANNEL_ID),
        provider: 'm-pesa',
        external_reference: reference,
        callback_url: callbackUrl
    };

    if (customerName) payload.customer_name = customerName;

    try {
        const { data } = await payheroApi.post('/payments', payload);
        return {
            success: true,
            reference: data.reference,              // PayHero's reference, used for status checks
            checkoutRequestId: data.CheckoutRequestID,
            status: data.status                     // "QUEUED"
        };
    } catch (error) {
        console.error('PayHero STK Error:', error.response?.data || error.message);
        return {
            success: false,
            message: error.response?.data?.message || error.response?.data?.error || 'STK Push failed'
        };
    }
}

/**
 * Ask PayHero directly whether a payment went through.
 * We never trust the callback body alone, because anyone can post to the callback URL.
 * @param {string} reference - PayHero's reference returned by stkPush
 * @returns {{success: boolean, status?: string, receipt?: string, amount?: number, data?: object, message?: string}}
 */
async function queryStatus(reference) {
    try {
        const { data } = await payheroApi.get('/transaction-status', { params: { reference } });
        return {
            success: true,
            status: String(data.status || '').toUpperCase(),   // SUCCESS | QUEUED | FAILED
            receipt: data.provider_reference || data.third_party_reference || null,
            amount: data.amount !== undefined ? Number(data.amount) : undefined,
            data
        };
    } catch (error) {
        console.error('PayHero status error:', error.response?.data || error.message);
        return { success: false, message: error.response?.data?.message || error.message };
    }
}

module.exports = {
    normalizePhone,
    stkPush,
    queryStatus
};
