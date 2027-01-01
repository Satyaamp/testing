const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  userNo: { type: Number, unique: true, sparse: true, index: true },
  name: { type: String, required: true },
  email: { type: String, unique: true, required: true },
  emailVerified: { type: Boolean, default: false },
  emailVerifiedAt: { type: Date, default: null },
  tokenVersion: { type: Number, default: 0 },
  emailOtpHash: { type: String, default: null },
  emailOtpExpires: { type: Date, default: null },
  emailOtpAttempts: { type: Number, default: 0 },
  emailOtpLastSentAt: { type: Date, default: null },
  auditLockEnabled: { type: Boolean, default: true },
  auditTempUnlockedMonth: { type: String, default: null },
  auditTempUnlockedUntil: { type: Date, default: null },
  password: { type: String, required: true },
  phoneNumber: { type: String, unique: true, sparse: true },
  phoneVerified: { type: Boolean, default: false },
  phoneVerifiedAt: { type: Date, default: null },
  phoneOtpHash: { type: String, default: null },
  phoneOtpExpires: { type: Date, default: null },
  phoneOtpAttempts: { type: Number, default: 0 },
  phoneOtpLastSentAt: { type: Date, default: null },
  avatar: { type: String, default: null },
  reminderSettings: {
    enabled: { type: Boolean, default: false },
    activityAlerts: { type: Boolean, default: true },
    time: { type: String, default: "21:00" }, // "HH:mm" in user timezone
    timezone: { type: String, default: "Asia/Kolkata" }
  },
  pushSubscriptions: [
    {
      endpoint: { type: String, required: true },
      keys: {
        p256dh: { type: String, required: true },
        auth: { type: String, required: true }
      },
      origin: { type: String, default: '' },
      createdAt: { type: Date, default: Date.now }
    }
  ],
  onboarding: {
    completed: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ['pending', 'completed', 'skipped'],
      default: 'pending'
    },
    tourVersion: { type: Number, default: 1 },
    completedAt: { type: Date, default: null }
  },
  resetPasswordToken: String,
  resetPasswordExpires: Date
}, { timestamps: true });

module.exports = mongoose.model('User', userSchema);
