const mongoose = require('mongoose');
const Expense = require('../models/expense.model');
const Income = require('../models/income.model');
const budgetService = require('./budget.service');
const { sendActivityNotification } = require('./notification.service');
const { extractMonthYear, assertMonthUnlockedForUser } = require('../utils/date.util');
const { resolveUserNo } = require('../utils/userNo.util');
const { resolveCatNo } = require('../utils/catNo.util');
const ExpAttachment = require('../models/expAttachment.model');
const User = require('../models/user.model');
const StatementEmailLog = require('../models/statementEmailLog.model');
const { sendEmail } = require('../utils/sendEmail');
const { formatIstDateTime } = require('../utils/otpLog.util');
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

// ---------------- EMAIL MONTHLY STATEMENT (GOOGLE APPS SCRIPT ONLY) ----------------
const DEMO_EMAIL = 'demouser@mail.com';
const MAX_STATEMENT_PDF_BYTES = 12 * 1024 * 1024; // 12 MB (Gmail supports up to 25 MB)
const STATEMENT_COOLDOWN_MS = 60 * 1000; // 60 seconds
const MAX_STATEMENTS_PER_DAY = Math.max(1, Number(process.env.MAX_STATEMENT_EMAILS_PER_DAY || 5));

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInr(amount) {
  return '₹' + Number(amount || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function maskEmailAddress(email) {
  const [local, domain] = String(email || '').split('@');
  if (!domain) return email;
  const visible = local.length <= 2 ? local.charAt(0) : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

function buildMonthlyStatementEmailHtml({
  firstName,
  monthName,
  year,
  generatedIst,
  totalIncome,
  totalExpense,
  netSavings,
  categories,
  pdfFilename,
  txCount
}) {
  const savingsColor = netSavings >= 0 ? '#34d399' : '#fb7185';
  const savingsLabel = netSavings >= 0 ? 'Net Savings' : 'Net Deficit';

  const categoryRowsHtml = categories.length > 0
    ? categories.map((cat) => {
        const pct = totalExpense > 0 ? Math.min(100, (cat.total / totalExpense) * 100) : 0;
        const pctText = pct.toFixed(1) + '%';
        return `
          <tr>
            <td style="padding:10px 12px;border-bottom:1px solid #1e293b;color:#e2e8f0;font-size:13px;">
              ${escapeHtml(cat.category)}
              <div style="margin-top:5px;width:100%;height:5px;background:#1e293b;border-radius:4px;overflow:hidden;">
                <div style="width:${pct.toFixed(1)}%;height:5px;background:linear-gradient(90deg,#34d399,#38bdf8);border-radius:4px;"></div>
              </div>
            </td>
            <td align="right" style="padding:10px 12px;border-bottom:1px solid #1e293b;color:#38bdf8;font-size:12px;font-weight:600;white-space:nowrap;">${pctText}</td>
            <td align="right" style="padding:10px 12px;border-bottom:1px solid #1e293b;color:#f8fafc;font-size:13px;font-weight:600;white-space:nowrap;">${escapeHtml(formatInr(cat.total))}</td>
          </tr>`;
      }).join('')
    : `
      <tr>
        <td colspan="3" style="padding:16px 12px;color:#94a3b8;font-size:13px;text-align:center;">
          No expenses recorded for ${escapeHtml(monthName)} ${escapeHtml(year)}.
        </td>
      </tr>`;

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Dhan₹ekha — ${escapeHtml(monthName)} ${escapeHtml(year)} Monthly Statement</title>
</head>
<body style="margin:0;padding:0;background-color:#050811;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#050811;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background-color:#0b1220;border:1px solid #1e293b;border-radius:16px;overflow:hidden;">

          <!-- HEADER -->
          <tr>
            <td style="background-color:#0f2027;background-image:linear-gradient(135deg,#0f2027 0%,#122c34 60%,#0f2027 100%);padding:24px 24px 20px;border-bottom:2px solid #34d399;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td>
                    <div style="font-size:22px;font-weight:800;color:#ffffff;letter-spacing:0.2px;">
                      Dhan<span style="color:#34d399;">₹</span>ekha
                    </div>
                    <div style="font-size:12px;color:#38bdf8;font-weight:600;margin-top:4px;text-transform:uppercase;letter-spacing:0.8px;">
                      Monthly Statement • ${escapeHtml(monthName)} ${escapeHtml(year)}
                    </div>
                  </td>
                  <td align="right" valign="top" style="font-size:12px;color:#cbd5e1;">
                    <div style="font-weight:600;color:#f8fafc;">Hi, ${escapeHtml(firstName)}</div>
                    <div style="color:#94a3b8;font-size:11px;margin-top:4px;">${escapeHtml(generatedIst)}</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- 3-CARD KPI STRIP (Gmail-safe static horizontal cards) -->
          <tr>
            <td style="padding:20px 18px 8px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td width="33.33%" valign="top" style="padding:4px;">
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#0f172a;border:1px solid #1e3a34;border-radius:12px;">
                      <tr>
                        <td style="padding:12px 10px;text-align:center;">
                          <div style="font-size:10px;text-transform:uppercase;letter-spacing:0.6px;color:#94a3b8;font-weight:600;">Total Income</div>
                          <div style="font-size:15px;font-weight:800;color:#34d399;margin-top:6px;">${escapeHtml(formatInr(totalIncome))}</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td width="33.33%" valign="top" style="padding:4px;">
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#0f172a;border:1px solid #3f1f2b;border-radius:12px;">
                      <tr>
                        <td style="padding:12px 10px;text-align:center;">
                          <div style="font-size:10px;text-transform:uppercase;letter-spacing:0.6px;color:#94a3b8;font-weight:600;">Total Expense</div>
                          <div style="font-size:15px;font-weight:800;color:#fb7185;margin-top:6px;">${escapeHtml(formatInr(totalExpense))}</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td width="33.33%" valign="top" style="padding:4px;">
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#0f172a;border:1px solid #1e3448;border-radius:12px;">
                      <tr>
                        <td style="padding:12px 10px;text-align:center;">
                          <div style="font-size:10px;text-transform:uppercase;letter-spacing:0.6px;color:#94a3b8;font-weight:600;">${escapeHtml(savingsLabel)}</div>
                          <div style="font-size:15px;font-weight:800;color:${savingsColor};margin-top:6px;">${escapeHtml(formatInr(netSavings))}</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- CATEGORY BREAKDOWN TABLE -->
          <tr>
            <td style="padding:16px 22px 8px;">
              <div style="font-size:13px;font-weight:700;color:#f8fafc;margin-bottom:10px;letter-spacing:0.3px;">
                Category Breakdown <span style="color:#64748b;font-weight:500;">(${txCount} transaction${txCount === 1 ? '' : 's'})</span>
              </div>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#0f172a;border:1px solid #1e293b;border-radius:10px;overflow:hidden;">
                <thead>
                  <tr style="background-color:#132033;">
                    <th align="left" style="padding:9px 12px;font-size:11px;text-transform:uppercase;letter-spacing:0.5px;color:#94a3b8;border-bottom:1px solid #1e293b;">Category</th>
                    <th align="right" style="padding:9px 12px;font-size:11px;text-transform:uppercase;letter-spacing:0.5px;color:#94a3b8;border-bottom:1px solid #1e293b;">Share</th>
                    <th align="right" style="padding:9px 12px;font-size:11px;text-transform:uppercase;letter-spacing:0.5px;color:#94a3b8;border-bottom:1px solid #1e293b;">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  ${categoryRowsHtml}
                </tbody>
              </table>
            </td>
          </tr>

          <!-- PDF ATTACHMENT CALLOUT -->
          <tr>
            <td style="padding:16px 22px 20px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#0f2027;border:1px solid #1e3a46;border-left:4px solid #38bdf8;border-radius:10px;">
                <tr>
                  <td style="padding:14px 16px;">
                    <div style="font-size:13px;font-weight:700;color:#38bdf8;">Full PDF Statement Attached</div>
                    <div style="font-size:12px;color:#cbd5e1;margin-top:4px;line-height:1.5;">
                      Tap <strong style="color:#f8fafc;">${escapeHtml(pdfFilename)}</strong> below to view or download your complete report with all transactions, charts, and top expenses.
                    </div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- FOOTER -->
          <tr>
            <td style="background-color:#070d18;padding:16px 22px;border-top:1px solid #1e293b;text-align:center;">
              <div style="font-size:11px;color:#64748b;line-height:1.5;">
                Sent only to your verified email on Dhan₹ekha. You can download the full PDF anytime in Monthly Summary.
              </div>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

exports.emailMonthlyStatement = async (userId, { month, year, pdfBase64 }) => {
  const m = parseInt(month, 10);
  const y = parseInt(year, 10);

  if (!Number.isInteger(m) || m < 1 || m > 12 || !Number.isInteger(y) || y < 2000 || y > 2100) {
    const err = new Error('Valid month (1-12) and year are required.');
    err.statusCode = 400;
    throw err;
  }

  const user = await User.findById(userId).select('name email emailVerified userNo').lean();
  if (!user) {
    const err = new Error('User account not found.');
    err.statusCode = 404;
    throw err;
  }

  const normalizedEmail = String(user.email || '').trim().toLowerCase();
  if (normalizedEmail === DEMO_EMAIL) {
    const err = new Error('This is a demo account. Sign up to email statements.');
    err.statusCode = 403;
    throw err;
  }

  if (user.emailVerified !== true || !normalizedEmail) {
    const err = new Error('Please verify your email in Profile first.');
    err.statusCode = 403;
    throw err;
  }

  // Validate PDF attachment payload
  if (!pdfBase64 || typeof pdfBase64 !== 'string') {
    const err = new Error('PDF statement attachment is required.');
    err.statusCode = 400;
    throw err;
  }

  const cleanBase64 = pdfBase64.replace(/^data:application\/pdf;[^,]*base64,/i, '').replace(/\s+/g, '');
  let pdfBuffer;
  try {
    pdfBuffer = Buffer.from(cleanBase64, 'base64');
  } catch (_) {
    const err = new Error('Invalid PDF data.');
    err.statusCode = 400;
    throw err;
  }

  if (!pdfBuffer || pdfBuffer.length === 0) {
    const err = new Error('Invalid PDF attachment.');
    err.statusCode = 400;
    throw err;
  }

  if (pdfBuffer.length > MAX_STATEMENT_PDF_BYTES) {
    const err = new Error('PDF statement exceeds 12 MB limit.');
    err.statusCode = 413;
    throw err;
  }

  // Magic-bytes check: real PDFs begin with "%PDF-"
  if (pdfBuffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    const err = new Error('Invalid PDF file format.');
    err.statusCode = 400;
    throw err;
  }

  const pdfSizeKb = Number((pdfBuffer.length / 1024).toFixed(2));
  const monthName = new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-IN', { month: 'long', timeZone: 'UTC' });
  const safeMonthFile = monthName.replace(/[^A-Za-z0-9]/g, '');
  const pdfFilename = `${safeMonthFile}_${y}_DhanRekha_Statement.pdf`;

  // Rate limits (only successful sends count toward daily quota)
  const uid = new mongoose.Types.ObjectId(userId);
  const nowMs = Date.now();
  const cooldownSince = new Date(nowMs - STATEMENT_COOLDOWN_MS);
  const oneDayAgo = new Date(nowMs - 24 * 60 * 60 * 1000);

  const [recentSent, sentLast24h] = await Promise.all([
    StatementEmailLog.findOne({ userId: uid, status: 'sent', createdAt: { $gte: cooldownSince } })
      .sort({ createdAt: -1 })
      .select('createdAt')
      .lean(),
    StatementEmailLog.countDocuments({ userId: uid, status: 'sent', createdAt: { $gte: oneDayAgo } })
  ]);

  if (recentSent) {
    const waitSec = Math.max(1, Math.ceil((STATEMENT_COOLDOWN_MS - (nowMs - new Date(recentSent.createdAt).getTime())) / 1000));
    const err = new Error(`Please wait ${waitSec}s before sending another statement.`);
    err.statusCode = 429;
    throw err;
  }

  if (sentLast24h >= MAX_STATEMENTS_PER_DAY) {
    const err = new Error('Daily statement email limit reached. Please try again tomorrow.');
    err.statusCode = 429;
    throw err;
  }

  // Authoritative MongoDB aggregation (never trust client KPI totals)
  const [expenses, incomes] = await Promise.all([
    Expense.find({ userId: uid, month: m, year: y }).select('category amount').lean(),
    Income.find({ userId: uid, month: m, year: y }).select('amount').lean()
  ]);

  const txCount = expenses.length + incomes.length;
  if (txCount === 0) {
    const err = new Error(`No transactions for ${monthName}.`);
    err.statusCode = 400;
    throw err;
  }

  const totalExpense = Number(expenses.reduce((s, e) => s + (Number(e.amount) || 0), 0).toFixed(2));
  const totalIncome = Number(incomes.reduce((s, i) => s + (Number(i.amount) || 0), 0).toFixed(2));
  const netSavings = Number((totalIncome - totalExpense).toFixed(2));

  const catTotals = new Map();
  for (const e of expenses) {
    const key = String(e.category || 'Other').trim() || 'Other';
    catTotals.set(key, (catTotals.get(key) || 0) + (Number(e.amount) || 0));
  }
  const categories = Array.from(catTotals.entries())
    .map(([category, total]) => ({ category, total: Number(total.toFixed(2)) }))
    .sort((a, b) => b.total - a.total);

  const requestedAtIst = formatIstDateTime(new Date());
  const firstName = String(user.name || 'User').trim().split(/\s+/)[0] || 'User';
  const subject = `Dhan₹ekha — ${monthName} ${y} Monthly Statement`;

  const html = buildMonthlyStatementEmailHtml({
    firstName,
    monthName,
    year: y,
    generatedIst: requestedAtIst,
    totalIncome,
    totalExpense,
    netSavings,
    categories,
    pdfFilename,
    txCount
  });

  const text = [
    `Dhan₹ekha — ${monthName} ${y} Monthly Statement`,
    `Hi ${firstName},`,
    `Total Income: ${formatInr(totalIncome)}`,
    `Total Expense: ${formatInr(totalExpense)}`,
    `Net Savings: ${formatInr(netSavings)}`,
    `Transactions: ${txCount}`,
    `Full PDF attached: ${pdfFilename}`,
    ``,
    `Sent only to your verified email on Dhan₹ekha. You can download the full PDF anytime in Monthly Summary.`
  ].join('\n');

  const logDoc = await StatementEmailLog.create({
    userNo: user.userNo || null,
    userId: uid,
    email: normalizedEmail,
    month: m,
    year: y,
    pdfFilename,
    pdfSizeKb,
    status: 'pending',
    remarks: 'Request received, sending statement',
    requestedAt: requestedAtIst,
    sentAt: null
  });

  try {
    await sendEmail({
      to: normalizedEmail,
      subject,
      text,
      html,
      purpose: 'report',
      appsScriptOnly: true,
      attachments: [
        {
          filename: pdfFilename,
          mimeType: 'application/pdf',
          contentBase64: cleanBase64
        }
      ]
    });

    await StatementEmailLog.findByIdAndUpdate(logDoc._id, {
      $set: {
        status: 'sent',
        sentAt: formatIstDateTime(new Date()),
        remarks: 'Statement & PDF sent'
      }
    });
  } catch (sendErr) {
    await StatementEmailLog.findByIdAndUpdate(logDoc._id, {
      $set: {
        status: 'failed',
        remarks: String(sendErr.message || 'Failed to send statement email').slice(0, 500)
      }
    });
    const err = new Error('Could not send statement email right now. Please try again shortly.');
    err.statusCode = 502;
    throw err;
  }

  return {
    month: m,
    year: y,
    monthName,
    maskedEmail: maskEmailAddress(normalizedEmail),
    pdfFilename,
    pdfSizeKb
  };
};
