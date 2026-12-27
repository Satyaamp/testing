const mongoose = require('mongoose');

const sharedTransactionSchema = new mongoose.Schema({
  type: { type: String, enum: ['income', 'expense'], required: true },
  category: { type: String, default: '-' },
  source: { type: String, default: '' },
  description: { type: String, default: '' },
  amount: { type: Number, required: true },
  date: { type: Date, required: true }
}, { _id: false });

const sharedLinkSchema = new mongoose.Schema({
  token: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },
  userNo: {
    type: Number,
    default: null,
    index: true
  },
  title: {
    type: String,
    required: true,
    trim: true,
    maxlength: 140
  },
  ownerFirstName: {
    type: String,
    default: 'Dhan₹ekha User',
    trim: true,
    maxlength: 40
  },
  filters: {
    date: { type: String, default: null },
    year: { type: Number, default: null },
    month: { type: Number, default: null },
    type: { type: String, enum: ['all', 'income', 'expense'], default: 'all' },
    search: { type: String, default: '' }
  },
  snapshot: {
    summary: {
      totalIncome: { type: Number, default: 0 },
      totalExpense: { type: Number, default: 0 },
      net: { type: Number, default: 0 },
      incomeCount: { type: Number, default: 0 },
      expenseCount: { type: Number, default: 0 },
      totalCount: { type: Number, default: 0 }
    },
    transactions: {
      type: [sharedTransactionSchema],
      default: []
    },
    truncated: { type: Boolean, default: false }
  },
  expiryLabel: {
    type: String,
    default: '7d'
  },
  expiresAt: {
    type: Date,
    default: null
  },
  revoked: {
    type: Boolean,
    default: false
  },
  revokedAt: {
    type: Date,
    default: null
  }
}, { timestamps: true });

// Auto-delete documents after expiresAt (ignores docs where expiresAt is null / "Never")
sharedLinkSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 0, partialFilterExpression: { expiresAt: { $type: 'date' } } }
);

module.exports = mongoose.model('SharedLink', sharedLinkSchema);
