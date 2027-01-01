const mongoose = require('mongoose');

const otpLogSchema = new mongoose.Schema({
  userNo: {
    type: Number,
    default: null,
    index: true
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    index: true
  },
  channel: {
    type: String,
    enum: ['sms', 'email'],
    default: 'sms',
    index: true
  },
  target: {
    type: String,
    default: null,
    trim: true
  },
  otp: {
    type: String,
    required: true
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
    default: 'A',
    index: true
  },
  sendStatus: {
    type: String,
    enum: ['pending', 'sent', 'failed'],
    default: 'pending',
    index: true
  },
  sendError: {
    type: String,
    default: null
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

otpLogSchema.index({ cActiveFlag: 1, expireTime: 1 });

module.exports = mongoose.model('OtpLog', otpLogSchema);
