const mongoose = require('mongoose');
const Expense = require('../models/expense.model');
const Income = require('../models/income.model');
const budgetService = require('./budget.service');
const { sendActivityNotification } = require('./notification.service');
const { extractMonthYear, assertMonthUnlockedForUser } = require('../utils/date.util');
const { resolveUserNo } = require('../utils/userNo.util');
const { resolveCatNo } = require('../utils/catNo.util');
const ExpAttachment = require('../models/expAttachment.model');
const cloudinary = require('../config/cloudinary');

async function sanitizeExpenseAttNo(userId, rawAttNo) {
  if (rawAttNo === null || rawAttNo === undefined || rawAttNo === '') return null;
  const num = parseInt(rawAttNo, 10);
  if (!Number.isInteger(num) || num <= 0) return null;
  const exists = await ExpAttachment.findOne({ attNo: num, userId }).select('attNo').lean();
  return exists ? exists.attNo : null;
}

async function cleanupExpenseAttachment(userId, attNo) {
  if (!attNo) return;
  try {
    const deleted = await ExpAttachment.findOneAndDelete({ attNo, userId }).lean();
    if (deleted && deleted.publicId) {
      cloudinary.uploader.destroy(deleted.publicId).catch(() => {});
    }
  } catch (err) {
    console.warn('[Attachment Cleanup]', err.message);
  }
}



// ---------------- CREATE EXPENSE ----------------
exports.createExpense = async (userId, data, { skipNotify = false } = {}) => {
  const { month, year } = extractMonthYear(data.date);
  await assertMonthUnlockedForUser(userId, year, month);
  const uid = new mongoose.Types.ObjectId(userId);
  const amount = Number(Number(data.amount).toFixed(2));

  if (!amount || amount <= 0) {
    throw new Error('Amount must be a positive number');
  }

  // 1. Calculate Total Income for the target month
  const [incomeAgg] = await Income.aggregate([
    { $match: { userId: uid, month, year } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const totalIncome = Number((incomeAgg?.total || 0).toFixed(2));

  // 2. Calculate Total Expense for the target month
  const [expenseAgg] = await Expense.aggregate([
    { $match: { userId: uid, month, year } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const totalExpense = Number((expenseAgg?.total || 0).toFixed(2));

  // 3. Verify Budget (Round to 2 decimal places to prevent floating point precision errors)
  const remainingBalance = Number((totalIncome - totalExpense).toFixed(2));
  const isOverBudget = amount > remainingBalance;
  const overBudgetAmount = isOverBudget ? Number((amount - remainingBalance).toFixed(2)) : 0;

  console.log(`[Budget Check] User: ${userId} | Month: ${month}/${year}`);
  console.log(`Income: ${totalIncome} | Expense: ${totalExpense} | Balance: ${remainingBalance} | Attempting: ${amount} | OverBudget: ${isOverBudget}`);

  const [userNo, catNo, attNo] = await Promise.all([
    resolveUserNo(userId),
    resolveCatNo(userId, data.category),
    sanitizeExpenseAttNo(userId, data.attNo)
  ]);
  const expense = await Expense.create({
    ...data,
    source: data.source || 'dashboard',
    amount,
    isOverBudget,
    userId,
    userNo,
    catNo,
    attNo,
    month,
    year
  });

  const expenseObj = expense.toObject();
  expenseObj.isOverBudget = isOverBudget;
  expenseObj.overBudgetAmount = overBudgetAmount;

  if (!skipNotify) {
    sendActivityNotification(userId, {
      type: 'expense_created',
      amount,
      category: expenseObj.category,
      description: expenseObj.description,
      isOverBudget
    });
  }

  return expenseObj;
};


// ---------------- WEEKLY EXPENSE ----------------
exports.getWeekly = async (userId, startDate, endDate) => {
  const uid = new mongoose.Types.ObjectId(userId);

  let query = { userId: uid };

  if (startDate || endDate) {
    query.date = {};
    if (startDate) query.date.$gte = new Date(startDate);
    if (endDate) {
      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);
      query.date.$lte = end;
    }
    // If date range is provided, return all matching data (for charts)
    return Expense.find(query).sort({ date: -1, _id: -1 });
  }

  // Default: Last 7 days, limit 3 (for Recent Expenses list)
  return Expense.find({
    userId: uid,
    date: { $gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) }
  })
    .sort({ date: -1, _id: -1 })   // latest first
    .limit(3);
};



// ---------------- CATEGORY SUMMARY ----------------
exports.categorySummary = async (userId, startDate, endDate) => {
  const uid = new mongoose.Types.ObjectId(userId);

  const matchStage = { userId: uid };

  if (startDate || endDate) {
    matchStage.date = {};
    if (startDate) matchStage.date.$gte = new Date(startDate);
    if (endDate) {
      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);
      matchStage.date.$lte = end;
    }
  }

  return Expense.aggregate([
    { $match: matchStage },
    {
      $group: {
        _id: '$category',
        total: { $sum: '$amount' }
      }
    }
  ]);
};


// ---------------- REMAINING BALANCE ----------------
exports.getRemainingBalance = async (userId) => {
  const uid = new mongoose.Types.ObjectId(userId);

  const [expenseAgg] = await Expense.aggregate([
    { $match: { userId: uid } },
    {
      $group: {
        _id: null,
        totalExpense: { $sum: '$amount' }
      }
    }
  ]);

  const [incomeAgg] = await Income.aggregate([
    { $match: { userId: uid } },
    {
      $group: {
        _id: null,
        totalIncome: { $sum: '$amount' }
      }
    }
  ]);

  const totalExpense = expenseAgg?.totalExpense || 0;
  const totalIncome = incomeAgg?.totalIncome || 0;
  const remaining = totalIncome - totalExpense;

  // ✅ FIXED: Rounded to 2 decimal places
  return {
    totalIncome: Number(totalIncome.toFixed(2)),
    totalExpense: Number(totalExpense.toFixed(2)),
    remainingBalance: Number(remaining.toFixed(2))
  };
};


// ---------------- HIERARCHY BREAKDOWN (YEARS & MONTHS) ----------------
exports.getHierarchyBreakdown = async (userId) => {
  const uid = new mongoose.Types.ObjectId(userId);

  const [incomeAgg, expenseAgg] = await Promise.all([
    Income.aggregate([
      { $match: { userId: uid } },
      {
        $group: {
          _id: { year: "$year", month: "$month" },
          totalIncome: { $sum: "$amount" },
          count: { $sum: 1 }
        }
      }
    ]),
    Expense.aggregate([
      { $match: { userId: uid } },
      {
        $group: {
          _id: { year: "$year", month: "$month" },
          totalExpense: { $sum: "$amount" },
          count: { $sum: 1 }
        }
      }
    ])
  ]);

  const monthNames = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
  ];

  const yearMap = {};

  const ensureYearMonth = (year, month) => {
    if (!year) return null;
    if (!yearMap[year]) {
      yearMap[year] = {
        year: Number(year),
        totalIncome: 0,
        totalExpense: 0,
        balance: 0,
        incomeCount: 0,
        expenseCount: 0,
        months: {}
      };
    }
    if (month && !yearMap[year].months[month]) {
      yearMap[year].months[month] = {
        month: Number(month),
        name: monthNames[month - 1] || `Month ${month}`,
        income: 0,
        expense: 0,
        balance: 0,
        incomeCount: 0,
        expenseCount: 0
      };
    }
    return yearMap[year];
  };

  for (const item of incomeAgg) {
    const y = item._id.year;
    const m = item._id.month;
    if (y) {
      const yearObj = ensureYearMonth(y, m);
      const inc = Number(item.totalIncome.toFixed(2));
      yearObj.totalIncome = Number((yearObj.totalIncome + inc).toFixed(2));
      yearObj.incomeCount += item.count;
      if (m && yearObj.months[m]) {
        yearObj.months[m].income = inc;
        yearObj.months[m].incomeCount = item.count;
      }
    }
  }

  for (const item of expenseAgg) {
    const y = item._id.year;
    const m = item._id.month;
    if (y) {
      const yearObj = ensureYearMonth(y, m);
      const exp = Number(item.totalExpense.toFixed(2));
      yearObj.totalExpense = Number((yearObj.totalExpense + exp).toFixed(2));
      yearObj.expenseCount += item.count;
      if (m && yearObj.months[m]) {
        yearObj.months[m].expense = exp;
        yearObj.months[m].expenseCount = item.count;
      }
    }
  }

  const result = Object.values(yearMap).map(y => {
    y.balance = Number((y.totalIncome - y.totalExpense).toFixed(2));
    y.months = Object.values(y.months)
      .map(m => {
        m.balance = Number((m.income - m.expense).toFixed(2));
        return m;
      })
      .sort((a, b) => b.month - a.month);
    return y;
  }).sort((a, b) => b.year - a.year);

  return result;
};


// ---------------- PAGINATED TRANSACTIONS LIST ----------------
exports.getPaginatedTransactions = async (userId, query = {}) => {
  const uid = new mongoose.Types.ObjectId(userId);
  const {
    year,
    month,
    page = 1,
    limit = 10,
    type = 'all',
    search = '',
    category = '',
    date = '',
    minAmount = null,
    maxAmount = null,
    status = 'all',
    sortBy = 'date',
    sortOrder = 'desc'
  } = query;

  const pageNum = Math.max(1, parseInt(page) || 1);
  const limitNum = Math.max(1, parseInt(limit) || 10);

  const expMatch = { userId: uid };
  const incMatch = { userId: uid };

  if (query.startDate || query.endDate) {
    const range = {};
    if (query.startDate) range.$gte = new Date(query.startDate);
    if (query.endDate) {
      const end = new Date(query.endDate);
      end.setHours(23, 59, 59, 999);
      range.$lte = end;
    }
    expMatch.date = range;
    incMatch.date = range;
  } else {
    if (year) {
      expMatch.year = parseInt(year);
      incMatch.year = parseInt(year);
    }
    if (month) {
      expMatch.month = parseInt(month);
      incMatch.month = parseInt(month);
    }
  }

  // 1. Fetch Month KPIs (unfiltered by text/type, for overall banner)
  // Run lightweight distinct('year') only on page 1 so scrolling/paging stays ultra-fast
  const [allMonthExp, allMonthInc, expYears, incYears] = await Promise.all([
    Expense.find(expMatch, 'amount category isOverBudget').lean(),
    Income.find(incMatch, 'amount source').lean(),
    pageNum === 1 ? Expense.distinct('year', { userId: uid }) : Promise.resolve(null),
    pageNum === 1 ? Income.distinct('year', { userId: uid }) : Promise.resolve(null)
  ]);

  const availableYears = (expYears && incYears)
    ? [...new Set([...expYears, ...incYears].filter(y => Number.isInteger(y) && y > 1900))].sort((a, b) => b - a)
    : null;

  const monthExpense = allMonthExp.reduce((s, e) => s + (e.amount || 0), 0);
  const monthIncome = allMonthInc.reduce((s, i) => s + (i.amount || 0), 0);
  const totalMonthCount = allMonthExp.length + allMonthInc.length;

  // Extract all expense categories for dynamic filter (NO Income in categories)
  const distinctCategories = [...new Set(allMonthExp.map(e => e.category).filter(Boolean))].sort();

  // 2. Apply Filters
  if (date) {
    let dayStart;
    let dayEnd;
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(date).trim())) {
      const isoDate = String(date).trim();
      dayStart = new Date(`${isoDate}T00:00:00.000+05:30`);
      dayEnd = new Date(`${isoDate}T23:59:59.999+05:30`);
    } else {
      dayStart = new Date(date);
      dayStart.setHours(0, 0, 0, 0);
      dayEnd = new Date(date);
      dayEnd.setHours(23, 59, 59, 999);
    }

    expMatch.date = { $gte: dayStart, $lte: dayEnd };
    incMatch.date = { $gte: dayStart, $lte: dayEnd };
  }

  if (minAmount || maxAmount) {
    const amtFilter = {};
    if (minAmount) amtFilter.$gte = parseFloat(minAmount);
    if (maxAmount) amtFilter.$lte = parseFloat(maxAmount);
    expMatch.amount = amtFilter;
    incMatch.amount = amtFilter;
  }

  if (category) {
    const safeCat = category.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    expMatch.category = new RegExp(`^${safeCat}$`, 'i');
    incMatch._id = null; // Incomes do not have an expense category
  }

  if (search) {
    const rawSearch = String(search).trim();
    const safeSearch = rawSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(safeSearch, 'i');
    const expOr = [{ category: regex }, { description: regex }];
    const incOr = [{ source: regex }];
    if (/^\d+(\.\d{1,2})?$/.test(rawSearch)) {
      const exactAmt = Number(rawSearch);
      expOr.push({ amount: exactAmt });
      incOr.push({ amount: exactAmt });
    }
    expMatch.$or = expOr;
    incMatch.$or = incOr;
  }

  if (status === 'overBudget') {
    expMatch.isOverBudget = true;
    incMatch._id = null; // Incomes can't be over-budget
  } else if (status === 'normal') {
    expMatch.isOverBudget = { $ne: true };
  }

  // 3. Query based on type
  let fetchedExpenses = [];
  let fetchedIncomes = [];

  if (type === 'all' || type === 'expense') {
    fetchedExpenses = await Expense.find(expMatch).sort({ date: -1, _id: -1 }).lean();
  }
  if (type === 'all' || type === 'income') {
    if (status !== 'overBudget' && incMatch._id !== null) {
      fetchedIncomes = await Income.find(incMatch).sort({ date: -1, _id: -1 }).lean();
    }
  }

  // Format and merge
  const unified = [
    ...fetchedExpenses.map(e => ({
      _id: e._id,
      createdAt: e.createdAt,
      type: 'expense',
      category: e.category,
      amount: e.amount,
      date: e.date,
      description: e.description || '-',
      source: e.source || 'manual',
      attNo: e.attNo || null,
      isOverBudget: !!e.isOverBudget,
      year: e.year,
      month: e.month
    })),
    ...fetchedIncomes.map(i => ({
      _id: i._id,
      createdAt: i.createdAt,
      type: 'income',
      category: '-',
      source: i.source || 'Income',
      amount: i.amount,
      date: i.date,
      description: i.source || 'Income',
      isOverBudget: false,
      year: i.year,
      month: i.month
    }))
  ];

  // 4. Sort (by date, tie-breaking by exact creation datetime)
  unified.sort((a, b) => {
    if (sortBy === 'amount') {
      return sortOrder === 'asc' ? a.amount - b.amount : b.amount - a.amount;
    }
    const dateA = new Date(a.date).getTime();
    const dateB = new Date(b.date).getTime();
    if (dateA !== dateB) {
      return sortOrder === 'asc' ? dateA - dateB : dateB - dateA;
    }
    // Tie-breaker: sort by creation datetime / ObjectId timestamp (LIFO)
    const timeA = a.createdAt ? new Date(a.createdAt).getTime() : (a._id ? parseInt(String(a._id).substring(0, 8), 16) * 1000 : 0);
    const timeB = b.createdAt ? new Date(b.createdAt).getTime() : (b._id ? parseInt(String(b._id).substring(0, 8), 16) * 1000 : 0);
    return sortOrder === 'asc' ? timeA - timeB : timeB - timeA;
  });

  // 5. Compute filtered summary totals (across all matching rows, before pagination)
  const filteredIncome = unified
    .filter(t => t.type === 'income')
    .reduce((s, t) => s + Number(t.amount || 0), 0);
  const filteredExpense = unified
    .filter(t => t.type === 'expense')
    .reduce((s, t) => s + Number(t.amount || 0), 0);
  const filteredIncomeCount = unified.filter(t => t.type === 'income').length;
  const filteredExpenseCount = unified.filter(t => t.type === 'expense').length;

  // 6. Paginate
  const total = unified.length;
  const totalPages = Math.ceil(total / limitNum) || 1;
  const startIndex = (pageNum - 1) * limitNum;
  const paginated = unified.slice(startIndex, startIndex + limitNum);

  return {
    transactions: paginated,
    pagination: {
      total,
      page: pageNum,
      limit: limitNum,
      totalPages,
      hasNextPage: pageNum < totalPages,
      hasPrevPage: pageNum > 1
    },
    filteredSummary: {
      totalIncome: Number(filteredIncome.toFixed(2)),
      totalExpense: Number(filteredExpense.toFixed(2)),
      net: Number((filteredIncome - filteredExpense).toFixed(2)),
      incomeCount: filteredIncomeCount,
      expenseCount: filteredExpenseCount,
      totalCount: total
    },
    kpis: {
      totalIncome: Number(monthIncome.toFixed(2)),
      totalExpense: Number(monthExpense.toFixed(2)),
      balance: Number((monthIncome - monthExpense).toFixed(2)),
      totalTransactions: totalMonthCount,
      incomeCount: allMonthInc.length,
      expenseCount: allMonthExp.length
    },
    categories: distinctCategories,
    ...(availableYears ? { availableYears } : {})
  };
};


// ---------------- MONTHLY SUMMARY ----------------
exports.getMonthlySummary = async (userId, month, year) => {
  const m = parseInt(month);
  const y = parseInt(year);
  const userObjectId = new mongoose.Types.ObjectId(userId);

  // 1. Calculate Total Expenses
  const expenseAggregation = await Expense.aggregate([
    { $match: { userId: userObjectId, month: m, year: y } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);

  // 2. Calculate Total Income
  const incomeAggregation = await Income.aggregate([
    { $match: { userId: userObjectId, month: m, year: y } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);

  // 3. Calculate Category Breakdown
  const categoryAggregation = await Expense.aggregate([
    { $match: { userId: userObjectId, month: m, year: y } },
    {
      $group: {
        _id: '$category',
        total: { $sum: '$amount' },
        count: { $sum: 1 }
      }
    },
    { $sort: { total: -1 } }
  ]);

  const totalExpense = expenseAggregation.length > 0 ? expenseAggregation[0].total : 0;
  const totalIncome = incomeAggregation.length > 0 ? incomeAggregation[0].total : 0;
  const balance = totalIncome - totalExpense;

  // 4. Resolve category-wise budgets (defaults + month-specific overrides)
  const budgetMap = await budgetService.getResolvedBudgetMap(userId, m, y);
  const spentMap = new Map(
    categoryAggregation.map(item => [
      item._id,
      { total: Number(item.total.toFixed(2)), count: item.count }
    ])
  );

  // Union of spent categories and budgeted categories (so ₹0 spent budgeted categories still appear)
  const allCategoryNames = new Set([
    ...spentMap.keys(),
    ...Object.keys(budgetMap)
  ]);

  let totalBudget = 0;
  let totalBudgetSpent = 0;

  const categories = Array.from(allCategoryNames).map(categoryName => {
    const spentEntry = spentMap.get(categoryName) || { total: 0, count: 0 };
    const total = Number(spentEntry.total.toFixed(2));
    const count = spentEntry.count;
    const sharePercent = totalExpense > 0 ? Number(((total / totalExpense) * 100).toFixed(2)) : 0;

    const isExcluded = budgetService.EXCLUDED_BUDGET_CATEGORIES.has(categoryName);
    const budgetInfo = !isExcluded ? budgetMap[categoryName] : null;
    const budget = budgetInfo ? Number(budgetInfo.amount.toFixed(2)) : 0;
    const budgetId = budgetInfo ? budgetInfo.budgetId : null;
    const budgetSource = budgetInfo ? budgetInfo.source : 'none';
    const defaultAmount = budgetInfo ? budgetInfo.defaultAmount : null;
    const remaining = budget > 0 ? Number((budget - total).toFixed(2)) : null;
    const budgetUsedPercent = budget > 0 ? Number(((total / budget) * 100).toFixed(2)) : null;
    const status = budgetService.getBudgetStatus(budget, total);

    if (budget > 0 && !isExcluded) {
      totalBudget += budget;
      totalBudgetSpent += total;
    }

    return {
      category: categoryName,
      total,
      count,
      sharePercent,
      budget,
      budgetId,
      budgetSource,
      defaultAmount,
      remaining,
      budgetUsedPercent,
      status
    };
  });

  // Preserve original default sort order: highest spend first, then highest budget, then alphabetical
  categories.sort((a, b) => {
    if (b.total !== a.total) return b.total - a.total;
    if (b.budget !== a.budget) return b.budget - a.budget;
    return a.category.localeCompare(b.category);
  });

  const roundedTotalBudget = Number(totalBudget.toFixed(2));
  const roundedTotalBudgetSpent = Number(totalBudgetSpent.toFixed(2));
  const totalBudgetRemaining = roundedTotalBudget > 0
    ? Number((roundedTotalBudget - roundedTotalBudgetSpent).toFixed(2))
    : 0;

  // ✅ FIXED: Returns clean numbers (e.g., 230.61 instead of 230.6100005)
  return {
    month: m,
    year: y,
    totalIncome: Number(totalIncome.toFixed(2)),
    totalExpense: Number(totalExpense.toFixed(2)),
    balance: Number(balance.toFixed(2)),
    totalBudget: roundedTotalBudget,
    totalBudgetSpent: roundedTotalBudgetSpent,
    totalBudgetRemaining,
    categories
  };
};

// ---------------- UPDATE EXPENSE ----------------
exports.updateExpense = async (userId, expenseId, data) => {
  const existing = await Expense.findOne({ _id: expenseId, userId }).lean();
  if (!existing) throw new Error('Expense not found');
  await assertMonthUnlockedForUser(userId, existing.year, existing.month);

  const nextDate = data.date || existing.date;
  const { month, year } = extractMonthYear(nextDate);
  await assertMonthUnlockedForUser(userId, year, month);

  const amount = Number(Number(data.amount ?? existing.amount).toFixed(2));
  if (!amount || amount <= 0) {
    throw new Error('Amount must be a positive number');
  }

  // Recompute budget status for the target month excluding the expense being updated
  const uid = new mongoose.Types.ObjectId(userId);
  const [incomeAgg] = await Income.aggregate([
    { $match: { userId: uid, month, year } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const [expenseAgg] = await Expense.aggregate([
    { $match: { userId: uid, month, year, _id: { $ne: existing._id } } },
    { $group: { _id: null, total: { $sum: '$amount' } } }
  ]);
  const totalIncome = Number((incomeAgg?.total || 0).toFixed(2));
  const otherExpense = Number((expenseAgg?.total || 0).toFixed(2));
  const remainingBalance = Number((totalIncome - otherExpense).toFixed(2));
  const isOverBudget = amount > remainingBalance;
  const overBudgetAmount = isOverBudget ? Number((amount - remainingBalance).toFixed(2)) : 0;

  const nextCategory = data.category || existing.category;
  const catNo = await resolveCatNo(userId, nextCategory);

  const updateFields = { ...data, amount, date: nextDate, isOverBudget, month, year, catNo };
  if (Object.prototype.hasOwnProperty.call(data, 'attNo')) {
    updateFields.attNo = await sanitizeExpenseAttNo(userId, data.attNo);
    // Sync attachment day/month/year when expense date changes
    if (updateFields.attNo) {
      let dayNum;
      if (/^\d{4}-\d{2}-\d{2}/.test(String(nextDate))) {
        dayNum = parseInt(String(nextDate).slice(8, 10), 10);
      } else {
        const dt = new Date(nextDate);
        dayNum = isNaN(dt.getTime())
          ? undefined
          : Number(new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric' }).format(dt));
      }
      const attSet = { month, year };
      if (dayNum >= 1 && dayNum <= 31) attSet.day = dayNum;
      ExpAttachment.updateOne(
        { attNo: updateFields.attNo, userId },
        { $set: attSet }
      ).catch(() => {});
    }
    // Clean up replaced/removed old attachment
    if (existing.attNo && existing.attNo !== updateFields.attNo) {
      cleanupExpenseAttachment(userId, existing.attNo);
    }
  }

  const expense = await Expense.findOneAndUpdate(
    { _id: expenseId, userId },
    updateFields,
    { new: true }
  );

  if (!expense) throw new Error('Expense not found');
  const expenseObj = expense.toObject();
  expenseObj.isOverBudget = isOverBudget;
  expenseObj.overBudgetAmount = overBudgetAmount;

  sendActivityNotification(userId, {
    type: 'expense_updated',
    amount: expenseObj.amount,
    category: expenseObj.category,
    date: expenseObj.date
  });
  return expenseObj;
};

// ---------------- DELETE EXPENSE ----------------
exports.deleteExpense = async (userId, expenseId) => {
  const existing = await Expense.findOne({ _id: expenseId, userId }).select('month year').lean();
  if (!existing) throw new Error('Expense not found');
  await assertMonthUnlockedForUser(userId, existing.year, existing.month);

  const expense = await Expense.findOneAndDelete({
    _id: expenseId,
    userId
  });

  if (!expense) throw new Error('Expense not found');
  if (expense.attNo) {
    cleanupExpenseAttachment(userId, expense.attNo);
  }
  sendActivityNotification(userId, {
    type: 'expense_deleted',
    amount: expense.amount,
    category: expense.category,
    date: expense.date
  });
  return expense;
};

// ---------------- GET ALL EXPENSES ----------------
exports.getAllExpenses = async (userId, startDate, endDate) => {
  const query = { userId };

  if (startDate || endDate) {
    query.date = {};
    if (startDate) query.date.$gte = new Date(startDate);
    if (endDate) {
      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);
      query.date.$lte = end;
    }
  }

  return Expense.find(query)
    .sort({ date: -1, _id: -1 })
    .lean(); // latest first with zero hydration overhead

};


exports.getByMonthYear = async (userId, month, year) => {
  return Expense.find({
    userId,
    month: Number(month),
    year: Number(year)
  }).sort({ date: -1, _id: -1 });
};

// ---------------- LIGHTWEIGHT PROFILE SUMMARY ----------------
exports.getProfileSummary = async (userId) => {
  const uid = new mongoose.Types.ObjectId(userId);

  const [expAggResult, incAggResult, recentExpenses, recentIncomes] = await Promise.all([
    Expense.aggregate([
      { $match: { userId: uid } },
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                totalSpent: { $sum: '$amount' },
                drCount: { $sum: 1 },
                lastDate: { $max: '$date' },
                months: { $addToSet: { $dateToString: { format: '%Y-%m', date: '$date' } } }
              }
            }
          ],
          byCategory: [
            { $group: { _id: '$category', total: { $sum: '$amount' } } },
            { $sort: { total: -1 } },
            { $limit: 1 }
          ]
        }
      }
    ]),
    Income.aggregate([
      { $match: { userId: uid } },
      {
        $group: {
          _id: null,
          totalIncome: { $sum: '$amount' },
          crCount: { $sum: 1 },
          lastDate: { $max: '$date' },
          months: { $addToSet: { $dateToString: { format: '%Y-%m', date: '$date' } } }
        }
      }
    ]),
    Expense.find({ userId: uid })
      .sort({ date: -1, createdAt: -1, _id: -1 })
      .limit(5)
      .select('amount category description date createdAt')
      .lean(),
    Income.find({ userId: uid })
      .sort({ date: -1, createdAt: -1, _id: -1 })
      .limit(5)
      .select('amount source date createdAt')
      .lean()
  ]);

  const expTotals = expAggResult?.[0]?.totals?.[0] || {};
  const topCatDoc = expAggResult?.[0]?.byCategory?.[0] || null;
  const incTotals = incAggResult?.[0] || {};

  const totalSpent = Number((expTotals.totalSpent || 0).toFixed(2));
  const totalIncome = Number((incTotals.totalIncome || 0).toFixed(2));
  const drCount = expTotals.drCount || 0;
  const crCount = incTotals.crCount || 0;
  const totalCount = drCount + crCount;

  const uniqueMonths = new Set([
    ...(expTotals.months || []),
    ...(incTotals.months || [])
  ].filter(Boolean));
  const monthsActive = uniqueMonths.size;
  const avgMonthly = monthsActive > 0 ? totalSpent / monthsActive : 0;

  const expTime = expTotals.lastDate ? new Date(expTotals.lastDate).getTime() : 0;
  const incTime = incTotals.lastDate ? new Date(incTotals.lastDate).getTime() : 0;
  const maxTime = Math.max(expTime, incTime);
  const lastActiveDate = maxTime > 0 ? new Date(maxTime).toISOString() : null;

  const recent = [
    ...recentExpenses.map(e => ({ ...e, isIncome: false })),
    ...recentIncomes.map(i => ({ ...i, isIncome: true, category: 'Income', description: i.source || 'Income' }))
  ].sort((a, b) => {
    const dateDiff = new Date(b.date).getTime() - new Date(a.date).getTime();
    if (dateDiff !== 0) return dateDiff;
    const timeB = b.createdAt ? new Date(b.createdAt).getTime() : (b._id ? parseInt(String(b._id).substring(0, 8), 16) : 0);
    const timeA = a.createdAt ? new Date(a.createdAt).getTime() : (a._id ? parseInt(String(a._id).substring(0, 8), 16) : 0);
    return timeB - timeA;
  }).slice(0, 5);

  return {
    totalSpent,
    totalIncome,
    drCount,
    crCount,
    totalCount,
    monthsActive,
    avgMonthly,
    topCategory: topCatDoc?._id || 'N/A',
    lastActiveDate,
    recent
  };
};
