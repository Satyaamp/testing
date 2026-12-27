const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../config/env');
const User = require('../models/user.model');
const { ACCESS_COOKIE_NAME, parseCookies } = require('../utils/session.util');

const DEMO_EMAIL = 'demouser@mail.com';

module.exports = async (req, res, next) => {
  try {
    let token = null;

    // 1. Prefer Authorization Bearer header if present
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.split(' ')[1];
    }

    // 2. Fallback to HttpOnly cookie (primary mechanism on same-origin / cookie-capable browsers)
    if (!token || token === 'undefined' || token === 'null' || token === '[object Object]') {
      const cookies = parseCookies(req.headers.cookie);
      token = cookies[ACCESS_COOKIE_NAME] || null;
    }

    if (!token || token === 'undefined' || token === 'null' || token === '[object Object]') {
      return res.status(401).json({ success: false, message: 'Unauthorized: No token provided' });
    }

    const decoded = jwt.verify(token, JWT_SECRET);
    if (decoded.purpose && decoded.purpose !== 'auth') {
      return res.status(401).json({ success: false, message: 'Unauthorized: Email verification required' });
    }

    // 3. Verify live user state: exists, email verified (except demo), and tokenVersion not revoked
    const user = await User.findById(decoded.id).select('email emailVerified tokenVersion').lean();
    if (!user) {
      return res.status(401).json({ success: false, message: 'Unauthorized: Account not found' });
    }
    const isDemo = user.email && String(user.email).toLowerCase() === DEMO_EMAIL;
    if (user.emailVerified !== true && !isDemo) {
      return res.status(401).json({ success: false, message: 'Unauthorized: Email verification required' });
    }
    const currentTv = user.tokenVersion ?? 0;
    const tokenTv = decoded.tv ?? 0;
    if (tokenTv !== currentTv) {
      return res.status(401).json({ success: false, message: 'Session revoked. Please log in again.' });
    }

    req.user = { ...decoded, id: String(user._id), email: user.email };
    next();
  } catch (err) {
    return res.status(401).json({
      success: false,
      message: err.name === 'TokenExpiredError' ? 'Token expired' : 'Unauthorized: Invalid token'
    });
  }
};
