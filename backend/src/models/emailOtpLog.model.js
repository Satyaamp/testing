const mongoose = require('mongoose');

const emailOtpLogSchema = new mongoose.Schema({
  userNo: {
    type: Number,
    default: null, // null during pre-signup; backfilled when User is created
    index: true
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null, // null during pre-signup; backfilled when User is created
    index: true
  },
  email: {
    type: String,
    required: true,
    lowercase: true,
    trim: true,
    index: true
  },
  purpose: {
    type: String,
    enum: ['signup', 'login'],
    required: true,
    index: true
  },
  otp: {
    type: String,
    required: true // actual 6-digit OTP (internal DB only — never exposed in APIs)
  },
  createdDate: {
    type: String,
    required: true // DD-MM-YYYY HH:mm:ss (Asia/Kolkata IST)
  },
  expireTime: {
    type: Date,
    required: true,
    index: true
  },
  expireTimeIst: {
    type: String,
    required: true // DD-MM-YYYY HH:mm:ss (Asia/Kolkata IST)
  },
  cActiveFlag: {
    type: String,
    enum: ['A', 'C'],
    default: 'A', // 'A' = active, 'C' = closed/expired/replaced/failed/used
    index: true
  },
  remarks: {
    type: String,
    default: 'OTP generated, sending'
  },
  usedAt: {
    type: String,
    default: null // DD-MM-YYYY HH:mm:ss (Asia/Kolkata IST)
  }
}, { timestamps: true });

emailOtpLogSchema.index({ cActiveFlag: 1, expireTime: 1 });
emailOtpLogSchema.index({ email: 1, purpose: 1, cActiveFlag: 1 });

module.exports = mongoose.model('EmailOtpLog', emailOtpLogSchema, 'emailotplogs');
