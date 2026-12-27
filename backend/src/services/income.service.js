const Income = require('../models/income.model');
const { sendActivityNotification } = require('./notification.service');
const { extractMonthYear, assertMonthUnlockedForUser } = require('../utils/date.util');
const { resolveUserNo } = require('../utils/userNo.util');


exports.createIncome = async (userId, data) => {
  const { month, year } = extractMonthYear(data.date);
  await assertMonthUnlockedForUser(userId, year, month);
  const userNo = await resolveUserNo(userId);
  const income = await Income.create({ ...data, userId, userNo, month, year });
  sendActivityNotification(userId, {
    type: 'income_created',
    amount: income.amount,
    source: income.source,
    date: income.date
  });
  return income;
};

exports.getIncome = async (userId, month, year, startDate, endDate) => {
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

  if (month && year) {
    query.month = Number(month);
    query.year = Number(year);
  }

  return Income.find(query).sort({ date: -1, _id: -1 }).lean();
};

exports.updateIncome = async (userId, incomeId, data) => {
  const existing = await Income.findOne({ _id: incomeId, userId }).select('month year').lean();
  if (!existing) throw new Error('Income not found');
  await assertMonthUnlockedForUser(userId, existing.year, existing.month);

  const { month, year } = extractMonthYear(data.date);
  await assertMonthUnlockedForUser(userId, year, month);

  const income = await Income.findOneAndUpdate(
    { _id: incomeId, userId },
    { ...data, month, year },
    { new: true }
  );

  if (!income) throw new Error('Income not found');
  sendActivityNotification(userId, {
    type: 'income_updated',
    amount: income.amount,
    source: income.source,
    date: income.date
  });
  return income;
};

exports.deleteIncome = async (userId, incomeId) => {
  const existing = await Income.findOne({ _id: incomeId, userId }).select('month year').lean();
  if (!existing) throw new Error('Income not found');
  await assertMonthUnlockedForUser(userId, existing.year, existing.month);

  const income = await Income.findOneAndDelete({ _id: incomeId, userId });

  if (!income) throw new Error('Income not found');
  sendActivityNotification(userId, {
    type: 'income_deleted',
    amount: income.amount,
    source: income.source,
    date: income.date
  });
  return income;
};
