const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const User = require('../models/User');
const { sendVerificationEmail, sendOTPEmail, sendWelcomeEmail, sendPasswordResetEmail } = require('../services/email');

const router = express.Router();

// Hard-check JWT_SECRET at startup
if (!process.env.JWT_SECRET) {
    console.error('FATAL: JWT_SECRET is not set in environment variables');
}

// ============================================
// REGISTER
// ============================================
router.post('/register', async (req, res) => {
    try {
        const { firstName, lastName, fplTeamId, fplTeamName, phoneNumber, email, password, managerName, fplVerified } = req.body;

        if (!firstName || !lastName || !fplTeamId || !fplTeamName || !phoneNumber || !email || !password) {
            return res.status(400).json({ success: false, message: 'All fields are required' });
        }

        const normalizedFplTeamId = String(fplTeamId).trim();

        const existingUser = await User.findOne({ 
            $or: [{ email: email.toLowerCase() }, { fplTeamId: normalizedFplTeamId }] 
        });

        if (existingUser) {
            if (existingUser.email === email.toLowerCase()) {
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
            phoneNumber: phoneNumber.trim(),
            passwordHash,
            fplTeamId: normalizedFplTeamId,
            fplTeamName: fplTeamName.trim(),
            managerName: managerName ? managerName.trim() : '',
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

        if (!token) {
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

        res.redirect(`${process.env.APP_URL}/login.html?verified=true`);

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

        if (!email || !password) {
            return res.status(400).json({ success: false, message: 'Email and password required' });
        }

        const user = await User.findOne({ email: email.toLowerCase().trim() });
        if (!user) {
            return res.status(401).json({ success: false, message: 'Invalid credentials' });
        }

        if (!user.isEmailVerified) {
            return res.status(403).json({ 
                success: false, 
                message: 'Please verify your email first. Check your inbox!' 
            });
        }

        const isValidPassword = await bcrypt.compare(password, user.passwordHash);
        if (!isValidPassword) {
            return res.status(401).json({ success: false, message: 'Invalid credentials' });
        }

        const otp = Math.floor(100000 + Math.random() * 900000);
        const otpHash = await bcrypt.hash(otp.toString(), 10);

        user.otpHash = otpHash;
        user.otpExpiry = new Date(Date.now() + 5 * 60 * 1000);
        user.otpUsed = false;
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

        if (!userId || !otp) {
            return res.status(400).json({ success: false, message: 'User ID and OTP required' });
        }

        const user = await User.findById(userId);
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        if (!user.otpHash) {
            return res.status(400).json({ success: false, message: 'No OTP request found' });
        }

        if (new Date() > user.otpExpiry) {
            return res.status(400).json({ success: false, message: 'OTP has expired. Please request a new one.' });
        }

        if (user.otpUsed) {
            return res.status(400).json({ success: false, message: 'OTP has already been used' });
        }

        const isValid = await bcrypt.compare(otp.toString(), user.otpHash);
        if (!isValid) {
            return res.status(400).json({ success: false, message: 'Invalid OTP code' });
        }

        user.otpUsed = true;
        await user.save();

        const token = jwt.sign(
            { 
                userId: user._id, 
                email: user.email, 
                fplTeamId: user.fplTeamId,
                firstName: user.firstName,
                lastName: user.lastName,
                isAdmin: user.isAdmin || false
            },
            process.env.JWT_SECRET,
            { expiresIn: '7d' }
        );

        const now = new Date();
        const midnight = new Date(now);
        midnight.setHours(24, 0, 0, 0);
        const twelveHoursLater = new Date(now.getTime() + 12 * 60 * 60 * 1000);
        const sessionExpiry = twelveHoursLater < midnight ? twelveHoursLater : midnight;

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
// RESEND OTP
// ============================================
router.post('/resend-otp', async (req, res) => {
    try {
        const { userId } = req.body;

        if (!userId) {
            return res.status(400).json({ success: false, message: 'User ID required' });
        }

        const user = await User.findById(userId);
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        const otp = Math.floor(100000 + Math.random() * 900000);
        const otpHash = await bcrypt.hash(otp.toString(), 10);

        user.otpHash = otpHash;
        user.otpExpiry = new Date(Date.now() + 5 * 60 * 1000);
        user.otpUsed = false;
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

        const user = await User.findById(decoded.userId)
            .select('-passwordHash -otpHash -verificationToken -resetOtpHash');

        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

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
                missedMonths: user.missedMonths || []
            }
        });
    } catch (error) {
        if (error.name === 'TokenExpiredError') {
            return res.status(401).json({ success: false, message: 'Token expired, please log in again' });
        }
        console.error('Get me error:', error.message);
        res.status(401).json({ success: false, message: 'Invalid token' });
    }
});

// ============================================
// FORGOT PASSWORD
// ============================================
router.post('/forgot-password', async (req, res) => {
    try {
        const { email } = req.body;
        if (!email) {
            return res.status(400).json({ success: false, message: 'Email required' });
        }

        const user = await User.findOne({ email: email.toLowerCase().trim() });
        if (!user) {
            return res.json({ success: true, message: 'If an account exists, a reset code has been sent' });
        }

        const otp = Math.floor(100000 + Math.random() * 900000);
        const otpHash = await bcrypt.hash(otp.toString(), 10);

        user.resetOtpHash = otpHash;
        user.resetOtpExpiry = new Date(Date.now() + 10 * 60 * 1000);
        await user.save();

        try {
            await sendPasswordResetEmail(user.email, user.firstName, otp);
        } catch (emailErr) {
            console.error('Password reset email failed:', emailErr.message);
            return res.status(500).json({ success: false, message: 'Failed to send reset code. Please try again.' });
        }

        res.json({ success: true, message: 'If an account exists, a reset code has been sent' });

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
        if (!email || !otp || !newPassword) {
            return res.status(400).json({ success: false, message: 'Email, reset code and new password required' });
        }

        if (newPassword.length < 6) {
            return res.status(400).json({ success: false, message: 'Password must be at least 6 characters' });
        }

        const user = await User.findOne({ email: email.toLowerCase().trim() });
        if (!user || !user.resetOtpHash) {
            return res.status(400).json({ success: false, message: 'Invalid or expired reset code' });
        }

        if (new Date() > user.resetOtpExpiry) {
            return res.status(400).json({ success: false, message: 'Reset code has expired' });
        }

        const isValid = await bcrypt.compare(otp.toString(), user.resetOtpHash);
        if (!isValid) {
            return res.status(400).json({ success: false, message: 'Invalid reset code' });
        }

        const passwordHash = await bcrypt.hash(newPassword, 10);
        user.passwordHash = passwordHash;
        user.resetOtpHash = null;
        user.resetOtpExpiry = null;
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
router.post('/admin-login', async (req, res) => {
    try {
        const { username, password } = req.body;

        const adminUsername = process.env.ADMIN_USERNAME;
        const adminPassword = process.env.ADMIN_PASSWORD;

        if (!adminUsername || !adminPassword) {
            console.error('Missing ADMIN_USERNAME or ADMIN_PASSWORD env vars');
            return res.status(500).json({ success: false, message: 'Server configuration error' });
        }

        if (username !== adminUsername || password !== adminPassword) {
            return res.status(401).json({ success: false, message: 'Invalid admin credentials' });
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
                lastName: user.lastName
            },
            process.env.JWT_SECRET,
            { expiresIn: '7d' }
        );

        res.json({
            success: true,
            token,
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
        res.status(500).json({ success: false, message: error.message });
    }
});

module.exports = router;