const jwt = require('jsonwebtoken');
const User = require('../models/User');

const auth = async (req, res, next) => {
  try {
    const authHeader = req.header('Authorization');
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ success: false, message: 'No token, access denied' });
    }

    const token = authHeader.replace('Bearer ', '').trim();
    
    // Hard fail if JWT_SECRET is missing — don't use a fallback
    if (!process.env.JWT_SECRET) {
      console.error('FATAL: JWT_SECRET not set in environment');
      return res.status(500).json({ success: false, message: 'Server config error' });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    
    // Accept any common payload shape (login might use userId, id, or _id)
    const userId = decoded.userId || decoded.id || decoded._id;
    
    if (!userId) {
      return res.status(401).json({ success: false, message: 'Invalid token payload' });
    }

    const user = await User.findById(userId).select('-passwordHash -otpHash -resetOtpHash');
    
    if (!user) {
      return res.status(401).json({ success: false, message: 'User not found' });
    }

    // NOTE: Suspended users MUST still authenticate so they can pay to unsuspend.
    // Individual routes check suspension for non-payment actions if needed.
    req.user = user;
    req.token = token;
    next();
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ success: false, message: 'Token expired, please log in again' });
    }
    console.error('Auth middleware error:', error.message);
    res.status(401).json({ success: false, message: 'Invalid token' });
  }
};

const adminOnly = (req, res, next) => {
  if (!req.user || !req.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Admin access required' });
  }
  next();
};

module.exports = { auth, adminOnly };
