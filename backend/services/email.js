const { Resend } = require('resend');
const resend = new Resend(process.env.RESEND_API_KEY);

// ============================================
// 1. WELCOME EMAIL — After registration
// ============================================
async function sendWelcomeEmail(email, firstName) {
    try {
        const { data, error } = await resend.emails.send({
            from: process.env.EMAIL_FROM || 'Elite FPL <noreply@elite-fpl.com>',
            to: email,
            subject: '🏆 Welcome to Elite FPL!',
            html: `
                <!DOCTYPE html>
                <html>
                <head>
                    <style>
                        body { font-family: Arial, sans-serif; background: #f4f7fc; padding: 20px; }
                        .container { max-width: 500px; margin: 0 auto; background: white; border-radius: 12px; padding: 40px; }
                        .header { text-align: center; border-bottom: 2px solid #1e6f5c; padding-bottom: 20px; }
                        .header h1 { color: #1e6f5c; }
                        .button { display: inline-block; background: #1e6f5c; color: white; padding: 12px 30px; border-radius: 40px; text-decoration: none; margin: 20px 0; }
                        .footer { text-align: center; color: #999; font-size: 0.8rem; margin-top: 20px; border-top: 1px solid #eee; padding-top: 20px; }
                    </style>
                </head>
                <body>
                    <div class="container">
                        <div class="header"><h1>🏆 Elite FPL</h1></div>
                        <h2>Welcome, ${firstName}! 🎉</h2>
                        <p>Your account has been created successfully. You're now part of the Elite FPL community.</p>
                        <ul style="color:#555;line-height:1.8;">
                            <li>💰 Compete for weekly cash prizes</li>
                            <li>📆 Monthly subscriptions auto-tracked</li>
                            <li>⚔️ 1v1 challenges against other managers</li>
                        </ul>
                        <div style="text-align:center;">
                            <a href="${process.env.APP_URL}/login.html" class="button">Login to Dashboard</a>
                        </div>
                        <div class="footer">
                            <p>Good luck this gameweek! 🍀</p>
                            <p>Elite FPL - Fantasy Premier League Platform</p>
                        </div>
                    </div>
                </body>
                </html>
            `
        });

        if (error) throw error;
        console.log('✅ Welcome email sent to:', email);
        return { success: true, data };
    } catch (error) {
        console.error('❌ Welcome email failed:', error);
        return { success: false, error };
    }
}

// ============================================
// 2. VERIFICATION EMAIL — After registration
// ============================================
async function sendVerificationEmail(email, firstName, token) {
    try {
        const verificationLink = `${process.env.APP_URL}/api/auth/verify?token=${token}`;

        const { data, error } = await resend.emails.send({
            from: process.env.EMAIL_FROM || 'Elite FPL <noreply@elite-fpl.com>',
            to: email,
            subject: '✅ Verify Your Email - Elite FPL',
            html: `
                <!DOCTYPE html>
                <html>
                <head>
                    <style>
                        body { font-family: Arial, sans-serif; background: #f4f7fc; padding: 20px; }
                        .container { max-width: 500px; margin: 0 auto; background: white; border-radius: 12px; padding: 40px; }
                        .header { text-align: center; border-bottom: 2px solid #1e6f5c; padding-bottom: 20px; }
                        .header h1 { color: #1e6f5c; }
                        .button { display: inline-block; background: #1e6f5c; color: white; padding: 12px 30px; border-radius: 40px; text-decoration: none; margin: 20px 0; }
                        .footer { text-align: center; color: #999; font-size: 0.8rem; margin-top: 20px; border-top: 1px solid #eee; padding-top: 20px; }
                    </style>
                </head>
                <body>
                    <div class="container">
                        <div class="header"><h1>🏆 Elite FPL</h1></div>
                        <h2>Hello ${firstName}! 👋</h2>
                        <p>Welcome to Elite FPL! Please verify your email address to complete registration.</p>
                        <div style="text-align: center;">
                            <a href="${verificationLink}" class="button">✅ Verify Email</a>
                        </div>
                        <p style="color: #999; font-size: 0.85rem;">This link expires in 24 hours.</p>
                        <div class="footer">
                            <p>If you didn't create an account, please ignore this email.</p>
                            <p>Elite FPL - Fantasy Premier League Platform</p>
                        </div>
                    </div>
                </body>
                </html>
            `
        });

        if (error) throw error;
        console.log('✅ Verification email sent to:', email);
        return { success: true, data };
    } catch (error) {
        console.error('❌ Verification email failed:', error);
        return { success: false, error };
    }
}

// ============================================
// 3. PASSWORD RESET EMAIL — When user requests reset
// ============================================
async function sendPasswordResetEmail(email, firstName, otp) {
    try {
        const { data, error } = await resend.emails.send({
            from: process.env.EMAIL_FROM || 'Elite FPL <noreply@elite-fpl.com>',
            to: email,
            subject: '🔐 Reset Your Elite FPL Password',
            html: `
                <!DOCTYPE html>
                <html>
                <head>
                    <style>
                        body { font-family: Arial, sans-serif; background: #f4f7fc; padding: 20px; }
                        .container { max-width: 500px; margin: 0 auto; background: white; border-radius: 12px; padding: 40px; }
                        .header { text-align: center; border-bottom: 2px solid #1e6f5c; padding-bottom: 20px; }
                        .header h1 { color: #1e6f5c; }
                        .code { font-size: 2.5rem; font-weight: 800; color: #dc2626; text-align: center; padding: 20px; letter-spacing: 8px; background: #fef2f2; border-radius: 12px; margin: 16px 0; }
                        .footer { text-align: center; color: #999; font-size: 0.8rem; margin-top: 20px; border-top: 1px solid #eee; padding-top: 20px; }
                    </style>
                </head>
                <body>
                    <div class="container">
                        <div class="header"><h1>🏆 Elite FPL</h1></div>
                        <h2>Password Reset Requested 🔐</h2>
                        <p>Hi ${firstName},</p>
                        <p>We received a request to reset your Elite FPL password. Use this code:</p>
                        <div class="code">${otp}</div>
                        <p>This code expires in <strong>10 minutes</strong>.</p>
                        <p style="color:#dc2626;font-size:0.85rem;">If you didn't request this, your account is safe — just ignore this email.</p>
                        <div class="footer">
                            <p>Elite FPL - Fantasy Premier League Platform</p>
                        </div>
                    </div>
                </body>
                </html>
            `
        });

        if (error) throw error;
        console.log('✅ Password reset email sent to:', email);
        return { success: true, data };
    } catch (error) {
        console.error('❌ Password reset email failed:', error);
        return { success: false, error };
    }
}

// ============================================
// 4. LOGIN OTP EMAIL — When user logs in
// ============================================
async function sendOTPEmail(email, firstName, otp) {
    try {
        const { data, error } = await resend.emails.send({
            from: process.env.EMAIL_FROM || 'Elite FPL <noreply@elite-fpl.com>',
            to: email,
            subject: '🔐 Your Elite FPL Login Code',
            html: `
                <!DOCTYPE html>
                <html>
                <head>
                    <style>
                        body { font-family: Arial, sans-serif; background: #f4f7fc; padding: 20px; }
                        .container { max-width: 500px; margin: 0 auto; background: white; border-radius: 12px; padding: 40px; }
                        .header { text-align: center; border-bottom: 2px solid #1e6f5c; padding-bottom: 20px; }
                        .header h1 { color: #1e6f5c; }
                        .code { font-size: 2.5rem; font-weight: 800; color: #1e6f5c; text-align: center; padding: 20px; letter-spacing: 8px; }
                        .footer { text-align: center; color: #999; font-size: 0.8rem; margin-top: 20px; border-top: 1px solid #eee; padding-top: 20px; }
                    </style>
                </head>
                <body>
                    <div class="container">
                        <div class="header"><h1>🏆 Elite FPL</h1></div>
                        <h2>Hello ${firstName}! 👋</h2>
                        <p>Your login code is:</p>
                        <div class="code">${otp}</div>
                        <p>This code expires in <strong>5 minutes</strong>.</p>
                        <div class="footer">
                            <p>If you didn't request this code, please ignore this email.</p>
                            <p>Never share this code with anyone.</p>
                        </div>
                    </div>
                </body>
                </html>
            `
        });

        if (error) throw error;
        console.log('✅ OTP email sent to:', email);
        return { success: true, data };
    } catch (error) {
        console.error('❌ OTP email failed:', error);
        return { success: false, error };
    }
}

module.exports = { 
    sendWelcomeEmail, 
    sendVerificationEmail, 
    sendPasswordResetEmail, 
    sendOTPEmail 
};