const axios = require('axios');

const BREVO_API_KEY = process.env.BREVO_API_KEY;
let FROM_EMAIL = process.env.BREVO_SENDER_EMAIL;
if (!FROM_EMAIL && process.env.EMAIL_FROM) {
    const match = process.env.EMAIL_FROM.match(/<(.+)>/);
    FROM_EMAIL = match ? match[1] : process.env.EMAIL_FROM;
}
if (!FROM_EMAIL) {
    FROM_EMAIL = 'eletefpl@gmail.com';
}
const FROM_NAME = 'Elite FPL';

async function sendBrevoEmail(to, subject, htmlContent) {
    try {
        const response = await axios.post(
            'https://api.brevo.com/v3/smtp/email',
            {
                sender: { name: FROM_NAME, email: FROM_EMAIL },
                to: [{ email: to }],
                subject,
                htmlContent
            },
            {
                headers: {
                    'api-key': BREVO_API_KEY,
                    'Content-Type': 'application/json'
                },
                timeout: 10000
            }
        );
        console.log('✅ Email sent to:', to);
        return { success: true, data: response.data };
    } catch (error) {
        const detail = error.response ? JSON.stringify(error.response.data) : error.message;
        console.error('❌ Brevo email failed:', detail);
        // Throw so callers know the email (e.g. a login code) was not delivered
        throw new Error('Email delivery failed: ' + detail);
    }
}

// Names come from the registration form, so escape them before putting them in HTML
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

async function sendWelcomeEmail(email, firstName) {
    firstName = escapeHtml(firstName);
    const html = `<!DOCTYPE html>
<html><body style="font-family:Arial,sans-serif;background:#f4f7fc;padding:20px;">
<div style="max-width:500px;margin:0 auto;background:white;border-radius:12px;padding:40px;">
<h1 style="color:#1e6f5c;text-align:center;">🏆 Elite FPL</h1>
<h2>Welcome, ${firstName}! 🎉</h2>
<p>Your account has been created successfully.</p>
<a href="${process.env.APP_URL}/login" style="display:inline-block;background:#1e6f5c;color:white;padding:12px 30px;border-radius:40px;text-decoration:none;">Login to Dashboard</a>
</div></body></html>`;
    return sendBrevoEmail(email, '🏆 Welcome to Elite FPL!', html);
}

async function sendVerificationEmail(email, firstName, token) {
    firstName = escapeHtml(firstName);
    const link = `${process.env.APP_URL}/api/auth/verify?token=${token}`;
    const html = `<!DOCTYPE html>
<html><body style="font-family:Arial,sans-serif;background:#f4f7fc;padding:20px;">
<div style="max-width:500px;margin:0 auto;background:white;border-radius:12px;padding:40px;">
<h1 style="color:#1e6f5c;text-align:center;">🏆 Elite FPL</h1>
<h2>Hello ${firstName}!</h2>
<p>Please verify your email:</p>
<div style="text-align:center;"><a href="${link}" style="display:inline-block;background:#1e6f5c;color:white;padding:12px 30px;border-radius:40px;text-decoration:none;">✅ Verify Email</a></div>
<p style="color:#999;">This link expires in 24 hours.</p>
</div></body></html>`;
    return sendBrevoEmail(email, '✅ Verify Your Email - Elite FPL', html);
}

async function sendPasswordResetEmail(email, firstName, otp) {
    firstName = escapeHtml(firstName);
    const html = `<!DOCTYPE html>
<html><body style="font-family:Arial,sans-serif;background:#f4f7fc;padding:20px;">
<div style="max-width:500px;margin:0 auto;background:white;border-radius:12px;padding:40px;">
<h1 style="color:#1e6f5c;text-align:center;">🏆 Elite FPL</h1>
<h2>Password Reset Requested</h2>
<p>Hi ${firstName},</p>
<p>Your reset code is:</p>
<div style="font-size:2.5rem;font-weight:800;color:#dc2626;text-align:center;padding:20px;letter-spacing:8px;background:#fef2f2;border-radius:12px;">${otp}</div>
<p>This code expires in 10 minutes.</p>
</div></body></html>`;
    return sendBrevoEmail(email, '🔐 Reset Your Elite FPL Password', html);
}

async function sendOTPEmail(email, firstName, otp) {
    firstName = escapeHtml(firstName);
    const html = `<!DOCTYPE html>
<html><body style="font-family:Arial,sans-serif;background:#f4f7fc;padding:20px;">
<div style="max-width:500px;margin:0 auto;background:white;border-radius:12px;padding:40px;">
<h1 style="color:#1e6f5c;text-align:center;">🏆 Elite FPL</h1>
<h2>Hello ${firstName}!</h2>
<p>Your login code is:</p>
<div style="font-size:2.5rem;font-weight:800;color:#1e6f5c;text-align:center;padding:20px;letter-spacing:8px;">${otp}</div>
<p>This code expires in 5 minutes.</p>
</div></body></html>`;
    return sendBrevoEmail(email, '🔐 Your Elite FPL Login Code', html);
}

// A short message to a member (e.g. "GW 13 was paid from your February subscription")
async function sendNotificationEmail(email, firstName, subject, message) {
    const html = `<!DOCTYPE html>
<html><body style="font-family:Arial,sans-serif;background:#f4f7fc;padding:20px;">
<div style="max-width:500px;margin:0 auto;background:white;border-radius:12px;padding:40px;">
<h1 style="color:#1e6f5c;text-align:center;">🏆 Elite FPL</h1>
<p>Hi ${escapeHtml(firstName)},</p>
<p>${escapeHtml(message)}</p>
<a href="${process.env.APP_URL}/login" style="display:inline-block;background:#1e6f5c;color:white;padding:12px 30px;border-radius:40px;text-decoration:none;">Open Elite FPL</a>
</div></body></html>`;
    return sendBrevoEmail(email, subject, html);
}

module.exports = {
    sendNotificationEmail,
    sendWelcomeEmail,
    sendVerificationEmail,
    sendPasswordResetEmail,
    sendOTPEmail
};