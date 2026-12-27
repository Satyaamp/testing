const mongoose = require('mongoose');

const categoryBudgetSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  userNo: {
    type: Number,
    default: null,
    index: true
  },
  catNo: {
    type: Number,
    default: null,
    index: true
  },
  // Matches Expense.category (String) for fast aggregation merging
  category: {
    type: String,
    required: [true, 'Category name is required'],
    trim: true
  },
  // Optional reference to Category doc (for icon/color convenience)
  categoryId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Category',
    default: null
  },
  // Monthly spending cap in INR
  amount: {
    type: Number,
    required: [true, 'Budget amount is required'],
    min: [0, 'Budget amount cannot be negative']
  },
  // Default recurring budget: month = null, year = null
  // Month-specific override: month = 1..12, year = YYYY
  month: {
    type: Number,
    min: 1,
    max: 12,
    default: null
  },
  year: {
    type: Number,
    default: null
  }
}, { timestamps: true });

// Unique constraint prevents duplicate budgets for the same user + category + period.
// In MongoDB, null values are indexed as equal values, so a user can have at most
// one default (year: null, month: null) and at most one override per (year, month).
categoryBudgetSchema.index(
  { userId: 1, category: 1, year: 1, month: 1 },
  { unique: true }
);

module.exports = mongoose.model('CategoryBudget', categoryBudgetSchema);
