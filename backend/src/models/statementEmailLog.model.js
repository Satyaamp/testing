const mongoose = require('mongoose');

const statementEmailLogSchema = new mongoose.Schema({
  userNo: {
    type: Number,
    default: null,
    index: true
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },
  email: {
    type: String,
    required: true,
    lowercase: true,
    trim: true
  },
  month: {
    type: Number,
    required: true,
    min: 1,
    max: 12
  },
  year: {
    type: Number,
    required: true
  },
  pdfFilename: {
    type: String,
    required: true,
    trim: true
  },
  pdfSizeKb: {
    type: Number,
    required: true,
    min: 0
  },
  status: {
    type: String,
    enum: ['pending', 'sent', 'failed'],
    default: 'pending',
    index: true
  },
  remarks: {
    type: String,
    default: 'Request received, sending statement'
  },
  requestedAt: {
    type: String,
    required: true // DD-MM-YYYY HH:mm:ss (Asia/Kolkata IST)
  },
  sentAt: {
    type: String,
    default: null // DD-MM-YYYY HH:mm:ss (Asia/Kolkata IST), null if failed
  }
}, { timestamps: true });

statementEmailLogSchema.index({ userId: 1, status: 1, createdAt: -1 });

module.exports = mongoose.model('StatementEmailLog', statementEmailLogSchema, 'statementemaillogs');
