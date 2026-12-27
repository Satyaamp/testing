const mongoose = require('mongoose');

const incomeSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  userNo: { type: Number, default: null, index: true },
  source: { type: String, required: true },
  amount: { type: Number, required: true },
  date: { type: Date, required: true },
  month: Number,
  year: Number
}, { timestamps: true });

module.exports = mongoose.model('Income', incomeSchema);
