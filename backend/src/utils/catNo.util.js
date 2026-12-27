const mongoose = require('mongoose');
const Counter = require('../models/counter.model');
const Category = require('../models/category.model');

// Cache key: `${userId||'system'}::${nameLower}` -> catNo integer
const catNoCache = new Map();

function escapeRegex(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Atomically reserves the next integer catNo (1, 2, 3, ...).
 * Safe under concurrent category creations.
 */
async function getNextCatNo() {
  const counter = await Counter.findOneAndUpdate(
    { _id: 'catNo' },
    { $inc: { seq: 1 } },
    { upsert: true, new: true }
  ).lean();
  return counter.seq;
}

/**
 * Ensures a Category document has a valid integer catNo and returns it.
 */
async function ensureCategoryDocHasCatNo(catDoc) {
  if (!catDoc) return null;
  if (Number.isInteger(catDoc.catNo) && catDoc.catNo > 0) return catDoc.catNo;

  const nextNo = await getNextCatNo();
  const updated = await Category.findOneAndUpdate(
    { _id: catDoc._id, $or: [{ catNo: { $exists: false } }, { catNo: null }] },
    { $set: { catNo: nextNo } },
    { new: true }
  ).select('catNo').lean();

  return updated?.catNo || null;
}

/**
 * Resolves a category's integer catNo for dual-write on Expense, CategoryBudget, and Patch.
 * - Prefers the user's own custom category over global system defaults.
 * - Falls back safely to null (never breaks core writes) if a category string is unmatched.
 */
async function resolveCatNo(userId, categoryName, categoryId = null) {
  const cleanName = String(categoryName || '').trim();
  const cacheKey = categoryId
    ? `id::${String(categoryId)}`
    : `${userId ? String(userId) : 'system'}::${cleanName.toLowerCase()}`;

  if (cacheKey && catNoCache.has(cacheKey)) {
    return catNoCache.get(cacheKey);
  }

  try {
    let catDoc = null;

    if (categoryId && mongoose.Types.ObjectId.isValid(categoryId)) {
      catDoc = await Category.findById(categoryId).select('_id catNo name userId').lean();
    }

    if (!catDoc && cleanName) {
      const nameRegex = new RegExp(`^${escapeRegex(cleanName)}$`, 'i');
      if (userId && mongoose.Types.ObjectId.isValid(userId)) {
        catDoc = await Category.findOne({
          userId: new mongoose.Types.ObjectId(userId),
          name: nameRegex
        }).select('_id catNo name userId').lean();
      }
      if (!catDoc) {
        catDoc = await Category.findOne({
          isSystem: true,
          name: nameRegex
        }).select('_id catNo name userId').lean();
      }
    }

    if (!catDoc) return null;
    const catNo = await ensureCategoryDocHasCatNo(catDoc);
    if (catNo) {
      catNoCache.set(cacheKey, catNo);
      if (catDoc._id) catNoCache.set(`id::${String(catDoc._id)}`, catNo);
    }
    return catNo;
  } catch (err) {
    console.warn('[catNo] resolve failed:', err.message);
    return null;
  }
}

function cacheCatNo(userId, name, catNo, categoryId = null) {
  if (!Number.isInteger(catNo) || catNo <= 0) return;
  if (categoryId) catNoCache.set(`id::${String(categoryId)}`, catNo);
  if (name) {
    catNoCache.set(`${userId ? String(userId) : 'system'}::${String(name).trim().toLowerCase()}`, catNo);
  }
}

module.exports = {
  getNextCatNo,
  resolveCatNo,
  cacheCatNo
};
