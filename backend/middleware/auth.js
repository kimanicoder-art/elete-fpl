const jwt = require('jsonwebtoken');
const User = require('../models/User');

const auth = async (req, res, next) => {
  try {
    const authHeader = req.header('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ success: false, message: 'No token, access denied' });
    }

    const token = authHeader.replace('Bearer ', '');
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    
    // ✅ FIXED: Use decoded.userId (not decoded.id)
    const user = await User.findById(decoded.userId).select('-passwordHash -otpHash');
    
    if (!user) {
      return res.status(401).json({ success: false, message: 'User not found' });
    }

    if (user.suspended) {
      return res.status(403).json({ success: false, message: 'Account suspended' });
    }

    req.user = user;
    req.token = token;
    next();
  } catch (error) {
    console.error('Auth middleware error:', error.message);
    res.status(401).json({ success: false, message: 'Invalid token' });
  }
};

const adminOnly = (req, res, next) => {
  // ✅ FIXED: Check isAdmin boolean (not role string)
  if (!req.user || !req.user.isAdmin) {
    return res.status(403).json({ success: false, message: 'Admin access required' });
  }
  next();
};

module.exports = { auth, adminOnly };
