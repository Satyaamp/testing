const mongoose = require('mongoose');
const CategoryBudget = require('../models/categoryBudget.model');
const Category = require('../models/category.model');
const { sendActivityNotification } = require('./notification.service');
const { resolveUserNo } = require('../utils/userNo.util');
const { resolveCatNo } = require('../utils/catNo.util');

const EXCLUDED_BUDGET_CATEGORIES = new Set(['Carry Forward']);

function round2(value) {
  return Number((Number(value) || 0).toFixed(2));
}

function normalizeScope(scope, month, year) {
  const isMonth = scope === 'month';
  if (!isMonth) {
    return { scope: 'default', month: null, year: null };
  }
  const m = parseInt(month, 10);
  const y = parseInt(year, 10);
  if (!Number.isInteger(m) || m < 1 || m > 12) {
    throw new Error('Valid month (1-12) is required for month-specific budget');
  }
  if (!Number.isInteger(y) || y < 2000 || y > 2100) {
    throw new Error('Valid year (2000-2100) is required for month-specific budget');
  }
  return { scope: 'month', month: m, year: y };
}

function normalizeAmount(amount) {
  const parsed = Number(amount);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error('Budget amount must be a valid number >= 0');
  }
  return round2(parsed);
}

async function resolveCategoryId(uid, categoryName) {
  const escaped = categoryName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const found = await Category.findOne({
    $or: [
      { userId: uid, isArchived: { $ne: true }, name: new RegExp(`^${escaped}$`, 'i') },
      { isSystem: true, name: new RegExp(`^${escaped}$`, 'i') }
    ]
  }).select('_id').lean();
  return found ? found._id : null;
}

/**
 * Returns a map keyed by category name with resolved budget info for a month/year:
 * { [categoryName]: { amount, budgetId, source: 'default' | 'override', defaultAmount, month, year } }
 */
exports.getResolvedBudgetMap = async (userId, month, year) => {
  const uid = new mongoose.Types.ObjectId(userId);
  const m = month !== null && month !== undefined ? parseInt(month, 10) : null;
  const y = year !== null && year !== undefined ? parseInt(year, 10) : null;

  const query = { userId: uid };
  if (m && y) {
    query.$or = [
      { year: null, month: null },
      { year: y, month: m }
    ];
  } else {
    query.year = null;
    query.month = null;
  }

  const docs = await CategoryBudget.find(query).lean();
  const map = {};

  // First apply defaults
  for (const doc of docs) {
    if (doc.month === null && doc.year === null) {
      map[doc.category] = {
        amount: round2(doc.amount),
        budgetId: doc._id,
        source: 'default',
        defaultAmount: round2(doc.amount),
        month: null,
        year: null
      };
    }
  }

  // Then apply month-specific overrides on top
  if (m && y) {
    for (const doc of docs) {
      if (doc.month === m && doc.year === y) {
        const existingDefault = map[doc.category]?.defaultAmount ?? null;
        map[doc.category] = {
          amount: round2(doc.amount),
          budgetId: doc._id,
          source: 'override',
          defaultAmount: existingDefault,
          month: m,
          year: y
        };
      }
    }
  }

  return map;
};

/**
 * GET /api/budgets?month=12&year=2026
 */
exports.getBudgets = async (userId, month, year) => {
  const map = await exports.getResolvedBudgetMap(userId, month, year);
  return Object.entries(map)
    .map(([category, info]) => ({
      _id: info.budgetId,
      category,
      amount: info.amount,
      scope: info.source,
      month: info.month,
      year: info.year,
      defaultAmount: info.defaultAmount
    }))
    .sort((a, b) => a.category.localeCompare(b.category));
};

/**
 * PUT /api/budgets
 * Upsert a single category budget (default or month-specific override).
 * Passing amount === 0 deletes the budget entry for that scope cleanly.
 */
exports.upsertBudget = async (userId, payload = {}) => {
  const uid = new mongoose.Types.ObjectId(userId);
  const category = (payload.category || '').trim();
  if (!category) {
    throw new Error('Category name is required');
  }
  if (EXCLUDED_BUDGET_CATEGORIES.has(category)) {
    throw new Error(`Budget cannot be set for "${category}"`);
  }

  const amount = normalizeAmount(payload.amount);
  const { scope, month, year } = normalizeScope(payload.scope, payload.month, payload.year);

  // Setting amount to 0 removes the budget record for that scope
  if (amount === 0) {
    await CategoryBudget.findOneAndDelete({ userId: uid, category, month, year });
    sendActivityNotification(userId, { type: 'budget_deleted', category });
    return { category, amount: 0, scope, month, year, deleted: true };
  }

  const categoryId = payload.categoryId || (await resolveCategoryId(uid, category));
  const [userNo, catNo] = await Promise.all([
    resolveUserNo(userId),
    resolveCatNo(userId, category, categoryId)
  ]);

  const doc = await CategoryBudget.findOneAndUpdate(
    { userId: uid, category, month, year },
    {
      $set: {
        amount,
        categoryId: categoryId || null,
        userNo,
        catNo
      }
    },
    { upsert: true, new: true, runValidators: true }
  ).lean();

  sendActivityNotification(userId, {
    type: 'budget_updated',
    category: doc.category,
    amount: round2(doc.amount),
    scope,
    month: doc.month,
    year: doc.year
  });

  return {
    _id: doc._id,
    category: doc.category,
    amount: round2(doc.amount),
    scope,
    month: doc.month,
    year: doc.year
  };
};

/**
 * PUT /api/budgets/bulk
 * Save multiple category budgets in one atomic bulkWrite call.
 */
exports.bulkUpsertBudgets = async (userId, payload = {}) => {
  const uid = new mongoose.Types.ObjectId(userId);
  const { scope, month, year } = normalizeScope(payload.scope, payload.month, payload.year);
  const items = Array.isArray(payload.budgets) ? payload.budgets : [];

  if (items.length === 0) {
    return { saved: 0, removed: 0, scope, month, year };
  }

  // Preload user + system categories for categoryId mapping
  const categories = await Category.find({
    $or: [{ isSystem: true }, { userId: uid, isArchived: { $ne: true } }]
  }).select('_id name').lean();
  const catIdMap = new Map(categories.map(c => [c.name.toLowerCase(), c._id]));

  const ops = [];
  let saved = 0;
  let removed = 0;

  for (const item of items) {
    const category = (item.category || '').trim();
    if (!category || EXCLUDED_BUDGET_CATEGORIES.has(category)) continue;

    // Skip untouched empty inputs
    if (item.amount === '' || item.amount === null || item.amount === undefined) {
      continue;
    }

    const amount = normalizeAmount(item.amount);
    if (amount === 0) {
      ops.push({
        deleteOne: {
          filter: { userId: uid, category, month, year }
        }
      });
      removed++;
    } else {
      ops.push({
        updateOne: {
          filter: { userId: uid, category, month, year },
          update: {
            $set: {
              amount,
              categoryId: catIdMap.get(category.toLowerCase()) || null
            }
          },
          upsert: true
        }
      });
      saved++;
    }
  }

  if (ops.length > 0) {
    await CategoryBudget.bulkWrite(ops);
    sendActivityNotification(userId, { type: 'budget_bulk', saved, removed });
  }

  return { saved, removed, scope, month, year };
};

/**
 * DELETE /api/budgets/:id
 */
exports.deleteBudget = async (userId, budgetId) => {
  const uid = new mongoose.Types.ObjectId(userId);
  if (!mongoose.Types.ObjectId.isValid(budgetId)) {
    throw new Error('Invalid budget ID');
  }
  const deleted = await CategoryBudget.findOneAndDelete({ _id: budgetId, userId: uid }).lean();
  if (!deleted) {
    throw new Error('Budget not found');
  }
  sendActivityNotification(userId, { type: 'budget_deleted', category: deleted.category });
  return { deleted: true, _id: deleted._id, category: deleted.category };
};

exports.EXCLUDED_BUDGET_CATEGORIES = EXCLUDED_BUDGET_CATEGORIES;
exports.getBudgetStatus = function getBudgetStatus(budget, spent) {
  if (!budget || budget <= 0) return 'none';
  const pct = (spent / budget) * 100;
  if (pct > 100) return 'over';
  if (pct >= 80) return 'warning';
  return 'safe';
};
