const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const User = require('../models/user.model');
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

  try {
    await sendVerificationEmailToUser(user, otp);
  } catch (err) {
    user.emailOtpHash = null;
    user.emailOtpExpires = null;
    user.emailOtpLastSentAt = null;
    await user.save().catch(() => {});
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
      token: generateToken({ id: user._id }),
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
    const err = new Error('Verification code expired. Please click Resend Code.');
    err.statusCode = 400;
    throw err;
  }

  if ((user.emailOtpAttempts || 0) >= OTP_MAX_ATTEMPTS) {
    user.emailOtpHash = null;
    user.emailOtpExpires = null;
    await user.save();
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

  return {
    token: generateToken({ id: user._id }),
    user: {
      name: user.name,
      email: user.email,
      avatar: user.avatar,
      emailVerified: true,
      onboarding: user.onboarding || null
    }
  };
};

exports.register = async (data) => {
  const email = String(data.email || '').trim().toLowerCase();
  const existingUser = await User.findOne({ email });
  if (existingUser) {
    throw new Error('Email already registered');
  }

  const hashed = await bcrypt.hash(data.password, 10);
  const user = await User.create({
    name: data.name,
    email,
    password: hashed
  });

  return generateToken({ id: user._id });
};

exports.login = async (emailInput, password) => {
  const email = String(emailInput || '').trim().toLowerCase();
  const user = await User.findOne({ email });
  if (!user || !(await bcrypt.compare(password, user.password))) {
    throw new Error('Invalid credentials');
  }

  // Gate unverified accounts (except public demo account) BEFORE issuing session JWT
  if (user.emailVerified !== true && user.email !== DEMO_EMAIL) {
    const resendCooldownSeconds = await exports.issueLoginEmailOtp(user, { respectCooldown: false });
    const verifyToken = jwt.sign(
      { id: user._id, purpose: 'email_verify' },
      JWT_SECRET,
      { expiresIn: '10m' }
    );
    return {
      requiresEmailVerification: true,
      verifyToken,
      email: user.email,
      resendCooldownSeconds
    };
  }

  return {
    token: generateToken({ id: user._id }),
    user: {
      name: user.name,
      email: user.email,
      avatar: user.avatar,
      emailVerified: user.emailVerified === true,
      onboarding: user.onboarding || null
    }
  };
};

const SENSITIVE_USER_PROJECTION =
  '-password -emailOtpHash -emailOtpExpires -emailOtpAttempts -emailOtpLastSentAt -resetPasswordToken -resetPasswordExpires -pushSubscriptions';

function maskPhone(phone) {
  if (!phone) return null;
  const s = String(phone).trim();
  if (!s) return null;
  if (s.length <= 4) return '*'.repeat(s.length);
  return `${'*'.repeat(s.length - 4)}${s.slice(-4)}`;
}

function maskEmail(email) {
  if (!email) return '';
  const s = String(email).trim();
  const at = s.indexOf('@');
  if (at <= 0) return s;
  const local = s.slice(0, at);
  const domain = s.slice(at);
  if (local.length <= 2) return `${local[0]}***${domain}`;
  return `${local[0]}***${local[local.length - 1]}${domain}`;
}

function sanitizePublicUser(doc) {
  if (!doc) return null;
  const u = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  const isDemo = Boolean(u.email && String(u.email).toLowerCase() === DEMO_EMAIL);
  delete u.password;
  delete u.emailOtpHash;
  delete u.emailOtpExpires;
  delete u.emailOtpAttempts;
  delete u.emailOtpLastSentAt;
  delete u.resetPasswordToken;
  delete u.resetPasswordExpires;
  delete u.pushSubscriptions;
  return {
    ...u,
    email: maskEmail(u.email),
    phoneNumber: maskPhone(u.phoneNumber),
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
  // Never allow masked placeholder strings to overwrite stored phone/email
  if (typeof safeData.phoneNumber === 'string' && (!safeData.phoneNumber.trim() || safeData.phoneNumber.includes('*'))) {
    delete safeData.phoneNumber;
  }
  if (typeof safeData.email === 'string' && (!safeData.email.trim() || safeData.email.includes('*'))) {
    delete safeData.email;
  }
  delete safeData.password;
  delete safeData.emailVerified;
  delete safeData.emailVerifiedAt;
  delete safeData.resetPasswordToken;
  delete safeData.resetPasswordExpires;
  delete safeData.emailOtpHash;
  delete safeData.emailOtpExpires;
  delete safeData.emailOtpAttempts;
  delete safeData.emailOtpLastSentAt;
  delete safeData.pushSubscriptions;

  const user = await User.findByIdAndUpdate(userId, safeData, { new: true })
    .select(SENSITIVE_USER_PROJECTION)
    .lean();
  if (!user) throw new Error('User not found');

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
