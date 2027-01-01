const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const User = require('../models/user.model');
const OtpLog = require('../models/otpLog.model');
const { recordOtpLog, closeUserActiveOtps, expireStaleOtpLogs, updateOtpSendStatus } = require('../utils/otpLog.util');
const { recordEmailOtpLog, closeEmailOtpLogs, expireStaleEmailOtpLogs } = require('../utils/emailOtpLog.util');
const { normalizeIndianPhone, sendPhoneOtpSms } = require('./sms.service');
const { JWT_SECRET } = require('../config/env');
const { generateToken } = require('../utils/jwt.util');
const { sendEmail } = require('../utils/sendEmail');

const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const OTP_COOLDOWN_MS = 60 * 1000; // 60 seconds
const OTP_MAX_ATTEMPTS = 5;
const DEMO_EMAIL = 'demouser@mail.com';

const hashOtp = (otp) => crypto.createHash('sha256').update(String(otp)).digest('hex');
const escapeHtml = (str) => String(str || '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

const sendVerificationEmailToUser = async (user, otp) => {
  const firstName = (user.name || 'there').trim().split(/\s+/)[0] || 'there';
  await sendEmail({
    purpose: 'otp',
    to: user.email,
    subject: `${otp} is your Dhan₹ekha verification code`,
    text: `Hello ${firstName},\n\nPlease verify your email before accessing Dhan₹ekha.\n\nYour 6-digit verification code is: ${otp}\n\nThis code expires in 10 minutes. Do not share it with anyone.`,
    html: `
      <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 520px; margin: 0 auto; background: #0b1120; padding: 28px 20px; border-radius: 16px; color: #f8fafc;">
        <div style="text-align: center; margin-bottom: 20px;">
          <h2 style="margin: 0; font-size: 24px; color: #34d399; letter-spacing: -0.02em;">Dhan₹ekha</h2>
          <p style="margin: 4px 0 0; font-size: 12px; color: #94a3b8;">Where Your Money Tells a Story</p>
        </div>
        <div style="background: #111827; border: 1px solid #1f2937; padding: 26px; border-radius: 14px; text-align: center;">
          <h3 style="margin: 0 0 10px; font-size: 18px; color: #ffffff;">Verify Your Email to Continue</h3>
          <p style="margin: 0 0 22px; font-size: 14px; color: #cbd5e1; line-height: 1.55;">
            Hi <strong>${escapeHtml(user.name)}</strong>, enter this 6-digit code to verify your email and access your Dhan₹ekha account:
          </p>
          <div style="display: inline-block; padding: 14px 28px; border-radius: 12px; background: rgba(16, 185, 129, 0.14); border: 1px solid rgba(52, 211, 153, 0.45); font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #6ee7b7; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;">
            ${otp}
          </div>
          <p style="margin: 22px 0 0; font-size: 13px; color: #94a3b8;">
            This code expires in <strong style="color: #e2e8f0;">10 minutes</strong>. Never share it with anyone.
          </p>
        </div>
        <p style="text-align: center; margin: 18px 0 0; font-size: 11px; color: #64748b;">
          If you didn't try to log in, please change your password right away.
        </p>
      </div>
    `
  });
};

exports.issueLoginEmailOtp = async (user, { respectCooldown = false } = {}) => {
  const now = Date.now();
  if (respectCooldown && user.emailOtpLastSentAt) {
    const waitMs = OTP_COOLDOWN_MS - (now - user.emailOtpLastSentAt.getTime());
    if (waitMs > 0) {
      const waitSec = Math.ceil(waitMs / 1000);
      const err = new Error(`Please wait ${waitSec}s before requesting another code.`);
      err.statusCode = 429;
      throw err;
    }
  }

  // If a recent valid OTP was sent less than 60s ago during repeat login, reuse cooldown without spamming Gmail
  if (!respectCooldown && user.emailOtpLastSentAt && user.emailOtpExpires && user.emailOtpExpires.getTime() > now) {
    const elapsed = now - user.emailOtpLastSentAt.getTime();
    if (elapsed < OTP_COOLDOWN_MS) {
      return Math.ceil((OTP_COOLDOWN_MS - elapsed) / 1000);
    }
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  user.emailOtpHash = hashOtp(otp);
  user.emailOtpExpires = new Date(now + OTP_TTL_MS);
  user.emailOtpAttempts = 0;
  user.emailOtpLastSentAt = new Date(now);
  await user.save();

  const loggedOtp = await recordEmailOtpLog({
    userId: user._id,
    userNo: user.userNo ?? null,
    email: user.email,
    purpose: 'login',
    otp,
    expireTime: user.emailOtpExpires
  });

  try {
    await sendVerificationEmailToUser(user, otp);
  } catch (err) {
    user.emailOtpHash = null;
    user.emailOtpExpires = null;
    user.emailOtpLastSentAt = null;
    await user.save().catch(() => { });
    if (loggedOtp) {
      await closeEmailOtpLogs({ userId: user._id, purpose: 'login', remarks: `Send failed: ${String(err.message || 'Email error').slice(0, 140)}` });
    }
    const safeErr = new Error('Unable to send verification code right now. Please try again.');
    safeErr.statusCode = 500;
    throw safeErr;
  }

  return Math.floor(OTP_COOLDOWN_MS / 1000);
};

exports.verifyLoginEmailOtp = async (verifyToken, otpInput) => {
  let payload;
  try {
    payload = jwt.verify(verifyToken, JWT_SECRET);
  } catch (_) {
    const err = new Error('Verification session expired. Please log in again.');
    err.statusCode = 401;
    throw err;
  }
  if (!payload || payload.purpose !== 'email_verify' || !payload.id) {
    const err = new Error('Invalid verification session. Please log in again.');
    err.statusCode = 401;
    throw err;
  }

  const otp = String(otpInput || '').replace(/\D/g, '');
  if (otp.length !== 6) {
    const err = new Error('Please enter a valid 6-digit verification code.');
    err.statusCode = 400;
    throw err;
  }

  const user = await User.findById(payload.id);
  if (!user) {
    const err = new Error('Account not found.');
    err.statusCode = 404;
    throw err;
  }

  if (user.emailVerified === true) {
    return {
      userDoc: user,
      user: {
        name: user.name,
        email: user.email,
        avatar: user.avatar,
        emailVerified: true,
        onboarding: user.onboarding || null
      }
    };
  }

  if (!user.emailOtpHash || !user.emailOtpExpires || user.emailOtpExpires.getTime() < Date.now()) {
    await expireStaleEmailOtpLogs();
    await closeEmailOtpLogs({ userId: user._id, purpose: 'login', remarks: 'Expired (10 min timeout)' });
    const err = new Error('Verification code expired. Please click Resend Code.');
    err.statusCode = 400;
    throw err;
  }

  if ((user.emailOtpAttempts || 0) >= OTP_MAX_ATTEMPTS) {
    user.emailOtpHash = null;
    user.emailOtpExpires = null;
    await user.save();
    await closeEmailOtpLogs({ userId: user._id, purpose: 'login', remarks: 'Locked (5 wrong attempts)' });
    const err = new Error('Too many wrong attempts. Please log in again for a new code.');
    err.statusCode = 429;
    throw err;
  }

  const incomingHash = Buffer.from(hashOtp(otp), 'hex');
  const storedHash = Buffer.from(user.emailOtpHash, 'hex');
  const isMatch = incomingHash.length === storedHash.length && crypto.timingSafeEqual(incomingHash, storedHash);

  if (!isMatch) {
    user.emailOtpAttempts = (user.emailOtpAttempts || 0) + 1;
    if (user.emailOtpAttempts >= OTP_MAX_ATTEMPTS) {
      user.emailOtpHash = null;
      user.emailOtpExpires = null;
      await user.save();
      await closeEmailOtpLogs({ userId: user._id, purpose: 'login', remarks: 'Locked (5 wrong attempts)' });
      const err = new Error('Too many wrong attempts. Please log in again for a new code.');
      err.statusCode = 429;
      throw err;
    }
    await user.save();
    const left = OTP_MAX_ATTEMPTS - user.emailOtpAttempts;
    const err = new Error(`Incorrect code. ${left} attempt${left === 1 ? '' : 's'} left.`);
    err.statusCode = 400;
    throw err;
  }

  user.emailVerified = true;
  user.emailVerifiedAt = new Date();
  user.emailOtpHash = null;
  user.emailOtpExpires = null;
  user.emailOtpAttempts = 0;
  user.emailOtpLastSentAt = null;
  await user.save();
  await closeEmailOtpLogs({ userId: user._id, purpose: 'login', markUsed: true });

  return {
    userDoc: user,
    user: {
      name: user.name,
      email: user.email,
      avatar: user.avatar,
      emailVerified: true,
      onboarding: user.onboarding || null
    }
  };
};

exports.register = async () => {
  const err = new Error('Direct registration is disabled. Please sign up using email OTP verification.');
  err.statusCode = 410;
  throw err;
};

exports.login = async (identifierInput, password) => {
  const rawIdentifier = String(identifierInput || '').trim();
  if (!rawIdentifier || !password) {
    throw new Error('Invalid credentials');
  }

  const isEmail = rawIdentifier.includes('@');
  let user = null;
  let phone10 = null;

  if (isEmail) {
    const email = rawIdentifier.toLowerCase();
    user = await User.findOne({ email });
  } else {
    let normalized;
    try {
      normalized = normalizeIndianPhone(rawIdentifier);
    } catch (_) {
      throw new Error('Invalid credentials');
    }
    phone10 = normalized.phone10;
    user = await User.findOne({ phoneNumber: { $in: [normalized.full, normalized.phone10] } });
  }

  if (!user || !(await bcrypt.compare(password, user.password))) {
    throw new Error('Invalid credentials');
  }

  // Gate unverified mobile login -> send SMS OTP first (with 3/day cost cap + OtpLog)
  if (!isEmail && user.phoneVerified !== true) {
    const smsRes = await exports.sendPhoneVerificationOtp(user._id, phone10 || user.phoneNumber);
    const verifyToken = jwt.sign(
      { id: user._id, purpose: 'phone_verify' },
      JWT_SECRET,
      { expiresIn: '10m' }
    );
    return {
      requiresVerification: true,
      requiresPhoneVerification: true,
      channel: 'sms',
      target: `+91 ${smsRes.phone10 || phone10}`,
      phone10: smsRes.phone10 || phone10,
      verifyToken,
      resendCooldownSeconds: smsRes.resendCooldownSeconds || 60
    };
  }

  // Gate unverified email login (except public demo account) -> send Email OTP first
  if (isEmail && user.emailVerified !== true && user.email !== DEMO_EMAIL) {
    const resendCooldownSeconds = await exports.issueLoginEmailOtp(user, { respectCooldown: false });
    const verifyToken = jwt.sign(
      { id: user._id, purpose: 'email_verify' },
      JWT_SECRET,
      { expiresIn: '10m' }
    );
    return {
      requiresVerification: true,
      requiresEmailVerification: true,
      channel: 'email',
      target: user.email,
      verifyToken,
      email: user.email,
      resendCooldownSeconds
    };
  }

  return {
    userDoc: user,
    user: {
      name: user.name,
      email: user.email,
      avatar: user.avatar,
      emailVerified: user.emailVerified === true,
      phoneVerified: user.phoneVerified === true,
      onboarding: user.onboarding || null
    }
  };
};

exports.verifyLoginOtp = async (verifyToken, otpInput) => {
  let payload;
  try {
    payload = jwt.verify(String(verifyToken || ''), JWT_SECRET);
  } catch (_) {
    const err = new Error('Verification session expired. Please log in again.');
    err.statusCode = 401;
    throw err;
  }

  if (payload && payload.purpose === 'phone_verify' && payload.id) {
    await exports.verifyPhoneVerificationOtp(payload.id, otpInput);
    const user = await User.findById(payload.id);
    if (!user) {
      const err = new Error('Account not found.');
      err.statusCode = 404;
      throw err;
    }
    return {
      channel: 'sms',
      userDoc: user,
      user: {
        name: user.name,
        email: user.email,
        avatar: user.avatar,
        emailVerified: user.emailVerified === true,
        phoneVerified: true,
        onboarding: user.onboarding || null
      }
    };
  }

  const emailResult = await exports.verifyLoginEmailOtp(verifyToken, otpInput);
  return { channel: 'email', ...emailResult };
};

const SENSITIVE_USER_PROJECTION =
  '-password -emailOtpHash -emailOtpExpires -emailOtpAttempts -emailOtpLastSentAt -phoneOtpHash -phoneOtpExpires -phoneOtpAttempts -phoneOtpLastSentAt -resetPasswordToken -resetPasswordExpires -pushSubscriptions -tokenVersion -__v';

function sanitizePublicUser(doc) {
  if (!doc) return null;
  const u = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  const isDemo = Boolean(u.email && String(u.email).toLowerCase() === DEMO_EMAIL);
  delete u.password;
  delete u.emailOtpHash;
  delete u.emailOtpExpires;
  delete u.emailOtpAttempts;
  delete u.emailOtpLastSentAt;
  delete u.phoneOtpHash;
  delete u.phoneOtpExpires;
  delete u.phoneOtpAttempts;
  delete u.phoneOtpLastSentAt;
  delete u.resetPasswordToken;
  delete u.resetPasswordExpires;
  delete u.pushSubscriptions;
  delete u.tokenVersion;
  delete u.__v;
  return {
    ...u,
    isDemo
  };
}

exports.getMe = async (userId) => {
  // .lean() ensures pre-existing users without an onboarding subdoc keep it undefined (won't re-trigger tour)
  const user = await User.findById(userId).select(SENSITIVE_USER_PROJECTION).lean();
  if (!user) throw new Error('User not found');
  return sanitizePublicUser(user);
};

exports.updateUser = async (userId, data) => {
  const safeData = { ...data };
  delete safeData.password;
  delete safeData.emailVerified;
  delete safeData.emailVerifiedAt;
  delete safeData.phoneVerified;
  delete safeData.phoneVerifiedAt;
  delete safeData.resetPasswordToken;
  delete safeData.resetPasswordExpires;
  delete safeData.emailOtpHash;
  delete safeData.emailOtpExpires;
  delete safeData.emailOtpAttempts;
  delete safeData.emailOtpLastSentAt;
  delete safeData.phoneOtpHash;
  delete safeData.phoneOtpExpires;
  delete safeData.phoneOtpAttempts;
  delete safeData.phoneOtpLastSentAt;
  delete safeData.pushSubscriptions;
  delete safeData.tokenVersion;

  if (Object.prototype.hasOwnProperty.call(safeData, 'phoneNumber')) {
    const raw = String(safeData.phoneNumber || '').trim();
    if (!raw) {
      const current = await User.findById(userId).select('phoneVerified').lean();
      if (current && current.phoneVerified === true) {
        const err = new Error('Verified mobile number cannot be removed.');
        err.statusCode = 403;
        throw err;
      }
      safeData.phoneNumber = null;
      safeData.phoneVerified = false;
      safeData.phoneVerifiedAt = null;
      safeData.phoneOtpHash = null;
      safeData.phoneOtpExpires = null;
      safeData.phoneOtpAttempts = 0;
      safeData.phoneOtpLastSentAt = null;
    } else {
      const { full } = normalizeIndianPhone(raw);
      const current = await User.findById(userId).select('phoneNumber phoneVerified').lean();
      if (!current) throw new Error('User not found');
      if (current.phoneVerified === true && current.phoneNumber && current.phoneNumber !== full) {
        const err = new Error('Verified mobile number cannot be changed.');
        err.statusCode = 403;
        throw err;
      }
      safeData.phoneNumber = full;
      if (current.phoneNumber !== full) {
        const duplicate = await User.findOne({ phoneNumber: full, _id: { $ne: userId } }).select('_id').lean();
        if (duplicate) {
          const err = new Error('This mobile number is already linked to another account.');
          err.statusCode = 409;
          throw err;
        }
        safeData.phoneVerified = false;
        safeData.phoneVerifiedAt = null;
        safeData.phoneOtpHash = null;
        safeData.phoneOtpExpires = null;
        safeData.phoneOtpAttempts = 0;
        safeData.phoneOtpLastSentAt = null;
      }
    }
  }

  const user = await User.findByIdAndUpdate(userId, safeData, { new: true })
    .select(SENSITIVE_USER_PROJECTION)
    .lean();
  if (!user) throw new Error('User not found');

  return sanitizePublicUser(user);
};

exports.sendPhoneVerificationOtp = async (userId, rawPhone) => {
  const user = await User.findById(userId);
  if (!user) {
    const err = new Error('Account not found.');
    err.statusCode = 404;
    throw err;
  }

  const inputToUse = rawPhone && String(rawPhone).trim() ? rawPhone : user.phoneNumber;
  const { phone10, full } = normalizeIndianPhone(inputToUse);

  if (user.phoneNumber === full && user.phoneVerified === true) {
    return { alreadyVerified: true, phoneNumber: full, resendCooldownSeconds: 0 };
  }

  const duplicate = await User.findOne({ phoneNumber: full, _id: { $ne: userId } }).select('_id').lean();
  if (duplicate) {
    const err = new Error('This mobile number is already linked to another account.');
    err.statusCode = 409;
    throw err;
  }

  const now = Date.now();
  if (user.phoneOtpLastSentAt && user.phoneOtpExpires && user.phoneOtpExpires.getTime() > now) {
    const elapsed = now - user.phoneOtpLastSentAt.getTime();
    if (elapsed < OTP_COOLDOWN_MS) {
      const wait = Math.ceil((OTP_COOLDOWN_MS - elapsed) / 1000);
      const err = new Error(`Please wait ${wait}s before requesting a new OTP.`);
      err.statusCode = 429;
      err.resendCooldownSeconds = wait;
      throw err;
    }
  }

  // Cost-protection caps: per-user (default 3/24h) + global across ALL users (default 20/24h)
  const MAX_SMS_OTPS_PER_DAY = Math.max(1, Number(process.env.MAX_USER_SMS_PER_DAY || 3));
  const MAX_GLOBAL_SMS_PER_DAY = Math.max(1, Number(process.env.MAX_GLOBAL_SMS_PER_DAY || 20));
  const oneDayAgo = new Date(now - 24 * 60 * 60 * 1000);

  const [sentUserLast24h, sentGlobalLast24h] = await Promise.all([
    OtpLog.countDocuments({ userId: user._id, channel: 'sms', sendStatus: { $ne: 'failed' }, createdAt: { $gte: oneDayAgo } }),
    OtpLog.countDocuments({ channel: 'sms', sendStatus: { $ne: 'failed' }, createdAt: { $gte: oneDayAgo } })
  ]);

  if (sentUserLast24h >= MAX_SMS_OTPS_PER_DAY) {
    const err = new Error('Daily OTP limit reached. Please try again tomorrow.');
    err.statusCode = 429;
    throw err;
  }
  if (sentGlobalLast24h >= MAX_GLOBAL_SMS_PER_DAY) {
    const err = new Error('SMS verification is temporarily unavailable. Please try again later.');
    err.statusCode = 429;
    throw err;
  }

  // Save normalized phone (reset verification if changed)
  if (user.phoneNumber !== full) {
    user.phoneNumber = full;
    user.phoneVerified = false;
    user.phoneVerifiedAt = null;
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  const expireTime = new Date(now + OTP_TTL_MS);
  user.phoneOtpHash = hashOtp(otp);
  user.phoneOtpExpires = expireTime;
  user.phoneOtpAttempts = 0;
  user.phoneOtpLastSentAt = new Date(now);
  await user.save();

  const loggedSms = await recordOtpLog({
    userId: user._id,
    userNo: user.userNo ?? null,
    channel: 'sms',
    target: phone10,
    otp,
    expireTime
  });

  try {
    await sendPhoneOtpSms(phone10, otp, user.name);
    await updateOtpSendStatus(loggedSms?._id, 'sent');
  } catch (err) {
    user.phoneOtpHash = null;
    user.phoneOtpExpires = null;
    user.phoneOtpLastSentAt = null;
    await user.save().catch(() => { });
    await updateOtpSendStatus(loggedSms?._id, 'failed', err.message);
    await closeUserActiveOtps({ userId: user._id, channel: 'sms' });
    throw err;
  }

  return {
    phoneNumber: full,
    phone10,
    resendCooldownSeconds: Math.floor(OTP_COOLDOWN_MS / 1000)
  };
};

exports.verifyPhoneVerificationOtp = async (userId, otpInput) => {
  const otp = String(otpInput || '').replace(/\D/g, '');
  if (otp.length !== 6) {
    const err = new Error('Please enter a valid 6-digit OTP.');
    err.statusCode = 400;
    throw err;
  }

  const user = await User.findById(userId);
  if (!user) {
    const err = new Error('Account not found.');
    err.statusCode = 404;
    throw err;
  }

  if (user.phoneVerified === true) {
    return sanitizePublicUser(user);
  }

  if (!user.phoneOtpHash || !user.phoneOtpExpires || user.phoneOtpExpires.getTime() < Date.now()) {
    await expireStaleOtpLogs();
    await closeUserActiveOtps({ userId: user._id, channel: 'sms', remarks: 'Expired (10 min timeout)' });
    const err = new Error('OTP expired. Please request a new code.');
    err.statusCode = 400;
    throw err;
  }

  if ((user.phoneOtpAttempts || 0) >= OTP_MAX_ATTEMPTS) {
    user.phoneOtpHash = null;
    user.phoneOtpExpires = null;
    await user.save();
    await closeUserActiveOtps({ userId: user._id, channel: 'sms', remarks: 'Locked (5 wrong attempts)' });
    const err = new Error('Too many wrong attempts. Please request a new OTP.');
    err.statusCode = 429;
    throw err;
  }

  const incomingHash = Buffer.from(hashOtp(otp), 'hex');
  const storedHash = Buffer.from(user.phoneOtpHash, 'hex');
  const isMatch = incomingHash.length === storedHash.length && crypto.timingSafeEqual(incomingHash, storedHash);

  if (!isMatch) {
    user.phoneOtpAttempts = (user.phoneOtpAttempts || 0) + 1;
    if (user.phoneOtpAttempts >= OTP_MAX_ATTEMPTS) {
      user.phoneOtpHash = null;
      user.phoneOtpExpires = null;
      await user.save();
      await closeUserActiveOtps({ userId: user._id, channel: 'sms', remarks: 'Locked (5 wrong attempts)' });
      const err = new Error('Too many wrong attempts. Please request a new OTP.');
      err.statusCode = 429;
      throw err;
    }
    await user.save();
    const left = OTP_MAX_ATTEMPTS - user.phoneOtpAttempts;
    const err = new Error(`Incorrect OTP. ${left} attempt${left === 1 ? '' : 's'} left.`);
    err.statusCode = 400;
    throw err;
  }

  user.phoneVerified = true;
  user.phoneVerifiedAt = new Date();
  user.phoneOtpHash = null;
  user.phoneOtpExpires = null;
  user.phoneOtpAttempts = 0;
  user.phoneOtpLastSentAt = null;
  await user.save();
  await closeUserActiveOtps({ userId: user._id, channel: 'sms', markUsed: true });

  return sanitizePublicUser(user);
};

exports.updateOnboarding = async (userId, status) => {
  const validStatus = status === 'skipped' ? 'skipped' : 'completed';
  const user = await User.findByIdAndUpdate(
    userId,
    {
      $set: {
        'onboarding.completed': true,
        'onboarding.status': validStatus,
        'onboarding.tourVersion': 1,
        'onboarding.completedAt': new Date()
      }
    },
    { new: true }
  ).select('-password');

  if (!user) throw new Error('User not found');
  return user.onboarding;
};

exports.deleteUser = async (userId) => {
  const user = await User.findByIdAndDelete(userId);
  if (!user) throw new Error('User not found');

  return { message: 'User deleted successfully' };
};
