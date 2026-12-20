const DemoData = require('../models/demoData.model');

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function round2(n) {
  return Number((Number(n) || 0).toFixed(2));
}

function daysAgo(n) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - n);
  return d;
}

function generateRandomDemoPayload() {
  const salary = randInt(38, 65) * 1000;
  const freelance = randInt(4, 15) * 500;

  const incomes = [
    { date: daysAgo(18), amount: salary, source: 'Monthly Salary' },
    { date: daysAgo(7), amount: freelance, source: 'Freelance Project' }
  ];

  const expenseTemplates = [
    { category: 'Rent', description: 'House Rent', min: 7500, max: 12000, source: 'patch', day: 16 },
    { category: 'Groceries', description: 'Monthly Supermarket', min: 1800, max: 3500, source: 'dashboard', day: 12 },
    { category: 'Electric Bill', description: 'Electricity Bill', min: 950, max: 2100, source: 'patch', day: 10 },
    { category: 'Internet Bill', description: 'Broadband Fiber Plan', min: 599, max: 999, source: 'patch', day: 9 },
    { category: 'Food', description: 'Dinner with Friends', min: 450, max: 1200, source: 'whatsapp', day: 6 },
    { category: 'Transport', description: 'Metro & Auto Rides', min: 220, max: 680, source: 'bulk', day: 5 },
    { category: 'Shopping', description: 'Amazon Essentials', min: 650, max: 1900, source: 'dashboard', day: 4 },
    { category: 'Entertainment', description: 'Movie & Snacks', min: 380, max: 950, source: 'monthly', day: 3 },
    { category: 'Health', description: 'Pharmacy Medicines', min: 240, max: 780, source: 'dashboard', day: 2 },
    { category: 'Food', description: 'Morning Coffee & Breakfast', min: 120, max: 320, source: 'whatsapp', day: 1 },
    { category: 'Transport', description: 'Fuel Refill', min: 500, max: 1400, source: 'monthly', day: 1 },
    { category: 'Food', description: 'Lunch Box Order', min: 160, max: 420, source: 'dashboard', day: 0 }
  ];

  const expenses = expenseTemplates.map(tpl => ({
    date: daysAgo(tpl.day),
    amount: randInt(tpl.min, tpl.max),
    category: tpl.category,
    description: tpl.description,
    source: tpl.source
  }));

  const budgets = [
    { category: 'Rent', amount: 12500 },
    { category: 'Food', amount: 2500 },
    { category: 'Transport', amount: 2000 },
    { category: 'Groceries', amount: 3000 },
    { category: 'Entertainment', amount: 800 }
  ];

  const patches = [
    { name: 'Monthly Rent', amount: expenses[0].amount, category: 'Rent', description: 'House Rent' },
    { name: 'Broadband Plan', amount: expenses[3].amount, category: 'Internet Bill', description: 'Broadband Fiber Plan' },
    { name: 'Morning Coffee', amount: 120, category: 'Food', description: 'Morning Coffee & Breakfast' },
    { name: 'Metro Pass', amount: 250, category: 'Transport', description: 'Metro Recharge' }
  ];

  return {
    key: 'default',
    incomes,
    expenses,
    budgets,
    patches,
    generatedAt: new Date()
  };
}

function buildDemoSummary(doc) {
  const incomes = Array.isArray(doc.incomes) ? doc.incomes : [];
  const expenses = Array.isArray(doc.expenses) ? [...doc.expenses] : [];
  const budgets = Array.isArray(doc.budgets) ? doc.budgets : [];
  const patches = Array.isArray(doc.patches) ? doc.patches : [];

  expenses.sort((a, b) => new Date(b.date) - new Date(a.date));

  const totalIncome = round2(incomes.reduce((s, i) => s + (Number(i.amount) || 0), 0));
  const totalExpense = round2(expenses.reduce((s, e) => s + (Number(e.amount) || 0), 0));
  const remainingBalance = round2(totalIncome - totalExpense);

  const budgetMap = new Map(budgets.map(b => [b.category, round2(b.amount)]));
  const catTotals = {};
  expenses.forEach(e => {
    if (!catTotals[e.category]) {
      catTotals[e.category] = { total: 0, count: 0 };
    }
    catTotals[e.category].total = round2(catTotals[e.category].total + e.amount);
    catTotals[e.category].count += 1;
  });

  const categories = Object.entries(catTotals)
    .map(([category, info]) => {
      const budget = budgetMap.get(category) || 0;
      const pct = budget > 0 ? round2((info.total / budget) * 100) : null;
      const status = budget <= 0 ? 'none' : pct > 100 ? 'over' : pct >= 80 ? 'warning' : 'safe';
      return {
        category,
        total: info.total,
        count: info.count,
        budget,
        budgetUsedPercent: pct,
        status
      };
    })
    .sort((a, b) => b.total - a.total);

  return {
    isDemo: true,
    generatedAt: doc.generatedAt,
    totalIncome,
    totalExpense,
    remainingBalance,
    incomes,
    expenses,
    budgets,
    patches,
    categories
  };
}

exports.getDemoData = async () => {
  let doc = await DemoData.findOne({ key: 'default' }).lean();
  if (!doc) {
    const payload = generateRandomDemoPayload();
    const created = await DemoData.create(payload);
    doc = created.toObject();
    console.log('[Demo Service] Seeded DemoData collection with sample records.');
  }
  return buildDemoSummary(doc);
};

exports.regenerateDemoData = async () => {
  const payload = generateRandomDemoPayload();
  const doc = await DemoData.findOneAndUpdate(
    { key: 'default' },
    { $set: payload },
    { upsert: true, new: true }
  ).lean();
  return buildDemoSummary(doc);
};
