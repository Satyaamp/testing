const Counter = require('../models/counter.model');
const User = require('../models/user.model');

// Lightweight in-memory cache (userId string -> userNo integer)
const userNoCache = new Map();

/**
 * Atomically reserves the next integer userNo (1, 2, 3, ...).
 * Safe under concurrent signups.
 */
async function getNextUserNo() {
  const counter = await Counter.findOneAndUpdate(
    { _id: 'userNo' },
    { $inc: { seq: 1 } },
    { upsert: true, new: true }
  ).lean();
  return counter.seq;
}

/**
 * Resolves a user's integer userNo for dual-write on child records.
 * - Returns cached value when available.
 * - Auto-assigns one atomically for any legacy user missing userNo.
 * - Never throws on failure (returns null so core writes stay resilient).
 */
async function resolveUserNo(userId) {
  if (!userId) return null;
  const key = String(userId);
  if (userNoCache.has(key)) return userNoCache.get(key);

  try {
    const user = await User.findById(userId).select('userNo').lean();
    if (!user) return null;
    if (Number.isInteger(user.userNo) && user.userNo > 0) {
      userNoCache.set(key, user.userNo);
      return user.userNo;
    }

    const nextNo = await getNextUserNo();
    const updated = await User.findOneAndUpdate(
      { _id: userId, $or: [{ userNo: { $exists: false } }, { userNo: null }] },
      { $set: { userNo: nextNo } },
      { new: true }
    ).select('userNo').lean();

    const finalNo = updated?.userNo || null;
    if (finalNo) userNoCache.set(key, finalNo);
    return finalNo;
  } catch (err) {
    console.warn('[userNo] resolve failed:', err.message);
    return null;
  }
}

function cacheUserNo(userId, userNo) {
  if (userId && Number.isInteger(userNo) && userNo > 0) {
    userNoCache.set(String(userId), userNo);
  }
}

module.exports = {
  getNextUserNo,
  resolveUserNo,
  cacheUserNo
};
