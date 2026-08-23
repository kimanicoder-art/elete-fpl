const axios = require('axios');

const PAYHERO_BASE_URL = 'https://backend.payhero.co.ke/api/v2';
const AUTH_TOKEN = process.env.PAYHERO_AUTH_TOKEN; // "Basic AHA2WHA1SjV1d2tJNDQ0S0ZHbHM6N3JDR1c5ZWNOTjRZOExSUk9PbkhMR01YbFRCcUJzS0wwbEUwbjFRUQ=="
const CHANNEL_ID = parseInt(process.env.PAYHERO_CHANNEL_ID); // 11492

const payheroApi = axios.create({
    baseURL: PAYHERO_BASE_URL,
    headers: {
        'Authorization': AUTH_TOKEN,
        'Content-Type': 'application/json'
    },
    timeout: 30000
});

/**
 * Initiate M-Pesa STK Push
 * @param {string} phone - 07XXXXXXXX or 2547XXXXXXXX
 * @param {number} amount - KES amount
 * @param {string} reference - your unique ref like "ELITE-DEP-12345"
 * @param {string} callbackUrl - HTTPS endpoint
 * @param {string} customerName - optional
 */
async function stkPush(phone, amount, reference, callbackUrl, customerName = '') {
    // Clean phone: remove + and non-digits, ensure 254 prefix
    let cleanPhone = phone.replace(/\D/g, '');
    if (cleanPhone.startsWith('0')) cleanPhone = '254' + cleanPhone.substring(1);
    if (cleanPhone.startsWith('+')) cleanPhone = cleanPhone.substring(1);

    const payload = {
        amount: Math.round(amount),           // must be integer
        phone_number: cleanPhone,             // PayHero accepts 2547... or 07...
        channel_id: CHANNEL_ID,
        provider: 'm-pesa',
        external_reference: reference,
        callback_url: callbackUrl
    };

    if (customerName) payload.customer_name = customerName;

    try {
        const { data } = await payheroApi.post('/payments', payload);
        return {
            success: true,
            reference: data.reference,              // PayHero's reference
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
 * Check transaction status by reference
 */
async function queryStatus(reference) {
    try {
        // PayHero might have a specific status endpoint; adjust per your dashboard
        const { data } = await payheroApi.get(`/transactions/${reference}`);
        return { success: true, data };
    } catch (error) {
        return { success: false, message: error.message };
    }
}

module.exports = {
    stkPush,
    queryStatus
};