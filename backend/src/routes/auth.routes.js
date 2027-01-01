const router = require('express').Router();
const ctrl = require('../controllers/auth.controller');
const protect = require('../middleware/auth.middleware');
const limiter = require('../middleware/rateLimiter.middleware');
const User = require('../models/user.model');
const PendingSignup = require('../models/pendingSignup.model');
const { sendEmail } = require('../utils/sendEmail');
const { sendActivityNotification } = require('../services/notification.service');
const {
  issueSession,
  rotateRefreshToken,
  revokeCurrentRefreshToken,
  revokeAllUserSessions,
  clearAuthCookies
} = require('../utils/session.util');
const { getNextUserNo, cacheUserNo } = require('../utils/userNo.util');
const { recordEmailOtpLog, closeEmailOtpLogs, markSignupEmailOtpUsed, expireStaleEmailOtpLogs } = require('../utils/emailOtpLog.util');
const archiver = require('archiver'); // npm install archiver
const { OAuth2Client } = require('google-auth-library');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const OTP_COOLDOWN_MS = 60 * 1000; // 60 seconds
const OTP_MAX_ATTEMPTS = 5;

const hashOtp = (otp) => crypto.createHash('sha256').update(String(otp)).digest('hex');

const escapeHtml = (str) => String(str || '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

const isStrongPassword = (pw) =>
  typeof pw === 'string' &&
  pw.length >= 8 &&
  /\d/.test(pw) &&
  /[A-Z]/.test(pw) &&
  /[a-z]/.test(pw) &&
  /[^A-Za-z0-9]/.test(pw);

// Step 1 of Pre-Signup Verification: validate details, store PendingSignup (TTL 10m), send 6-digit OTP via 2nd Gmail
router.post('/signup/send-otp', limiter, async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (name.length < 2 || name.length > 60) {
    return res.status(400).json({ message: 'Please enter a valid full name (2–60 characters).' });
  }
  if (!EMAIL_RE.test(email)) {
    return res.status(400).json({ message: 'Please enter a valid email address.' });
  }
  if (!isStrongPassword(password)) {
    return res.status(400).json({
      message: 'Password must be 8+ chars with uppercase, lowercase, number, and special character.'
    });
  }

  let savedPending = false;
  try {
    const existingUser = await User.findOne({ email }).select('_id').lean();
    if (existingUser) {
      return res.status(409).json({ message: 'This email is already registered. Please log in.' });
    }

    const existingPending = await PendingSignup.findOne({ email });
    if (existingPending && existingPending.lastSentAt) {
      const waitMs = OTP_COOLDOWN_MS - (Date.now() - existingPending.lastSentAt.getTime());
      if (waitMs > 0) {
        const waitSec = Math.ceil(waitMs / 1000);
        return res.status(429).json({
          message: `Please wait ${waitSec}s before requesting another code.`,
          retryAfter: waitSec
        });
      }
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    const otpHash = hashOtp(otp);
    const passwordHash = await bcrypt.hash(password, 10);
    const expiresAt = new Date(Date.now() + OTP_TTL_MS);

    await PendingSignup.findOneAndUpdate(
      { email },
      {
        $set: {
          name,
          email,
          passwordHash,
          otpHash,
          attempts: 0,
          lastSentAt: new Date(),
          expiresAt
        }
      },
      { upsert: true, new: true }
    );
    savedPending = true;

    await recordEmailOtpLog({
      email,
      purpose: 'signup',
      otp,
      expireTime: expiresAt
    });

    const firstName = name.split(/\s+/)[0] || 'there';
    await sendEmail({
      purpose: 'otp',
      to: email,
      subject: `${otp} is your Dhan₹ekha verification code`,
      text: `Hello ${firstName},\n\nYour Dhan₹ekha email verification code is: ${otp}\n\nThis code expires in 10 minutes. Do not share it with anyone.\nIf you did not request this, you can safely ignore this email.`,
      html: `
        <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 520px; margin: 0 auto; background: #0b1120; padding: 28px 20px; border-radius: 16px; color: #f8fafc;">
          <div style="text-align: center; margin-bottom: 20px;">
            <h2 style="margin: 0; font-size: 24px; color: #34d399; letter-spacing: -0.02em;">Dhan₹ekha</h2>
            <p style="margin: 4px 0 0; font-size: 12px; color: #94a3b8;">Where Your Money Tells a Story</p>
          </div>
          <div style="background: #111827; border: 1px solid #1f2937; padding: 26px; border-radius: 14px; text-align: center;">
            <h3 style="margin: 0 0 10px; font-size: 18px; color: #ffffff;">Verify Your Email Address</h3>
            <p style="margin: 0 0 22px; font-size: 14px; color: #cbd5e1; line-height: 1.55;">
              Hi <strong>${escapeHtml(name)}</strong>, enter this 6-digit code to finish creating your Dhan₹ekha account:
            </p>
            <div style="display: inline-block; padding: 14px 28px; border-radius: 12px; background: rgba(16, 185, 129, 0.14); border: 1px solid rgba(52, 211, 153, 0.45); font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #6ee7b7; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;">
              ${otp}
            </div>
            <p style="margin: 22px 0 0; font-size: 13px; color: #94a3b8;">
              This code expires in <strong style="color: #e2e8f0;">10 minutes</strong>. Never share it with anyone.
            </p>
          </div>
          <p style="text-align: center; margin: 18px 0 0; font-size: 11px; color: #64748b;">
            If you didn't request this code, you can safely ignore this email.
          </p>
        </div>
      `
    });

    res.status(200).json({
      message: 'Verification code sent to your email.',
      expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
      resendCooldownSeconds: Math.floor(OTP_COOLDOWN_MS / 1000)
    });
  } catch (err) {
    console.error('Signup OTP Send Error:', err.message);
    if (savedPending) {
      await PendingSignup.deleteOne({ email }).catch(() => {});
      await closeEmailOtpLogs({ email, purpose: 'signup', remarks: `Send failed: ${String(err.message || 'Email error').slice(0, 140)}` });
    }
    res.status(500).json({ message: 'Unable to send verification code right now. Please try again.' });
  }
});

// Step 2 of Pre-Signup Verification: verify OTP & create real User account
router.post('/signup/verify-otp', limiter, async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const otp = typeof req.body?.otp === 'string' ? req.body.otp.replace(/\D/g, '') : '';

  if (!EMAIL_RE.test(email) || otp.length !== 6) {
    return res.status(400).json({ message: 'Please enter a valid 6-digit verification code.' });
  }

  try {
    const pending = await PendingSignup.findOne({ email });
    if (!pending || pending.expiresAt.getTime() < Date.now()) {
      if (pending) await PendingSignup.deleteOne({ _id: pending._id });
      await expireStaleEmailOtpLogs();
      await closeEmailOtpLogs({ email, purpose: 'signup', remarks: 'Expired (10 min timeout)' });
      return res.status(400).json({ message: 'Verification code expired. Please request a new one.' });
    }

    if (pending.attempts >= OTP_MAX_ATTEMPTS) {
      await PendingSignup.deleteOne({ _id: pending._id });
      await closeEmailOtpLogs({ email, purpose: 'signup', remarks: 'Locked (5 wrong attempts)' });
      return res.status(429).json({ message: 'Too many invalid attempts. Please sign up again.' });
    }

    const incomingHash = Buffer.from(hashOtp(otp), 'hex');
    const storedHash = Buffer.from(pending.otpHash, 'hex');
    const isMatch = incomingHash.length === storedHash.length && crypto.timingSafeEqual(incomingHash, storedHash);

    if (!isMatch) {
      pending.attempts += 1;
      if (pending.attempts >= OTP_MAX_ATTEMPTS) {
        await PendingSignup.deleteOne({ _id: pending._id });
        await closeEmailOtpLogs({ email, purpose: 'signup', remarks: 'Locked (5 wrong attempts)' });
        return res.status(429).json({ message: 'Too many invalid attempts. Please request a new code.' });
      }
      await pending.save();
      const left = OTP_MAX_ATTEMPTS - pending.attempts;
      return res.status(400).json({ message: `Incorrect code. ${left} attempt${left === 1 ? '' : 's'} left.` });
    }

    // Race-condition check before inserting into User
    const alreadyExists = await User.findOne({ email }).select('_id').lean();
    if (alreadyExists) {
      await PendingSignup.deleteOne({ _id: pending._id });
      await closeEmailOtpLogs({ email, purpose: 'signup', remarks: 'Closed (email already registered)' });
      return res.status(409).json({ message: 'This email is already registered. Please log in.' });
    }

    const userNo = await getNextUserNo();
    const user = await User.create({
      userNo,
      name: pending.name,
      email: pending.email,
      password: pending.passwordHash,
      emailVerified: true,
      emailVerifiedAt: new Date()
    });
    cacheUserNo(user._id, user.userNo);
    await markSignupEmailOtpUsed({ email, userId: user._id, userNo: user.userNo });

    await PendingSignup.deleteOne({ _id: pending._id });

    const { accessToken, expiresIn } = await issueSession(req, res, user);
    res.status(201).json({
      token: accessToken,
      expiresIn,
      user: {
        name: user.name,
        email: user.email,
        avatar: user.avatar || null,
        emailVerified: true,
        onboarding: user.onboarding || null
      },
      message: 'Email verified and account created!'
    });
  } catch (err) {
    console.error('Signup OTP Verify Error:', err.message);
    res.status(500).json({ message: 'Unable to verify code right now. Please try again.' });
  }
});

router.post('/register', limiter, ctrl.register);
router.post('/login', limiter, ctrl.login);

// Rotate short-lived access token using HttpOnly refresh token cookie
router.post('/refresh', limiter, async (req, res) => {
  try {
    const data = await rotateRefreshToken(req, res);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    res.status(err.statusCode || 401).json({ success: false, message: err.message || 'Could not refresh session' });
  }
});

// Logout current device (revoke refresh token + clear HttpOnly cookies)
router.post('/logout', async (req, res) => {
  await revokeCurrentRefreshToken(req, res);
  res.status(200).json({ success: true, message: 'Logged out successfully.' });
});

// Logout ALL devices (increment tokenVersion + revoke every refresh token immediately)
router.post('/logout-all', protect, async (req, res) => {
  try {
    await revokeAllUserSessions(req.user.id);
    clearAuthCookies(req, res);
    res.status(200).json({ success: true, message: 'Logged out from all devices.' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message || 'Could not revoke sessions.' });
  }
});

// Login Pre-Dashboard Email/Phone Verification Endpoints (require short-lived verifyToken from /login)
router.post('/login/verify-otp', limiter, async (req, res) => {
  try {
    const authService = require('../services/auth.service');
    const result = await authService.verifyLoginOtp(req.body?.verifyToken, req.body?.otp);
    const { accessToken, expiresIn } = await issueSession(req, res, result.userDoc);
    res.status(200).json({
      token: accessToken,
      expiresIn,
      user: result.user,
      message: result.channel === 'sms' ? 'Mobile verified! Welcome back.' : 'Email verified! Welcome back.'
    });
  } catch (err) {
    res.status(err.statusCode || 400).json({ message: err.message || 'Verification failed' });
  }
});

router.post('/login/resend-otp', limiter, async (req, res) => {
  try {
    const { JWT_SECRET } = require('../config/env');
    const payload = jwt.verify(String(req.body?.verifyToken || ''), JWT_SECRET);
    if (!payload || !payload.id || (payload.purpose !== 'email_verify' && payload.purpose !== 'phone_verify')) {
      return res.status(401).json({ message: 'Invalid verification session. Please log in again.' });
    }
    const user = await User.findById(payload.id);
    const authService = require('../services/auth.service');

    if (payload.purpose === 'phone_verify') {
      if (!user || user.phoneVerified === true) {
        return res.status(400).json({ message: 'Verification not required.' });
      }
      const smsRes = await authService.sendPhoneVerificationOtp(user._id, user.phoneNumber);
      return res.status(200).json({ message: 'New OTP sent to your mobile!', resendCooldownSeconds: smsRes.resendCooldownSeconds || 60 });
    }

    if (!user || user.emailVerified === true) {
      return res.status(400).json({ message: 'Verification not required.' });
    }
    const resendCooldownSeconds = await authService.issueLoginEmailOtp(user, { respectCooldown: true });
    res.status(200).json({ message: 'New verification code sent!', resendCooldownSeconds });
  } catch (err) {
    const status = err.name === 'TokenExpiredError' || err.name === 'JsonWebTokenError' ? 401 : (err.statusCode || 500);
    const msg = status === 401 ? 'Verification session expired. Please log in again.' : (err.message || 'Unable to resend code.');
    res.status(status).json({ message: msg });
  }
});
router.get('/me', protect, ctrl.me);
router.put('/me', protect, ctrl.updateProfile);
router.patch('/onboarding', protect, ctrl.updateOnboarding);

// Soft Audit Lock Settings (Current + 2 previous months editable by default)
router.patch('/audit-lock', protect, async (req, res) => {
  try {
    const enabled = Boolean(req.body?.enabled);
    const update = { auditLockEnabled: enabled };
    if (enabled) {
      update.auditTempUnlockedMonth = null;
      update.auditTempUnlockedUntil = null;
    }
    const user = await User.findByIdAndUpdate(
      req.user.id,
      { $set: update },
      { new: true }
    ).select('auditLockEnabled auditTempUnlockedMonth auditTempUnlockedUntil').lean();
    if (!user) return res.status(404).json({ message: 'User not found' });
    res.status(200).json({
      success: true,
      data: {
        auditLockEnabled: user.auditLockEnabled !== false,
        auditTempUnlockedMonth: user.auditTempUnlockedMonth || null,
        auditTempUnlockedUntil: user.auditTempUnlockedUntil || null
      },
      message: enabled ? 'Older months lock enabled.' : 'Older months lock disabled.'
    });
  } catch (err) {
    res.status(500).json({ message: err.message || 'Failed to update month lock setting' });
  }
});

router.post('/audit-unlock', protect, async (req, res) => {
  try {
    const y = parseInt(req.body?.year, 10);
    const m = parseInt(req.body?.month, 10);
    if (isNaN(y) || isNaN(m) || y < 1900 || y > 2100 || m < 1 || m > 12) {
      return res.status(400).json({ message: 'Valid year and month are required to unlock.' });
    }
    const monthKey = `${y}-${String(m).padStart(2, '0')}`;
    const unlockedUntil = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes
    await User.findByIdAndUpdate(req.user.id, {
      $set: {
        auditTempUnlockedMonth: monthKey,
        auditTempUnlockedUntil: unlockedUntil
      }
    });
    const isDemo = req.user.email && req.user.email.toLowerCase() === 'demouser@mail.com';
    if (!isDemo) {
      sendActivityNotification(req.user.id, {
        type: 'audit_unlocked',
        monthKey,
        unlockedUntil
      });
    }
    res.status(200).json({
      success: true,
      data: {
        auditTempUnlockedMonth: monthKey,
        auditTempUnlockedUntil: unlockedUntil.toISOString()
      },
      message: `${monthKey} unlocked for 10 minutes.`
    });
  } catch (err) {
    res.status(500).json({ message: err.message || 'Failed to temporarily unlock' });
  }
});

router.post('/audit-relock', protect, async (req, res) => {
  try {
    const previous = await User.findOneAndUpdate(
      { _id: req.user.id },
      {
        $set: {
          auditTempUnlockedMonth: null,
          auditTempUnlockedUntil: null
        }
      },
      { new: false }
    ).select('email auditTempUnlockedMonth').lean();

    const isDemo = previous?.email && previous.email.toLowerCase() === 'demouser@mail.com';
    if (!isDemo && previous?.auditTempUnlockedMonth) {
      sendActivityNotification(req.user.id, {
        type: 'audit_locked',
        monthKey: previous.auditTempUnlockedMonth
      });
    }
    res.status(200).json({
      success: true,
      data: {
        auditTempUnlockedMonth: null,
        auditTempUnlockedUntil: null
      },
      message: 'Edit & Delete locked again.'
    });
  } catch (err) {
    res.status(500).json({ message: err.message || 'Failed to re-lock' });
  }
});

const uploadAvatar = require('../middleware/uploadAvatar');
router.post('/upload-avatar', protect, uploadAvatar.single('avatar'), ctrl.uploadAvatar);

// POST /google - Google Login
router.post('/google', async (req, res) => {
  try {
    const { token } = req.body;
    const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

    const ticket = await client.verifyIdToken({
      idToken: token,
      audience: process.env.GOOGLE_CLIENT_ID,
    });

    const { name, email, picture } = ticket.getPayload();
    const normalizedEmail = String(email || '').trim().toLowerCase();

    let user = await User.findOne({ email: normalizedEmail });

    if (!user) {
      // Create new Google user with a cryptographically random, bcrypt-hashed password
      const randomSecret = crypto.randomBytes(32).toString('hex');
      const hashedPassword = await bcrypt.hash(randomSecret, 10);
      const userNo = await getNextUserNo();
      user = await User.create({
        userNo,
        name,
        email: normalizedEmail,
        emailVerified: true,
        emailVerifiedAt: new Date(),
        password: hashedPassword,
        avatar: picture
      });
      cacheUserNo(user._id, user.userNo);
    } else if (!user.emailVerified) {
      user.emailVerified = true;
      user.emailVerifiedAt = new Date();
      await user.save();
    }

    const { accessToken, expiresIn } = await issueSession(req, res, user);
    res.status(200).json({
      token: accessToken,
      expiresIn,
      user: {
        name: user.name,
        email: user.email,
        avatar: user.avatar,
        onboarding: user.onboarding || null
      },
      message: "Login successful"
    });
  } catch (err) {
    console.error("Google Login Error:", err);
    res.status(400).json({ message: 'Google login failed' });
  }
});

// GET /export - Download all user data (Expenses & Income)
router.get("/export", protect, async (req, res) => {
  try {
    console.log("📥 Export data request received for user:", req.user.id);
    const Expense = require('../models/expense.model');
    // Try requiring Income model if it exists
    let Income;
    try { Income = require('../models/income.model'); } catch (e) { }

    const expenses = await Expense.find({ userId: req.user.id });
    const incomes = Income ? await Income.find({ userId: req.user.id }) : [];

    res.attachment(`dhanrekha_backup_${new Date().toISOString().split('T')[0]}.zip`);
    const archive = archiver('zip', { zlib: { level: 9 } });

    archive.on('error', (err) => { throw err; });
    archive.pipe(res);

    archive.append(JSON.stringify(expenses, null, 2), { name: 'expenses.json' });
    archive.append(JSON.stringify(incomes, null, 2), { name: 'incomes.json' });

    await archive.finalize();
  } catch (err) {
    if (!res.headersSent) res.status(500).json({ message: err.message });
  }
});

// POST /import - Import user data
router.post("/import", protect, async (req, res) => {
  try {
    const { expenses, incomes } = req.body;
    const Expense = require('../models/expense.model');
    // Try requiring Income model if it exists
    let Income;
    try { Income = require('../models/income.model'); } catch (e) { }

    let count = 0;

    // Import Expenses
    if (expenses && Array.isArray(expenses)) {
      const cleanExpenses = expenses.map(e => {
        // Remove _id and other system fields to avoid conflicts, assign to current user
        const { _id, createdAt, updatedAt, __v, ...rest } = e;
        return { ...rest, userId: req.user.id };
      });
      if (cleanExpenses.length > 0) {
        await Expense.insertMany(cleanExpenses);
        count += cleanExpenses.length;
      }
    }

    // You can add logic for Incomes here similarly if needed

    res.json({ message: `Successfully imported ${count} items` });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Phone Verification Endpoints (10-digit Indian mobile via Fast2SMS + OtpLog)
router.post('/phone/send-otp', protect, limiter, async (req, res) => {
  try {
    const authService = require('../services/auth.service');
    const result = await authService.sendPhoneVerificationOtp(req.user.id, req.body?.phoneNumber);
    res.status(200).json({
      success: true,
      message: result.alreadyVerified ? 'Mobile number is already verified.' : 'OTP sent to your mobile number.',
      data: result
    });
  } catch (err) {
    res.status(err.statusCode || 400).json({
      success: false,
      message: err.message || 'Could not send OTP.',
      ...(err.resendCooldownSeconds ? { resendCooldownSeconds: err.resendCooldownSeconds } : {})
    });
  }
});

router.post('/phone/verify-otp', protect, limiter, async (req, res) => {
  try {
    const authService = require('../services/auth.service');
    const user = await authService.verifyPhoneVerificationOtp(req.user.id, req.body?.otp);
    res.status(200).json({
      success: true,
      message: 'Mobile number verified!',
      data: user
    });
  } catch (err) {
    res.status(err.statusCode || 400).json({
      success: false,
      message: err.message || 'Could not verify OTP.'
    });
  }
});

// DELETE /me - Delete logged in user and their data
router.delete("/me", protect, async (req, res) => {
  try {
    console.log("🗑️ DELETE /auth/me request received for user:", req.user.id);
    await User.findByIdAndDelete(req.user.id);

    // Cleanup associated data
    const Expense = require('../models/expense.model');
    await Expense.deleteMany({ userId: req.user.id });
    // const Income = require('../models/income.model');
    // await Income.deleteMany({ userId: req.user.id });

    res.status(204).send();
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});


module.exports = router;
