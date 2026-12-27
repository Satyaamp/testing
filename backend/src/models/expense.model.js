const mongoose = require('mongoose');

const expenseSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  userNo: { type: Number, default: null, index: true },
  catNo: { type: Number, default: null, index: true },
  attNo: { type: Number, default: null, index: true },
  date: { type: Date, required: true },
  amount: { type: Number, required: true },
  category: { 
    type: String, 
    required: [true, 'Category is required'],
    trim: true
  },
  description: String,
  source: {
    type: String,
    enum: ['dashboard', 'monthly', 'bulk', 'patch', 'whatsapp', 'voice', 'manual'],
    default: 'manual',
    trim: true
  },
  isOverBudget: { type: Boolean, default: false },
  month: Number,
  year: Number
}, { timestamps: true });

module.exports = mongoose.model('Expense', expenseSchema);
