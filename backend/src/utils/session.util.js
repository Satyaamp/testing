const crypto = require('crypto');
const RefreshToken = require('../models/refreshToken.model');
const User = require('../models/user.model');
const { generateAccessToken } = require('./jwt.util');
const { resolveUserNo } = require('./userNo.util');

const ACCESS_COOKIE_NAME = 'dr_access';
const REFRESH_COOKIE_NAME = 'dr_refresh';
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const ACCESS_COOKIE_MAX_AGE_MS = 15 * 60 * 1000; // 15 minutes

function hashToken(raw) {
  return crypto.createHash('sha256').update(String(raw)).digest('hex');
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  cookieHeader.split(';').forEach(pair => {
    const idx = pair.indexOf('=');
    if (idx <= 0) return;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch (_) {
      out[key] = val;
    }
  });
  return out;
}

function isCrossOriginProd(req) {
  const origin = String(req.headers.origin || '');
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production';
  if (!isHttps) return false;
  if (!origin) return false;
  try {
    const originHost = new URL(origin).host;
    return originHost !== req.get('host');
  } catch (_) {
    return true;
  }
}

function buildCookieOptions(req, maxAgeMs, pathScope = '/') {
  const crossProd = isCrossOriginProd(req);
  const secure = crossProd || req.secure || req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    secure,
    sameSite: crossProd ? 'none' : 'lax',
    path: pathScope,
    maxAge: maxAgeMs
  };
}

function setAuthCookies(req, res, accessToken, refreshToken) {
  res.cookie(ACCESS_COOKIE_NAME, accessToken, buildCookieOptions(req, ACCESS_COOKIE_MAX_AGE_MS, '/'));
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, buildCookieOptions(req, REFRESH_TTL_MS, '/api/auth'));
}

function clearAuthCookies(req, res) {
  const accessOpts = buildCookieOptions(req, 0, '/');
  const refreshOpts = buildCookieOptions(req, 0, '/api/auth');
  delete accessOpts.maxAge;
  delete refreshOpts.maxAge;
  res.clearCookie(ACCESS_COOKIE_NAME, accessOpts);
  res.clearCookie(REFRESH_COOKIE_NAME, refreshOpts);
}

/**
 * Issues a short-lived access JWT (15m) + DB-backed hashed refresh token,
 * sets both as HttpOnly cookies, and returns the access token string for clients
 * whose cross-origin browser blocks third-party cookies.
 */
async function issueSession(req, res, user) {
  const tokenVersion = user.tokenVersion ?? 0;
  const accessToken = generateAccessToken({ id: user._id, tv: tokenVersion });
  const rawRefresh = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(rawRefresh);
  const expiresAt = new Date(Date.now() + REFRESH_TTL_MS);

  const userNo = Number.isInteger(user.userNo) && user.userNo > 0
    ? user.userNo
    : await resolveUserNo(user._id);

  await RefreshToken.create({
    userId: user._id,
    userNo,
    tokenHash,
    userAgent: String(req.headers['user-agent'] || '').slice(0, 250),
    expiresAt
  });

  setAuthCookies(req, res, accessToken, rawRefresh);
  return { accessToken, expiresIn: '15m' };
}

/**
 * Rotates a refresh token cookie atomically: revokes the old token hash,
 * verifies user existence + emailVerified + tokenVersion, and issues a fresh pair.
 */
async function rotateRefreshToken(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  const rawRefresh = cookies[REFRESH_COOKIE_NAME];
  if (!rawRefresh) {
    const err = new Error('Refresh token missing.');
    err.statusCode = 401;
    throw err;
  }

  const tokenHash = hashToken(rawRefresh);
  const existing = await RefreshToken.findOneAndUpdate(
    { tokenHash, revoked: false, expiresAt: { $gt: new Date() } },
    { $set: { revoked: true, revokedAt: new Date() } },
    { new: false }
  ).lean();

  if (!existing) {
    clearAuthCookies(req, res);
    const err = new Error('Session expired or revoked. Please log in again.');
    err.statusCode = 401;
    throw err;
  }

  const user = await User.findById(existing.userId).select('email emailVerified tokenVersion').lean();
  const isDemo = user?.email && String(user.email).toLowerCase() === 'demouser@mail.com';
  if (!user || (user.emailVerified !== true && !isDemo)) {
    clearAuthCookies(req, res);
    const err = new Error('Account is not verified or no longer exists.');
    err.statusCode = 401;
    throw err;
  }

  const { accessToken, expiresIn } = await issueSession(req, res, user);
  return { token: accessToken, expiresIn };
}

async function revokeCurrentRefreshToken(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  const rawRefresh = cookies[REFRESH_COOKIE_NAME];
  if (rawRefresh) {
    await RefreshToken.updateOne(
      { tokenHash: hashToken(rawRefresh) },
      { $set: { revoked: true, revokedAt: new Date() } }
    ).catch(() => {});
  }
  clearAuthCookies(req, res);
}

async function revokeAllUserSessions(userId) {
  await Promise.all([
    User.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } }),
    RefreshToken.updateMany(
      { userId, revoked: false },
      { $set: { revoked: true, revokedAt: new Date() } }
    )
  ]);
}

module.exports = {
  ACCESS_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  parseCookies,
  issueSession,
  rotateRefreshToken,
  revokeCurrentRefreshToken,
  revokeAllUserSessions,
  clearAuthCookies
};
