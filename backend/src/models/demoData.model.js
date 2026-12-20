const mongoose = require('mongoose');

const demoExpenseSchema = new mongoose.Schema({
  date: { type: Date, required: true },
  amount: { type: Number, required: true },
  category: { type: String, required: true, trim: true },
  description: { type: String, default: '' },
  source: {
    type: String,
    enum: ['dashboard', 'monthly', 'bulk', 'patch', 'whatsapp', 'manual'],
    default: 'dashboard'
  }
}, { _id: false });

const demoIncomeSchema = new mongoose.Schema({
  date: { type: Date, required: true },
  amount: { type: Number, required: true },
  source: { type: String, required: true, trim: true }
}, { _id: false });

const demoBudgetSchema = new mongoose.Schema({
  category: { type: String, required: true, trim: true },
  amount: { type: Number, required: true, min: 0 }
}, { _id: false });

const demoPatchSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  amount: { type: Number, required: true },
  category: { type: String, required: true, trim: true },
  description: { type: String, default: '' }
}, { _id: false });

const demoDataSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, default: 'default' },
  incomes: [demoIncomeSchema],
  expenses: [demoExpenseSchema],
  budgets: [demoBudgetSchema],
  patches: [demoPatchSchema],
  generatedAt: { type: Date, default: Date.now }
}, { timestamps: true });

module.exports = mongoose.model('DemoData', demoDataSchema);
