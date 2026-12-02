const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const mongoose = require('mongoose');
const User = require('../models/User');
const Settings = require('../models/Settings');
const { normalizePhone } = require('../services/payhero');
const { getSettings, applyDeadlines, seasonSummary } = require('../services/debt');
const { nextDailyLogout, sessionExp } = require('../services/session');
const { confirmRecentPending } = require('../services/paymentProcessor');
const { sendVerificationEmail, sendOTPEmail, sendWelcomeEmail, sendPasswordResetEmail } = require('../services/email');

const router = express.Router();

const MIN_PASSWORD_LENGTH = 8;
const MAX_CODE_ATTEMPTS = 5;        // wrong codes allowed before the code is thrown away
const MAX_OTP_RESENDS = 3;          // resends allowed per login attempt
const RESEND_COOLDOWN_MS = 60 * 1000;
const OTP_SESSION_MS = 15 * 60 * 1000;

// Hard-check JWT_SECRET at startup
if (!process.env.JWT_SECRET) {
    console.error('FATAL: JWT_SECRET is not set in environment variables');
}

const generateCode = () => crypto.randomInt(100000, 1000000).toString();
const isString = (v) => typeof v === 'string' && v.length > 0;
const isEmail = (v) => isString(v) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

// ============================================
// REGISTER
// ============================================
router.post('/register', async (req, res) => {
    try {
        const { firstName, lastName, fplTeamId, fplTeamName, phoneNumber, email, password, managerName, fplVerified } = req.body;

        if (![firstName, lastName, fplTeamName, phoneNumber, email, password].every(isString) || !fplTeamId) {
            return res.status(400).json({ success: false, message: 'All fields are required' });
        }
        if (!isEmail(email)) {
            return res.status(400).json({ success: false, message: 'Please enter a valid email' });
        }
        if (password.length < MIN_PASSWORD_LENGTH) {
            return res.status(400).json({ success: false, message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters` });
        }
        const cleanPhone = normalizePhone(phoneNumber);
        if (!cleanPhone) {
            return res.status(400).json({ success: false, message: 'Enter a valid Kenyan phone number' });
        }

        const normalizedFplTeamId = String(fplTeamId).trim();
        if (!/^\d{1,10}$/.test(normalizedFplTeamId)) {
            return res.status(400).json({ success: false, message: 'Valid FPL Team ID required' });
        }

        const existingUser = await User.findOne({ 
            $or: [{ email: email.toLowerCase().trim() }, { fplTeamId: normalizedFplTeamId }] 
        });

        if (existingUser) {
            if (existingUser.email === email.toLowerCase().trim()) {
                return res.status(409).json({ success: false, message: 'Email already registered' });
            }
            return res.status(409).json({ success: false, message: 'FPL Team ID already registered' });
        }

        const passwordHash = await bcrypt.hash(password, 10);
        const verificationToken = crypto.randomUUID();
        const verificationTokenExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000);

        const user = new User({
            firstName: firstName.trim(),
            lastName: lastName.trim(),
            email: email.toLowerCase().trim(),
            phoneNumber: cleanPhone,
            passwordHash,
            fplTeamId: normalizedFplTeamId,
            fplTeamName: fplTeamName.trim(),
            managerName: isString(managerName) ? managerName.trim() : '',
            verificationToken,
            verificationTokenExpiry,
            isEmailVerified: false,
            fplVerified: fplVerified === true
        });

        await user.save();

        try {
            await sendWelcomeEmail(user.email, user.firstName);
        } catch (emailErr) {
            console.error('Welcome email failed (non-blocking):', emailErr.message);
        }

        try {
            await sendVerificationEmail(user.email, user.firstName, verificationToken);
        } catch (emailErr) {
            console.error('Verification email failed (non-blocking):', emailErr.message);
        }

        res.status(201).json({
            success: true,
            message: 'Registration successful! Please check your email to verify your account.',
            user: {
                id: user._id,
                firstName: user.firstName,
                lastName: user.lastName,
                email: user.email,
                fplTeamName: user.fplTeamName,
                isEmailVerified: user.isEmailVerified
            }
        });

    } catch (error) {
        console.error('Registration error:', error);
        res.status(500).json({ success: false, message: 'Registration failed. Please try again.' });
    }
});

// ============================================
// VERIFY EMAIL
// ============================================
router.get('/verify', async (req, res) => {
    try {
        const { token } = req.query;

        if (!isString(token)) {
            return res.status(400).json({ success: false, message: 'Verification token required' });
        }

        const user = await User.findOne({ 
            verificationToken: token,
            verificationTokenExpiry: { $gt: new Date() }
        });

        if (!user) {
            return res.status(400).json({ success: false, message: 'Invalid or expired verification token' });
        }

        user.isEmailVerified = true;
        user.verificationToken = null;
        user.verificationTokenExpiry = null;
        await user.save();

        res.redirect(`${process.env.APP_URL}/login?verified=true`);

    } catch (error) {
        console.error('Verification error:', error);
        res.status(500).json({ success: false, message: 'Verification failed' });
    }
});

// ============================================
// LOGIN (Step 1: Email + Password)
// ============================================
router.post('/login', async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!isString(email) || !isString(password)) {
            return res.status(400).json({ success: false, message: 'Email and password required' });
        }

        const user = await User.findOne({ email: email.toLowerCase().trim() });
        // Check the password before saying anything else about the account
        const isValidPassword = user ? await bcrypt.compare(password, user.passwordHash) : false;
        if (!user || !isValidPassword) {
            return res.status(401).json({ success: false, message: 'Invalid credentials' });
        }

        if (!user.isEmailVerified) {
            return res.status(403).json({ 
                success: false, 
                message: 'Please verify your email first. Check your inbox!' 
            });
        }

        const otp = generateCode();
        user.otpHash = await bcrypt.hash(otp, 10);
        user.otpExpiry = new Date(Date.now() + 5 * 60 * 1000);
        user.otpUsed = false;
        user.otpAttempts = 0;
        user.otpResends = 0;
        user.otpIssuedAt = new Date();
        user.otpLastSentAt = new Date();
        await user.save();

        try {
            await sendOTPEmail(user.email, user.firstName, otp);
        } catch (emailErr) {
            console.error('OTP email failed:', emailErr.message);
            return res.status(500).json({ success: false, message: 'Failed to send OTP. Please try again.' });
        }

        res.json({
            success: true,
            message: 'OTP sent to your email',
            requiresOTP: true,
            userId: user._id
        });

    } catch (error) {
        console.error('Login error:', error);
        res.status(500).json({ success: false, message: 'Login failed' });
    }
});

// ============================================
// VERIFY OTP (Step 2: Complete Login)
// ============================================
router.post('/verify-otp', async (req, res) => {
    try {
        const { userId, otp } = req.body;

        if (!isString(userId) || !mongoose.isValidObjectId(userId) || !otp) {
            return res.status(400).json({ success: false, message: 'User ID and OTP required' });
        }

        const user = await User.findById(userId);
        if (!user || !user.otpHash) {
            return res.status(400).json({ success: false, message: 'No OTP request found. Please log in again.' });
        }

        if (new Date() > user.otpExpiry) {
            return res.status(400).json({ success: false, message: 'OTP has expired. Please request a new one.' });
        }

        if (user.otpUsed) {
            return res.status(400).json({ success: false, message: 'OTP has already been used' });
        }

        if ((user.otpAttempts || 0) >= MAX_CODE_ATTEMPTS) {
            user.otpHash = null;
            await user.save();
            return res.status(429).json({ success: false, message: 'Too many wrong codes. Please log in again.' });
        }

        const isValid = await bcrypt.compare(String(otp), user.otpHash);
        if (!isValid) {
            user.otpAttempts = (user.otpAttempts || 0) + 1;
            const left = MAX_CODE_ATTEMPTS - user.otpAttempts;
            if (left <= 0) user.otpHash = null;
            await user.save();
            return res.status(400).json({
                success: false,
                message: left > 0 ? `Invalid OTP code. ${left} attempt(s) left.` : 'Too many wrong codes. Please log in again.'
            });
        }

        user.otpUsed = true;
        user.otpHash = null;
        await user.save();

        const token = jwt.sign(
            { 
                userId: user._id, 
                email: user.email, 
                fplTeamId: user.fplTeamId,
                firstName: user.firstName,
                lastName: user.lastName,
                isAdmin: user.isAdmin || false,
                // Session ends at 11:59 PM Kenya time today (see services/session.js)
                exp: sessionExp()
            },
            process.env.JWT_SECRET
        );

        const sessionExpiry = nextDailyLogout();

        res.json({
            success: true,
            message: 'Login successful',
            token,
            sessionExpiry,
            user: {
                id: user._id,
                firstName: user.firstName,
                lastName: user.lastName,
                email: user.email,
                fplTeamName: user.fplTeamName,
                isAdmin: user.isAdmin || false
            }
        });

    } catch (error) {
        console.error('OTP verification error:', error);
        res.status(500).json({ success: false, message: 'Verification failed' });
    }
});

// ============================================
// RESEND OTP — only for a login that passed the password step recently
// ============================================
router.post('/resend-otp', async (req, res) => {
    try {
        const { userId } = req.body;

        if (!isString(userId) || !mongoose.isValidObjectId(userId)) {
            return res.status(400).json({ success: false, message: 'User ID required' });
        }

        const user = await User.findById(userId);
        const now = Date.now();
        if (!user || !user.otpIssuedAt || now - new Date(user.otpIssuedAt).getTime() > OTP_SESSION_MS || user.otpUsed) {
            return res.status(400).json({ success: false, message: 'Please log in again to get a new code.' });
        }
        if ((user.otpResends || 0) >= MAX_OTP_RESENDS) {
            return res.status(429).json({ success: false, message: 'Too many resends. Please log in again.' });
        }
        if (user.otpLastSentAt && now - new Date(user.otpLastSentAt).getTime() < RESEND_COOLDOWN_MS) {
            return res.status(429).json({ success: false, message: 'Please wait a minute before requesting another code.' });
        }

        const otp = generateCode();
        user.otpHash = await bcrypt.hash(otp, 10);
        user.otpExpiry = new Date(now + 5 * 60 * 1000);
        user.otpUsed = false;
        user.otpAttempts = 0;
        user.otpResends = (user.otpResends || 0) + 1;
        user.otpLastSentAt = new Date(now);
        await user.save();

        try {
            await sendOTPEmail(user.email, user.firstName, otp);
        } catch (emailErr) {
            console.error('Resend OTP email failed:', emailErr.message);
            return res.status(500).json({ success: false, message: 'Failed to send OTP. Please try again.' });
        }

        res.json({
            success: true,
            message: 'OTP resent to your email'
        });

    } catch (error) {
        console.error('Resend OTP error:', error);
        res.status(500).json({ success: false, message: 'Failed to resend OTP' });
    }
});

// ============================================
// GET CURRENT USER (/me)
// ============================================
router.get('/me', async (req, res) => {
    try {
        const authHeader = req.headers.authorization;
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return res.status(401).json({ success: false, message: 'No token provided' });
        }

        const token = authHeader.split(' ')[1];
        const decoded = jwt.verify(token, process.env.JWT_SECRET);

        // Pick up payments whose PayHero callback never arrived
        await confirmRecentPending(decoded.userId).catch(e => console.error('Pending recheck failed:', e.message));
        const user = await User.findById(decoded.userId)
            .select('-passwordHash -otpHash -verificationToken -resetOtpHash');

        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        // Debt is worked out here on the server, not in the browser
        const settings = await getSettings();
        if (applyDeadlines(user, settings)) await user.save();

        // Convert Mongoose Maps to plain objects for JSON serialization
        const gameweekPaid = user.gameweekPaid ? Object.fromEntries(user.gameweekPaid) : {};
        const monthlyPaidMonths = user.monthlyPaidMonths ? Object.fromEntries(user.monthlyPaidMonths) : {};

        res.json({
            success: true,
            user: {
                id: user._id,
                firstName: user.firstName,
                lastName: user.lastName,
                email: user.email,
                phoneNumber: user.phoneNumber,
                fplTeamId: user.fplTeamId,
                fplTeamName: user.fplTeamName,
                managerName: user.managerName,
                isAdmin: user.isAdmin || false,
                isEmailVerified: user.isEmailVerified,
                vipActive: user.vipActive || false,
                restricted: user.restricted || false,
                suspended: user.suspended || false,
                gameweekPaid,
                monthlyPaidMonths,
                missedGameweeks: user.missedGameweeks || [],
                missedMonths: user.missedMonths || [],
                season: seasonSummary(user, settings),
                notifications: (user.notifications || []).filter(n => !n.read)
                    .map(n => ({ _id: n._id, message: n.message, createdAt: n.createdAt }))
            }
        });
    } catch (error) {
        if (error.name === 'TokenExpiredError') {
            return res.status(401).json({ success: false, message: 'Token expired, please log in again' });
        }
        if (error.name === 'JsonWebTokenError') {
            return res.status(401).json({ success: false, message: 'Invalid token' });
        }
        console.error('Get me error:', error.message);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// ============================================
// FORGOT PASSWORD
// ============================================
router.post('/forgot-password', async (req, res) => {
    const genericReply = { success: true, message: 'If an account exists, a reset code has been sent' };
    try {
        const { email } = req.body;
        if (!isString(email)) {
            return res.status(400).json({ success: false, message: 'Email required' });
        }

        const user = await User.findOne({ email: email.toLowerCase().trim() });
        if (!user) return res.json(genericReply);

        // One code per minute per account, so codes can't be farmed for guessing
        if (user.resetRequestedAt && Date.now() - new Date(user.resetRequestedAt).getTime() < RESEND_COOLDOWN_MS) {
            return res.json(genericReply);
        }

        const otp = generateCode();
        user.resetOtpHash = await bcrypt.hash(otp, 10);
        user.resetOtpExpiry = new Date(Date.now() + 10 * 60 * 1000);
        user.resetOtpAttempts = 0;
        user.resetRequestedAt = new Date();
        await user.save();

        try {
            await sendPasswordResetEmail(user.email, user.firstName, otp);
        } catch (emailErr) {
            console.error('Password reset email failed:', emailErr.message);
            return res.status(500).json({ success: false, message: 'Failed to send reset code. Please try again.' });
        }

        res.json(genericReply);

    } catch (error) {
        console.error('Forgot password error:', error);
        res.status(500).json({ success: false, message: 'Failed to process request' });
    }
});

// ============================================
// RESET PASSWORD
// ============================================
router.post('/reset-password', async (req, res) => {
    try {
        const { email, otp, newPassword } = req.body;
        if (!isString(email) || !otp || !isString(newPassword)) {
            return res.status(400).json({ success: false, message: 'Email, reset code and new password required' });
        }

        if (newPassword.length < MIN_PASSWORD_LENGTH) {
            return res.status(400).json({ success: false, message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters` });
        }

        const user = await User.findOne({ email: email.toLowerCase().trim() });
        if (!user || !user.resetOtpHash) {
            return res.status(400).json({ success: false, message: 'Invalid or expired reset code' });
        }

        if (new Date() > user.resetOtpExpiry) {
            return res.status(400).json({ success: false, message: 'Reset code has expired' });
        }

        const isValid = await bcrypt.compare(String(otp), user.resetOtpHash);
        if (!isValid) {
            user.resetOtpAttempts = (user.resetOtpAttempts || 0) + 1;
            if (user.resetOtpAttempts >= MAX_CODE_ATTEMPTS) {
                user.resetOtpHash = null;
                user.resetOtpExpiry = null;
                await user.save();
                return res.status(429).json({ success: false, message: 'Too many wrong codes. Please request a new reset code.' });
            }
            await user.save();
            return res.status(400).json({ success: false, message: 'Invalid reset code' });
        }

        user.passwordHash = await bcrypt.hash(newPassword, 10);
        user.resetOtpHash = null;
        user.resetOtpExpiry = null;
        user.resetOtpAttempts = 0;
        user.otpHash = null;
        await user.save();

        res.json({ success: true, message: 'Password updated successfully. You can now login.' });

    } catch (error) {
        console.error('Reset password error:', error);
        res.status(500).json({ success: false, message: 'Failed to reset password' });
    }
});

// ============================================
// ADMIN LOGIN
// ============================================
const ADMIN_MAX_FAILS = 5;
const ADMIN_LOCK_MS = 15 * 60 * 1000;

// Compare without leaking how many characters matched
function safeEqual(a, b) {
    const ha = crypto.createHash('sha256').update(String(a)).digest();
    const hb = crypto.createHash('sha256').update(String(b)).digest();
    return crypto.timingSafeEqual(ha, hb);
}

router.post('/admin-login', async (req, res) => {
    try {
        const { username, password } = req.body;

        const adminUsername = process.env.ADMIN_USERNAME;
        const adminPassword = process.env.ADMIN_PASSWORD;

        if (!adminUsername || !adminPassword) {
            console.error('Missing ADMIN_USERNAME or ADMIN_PASSWORD env vars');
            return res.status(500).json({ success: false, message: 'Server configuration error' });
        }

        const settings = await getSettings();
        if (settings.adminLockedUntil && settings.adminLockedUntil > new Date()) {
            return res.status(429).json({ success: false, message: 'Too many failed attempts. Try again in 15 minutes.' });
        }

        const userOk = safeEqual(username || '', adminUsername);
        const passOk = safeEqual(password || '', adminPassword);
        if (!isString(username) || !isString(password) || !userOk || !passOk) {
            const fails = (settings.adminFailedLogins || 0) + 1;
            const update = fails >= ADMIN_MAX_FAILS
                ? { adminFailedLogins: 0, adminLockedUntil: new Date(Date.now() + ADMIN_LOCK_MS) }
                : { adminFailedLogins: fails };
            await Settings.updateOne({ _id: settings._id }, update);
            return res.status(401).json({ success: false, message: 'Invalid admin credentials' });
        }
        if (settings.adminFailedLogins) {
            await Settings.updateOne({ _id: settings._id }, { adminFailedLogins: 0, adminLockedUntil: null });
        }

        let user = await User.findOne({ email: 'admin@elite-fpl.com' });

        if (!user) {
            user = new User({
                firstName: 'Admin',
                lastName: 'User',
                email: 'admin@elite-fpl.com',
                phoneNumber: '0000000000',
                fplTeamId: '0',
                fplTeamName: 'Admin Team',
                managerName: 'System Admin',
                passwordHash: await bcrypt.hash(adminPassword, 10),
                isAdmin: true,
                isEmailVerified: true,
                verificationToken: null,
                verificationTokenExpiry: null,
                fplVerified: false
            });
            await user.save();
        } else {
            let needsSave = false;
            
            if (!user.firstName) { user.firstName = 'Admin'; needsSave = true; }
            if (!user.lastName) { user.lastName = 'User'; needsSave = true; }
            if (!user.phoneNumber) { user.phoneNumber = '0000000000'; needsSave = true; }
            if (!user.fplTeamName) { user.fplTeamName = 'Admin Team'; needsSave = true; }
            if (!user.managerName) { user.managerName = 'System Admin'; needsSave = true; }
            if (!user.fplTeamId) { user.fplTeamId = '0'; needsSave = true; }
            
            const isMatch = await bcrypt.compare(adminPassword, user.passwordHash);
            if (!isMatch) {
                user.passwordHash = await bcrypt.hash(adminPassword, 10);
                needsSave = true;
            }
            if (!user.isAdmin) {
                user.isAdmin = true;
                needsSave = true;
            }
            if (needsSave) {
                await user.save();
            }
        }

        const token = jwt.sign(
            { 
                userId: user._id, 
                email: user.email, 
                isAdmin: true,
                firstName: user.firstName,
                lastName: user.lastName,
                exp: sessionExp()
            },
            process.env.JWT_SECRET
        );

        res.json({
            success: true,
            token,
            sessionExpiry: nextDailyLogout(),
            user: {
                id: user._id,
                firstName: user.firstName,
                lastName: user.lastName,
                email: user.email,
                isAdmin: true
            }
        });
    } catch (error) {
        console.error('Admin login error:', error);
        res.status(500).json({ success: false, message: 'Admin login failed' });
    }
});

module.exports = router;
