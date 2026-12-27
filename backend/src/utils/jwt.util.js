const jwt = require('jsonwebtoken');
const { JWT_SECRET, JWT_EXPIRES_IN } = require('../config/env');

const ACCESS_EXPIRES_IN = process.env.ACCESS_TOKEN_EXPIRES_IN || '15m';

exports.generateAccessToken = (payload) =>
  jwt.sign(
    { ...payload, purpose: 'auth' },
    JWT_SECRET,
    { expiresIn: ACCESS_EXPIRES_IN }
  );

// Kept for backward compatibility where needed
exports.generateToken = (payload) =>
  jwt.sign(
    { ...payload, purpose: 'auth' },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN || ACCESS_EXPIRES_IN }
  );
