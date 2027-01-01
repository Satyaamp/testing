const EmailOtpLog = require('../models/emailOtpLog.model');
const { formatIstDateTime } = require('./otpLog.util');
const { resolveUserNo } = require('./userNo.util');

async function expireStaleEmailOtpLogs() {
  try {
    const res = await EmailOtpLog.updateMany(
      { cActiveFlag: 'A', expireTime: { $lte: new Date() } },
      { $set: { cActiveFlag: 'C', remarks: 'Expired (10 min timeout)' } }
    );
    return res.modifiedCount || 0;
  } catch (err) {
    console.error('EmailOtpLog expire sweep error:', err.message);
    return 0;
  }
}

async function closeEmailOtpLogs({ userId = null, email = null, purpose = null, markUsed = false, remarks = null } = {}) {
  try {
    const filter = { cActiveFlag: 'A' };
    if (userId) filter.userId = userId;
    else if (email) filter.email = String(email).trim().toLowerCase();
    else return;
    if (purpose) filter.purpose = purpose;

    const update = { cActiveFlag: 'C' };
    if (markUsed) {
      update.usedAt = formatIstDateTime(new Date());
      update.remarks = remarks || 'Verified successfully';
    } else if (remarks) {
      update.remarks = remarks;
    }
    await EmailOtpLog.updateMany(filter, { $set: update });
  } catch (err) {
    console.error('EmailOtpLog close error:', err.message);
  }
}

async function markSignupEmailOtpUsed({ email, userId, userNo }) {
  try {
    if (!email) return;
    const cleanEmail = String(email).trim().toLowerCase();
    const latest = await EmailOtpLog.findOne({ email: cleanEmail, purpose: 'signup', cActiveFlag: 'A' })
      .sort({ createdAt: -1 });
    if (latest) {
      latest.userId = userId || null;
      latest.userNo = userNo !== undefined ? userNo : null;
      latest.cActiveFlag = 'C';
      latest.usedAt = formatIstDateTime(new Date());
      latest.remarks = 'Verified successfully';
      await latest.save();
    }
    // Close any stray older active signup rows for the same email
    await EmailOtpLog.updateMany(
      { email: cleanEmail, purpose: 'signup', cActiveFlag: 'A' },
      { $set: { cActiveFlag: 'C', remarks: 'Replaced by newer OTP' } }
    );
  } catch (err) {
    console.error('EmailOtpLog signup backfill error:', err.message);
  }
}

async function recordEmailOtpLog({ userId = null, userNo = null, email, purpose = 'login', otp, expireTime }) {
  try {
    await expireStaleEmailOtpLogs();
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail || !otp) return null;

    const resolvedUserNo = userNo !== null && userNo !== undefined
      ? userNo
      : (userId ? await resolveUserNo(userId).catch(() => null) : null);

    // Close any prior active row for the same email + purpose
    await closeEmailOtpLogs({ email: cleanEmail, purpose, remarks: 'Replaced by newer OTP' });

    const now = new Date();
    const exp = expireTime instanceof Date ? expireTime : new Date(expireTime);
    const alreadyExpired = exp.getTime() <= now.getTime();

    return await EmailOtpLog.create({
      userNo: resolvedUserNo,
      userId,
      email: cleanEmail,
      purpose,
      otp: String(otp),
      createdDate: formatIstDateTime(now),
      expireTime: exp,
      expireTimeIst: formatIstDateTime(exp),
      cActiveFlag: alreadyExpired ? 'C' : 'A',
      remarks: alreadyExpired ? 'Expired (10 min timeout)' : 'OTP sent, awaiting verification'
    });
  } catch (err) {
    console.error('EmailOtpLog record error:', err.message);
    return null;
  }
}

module.exports = {
  expireStaleEmailOtpLogs,
  closeEmailOtpLogs,
  markSignupEmailOtpUsed,
  recordEmailOtpLog
};
